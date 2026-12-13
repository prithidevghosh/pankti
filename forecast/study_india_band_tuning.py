"""Tune the next-service total for the 85–105% band on earlier weeks, then score the final week.

Every forecast uses completed services before the target date plus the production
forecast issued for that date. Settings are chosen on dates before each outlet's
final seven services. The final seven are scored once with the chosen settings.
"""

import argparse
import itertools
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import binomtest
from study_india_errors import HERE, sources
from study_india_hit_rate import best_candidate, on_target

HALF_LIVES = (14, 28, 56)
WEEKDAY_BOOSTS = (0, 1, 3)
ANCHOR_WEIGHTS = (0, 0.25, 0.5, 1)
WINDOWS = (28, 56)


def band_target(sales, date, anchor, half_life, weekday_boost, anchor_weight):
    """Total most often inside the band on weighted recent services and the issued forecast."""
    if sales.empty:
        return anchor
    y = sales.to_numpy()
    edges = np.unique(np.r_[0.85 * y, 1.05 * y, 0.85 * anchor, 1.05 * anchor])
    candidates = np.unique(np.r_[edges, (edges[:-1] + edges[1:]) / 2, anchor])
    ages = (date - sales.index).days.to_numpy()
    weights = np.exp2(-ages / half_life) * (
        1 + weekday_boost * (sales.index.day_of_week == date.day_of_week)
    )
    # The issued forecast counts as one more observation worth anchor_weight of all history.
    targets = np.r_[y, anchor]
    weights = np.r_[weights / weights.sum(), anchor_weight]
    return best_candidate(candidates, on_target(candidates[:, None], targets) @ weights, anchor)


def replay(root, jalgaon, reference):
    production = pd.read_csv(reference, parse_dates=["date"]).query(
        "method == 'production' and actual_total > 0"
    )
    grid = list(itertools.product(HALF_LIVES, WEEKDAY_BOOSTS, ANCHOR_WEIGHTS, WINDOWS))
    rows = []
    for dataset, outlet, panel, _ in sources(root, jalgaon):
        daily = panel.sum(axis=1, min_count=1)
        saved = production[production.outlet == outlet]
        for row in saved.itertuples():
            if not np.isclose(daily.loc[row.date], row.actual_total):
                raise ValueError(f"Source mismatch for {outlet} at {row.date}")
            record = {
                "dataset": dataset,
                "outlet": outlet,
                "date": row.date,
                "split": "final week" if row.window == "release week" else "earlier",
                "actual": row.actual_total,
                "production": row.predicted_total,
            }
            for setting in grid:
                half_life, boost, anchor_weight, window = setting
                history = daily[
                    (daily.index < row.date)
                    & (daily.index >= row.date - pd.Timedelta(days=window))
                ].dropna()
                record[setting] = band_target(
                    history[history > 0],
                    row.date,
                    row.predicted_total,
                    half_life,
                    boost,
                    anchor_weight,
                )
            rows.append(record)
    return pd.DataFrame(rows), grid


def select(frame, grid):
    """Highest pooled hit rate on earlier dates. Ties go to the lower percentage error."""
    earlier = frame[frame.split == "earlier"]
    actual = earlier.actual.to_numpy()

    def key(setting):
        forecast = earlier[setting].to_numpy()
        return (
            -on_target(forecast, actual).mean(),
            np.mean(np.abs(forecast - actual) / actual),
        )

    return min(grid, key=key)


def summarize(frame, chosen):
    rows = []
    for (split, dataset), g in frame.groupby(["split", "dataset"]):
        actual = g.actual.to_numpy()
        before = on_target(g.production.to_numpy(), actual)
        after = on_target(g[chosen].to_numpy(), actual)
        gained, lost = int((~before & after).sum()), int((before & ~after).sum())
        rows.append(
            {
                "split": split,
                "dataset": dataset,
                "positive_days": len(g),
                "production_hits": int(before.sum()),
                "tuned_hits": int(after.sum()),
                "production_hit_rate_pct": 100 * before.mean(),
                "tuned_hit_rate_pct": 100 * after.mean(),
                "gained": gained,
                "lost": lost,
                # Exact paired test on the days where only one of the two forecasts hit.
                "paired_p": binomtest(gained, gained + lost).pvalue if gained + lost else 1.0,
                "production_mape": 100 * np.mean(np.abs(g.production - g.actual) / g.actual),
                "tuned_mape": 100 * np.mean(np.abs(g[chosen] - g.actual) / g.actual),
                "production_median_ratio": np.median(g.production / g.actual),
                "tuned_median_ratio": np.median(g[chosen] / g.actual),
            }
        )
    return pd.DataFrame(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--jalgaon", type=Path, required=True)
    parser.add_argument(
        "--reference",
        type=Path,
        default=HERE / "reports/2026-12-12-india-errors/days.csv",
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    frame, grid = replay(args.root, args.jalgaon, args.reference)
    chosen = select(frame, grid)
    scores = summarize(frame, chosen)
    args.output.mkdir(exist_ok=True, parents=True)
    scores.to_csv(args.output / "scores.csv", index=False, float_format="%.6f")
    days = frame[["dataset", "outlet", "date", "split", "actual", "production"]].assign(
        tuned=frame[chosen]
    )
    days.to_csv(args.output / "days.csv", index=False, float_format="%.6f")
    print(dict(zip(["half_life", "weekday_boost", "anchor_weight", "window_days"], chosen)))
    print(scores.round(3).to_string(index=False))
