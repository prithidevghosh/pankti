"""Replay the original production quantities and redistribute the prospective batch budget."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from menu_demand import kitchen_forecast
from release_backtest import DAY, HERE, configuration, panels
from service import forecast, recommend_portions
from study_menu_demand import OUT


def run(root, jalgaon, only, resume=False):
    folder = OUT / "production"
    folder.mkdir(parents=True, exist_ok=True)
    for dataset, outlet, panel, orders, country, state in panels(root, jalgaon):
        file = folder / (outlet + ".csv")
        if (only and dataset not in only) or (resume and file.exists()):
            continue
        dates = panel.dropna(how="all").index[-7:]
        start = max(panel.index.min(), dates[0] - 56 * DAY)
        cfg = configuration(country, state, start, dates[-1])
        policy = None
        records = []
        for date in dates:
            origin = date - DAY
            hist = panel.loc[start:origin].dropna(axis=1, how="all")
            raw = forecast(
                outlet,
                origin,
                7,
                panel=hist,
                country=cfg,
                frozen=policy,
                orders=None if orders is None else orders.loc[hist.index[0] : origin],
            )
            policy = raw.attrs["policy"]
            issued = recommend_portions(
                outlet, origin, predictions=raw.query("horizon==1")
            )
            updated = kitchen_forecast(issued, hist, origin, {})
            actual = panel.loc[date]
            counts = hist.count()
            frequency = hist.gt(0).sum() / counts
            for name, frame in [("released", issued), ("updated", updated)]:
                frame = frame.set_index("item_id")
                prep = frame.recommended_portions
                point = (
                    frame.point_estimate
                    if name == "released"
                    else frame.typical_portions
                )
                mean = point if name == "released" else frame.expected_portions
                scored = pd.concat(
                    [
                        prep.rename("prep"),
                        actual.rename("actual"),
                        point.rename("point"),
                    ],
                    axis=1,
                ).dropna()
                y, q = scored.actual, scored.prep
                error = (scored.point - y).abs()
                rare_sale = frequency.reindex(y.index).lt(0.5) & y.gt(0)
                frequent = frequency.reindex(y.index).ge(0.8)
                records.append(
                    {
                        "dataset": dataset,
                        "outlet": outlet,
                        "date": str(date.date()),
                        "policy": name,
                        "n": len(y),
                        "demand": actual.sum(),
                        "actual": y.sum(),
                        "point": scored.point.sum(),
                        "expected": mean.sum(),
                        "absolute": error.sum(),
                        "volume_error": abs(mean.sum() - actual.sum()),
                        "rare_sale_n": rare_sale.sum(),
                        "rare_sale_error": error[rare_sale].sum(),
                        "frequent_n": frequent.sum(),
                        "frequent_error": error[frequent].sum(),
                        "prepared": prep.sum(),
                        "filled": np.minimum(q, y).sum(),
                        "surplus": (q - y).clip(lower=0).sum(),
                    }
                )
        pd.DataFrame(records).to_csv(file, index=False)
        print(dataset, outlet, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=HERE / "daily.csv")
    parser.add_argument("--only", nargs="+")
    parser.add_argument(
        "--resume", action="store_true", help="Reuse completed outlet files"
    )
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.only, args.resume)
