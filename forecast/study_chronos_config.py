"""Compare native Chronos-2 modes and context lengths on the release's identical dish-days."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from engine import LEVELS, forecast
from release_backtest import DAY, HERE, panels
from study_menu_demand import OUT


def run(root, jalgaon):
    data = []
    columns = [f"q{int(q * 100)}" for q in LEVELS]
    for dataset, outlet, panel, *_ in panels(root, jalgaon):
        dates = panel.dropna(how="all").index[-7:]
        for date in dates:
            short = panel.loc[dates[0] - 56 * DAY : date - DAY]
            ids = short.columns[short.count() >= 7]
            y = panel.loc[date, ids].dropna()
            long = panel.loc[date - 365 * DAY : date - DAY]
            for label, method, hist in [
                ("independent, release window", "M1", short),
                ("independent, up to one year", "M1", long),
                ("joint, release window", "M4", short),
            ]:
                pred = (
                    forecast(hist, date - DAY, 7, method=method)
                    .query("horizon == 1")
                    .set_index("item_id")
                    .loc[y.index]
                )
                assert pred.q50.notna().all()
                quant = pred[columns].to_numpy()
                mean = np.trapezoid(
                    np.column_stack((quant[:, 0], quant, quant[:, -1])),
                    x=np.r_[0, LEVELS, 1],
                    axis=1,
                )
                for point_name, point in [
                    ("median", pred.q50),
                    ("quantile average", mean),
                ]:
                    data.append(
                        {
                            "dataset": dataset,
                            "outlet": outlet,
                            "date": str(date.date()),
                            "mode": label,
                            "point": point_name,
                            "n": len(y),
                            "actual": y.sum(),
                            "predicted": point.sum(),
                            "absolute": abs(point - y).sum(),
                            "outlet_absolute": abs(point.sum() - panel.loc[date].sum()),
                        }
                    )
        print(dataset, outlet, flush=True)
        OUT.mkdir(parents=True, exist_ok=True)
        pd.DataFrame(data).to_csv(OUT / "chronos-config.csv", index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=HERE / "daily.csv")
    args = parser.parse_args()
    run(args.root, args.jalgaon)
