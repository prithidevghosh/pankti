"""Rolling outlet and dish forecasts, equal-budget prep and an uncapped 90% scenario."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from engine import chronos
from menu_demand import DAY, allocate, distribution, traffic_mean
from release_backtest import HERE, panels

OUT = HERE / "reports/2026-12-12-menu-demand"


def simple_plan(history):
    """The release benchmark's seven-observation average and as-of q85 residual buffer."""
    known = history.notna().cumsum()
    point = history.apply(lambda s: s.dropna().rolling(7, min_periods=7).mean().shift())
    residual = (history - point).where(known >= 8)
    rare = history.eq(0).cumsum().shift() > known.shift() / 2
    dates = history.dropna(how="all").index[-28:]
    offsets = {}
    for group in (True, False):
        values = residual.where(rare.eq(group)).loc[dates].to_numpy().ravel()
        values = values[np.isfinite(values)]
        offsets[group] = (
            np.quantile(values, 0.85, method="higher") if len(values) else 0.0
        )
    means = history.apply(lambda s: s.dropna().tail(7).mean())
    group = history.eq(0).sum() > history.count() / 2
    return np.ceil((means + group.map(offsets)).clip(lower=0)).where(
        history.count() >= 7
    )


def count_median(hist, means, fallback):
    """Regularized negative-binomial challenger for integer sales, conditioned on outlet volume."""
    from scipy.stats import nbinom

    sales = hist.reindex(columns=means.index)
    total = sales.sum(axis=1, min_count=1)
    exposure = sales.notna().mul(total, axis=0)
    rate = sales.sum() / exposure.sum().replace(0, np.nan)
    fitted = exposure.mul(rate, axis=1)
    numerator = ((sales - fitted) ** 2 - fitted).sum()
    denominator = (fitted**2).sum()
    mature = denominator > 0
    inflation = (numerator / denominator.where(mature)).clip(0, 20)
    shared = inflation.median() if mature.any() else 0.0
    observations = sales.count()
    dispersion = (inflation.fillna(shared) * observations + shared * 14) / (
        observations + 14
    )
    shape = 1 / dispersion.clip(lower=0.0001)
    median = pd.Series(
        nbinom.ppf(0.5, shape, shape / (shape + means)), index=means.index
    )
    integer = (sales.isna() | sales.mod(1).eq(0)).all()
    return median.where(integer & median.notna(), fallback)


def run(root, jalgaon, audit=False):
    OUT.mkdir(parents=True, exist_ok=True)
    records = []
    for ds, outlet, panel, *_ in panels(root, jalgaon):
        dates = panel.dropna(how="all").index
        windows = [("release", dates[-7:])]
        if len(dates) >= 77:
            windows.append(("earlier", dates[-42:-28]))
        if audit:
            windows = [("audit", dates[-84:-70])] if len(dates) >= 112 else []
        for label, holdout in windows:
            start = max(panel.index.min(), holdout[0] - 56 * DAY)
            for date in holdout:
                hist = panel.loc[start : date - DAY]
                base = simple_plan(hist)
                means, blocks = distribution(hist, date)
                counts = hist[means.index].sum(axis=1, min_count=1)
                path = pd.date_range(date, periods=7)
                vol = (
                    chronos(counts.to_numpy()[None], hist.index, path)[0, 0, 2]
                    if counts.count() >= 14
                    else means.sum()
                )
                traffic = traffic_mean(means, vol)
                conditional, conditional_blocks = distribution(hist, date, vol)
                traffic_expected = traffic_mean(conditional, vol)
                average_traffic = counts.dropna().tail(28).mean()
                volume_ratio = (
                    np.clip(vol / average_traffic, 0.5, 2.0)
                    if average_traffic > 0
                    else 1.0
                )
                traffic_budget = int(np.round(base.sum() * volume_ratio))
                last = hist[means.index].apply(lambda s: s.dropna().tail(7).mean())
                actual = panel.loc[date].reindex(means.index)
                typical = allocate(
                    conditional,
                    [b for b in conditional_blocks if b[0] > 0.5],
                    budget=sum(b[2] for b in conditional_blocks),
                )
                count_point = count_median(hist, traffic_expected, typical)
                for method, point, prep in [
                    ("seven-day", last, base.reindex(means.index)),
                    (
                        "weighted history",
                        means,
                        allocate(means, blocks, budget=base.sum()),
                    ),
                    (
                        "Chronos outlet and dish shares",
                        traffic,
                        allocate(means, blocks, budget=base.sum()),
                    ),
                    (
                        "Chronos traffic-matched, equal budget",
                        traffic_expected,
                        allocate(conditional, conditional_blocks, budget=base.sum()),
                    ),
                    (
                        "negative-binomial median",
                        count_point,
                        allocate(conditional, conditional_blocks, budget=base.sum()),
                    ),
                    (
                        "Chronos traffic-matched, median",
                        typical,
                        allocate(conditional, conditional_blocks, budget=base.sum()),
                    ),
                    (
                        "traffic-scaled budget",
                        traffic_expected,
                        allocate(
                            conditional, conditional_blocks, budget=traffic_budget
                        ),
                    ),
                    (
                        "Chronos traffic-matched, 90% modeled fill",
                        traffic_expected,
                        allocate(conditional, conditional_blocks, fill_goal=0.90),
                    ),
                    (
                        "90% modeled fill",
                        means,
                        allocate(means, blocks, fill_goal=0.90),
                    ),
                ]:
                    mask = actual.notna() & point.notna() & prep.notna()
                    y, p, q = actual[mask], point[mask], prep[mask]
                    freq = hist[y.index].gt(0).sum() / hist[y.index].count()
                    error = (p - y).abs()
                    records.append(
                        {
                            "dataset": ds,
                            "outlet": outlet,
                            "date": str(date.date()),
                            "window": label,
                            "method": method,
                            "n": len(y),
                            "actual": y.sum(),
                            "menu_actual": panel.loc[date].sum(),
                            "predicted": p.sum(),
                            "absolute": error.sum(),
                            "outlet_absolute": abs(p.sum() - panel.loc[date].sum()),
                            "rare_sale_n": (freq.lt(0.5) & y.gt(0)).sum(),
                            "rare_sale_error": error[freq.lt(0.5) & y.gt(0)].sum(),
                            "frequent_n": freq.ge(0.8).sum(),
                            "frequent_error": error[freq.ge(0.8)].sum(),
                            "filled": np.minimum(q, y).sum(),
                            "surplus": (q - y).clip(lower=0).sum(),
                        }
                    )
        print(ds, outlet, flush=True)
    pd.DataFrame(records).to_csv(
        OUT / ("audit-days.csv" if audit else "service-days.csv"), index=False
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=HERE / "daily.csv")
    parser.add_argument(
        "--audit",
        action="store_true",
        help="Score the separate preselected older window",
    )
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.audit)
