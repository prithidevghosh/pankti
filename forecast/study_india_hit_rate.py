"""Test forecasts aimed directly at 85–105% of next-service portions."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from study_india_errors import HERE, sources


def on_target(forecasts, actual):
    # Include interval endpoints formed from fractional POS quantities.
    scaled = 100 * forecasts
    return (scaled >= 85 * actual - 1e-9) & (scaled <= 105 * actual + 1e-9)


def best_candidate(values, scores, anchor):
    tied = values[np.isclose(scores, scores.max(), rtol=0, atol=1e-10)]
    return tied[np.argmin(np.abs(tied - anchor))]


def recent_target(history, date, anchor):
    # The hit metric is defined on positive service days.
    sales = history[history > 0]
    if sales.empty:
        return anchor
    y = sales.to_numpy()
    edges = np.unique(np.r_[0.85 * y, 1.05 * y])
    candidates = np.unique(np.r_[edges, (edges[:-1] + edges[1:]) / 2, anchor])
    ages = (date - sales.index).days
    weights = np.exp2(-ages / 28) * (1 + (sales.index.day_of_week == date.day_of_week))
    hits = on_target(candidates[:, None], y)
    return best_candidate(candidates, hits @ weights, anchor)


def calibrated_target(earlier, anchor):
    # Only earlier walk-forward predictions, never fitted or target-day sales.
    earlier = earlier[earlier.actual_total > 0].tail(28)
    if len(earlier) < 7:
        return anchor
    scales = np.arange(60, 151, 5) / 100
    predictions = scales[:, None] * earlier.predicted_total.to_numpy()
    return anchor * best_candidate(
        scales, on_target(predictions, earlier.actual_total.to_numpy()).sum(axis=1), 1
    )


def run(root, jalgaon, reference):
    production = pd.read_csv(reference, parse_dates=["date"]).query(
        "method == 'production'"
    )
    records = []
    for dataset, outlet, panel, bills in sources(root, jalgaon):
        daily = panel.sum(axis=1, min_count=1)
        saved = (
            production[(production.dataset == dataset) & (production.outlet == outlet)]
            .set_index("date")
            .sort_index()
        )
        for date, row in saved.iterrows():
            start = date - pd.Timedelta(days=56)
            history = daily[(daily.index < date) & (daily.index >= start)].dropna()
            earlier = saved[(saved.index < date) & (saved.index >= start)]
            anchor = row.predicted_total
            predictions = {
                "production": anchor,
                "recent sales target": recent_target(history, date, anchor),
                "calibrated production": calibrated_target(earlier, anchor),
            }
            if bills is not None:
                matched = pd.concat(
                    [
                        history.rename("sold"),
                        bills.reindex(history.index).rename("bills"),
                    ],
                    axis=1,
                ).dropna()
                matched = matched[matched.bills > 0].tail(28)
                size = (matched.sold / matched.bills).median()
                # Hindsight diagnostic only. The actual target-day bill count is unavailable at prep time.
                predictions["actual bills diagnostic"] = bills.loc[date] * size
            actual = daily.loc[date]
            if (
                not np.isclose(actual, row.actual_total)
                or not np.isfinite(list(predictions.values())).all()
            ):
                raise ValueError(f"Source mismatch for {outlet} at {date}")
            for method, forecast in predictions.items():
                records.append(
                    {
                        "dataset": dataset,
                        "outlet": outlet,
                        "date": date,
                        "method": method,
                        "actual": actual,
                        "forecast": forecast,
                        "absolute_error": abs(forecast - actual),
                        "hit": bool(on_target(forecast, actual))
                        if actual > 0
                        else None,
                    }
                )
    frame = pd.DataFrame(records)
    return (
        frame.groupby(["dataset", "method"], as_index=False)
        .agg(
            service_days=("actual", "size"),
            positive_days=("hit", "count"),
            hits=("hit", lambda values: int(values.eq(True).sum())),
            mae=("absolute_error", "mean"),
        )
        .assign(hit_rate_pct=lambda table: 100 * table.hits / table.positive_days)
    )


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
    result = run(args.root, args.jalgaon, args.reference)
    result.to_csv(args.output, index=False, float_format="%.6f")
    print(result.round(2).to_string(index=False))
