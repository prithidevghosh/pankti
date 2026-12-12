"""Compare the same Kolkata service with and without holiday inputs at forecast time."""

from pathlib import Path
import sys
from unittest.mock import patch
import numpy as np
import pandas as pd
import engine
from release_backtest import configuration, HERE, OUTPUT, DAY
from service import forecast, recommend_portions


def run(workbook):
    sys.path.insert(0, str(HERE / "benchmarks/kolkata"))
    from evaluate import load_sales

    panel, _ = load_sales(workbook)
    date = pd.Timestamp("2025-03-14")
    history = panel.loc[date - 56 * DAY : date - DAY]
    cfg = configuration("IN", "WB", history.index.min(), date)
    original = engine.calendar_inputs

    def dates_only(dates, country):
        flags = original(dates, country)
        return {k: flags[k] for k in ("weekday", "weekend", "first5", "last3")}

    def score(label):
        p = forecast("Royale Place", date - DAY, 7, panel=history, country=cfg)
        chosen = p.attrs["policy"]["selections"]
        p = recommend_portions(
            "Royale Place", date - DAY, predictions=p.query("horizon == 1")
        ).set_index("item_id")
        actual = panel.loc[date].reindex(p.index)
        mask = (
            actual.notna() & p.point_estimate.notna() & p.recommended_portions.notna()
        )
        y, q, point = actual[mask], p.recommended_portions[mask], p.point_estimate[mask]
        return dict(
            variant=label,
            date=str(date.date()),
            n=len(y),
            demand=y.sum(),
            predicted=point.sum(),
            mae=(point - y).abs().mean(),
            filled=np.minimum(y, q).sum(),
            surplus=(q - y).clip(lower=0).sum(),
            next_day_methods=" / ".join(s["method"] for s in chosen if s["h"] == 1),
        )

    rows = [score("published holiday calendar")]
    with (
        patch("engine.calendar_inputs", dates_only),
        patch("local_calendar.features", return_value={}),
    ):
        rows.append(score("weekday and month only"))
    (OUTPUT / "festival").mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(OUTPUT / "festival/kolkata-holi.csv", index=False)
    print(pd.DataFrame(rows).to_string(index=False))


if __name__ == "__main__":
    run(Path(sys.argv[1]))
