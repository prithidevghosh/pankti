"""Compare the release with a seven-observation average plus a learned safety buffer."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from release_backtest import DAY, HERE, OUTPUT, panels


def measurements(history, actual):
    known = history.count()
    point = history.apply(lambda col: col.dropna().tail(7).mean())
    rare = (history == 0).sum() > known / 2
    frame = pd.DataFrame({"point": point, "actual": actual, "rare": rare})
    return frame.loc[known.reindex(frame.index).ge(7)].dropna().copy()


def compare(panel):
    dates = panel.dropna(how="all").index
    test = dates[-7:]
    start = max(panel.index.min(), test[0] - 56 * DAY)
    recent = dates[(dates >= start) & (dates <= test[-1])]
    by_date = {
        date: measurements(panel.loc[start : date - DAY], panel.loc[date])
        for date in recent
    }
    for date in test:
        prior = recent[recent < date][-28:]
        past = pd.concat([by_date[d] for d in prior])
        buffer = (past.actual - past.point).groupby(past.rare).quantile(
            0.85, interpolation="higher"
        )
        today = by_date[date]
        prep = np.ceil((today.point + today.rare.map(buffer).fillna(0)).clip(lower=0))
        yield {
            "date": str(date.date()),
            "scored": len(today),
            "filled": np.minimum(prep, today.actual).sum(),
            "surplus": (prep - today.actual).clip(lower=0).sum(),
            "demand": panel.loc[date].sum(),
        }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=HERE / "daily.csv")
    args = parser.parse_args()
    results = []
    for dataset, outlet, panel, *_ in panels(args.root, args.jalgaon):
        results.extend(dict(dataset=dataset, outlet=outlet, **row) for row in compare(panel))
    folder = OUTPUT / "simple"
    folder.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(results).to_csv(folder / "prep.csv", index=False)
