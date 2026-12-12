"""Paired rare-demand replay, with online prep thresholds trained on completed dates."""

from pathlib import Path
import numpy as np
import pandas as pd
from count_policy import attach_counts, fit_group, apply_group, fit_prep, issue_prep
from revision_backtest import (
    DATASETS,
    REPORT as PREVIOUS,
    ORIGINAL,
    outlets,
    cache_path,
    extract,
)
from rare_demand import (
    DAY,
    features,
    fit_rare,
    rare_quantiles,
    operating_rank,
    historical_day,
    daily_evidence,
    all_probabilities,
    quantities,
)

OUT = Path("forecast/reports/2026-12-12-rare")


def compare(dataset, name, panel, result):
    context = 90 if dataset in {"indonesia", "london"} else None
    cached = pd.read_pickle(cache_path(dataset, name))
    scored = []
    for origin, rows in cached.groupby("origin"):
        hist = panel.loc[:origin]
        if context:
            hist = hist.tail(context)
        frame = attach_counts(rows, hist, origin)
        f = features(hist, origin, range(1, 8)).drop(columns=["intermittent"])
        scored.append(frame.merge(f, on=["item", "h", "date"], validate="one_to_one"))
    data = pd.concat(scored, ignore_index=True)
    assert len(data) == len(cached)
    val, test = data[data.phase == "validation"], data[data.phase == "test"].copy()
    assert val.date.max() <= test.origin.min() and val.date.max() < test.date.min()
    specs = {}
    v1 = val[val.h == 1]
    incumbent = fit_prep(v1)
    for (h, rare), g in test.groupby(["h", "intermittent"]):
        v = val[(val.h == h) & (val.intermittent == rare)]
        oldspec = fit_group(v)
        _, oldquant = apply_group(g, oldspec, g.point)
        y = g.actual.to_numpy()
        new = oldquant[:, 4]
        if rare:
            spec = fit_rare(v)
            specs[h] = spec
            probability, pred = rare_quantiles(g, spec)
            new = pred[:, 4]
            occurs = (y > 0).astype(float)
            for stage, p in [
                ("uncalibrated", g.p_raw.to_numpy()),
                ("calibrated", probability),
            ]:
                for bucket in np.unique((p * 10).astype(int)):
                    mask = (p * 10).astype(int) == bucket
                    result["occurrence"].append(
                        dict(
                            dataset=dataset,
                            outlet=name,
                            h=h,
                            stage=stage,
                            bin=int(bucket),
                            n=mask.sum(),
                            predicted=p[mask].sum(),
                            sold=occurs[mask].sum(),
                            brier_sum=((p[mask] - occurs[mask]) ** 2).sum(),
                        )
                    )
        for label, q in [("previous", oldquant[:, 4]), ("new", new)]:
            residual = y - q
            lower = (residual < 0).mean()
            upper = (residual <= 0).mean()
            result["calibration"].append(
                dict(
                    dataset=dataset,
                    outlet=name,
                    h=h,
                    rare=rare,
                    policy=label,
                    n=len(y),
                    zero=(y == 0).mean(),
                    strict=lower,
                    inclusive=upper,
                    pinball=np.maximum(0.85 * residual, -0.15 * residual).mean(),
                    guide_pass=abs(upper - 0.85) <= 0.05000001,
                    discrete_bracket=lower <= 0.85 <= upper,
                )
            )
    # Reconstruct the original simple buffered comparator on exactly the same targets.
    context_path = str(context or 8192)
    folder = ORIGINAL / dataset / name / context_path
    if dataset in {"delhi-earlier", "balaji", "delhi-december"}:
        folder = (
            (OUT if dataset == "delhi-december" else PREVIOUS)
            / "original"
            / dataset
            / name
        )
    choices = (
        pd.read_csv(folder / "selection.csv").query("h==1").set_index("intermittent")
    )
    simple = {}
    for rare, v in v1.groupby("intermittent"):
        baseline = choices.loc[rare, "baseline"]
        simple[rare] = (
            baseline,
            (v.actual - v[baseline]).quantile(0.85, interpolation="higher"),
        )
    evidence = {}
    h1 = specs.get(1)
    for date, g in test[test.h == 1].groupby("date"):
        origin = date - DAY
        # Evaluate past issued features with the frozen validation model. No test-day outcome enters its own plan.
        recent = panel.loc[:origin].dropna(how="all").index[-28:]
        for past in recent:
            if past not in evidence:
                rows = historical_day(panel, past, context)
                evidence[past] = daily_evidence(rows, h1) if len(rows) else None
        days = [evidence[d] for d in recent if evidence[d] is not None]
        ordinary = np.zeros(len(g))
        for rare, (b, offset) in simple.items():
            mask = g.intermittent.eq(rare)
            ordinary[mask] = np.ceil(np.maximum(0, g.loc[mask, b] + offset))
        prior = issue_prep(g, incumbent)
        plans = {"simple": ordinary, "previous": prior}
        for label, guard in [("target", False), ("weekly guard", True)]:
            rank = operating_rank(days, guard)
            plans[label] = (
                prior
                if rank is None
                else np.ceil(quantities(g, all_probabilities(g, h1), [rank])[:, 0])
            )
        actual = g.actual.to_numpy()
        for label, plan in plans.items():
            for flag in [True, False]:
                mask = g.intermittent.to_numpy() == flag
                y, q = actual[mask], plan[mask]
                result["prep"].append(
                    dict(
                        dataset=dataset,
                        outlet=name,
                        date=date,
                        policy=label,
                        rare=flag,
                        n=len(y),
                        demand=y.sum(),
                        filled=np.minimum(y, q).sum(),
                        surplus=np.maximum(q - y, 0).sum(),
                        shortages=(q < y).sum(),
                    )
                )
    print("Finished", dataset, name, flush=True)


def run(datasets):
    OUT.mkdir(exist_ok=True)
    for ds in datasets:
        extract(ds, OUT if ds == "delhi-december" else PREVIOUS)
        result = {key: [] for key in ("calibration", "prep", "occurrence")}
        for name, panel, _ in outlets(ds):
            compare(ds, name, panel, result)
        for key, rows in result.items():
            pd.DataFrame(rows).to_csv(OUT / (ds + "-" + key + ".csv"), index=False)


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser()
    p.add_argument("datasets", nargs="*", default=[*DATASETS, "delhi-december"])
    args = p.parse_args()
    run(args.datasets)
