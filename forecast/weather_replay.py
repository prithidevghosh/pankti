"""Paired weather ablation at the Delhi grid point, with a fixed forecast vintage.

Seven-day-old GFS values for 00:00 through 03:00 IST on the target date are
available by the 04:00 close of the origin for every horizon. The early-hour slice leaves time for provider publication and measures a narrow
overnight weather signal across all seven horizons.
"""

from pathlib import Path
import json
import numpy as np
import pandas as pd
from datasets import load
from engine import calendar_inputs, pipeline
from evaluate_service import dm

URL = "https://previous-runs-api.open-meteo.com/v1/forecast?latitude=28.61&longitude=77.21&start_date=2024-09-01&end_date=2025-01-30&hourly=temperature_2m_previous_day7,precipitation_previous_day7,relative_humidity_2m_previous_day7&timezone=Asia%2FKolkata&models=gfs_seamless"


def frame(path):
    if not path.exists():
        from urllib.request import urlretrieve

        urlretrieve(URL, path)
    hourly = pd.DataFrame(json.loads(path.read_text())["hourly"]).set_index("time")
    hourly.index = pd.to_datetime(hourly.index)
    morning = hourly.loc[hourly.index.hour < 4]
    return (
        morning.groupby(morning.index.normalize())
        .mean()
        .rename(columns=lambda s: s.replace("_previous_day7", ""))
    )


def study(root, out):
    weather = frame(root / "delhi-weather.json")
    paired = out / "weather-paired.csv"
    records = []
    # Pre-specified geographic match: Delhi grid, Greater Kailash 2 outlets.
    # Use a fixed 28-date holdout, same targets across all methods and all sources.
    for outlet, panel, orders in load(root, "delhi"):
        if "Greater Kailash" not in outlet:
            continue
        start = panel.dropna(how="all").index[-28]
        for origin in pd.date_range(
            start - pd.Timedelta(days=1), panel.index[-1] - pd.Timedelta(days=1)
        ):
            hist = panel.loc[:origin]
            hist = hist.loc[:, hist.count() >= 14]
            future = pd.date_range(
                origin + pd.Timedelta(days=1),
                periods=min(7, (panel.index[-1] - origin).days),
            )
            dates = hist.index.append(future)
            flags = calendar_inputs(dates, "IN")
            for mode in ["M2", "M3"]:
                if mode == "M3":
                    fields = weather.reindex(dates)
                    if fields.isna().any().any():
                        raise ValueError("Weather archive missing for scored dates")
                    flags.update(
                        {k: v.to_numpy(dtype="float32") for k, v in fields.items()}
                    )
                inputs = [
                    dict(
                        target=series.to_numpy(dtype="float32"),
                        past_covariates={k: v[: len(hist)] for k, v in flags.items()},
                        future_covariates={k: v[len(hist) :] for k, v in flags.items()},
                    )
                    for _, series in hist.items()
                ]
                pred, _ = pipeline().predict_quantiles(
                    inputs, prediction_length=len(future), quantile_levels=[0.5]
                )
                p = np.concatenate([x.numpy()[:, :, 0] for x in pred]).T.clip(0)
                for i, date in enumerate(future):
                    e = p[i] - panel.loc[date, hist.columns].to_numpy()
                    if np.isfinite(e).any():
                        records.append(
                            dict(
                                outlet=outlet,
                                date=date,
                                origin=origin,
                                h=i + 1,
                                model=mode,
                                n=np.isfinite(e).sum(),
                                absolute=np.nansum(abs(e)),
                                squared=np.nansum(e**2),
                                bias=np.nansum(e),
                            )
                        )
        tmp = paired.with_suffix(".tmp")
        pd.DataFrame(records).to_csv(tmp, index=False)
        tmp.replace(paired)
    g = pd.DataFrame(records)
    summary = []
    for (outlet, h), group in g.groupby(["outlet", "h"]):
        loss = (
            (group.squared / group.n)
            .groupby([group.date, group.model])
            .first()
            .unstack()
        )
        m = group.groupby("model").sum(numeric_only=True)
        summary.append(
            dict(
                outlet=outlet,
                h=h,
                calendar_mae=m.at["M2", "absolute"] / m.at["M2", "n"],
                weather_mae=m.at["M3", "absolute"] / m.at["M3", "n"],
                p=dm(loss.M3 - loss.M2, h),
            )
        )
    pd.DataFrame(summary).to_csv(out / "weather-summary.csv", index=False)


if __name__ == "__main__":
    study(Path(".data/rebuild"), Path("forecast/reports/2026-12-12"))
