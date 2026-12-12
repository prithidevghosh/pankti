"""Rolling-origin evaluation. Select and calibrate on disjoint earlier targets only."""

import argparse
import os
import json
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.stats import t as student
from engine import BASES, LEVELS, chronos, strategies, tier, holidays_for
from datasets import load


def origin_predictions(history, orders, actual, origin, country, modes):
    dates = pd.date_range(origin + pd.Timedelta(days=1), periods=7)
    n = history.count()
    # Score the same eligible item-days for every ladder step.
    history = history.loc[:, n >= 14]
    if history.empty:
        return pd.DataFrame()
    v = history.to_numpy(dtype=float).T
    base = strategies(v, history.index, dates)
    scale = np.nanmean(abs(np.diff(v, axis=1)), axis=1)
    columns = history.columns
    volume = pd.Series(np.nanmean(v, axis=1)).rank(pct=True)
    band = np.select(
        [volume <= 1 / 3, volume <= 2 / 3], ["low", "medium"], default="high"
    )
    future = actual.reindex(index=dates, columns=columns).to_numpy().T
    result = pd.DataFrame(
        {
            "origin": origin,
            "item": np.repeat(columns, 7),
            "date": np.tile(dates, len(v)),
            "h": np.tile(np.arange(1, 8), len(v)),
            "actual": future.ravel(),
            "scale": np.repeat(scale, 7),
            "tier": np.repeat(tier(v), 7),
            "volume": np.repeat(band, 7),
            "intermittent": np.repeat(
                (v == 0).sum(axis=1) / np.isfinite(v).sum(axis=1) > 0.5, 7
            ),
        }
    )
    for name, p in base.items():
        result[name] = p.ravel()
    for name in modes:
        q = chronos(
            v, history.index, dates, name, country, orders.reindex(history.index)
        )
        result[name] = q[:, :, 2].ravel()
        for i, level in enumerate(LEVELS):
            result[f"{name}_{level}"] = q[:, :, i].ravel()
    return result.dropna(subset=["actual"])


def dm(loss, h):
    # Daily paired squared-loss differences; Bartlett HAC for overlapping horizons.
    x = loss.to_numpy()
    if len(x) < max(8, 2 * h) or not x.std():
        return np.nan
    z = x - x.mean()
    variance = z @ z / len(z)
    for k in range(1, h):
        variance += 2 * (1 - k / h) * (z[k:] @ z[:-k]) / len(z)
    return (
        2 * student.sf(abs(x.mean()) / np.sqrt(variance / len(x)), len(x) - 1)
        if variance > 0
        else np.nan
    )


def metrics(g, method):
    err = g[method] - g.actual
    scaled = (err.abs() / g.scale.where(g.scale > 0)).groupby(g["item"]).mean()
    return dict(
        n=len(err),
        mae=err.abs().mean(),
        rmse=np.sqrt((err**2).mean()),
        bias=err.mean(),
        mase=scaled.mean(),
        undefined_items=scaled.isna().sum(),
    )


def run(
    panel, orders, outlet, country, directory, context, modes, *, start=None, end=None
):
    if context < 28 or "M1" not in modes:
        raise ValueError(
            "Evaluation needs at least 28 context days and M1 for the ordering decomposition"
        )
    if end is not None:
        panel = panel.loc[: pd.Timestamp(end)]
    open_days = panel.dropna(how="all").index
    if len(open_days) < 57:
        raise ValueError(
            "Backtesting needs context, validation, and 28 held-out service days"
        )
    start = pd.Timestamp(start) if start is not None else open_days[-28]
    end = open_days[-1]
    before = open_days[open_days < start]
    if len(before) < 29 or (open_days >= start).sum() < 28:
        raise ValueError(
            "Insufficient context or held-out open days for requested window"
        )
    valstart = max(before[-min(35, len(before))], open_days[27] + pd.Timedelta(days=1))
    outputs = []
    for origin in pd.date_range(
        valstart - pd.Timedelta(days=1), end - pd.Timedelta(days=1)
    ):
        hist = panel.loc[:origin].tail(context)
        outputs.append(origin_predictions(hist, orders, panel, origin, country, modes))
    rows = pd.concat(outputs, ignore_index=True)
    val = rows.loc[rows.date.between(valstart, start - pd.Timedelta(days=1))]
    test = rows.loc[
        (rows.origin >= start - pd.Timedelta(days=1)) & rows.date.between(start, end)
    ].copy()
    metrics_rows = []
    coverage = []
    sims = []
    choices = []
    segments = []
    for (h, group), g in test.groupby(["h", "intermittent"]):
        valid = val.loc[(val.h == h) & (val.intermittent == group)]
        if valid.empty:
            continue
        names = list(BASES) + modes

        from policy import select

        base, winner, offsets = select(valid, modes, h)
        choices.append(
            dict(
                h=h,
                intermittent=group,
                method=winner,
                baseline=base,
                offsets=json.dumps(offsets),
            )
        )
        for name in names + ["selected"]:
            col = winner if name == "selected" else name
            diff = (
                ((g[col] - g.actual) ** 2 - (g[base] - g.actual) ** 2)
                .groupby(g.date)
                .mean()
            )
            metrics_rows.append(
                dict(
                    h=h,
                    intermittent=group,
                    method=name,
                    reference=base,
                    p=dm(diff, h),
                    **metrics(g, col),
                )
            )
        nominal = 0.85

        def calibrated(method, level):
            column = f"{method}_{level}" if method in modes else method
            correction = (valid.actual - valid[column]).quantile(
                level, interpolation="higher"
            )
            return (g[column] + correction).clip(lower=0)

        for level in LEVELS:
            col = f"{winner}_{level}" if winner in modes else winner
            for phase, pred in [
                ("raw", g[col]),
                ("calibrated", calibrated(winner, level)),
            ]:
                residual = g.actual - pred
                coverage.append(
                    dict(
                        h=h,
                        intermittent=group,
                        q=level,
                        stage=phase,
                        n=len(g),
                        coverage=(residual <= 0).mean(),
                        pinball=np.maximum(
                            level * residual, (level - 1) * residual
                        ).mean(),
                    )
                )
        holiday = [d.date() in holidays_for(country, d.year) for d in g.date]
        for label, groups in [
            ("tier", g.tier),
            ("volume", g.volume),
            ("weekend", g.date.dt.weekday >= 5),
            ("holiday", holiday),
        ]:
            for key, part in g.groupby(groups):
                segments.append(
                    dict(
                        h=h,
                        intermittent=group,
                        segment=label,
                        value=key,
                        **metrics(part, winner),
                    )
                )
        if h == 1:
            for name, pred in [
                ("prior_month_mean", g.prior_month_mean),
                ("A baseline", g[base]),
                ("B buffered baseline", calibrated(base, nominal)),
                ("C Chronos", g.M1),
                ("D buffered Chronos", calibrated("M1", nominal)),
                ("selected", calibrated(winner, nominal)),
            ]:
                planned = np.ceil(pred)
                sims.append(
                    dict(
                        policy=name,
                        intermittent=group,
                        n=len(g),
                        actual=g.actual.sum(),
                        simulated_surplus_units=(planned - g.actual)
                        .clip(lower=0)
                        .sum(),
                        stockout_days=(planned < g.actual).sum(),
                        filled=np.minimum(planned, g.actual).sum(),
                        stockout_rate=(planned < g.actual).mean(),
                        fill_rate=np.minimum(planned, g.actual).sum()
                        / max(1, g.actual.sum()),
                    )
                )
    directory.mkdir(parents=True, exist_ok=True)
    for file, records in [
        ("scores", metrics_rows),
        ("coverage", coverage),
        ("simulation", sims),
        ("selection", choices),
        ("segments", segments),
    ]:
        pd.DataFrame(records).to_csv(directory / (file + ".csv"), index=False)
    meta = dict(
        outlet=outlet,
        device=os.getenv("PANKTI_FORECAST_DEVICE", "cpu"),
        context=context,
        first=str(panel.index.min().date()),
        last=str(end.date()),
        open_days=len(open_days),
        validation=str(valstart.date()),
        test=str(start.date()),
        items=len(panel.columns),
        zero_share=float(panel.eq(0).sum().sum() / panel.count().sum()),
        censored_days=None,
    )
    (directory / "data.json").write_text(json.dumps(meta, indent=2))
    print(outlet, context, len(test), flush=True)


def backtest(dataset, start=None, end=None, config=None):
    """Evaluate public adapters or a restaurant's own timestamped order lines."""
    config = config or {}
    root = Path(config.get("data", ".data/rebuild"))
    report = Path(config.get("out", "forecast/reports")) / dataset
    if "orders_csv" in config:
        from intake import prepare

        raw = pd.read_csv(config["orders_csv"])
        as_of = (
            end
            or pd.to_datetime(raw.order_ts, utc=True, format="mixed")
            .max()
            .tz_convert("Asia/Kolkata")
            .date()
        )
        panel, counts, _ = prepare(raw, dataset, as_of, cutoff=config.get("cutoff", 4))
        outlets = [(dataset, panel, counts)]
    else:
        outlets = load(root, dataset)
    for outlet, panel, counts in outlets:
        if config.get("outlet") and config["outlet"] != outlet:
            continue
        for context in config.get("contexts", [8192]):
            run(
                panel,
                counts,
                outlet,
                config.get(
                    "country", {"london": "GB", "indonesia": "ID"}.get(dataset, "IN")
                ),
                report / outlet / str(context),
                context,
                config.get("modes", ["M1", "M2", "M4", "M5"]),
                start=start,
                end=end,
            )
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument(
        "--dataset", choices=["delhi", "london", "indonesia", "balaji"], required=True
    )
    p.add_argument("--data", type=Path, default=Path(".data/rebuild"))
    p.add_argument("--out", type=Path, default=Path("forecast/reports/2026-12-12"))
    p.add_argument("--contexts", nargs="+", type=int, default=[8192])
    p.add_argument("--modes", nargs="+", default=["M1", "M2", "M4", "M5"])
    p.add_argument("--start")
    p.add_argument("--end")
    p.add_argument("--outlet")
    args = p.parse_args()
    backtest(args.dataset, args.start, args.end, vars(args))
