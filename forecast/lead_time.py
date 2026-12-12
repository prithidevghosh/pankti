"""Forecast coverage-period totals directly. Each target series ends on its label date."""

import numpy as np
import pandas as pd
from engine import LEVELS, pipeline


def total_quantiles(history, days, items=None):
    if not 1 <= days <= 7:
        raise ValueError("Coverage length must be one to seven days")
    hist = history if items is None else history.loc[:, items]
    rolling = hist.rolling(days, min_periods=days).sum()
    ready = rolling.count() >= 14
    if not ready.any():
        return pd.DataFrame()
    values = rolling.loc[:, ready].T.to_numpy(dtype="float32")
    p, _ = pipeline().predict_quantiles(
        list(values), prediction_length=days, quantile_levels=LEVELS.tolist()
    )
    # At horizon H this trailing H-day sum contains exactly origin+1 ... origin+H.
    totals = np.stack([np.sort(t[0, -1].numpy()).clip(0) for t in p])
    return pd.DataFrame(totals, index=hist.columns[ready], columns=LEVELS)


def study(data, out, *, resume=False):
    from datasets import load

    dest = out / "lead-time-coverage.csv"
    rows = pd.read_csv(dest).to_dict("records") if resume and dest.exists() else []
    done = {r["outlet"] for r in rows}
    for name, panel, _ in load(data, "delhi"):
        if name in done:
            continue
        days = panel.dropna(how="all").index
        start, end = days[-28], days[-1]
        valstart = max(days[-63], days[27] + pd.Timedelta(days=1))
        errors = []
        for origin in pd.date_range(
            valstart - pd.Timedelta(days=1), end - pd.Timedelta(days=1)
        ):
            for horizon in (3, 7):
                finish = origin + pd.Timedelta(days=horizon)
                if finish > end or origin < start - pd.Timedelta(
                    days=1
                ) <= finish - pd.Timedelta(days=1):
                    continue
                prediction = total_quantiles(panel.loc[:origin], horizon)
                if prediction.empty:
                    continue
                actual = panel.reindex(
                    index=pd.date_range(origin + pd.Timedelta(days=1), finish),
                    columns=prediction.index,
                ).sum(min_count=horizon)
                for q in (0.85, 0.90):
                    observed = actual.notna()
                    diff = (actual[observed] - prediction.loc[observed, q]).to_numpy()
                    errors.append(
                        (horizon, q, "validation" if finish < start else "test", diff)
                    )
        for horizon in (3, 7):
            for q in (0.85, 0.90):
                residuals = {
                    phase: [
                        v
                        for h, l, p, v in errors
                        if h == horizon and q == l and p == phase and len(v)
                    ]
                    for phase in ["validation", "test"]
                }
                if not all(residuals.values()):
                    continue
                val = np.concatenate(residuals["validation"])
                test = np.concatenate(residuals["test"])
                offset = np.quantile(val, q, method="higher")
                rows.append(
                    dict(
                        outlet=name,
                        h=horizon,
                        quantile=q,
                        scored_totals=len(test),
                        offset=offset,
                        raw_coverage=(test <= 0).mean(),
                        calibrated_coverage=(test <= offset).mean(),
                    )
                )
        tmp = dest.with_suffix(".tmp")
        pd.DataFrame(rows).to_csv(tmp, index=False)
        tmp.replace(dest)


if __name__ == "__main__":
    from pathlib import Path

    study(Path(".data/rebuild"), Path("forecast/reports/2026-12-12"))
