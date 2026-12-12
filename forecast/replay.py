"""Replay a daily restaurant export with an unchanged pretrained Chronos-2 model."""
import argparse
import hashlib
import json
import math
import os
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile

import pandas as pd

MODEL = "amazon/chronos-2"
REVISION = "29ec3766d36d6f73f0696f85560a422f50e8498c"
MIN_DAYS = 14
VALIDATION_DAYS = 10
TEST_DAYS = 8
POLICY_LEVELS = {"lean": 0.25, "balanced": 0.5, "buffered": 0.75}
QUANTILE_LEVELS = [0.1, *POLICY_LEVELS.values(), 0.9]


def read_sales(path):
    rows = pd.read_csv(path, usecols=["date", "dish", "quantity"], dtype={"dish": str})
    rows["date"] = pd.to_datetime(rows.date, format="%Y-%m-%d", errors="raise")
    if rows.isna().any().any() or (rows.dish.str.strip() == "").any():
        raise ValueError("Every row needs a date, dish and quantity")
    rows["quantity"] = pd.to_numeric(rows.quantity, errors="raise")
    if not rows.quantity.map(lambda value: math.isfinite(value) and value >= 0).all():
        raise ValueError("Invalid portion count")
    if rows.duplicated(["date", "dish"]).any():
        raise ValueError("Expected unique daily dish totals")
    return rows


def calendar(rows):
    # Zero is a recorded total on a date represented in the export. Entirely
    # missing dates stay NaN. Do not synthesize zeros before a dish first appears.
    wide = rows.pivot(index="date", columns="dish", values="quantity").sort_index()
    first_seen = wide.apply(pd.Series.first_valid_index)
    wide = wide.fillna(0).asfreq("D")
    for name, first in first_seen.items():
        wide.loc[wide.index < first, name] = float("nan")
    return wide


def weekday_baseline(series, target):
    eligible = series.dropna()
    same_weekday = eligible[eligible.index.day_of_week == target.day_of_week].tail(4)
    return (same_weekday if len(same_weekday) else eligible.tail(14)).mean()


CONTEXT_FEATURES = ("holiday", "festival", "temperature_c", "rain_mm", "rain_probability")


def read_context(bundle):
    # Only forecasts available before the start of their local target date may
    # enter the historical replay. Each origin sees one snapshot per service.
    records = {}
    for record in [*bundle["history"], bundle["future"]]:
        day = date.fromisoformat(record["date"])
        stamp = pd.Timestamp(record["asOf"])
        if stamp.tzinfo is None:
            raise ValueError("Context timestamp needs a UTC offset")
        if stamp.tz_convert("Asia/Kolkata").date() >= day:
            raise ValueError(f"Context for {day} was issued after its forecast cutoff")
        if day.isoformat() in records:
            raise ValueError(f"Duplicate context for {day}")
        if not isinstance(record["features"], dict):
            raise ValueError(f"Malformed features for {day}")
        records[day.isoformat()] = record
    return records


def model_frame(series, name, target, records=None):
    history = pd.DataFrame({"item_id": name, "timestamp": series.index,
                            "target": series.to_numpy(), "weekday": series.index.day_of_week.astype(str)})
    future = {"item_id": name, "timestamp": target, "weekday": str(target.day_of_week)}
    if records:
        target_features = records.get(target.date().isoformat(), {}).get("features", {})
        prior = [records.get(day.date().isoformat(), {}).get("features", {}) for day in series.index]
        for feature in CONTEXT_FEATURES:
            value = target_features.get(feature)
            if value is None:
                continue
            values = [row.get(feature) for row in prior]
            # Unknown weather stays missing. A new provider can supply the next
            # forecast before historical forecasts have accumulated.
            history[feature] = (pd.array(values, dtype="string") if feature == "festival"
                                else pd.array(values, dtype="float64"))
            future[feature] = value
    return history, future


def forecast_day(model, wide, target, context, records=None):
    history = wide.loc[wide.index < target].tail(context)
    if history.dropna(how="all").shape[0] < MIN_DAYS:
        return []
    frames, futures, dishes = [], [], []
    for name, series in history.items():
        valid = series.dropna()
        if valid.empty:
            continue
        base = float(weekday_baseline(series, target))
        dish = {"name": name, "method": "Weekday baseline", "baseline": base,
                "median": None, "low": None, "high": None, "plans": None}
        dishes.append(dish)
        if len(valid) >= MIN_DAYS and (valid > 0).sum() >= 3:
            frame, future = model_frame(series, name, target, records)
            frames.append(frame)
            futures.append(future)
    if frames:
        predictions = model.predict_df(pd.concat(frames, ignore_index=True),
                                       future_df=pd.DataFrame(futures), freq="D",
                                       prediction_length=1, quantile_levels=QUANTILE_LEVELS,
                                       cross_learning=False)
        if predictions.item_id.duplicated().any() or set(predictions.timestamp) != {target}:
            raise ValueError("Chronos returned invalid forecast alignment")
        predictions = predictions.set_index("item_id")
        expected = {row["item_id"] for row in futures}
        if set(predictions.index) != expected:
            raise ValueError("Chronos returned unexpected dishes")
        for dish in dishes:
            if dish["name"] in expected:
                row = predictions.loc[dish["name"]]
                quantiles = [float(row[str(level)]) for level in QUANTILE_LEVELS]
                if not all(map(math.isfinite, quantiles)):
                    raise ValueError("Non-finite forecast")
                ordered = sorted(max(0, value) for value in quantiles)
                by_level = dict(zip(QUANTILE_LEVELS, ordered, strict=True))
                plans = {policy: math.floor(by_level[level] + 0.5) for policy, level in POLICY_LEVELS.items()}
                dish.update(method="Chronos-2", median=by_level[0.5], low=by_level[0.1],
                            high=by_level[0.9], plans=plans)
    return dishes


def replay(model, wide, dates, context, records=None):
    results = []
    for date in dates:
        dishes = forecast_day(model, wide, date, context, records)
        # Outcomes enter only after the forecast call; missing dates remain unscored.
        for dish in dishes:
            actual = wide.at[date, dish["name"]]
            dish["actual"] = None if pd.isna(actual) else float(actual)
        day = date.date().isoformat()
        results.append({"date": day, "dishes": dishes, "context": (records or {}).get(day)})
    return results


def score(days):
    n = covered = top_days = base_hits = model_hits = low_hits = top_two_hits = bottom_two_hits = 0
    baseline_error = model_error = zero_error = 0
    zero_rows = 0
    prep = {method: {"excess": 0, "shortfall": 0} for method in ("baseline", "chronos")}
    policies = {name: {"quantile": level, "excess": 0, "shortfall": 0}
                for name, level in POLICY_LEVELS.items()}
    for day in days:
        scored = [dish for dish in day["dishes"] if dish["actual"] is not None and dish["median"] is not None]
        for d in scored:
            n += 1
            zero_error += d["actual"]
            zero_rows += d["actual"] == 0
            for method, point in (("baseline", d["baseline"]), ("chronos", d["median"])):
                difference = math.floor(point + 0.5) - d["actual"]
                prep[method]["excess"] += max(0, difference)
                prep[method]["shortfall"] += max(0, -difference)
            for name, amount in d["plans"].items():
                difference = amount - d["actual"]
                policies[name]["excess"] += max(0, difference)
                policies[name]["shortfall"] += max(0, -difference)
            baseline_error += abs(d["baseline"] - d["actual"])
            model_error += abs(d["median"] - d["actual"])
            covered += d["low"] <= d["actual"] <= d["high"]
        if len(scored) >= 2 and max(d["actual"] for d in scored) > 0:
            top_days += 1
            winners = {d["name"] for d in scored if d["actual"] == max(r["actual"] for r in scored)}
            # Alphabetical name breaks prediction ties deterministically.
            base_hits += min(scored, key=lambda d: (-d["baseline"], d["name"]))["name"] in winners
            ranking = sorted(scored, key=lambda d: (-d["median"], d["name"]))
            slow = sorted(scored, key=lambda d: (d["median"], d["name"]))
            least = {d["name"] for d in scored if d["actual"] == min(r["actual"] for r in scored)}
            model_hits += ranking[0]["name"] in winners
            low_hits += slow[0]["name"] in least
            top_two_hits += any(d["name"] in winners for d in ranking[:2])
            bottom_two_hits += any(d["name"] in least for d in slow[:2])
    for policy in policies.values():
        policy["observations"] = n
        policy["mae"] = (policy["excess"] + policy["shortfall"]) / n if n else None
    return {"days": len(days), "observations": n, "baselineMae": baseline_error / n if n else None,
            "chronosMae": model_error / n if n else None, "coverage": covered / n if n else None,
            "portionScenario": prep, "prepPolicies": policies, "zeroMae": zero_error / n if n else None, "zeroRows": zero_rows,
            "topDays": top_days, "baselineTop": base_hits, "chronosTop": model_hits,
            "chronosBottom": low_hits, "chronosTopTwo": top_two_hits, "chronosBottomTwo": bottom_two_hits}


def next_service(model, wide, as_of, records=None):
    next_date = as_of + pd.Timedelta(days=1)
    dishes = forecast_day(model, wide, next_date, len(wide), records)
    for dish in dishes:
        dish["history"] = [{"date": stamp.date().isoformat(), "portions": None if pd.isna(v) else float(v)}
                           for stamp, v in wide[dish["name"]].loc[:as_of].tail(14).items()]
    target = next_date.date().isoformat()
    return {"date": target, "asOf": as_of.date().isoformat(), "channel": "dine-in",
            "dishes": dishes, "context": (records or {}).get(target)}


def next_report(model, rows, source, as_of, records=None):
    # Filter before menu selection and before computing coverage.
    rows = rows.loc[rows.date <= as_of]
    if rows.empty:
        raise ValueError("No completed service records on or before the cutoff")
    wide = calendar(rows)
    start = max(wide.index[0], as_of - pd.Timedelta(days=89))
    wide = wide.reindex(pd.date_range(start, as_of, freq="D"))
    recent = wide.tail(21)
    if recent.dropna(how="all").shape[0] < MIN_DAYS or wide.tail(3).dropna(how="all").empty:
        raise ValueError("Need 14 recorded dates in the latest 21 days and sales within the last 3 days")
    # Choose regular dishes that still appear in the ledger. The precomputed
    # replay instead freezes its menu before validation to ensure fair scoring.
    volume = wide.tail(28).sum(min_count=1)
    active = volume[(wide.tail(14) > 0).any() & (volume > 0)]
    menu = sorted(active.index, key=lambda name: (-active[name], name))[:7]
    if not menu:
        raise ValueError("No active dishes in the latest 14 days")
    service = next_service(model, wide[menu], as_of, records)
    return {"source": source, "nextService": service, "scorecard": None,
            "model": MODEL, "revision": REVISION}


def build(model, rows, source, records=None):
    wide = calendar(rows)
    required = MIN_DAYS + VALIDATION_DAYS + TEST_DAYS
    if len(wide) < required:
        raise ValueError(f"Expected at least {required} calendar days")
    wide = wide.tail(required)
    warmup = wide.iloc[:MIN_DAYS]
    # Select the demo menu once using only the initial 14 days. Keep the
    # original calendar, including dates with sales solely outside this menu.
    volume = warmup.sum(min_count=1).dropna()
    menu = sorted(volume.index, key=lambda name: (-volume[name], name))[:7]
    wide = wide[menu]
    val_dates = wide.index[MIN_DAYS:MIN_DAYS + VALIDATION_DAYS]
    val = score(replay(model, wide, val_dates, len(wide), records))
    selected = "baseline"
    if val["observations"] >= 50 and val["baselineMae"] > 0 and val["chronosMae"] <= 0.9 * val["baselineMae"]:
        selected = "chronos"
    dates = wide.index[-TEST_DAYS:]
    test = replay(model, wide, dates, len(wide), records)
    metrics = score(test)
    metrics.update(defaultMethod=selected, rangeQualified=bool(val["observations"] >= 50 and
                   0.70 <= val["coverage"] <= 0.90), validation=val)
    for context in (14, 21):
        metrics[f"context{context}"] = score(replay(model, wide, dates, context, records))
    if records:
        metrics["weekdayOnly"] = score(replay(model, wide, dates, len(wide)))
    return {"nextService": next_service(model, wide, wide.index[-1], records), "source": source, "model": MODEL, "revision": REVISION, "days": test, "scorecard": metrics,
            "menu": menu, "windowStart": wide.index[0].date().isoformat()}


def main():
    import torch
    from chronos import Chronos2Pipeline
    from huggingface_hub import snapshot_download
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=root / "forecast/daily.csv")
    parser.add_argument("--output", type=Path, default=root / "server/prep-replay.json")
    parser.add_argument("--source", required=True)
    parser.add_argument("--next-only", action="store_true", help="Forecast one new service from a ledger export")
    parser.add_argument("--as-of", type=date.fromisoformat, help="Last completed local service date (YYYY-MM-DD)")
    parser.add_argument("--context", type=Path, required=True, help="Point-in-time context bundle with history and future records")
    args = parser.parse_args()
    if args.next_only != bool(args.as_of):
        parser.error("--next-only and --as-of must be supplied together")
    if args.next_only and args.output.resolve() == root / "server/prep-replay.json":
        parser.error("--next-only requires a separate --output path to preserve the historical replay")
    rows = read_sales(args.input)
    bundle = json.loads(args.context.read_text())
    records = read_context(bundle)
    cutoff = pd.Timestamp(args.as_of) if args.next_only else rows.date.max()
    expected_date = (cutoff + pd.Timedelta(days=1)).date().isoformat()
    if bundle["future"]["date"] != expected_date:
        parser.error(f"Context must include the forecast for {expected_date}")
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    path = snapshot_download(MODEL, revision=REVISION, allow_patterns=["config.json", "model.safetensors"])
    model = Chronos2Pipeline.from_pretrained(path, device_map="cpu")
    if args.next_only:
        result = next_report(model, rows, args.source, cutoff, records)
    else:
        result = build(model, rows, args.source, records)
    result["inputSha256"] = hashlib.sha256(args.input.read_bytes()).hexdigest()
    content = json.dumps(result, allow_nan=False, ensure_ascii=False, separators=(",", ":")) + "\n"
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=args.output.parent, delete=False) as tmp:
        tmp.write(content)
    generated = Path(tmp.name)
    if args.output.resolve() == root / "server/prep-replay.json":
        # Docker runs the web server as node; this read-only case-study asset is public.
        generated.chmod(0o644)
    generated.replace(args.output)
    print(json.dumps(result["nextService"] if args.next_only else result["scorecard"], indent=2))


if __name__ == "__main__":
    main()
