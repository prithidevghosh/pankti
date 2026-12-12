"""Extend the rare-demand comparison to previous POS benchmarks and native weekly counts."""

import argparse
import hashlib
import json
import sys
import zipfile
from io import BytesIO
from pathlib import Path
import numpy as np
import pandas as pd
from engine import BASES, strategies, data_panel
from replay import read_sales
from service import forecast, recommend_portions
from rare_backtest import OUT
from rare_demand import (
    DAY,
    features,
    fit_rare,
    rare_quantiles,
    daily_evidence,
    operating_rank,
    quantities,
    all_probabilities,
)
from revision_backtest import ROOT


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def score(rows, qty, source, outlet, period, label):
    y = rows.actual.to_numpy()
    return dict(
        dataset=source,
        outlet=outlet,
        period=str(period),
        policy=label,
        n=len(y),
        demand=y.sum(),
        filled=np.minimum(y, qty).sum(),
        surplus=np.maximum(qty - y, 0).sum(),
        shortages=(qty < y).sum(),
    )


def signals(panel, date, step):
    origin = date - step * DAY
    history = panel.loc[:origin].dropna(axis=1, how="all")
    f = features(history, origin, [step])
    f = f.loc[f.age >= 14].copy()
    if f.empty:
        return f
    subset = history.loc[:, f.item].tail(112)
    # Some bistro dishes have left the menu or no recent week has a reported Genpact observation.
    # Keep unknowns unknown; exclude series with no observed value in the lookback.
    f = f.loc[f.item.isin(subset.columns[subset.count() > 0])].copy()
    if f.empty:
        return f
    subset = subset.loc[:, f.item]
    values = subset.to_numpy(dtype=float).T
    if step == 1:
        simple = strategies(values, subset.index, pd.DatetimeIndex([date]))
        for key in BASES:
            f[key] = simple[key][:, 0]
    else:
        # The simple weekly comparator uses only reported weeks, with no daily seasonality.
        f["rolling_mean_7"] = subset.tail(7).mean().fillna(subset.mean()).to_numpy()
    f["scale"] = np.nanmean(np.abs(np.diff(values, axis=1)), axis=1)
    f["actual"] = f.item.map(panel.loc[date])
    return f.dropna(subset=["actual"])


def compare_panel(source, outlet, panel, step=1):
    observed = panel.dropna(how="all").index
    test = observed[-28:]
    valid = observed[:-28][-35:]
    dates = valid.append(test)
    by_date = {d: signals(panel, d, step) for d in dates}
    val = pd.concat([by_date[d] for d in valid], ignore_index=True)
    rare = val[val.intermittent]
    spec = fit_rare(rare) if len(rare) else None
    controls = {}
    for flag, g in val.groupby("intermittent"):
        candidates = BASES if step == 1 else ["rolling_mean_7"]
        losses = {
            k: ((g.actual - g[k]).abs() / g.scale.where(g.scale > 0))
            .groupby(g.item)
            .mean()
            .mean()
            for k in candidates
        }
        key = min(losses, key=lambda k: losses[k] if np.isfinite(losses[k]) else np.inf)
        controls[flag] = (
            key,
            (g.actual - g[key]).quantile(0.85, interpolation="higher"),
        )
    stats = {d: daily_evidence(by_date[d], spec) for d in valid if len(by_date[d])}
    results = []
    calibration = []
    for date in test:
        g = by_date[date]
        if g.empty:
            continue
        ref = np.empty(len(g))
        for flag in np.unique(g.intermittent):
            # With no earlier examples for a subgroup, use the available validation group.
            k, offset = controls.get(flag, next(iter(controls.values())))
            idx = g.intermittent.to_numpy() == flag
            ref[idx] = np.ceil(np.maximum(0, g[k].to_numpy()[idx] + offset))
        prior = list(stats.values())[-28:]
        ranks = {
            k: operating_rank(prior, guard)
            for k, guard in [("target", False), ("weekly guard", True)]
        }
        scores = {
            "simple": ref,
            **{
                k: np.ceil(quantities(g, all_probabilities(g, spec), [rank])[:, 0])
                if rank is not None
                else ref
                for k, rank in ranks.items()
            },
        }
        for label, pred in scores.items():
            results.append(
                score(
                    g,
                    pred,
                    source,
                    outlet,
                    date if step == 1 else int((date - panel.index[0]).days // 7) + 1,
                    label,
                )
            )
        subset = g[g.intermittent]
        if spec and len(subset):
            prob, q = rare_quantiles(subset, spec)
            actual = subset.actual.to_numpy()
            calibration.append(
                dict(
                    dataset=source,
                    outlet=outlet,
                    date=date,
                    n=len(subset),
                    sold=(actual > 0).sum(),
                    raw_expected=subset.p_raw.sum(),
                    expected=prob.sum(),
                    covered=(actual <= q[:, 4]).sum(),
                    strict=(actual < q[:, 4]).sum(),
                    raw_brier=np.square(subset.p_raw - (actual > 0)).sum(),
                    brier=np.square(prob - (actual > 0)).sum(),
                    pinball=np.maximum(
                        0.85 * (actual - q[:, 4]), -0.15 * (actual - q[:, 4])
                    ).sum(),
                )
            )
        stats[date] = daily_evidence(g, spec)
    return results, calibration


def jalgaon():
    panel = data_panel(read_sales(Path("forecast/daily.csv")))
    dates = panel.dropna(how="all").index[-7:]
    rows = []
    for date in dates:
        origin = date - DAY
        raw = forecast(
            "Jalgaon", origin, 1, panel=panel.loc[:origin], rare_prep="target"
        )
        issued = recommend_portions("Jalgaon", origin, predictions=raw)
        issued = issued.assign(actual=issued.item_id.map(panel.loc[date])).dropna(
            subset=["actual", "recommended_portions"]
        )
        assert not raw.calibrated.any()
        rows.append(
            score(
                issued,
                issued.recommended_portions.to_numpy(),
                "jalgaon",
                "Jalgaon",
                date,
                "cold start",
            )
        )
    return rows


def check_dhaka():
    with zipfile.ZipFile(ROOT / "dhaka.zip") as archive:
        workbook = archive.read("dataset.xlsx")
    table = pd.read_excel(BytesIO(workbook))
    products = table.filter(regex=r"^Product-[A-E]$").dropna(how="all")
    dated = [str(c) for c in table if "date" in str(c).lower()]
    if products.shape[1] != 5 or dated:
        raise ValueError(
            "Dhaka workbook schema changed. Recheck its business date and units before scoring."
        )
    evidence = dict(
        source="Dhaka Sugar & Spice",
        sha256=hashlib.sha256(workbook).hexdigest(),
        product_columns=products.columns.tolist(),
        populated_product_rows=len(products),
        date_columns=dated,
        portion_units_verified=False,
        status="No scoreable dated dish quantities",
    )
    (OUT / "dhaka-schema.json").write_text(json.dumps(evidence, indent=2) + "\n")
    return len(products)


def run(kolkata, bistro, weekly_only=False):
    OUT.mkdir(exist_ok=True, parents=True)
    if not weekly_only:
        sys.path.insert(
            0, str(Path(__file__).resolve().parent / "benchmarks" / "kolkata")
        )
        from evaluate import load_sales
        from bistro import food_history

        rows = jalgaon()
        cal = []
        inputs = [
            dict(
                source="jalgaon",
                file="daily.csv",
                sha256=digest(Path("forecast/daily.csv")),
            ),
            dict(source="kolkata", file=kolkata.name, sha256=digest(kolkata)),
        ]
        for source, shop, adapter, path in [
            ("kolkata", "Royale Place", load_sales, kolkata),
            ("bistro", "Anonymized bistro", food_history, bistro),
        ]:
            panel = adapter(path)[0]
            r, c = compare_panel(source, shop, panel)
            rows.extend(r)
            cal.extend(c)
            pd.DataFrame(rows).to_csv(OUT / "earlier-pos-prep.csv", index=False)
            pd.DataFrame(cal).to_csv(OUT / "earlier-pos-calibration.csv", index=False)
            print(source, panel.shape, flush=True)
        inputs.extend(
            dict(source="bistro", file=f.name, sha256=digest(f))
            for f in sorted(bistro.glob("*.xlsx"))
        )
        pd.DataFrame(inputs).to_csv(OUT / "earlier-input-hashes.csv", index=False)
    with zipfile.ZipFile(ROOT / "genpact.zip") as archive:
        df = pd.read_csv(
            archive.open("train.csv"),
            usecols=["week", "center_id", "meal_id", "num_orders"],
        )
    results = []
    for centre, g in df.groupby("center_id"):
        panel = g.pivot(index="week", columns="meal_id", values="num_orders").reindex(
            range(1, 146)
        )
        # A synthetic index encodes the published week numbers. No dates are inferred from it.
        panel.index = pd.date_range("2000-01-03", periods=len(panel), freq="7D")
        r, _ = compare_panel("genpact", centre, panel, step=7)
        results.extend(r)
    pd.DataFrame(results).to_csv(OUT / "genpact-weekly-prep.csv", index=False)
    populated_rows = check_dhaka()
    print(
        "Weekly centres:",
        df.center_id.nunique(),
        "; Dhaka populated product rows:",
        populated_rows,
        flush=True,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--kolkata", type=Path, required=True)
    p.add_argument("--bistro", type=Path, required=True)
    p.add_argument("--weekly-only", action="store_true")
    opts = p.parse_args()
    run(opts.kolkata, opts.bistro, opts.weekly_only)
