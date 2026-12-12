"""Outlet-level daily forecasts. Rows are calendar days, columns are stable item IDs."""

from functools import lru_cache
import os
import warnings
import numpy as np
import pandas as pd
from replay import MODEL, REVISION

LEVELS = np.array([0.1, 0.25, 0.5, 0.75, 0.85, 0.9, 0.95])
BASES = (
    "naive_last",
    "seasonal_naive_7",
    "rolling_mean_3",
    "rolling_mean_7",
    "weekday_mean_4",
    "ets_or_arima",
    "prior_month_mean",
)


@lru_cache(maxsize=1)
def pipeline():
    import torch
    from huggingface_hub import snapshot_download
    from chronos import Chronos2Pipeline

    torch.manual_seed(0)
    torch.set_num_threads(4)
    path = snapshot_download(
        MODEL, revision=REVISION, allow_patterns=["config.json", "model.safetensors"]
    )
    return Chronos2Pipeline.from_pretrained(
        path, device_map=os.getenv("PANKTI_FORECAST_DEVICE", "cpu")
    )


def day_of_service(stamps, cutoff=4):
    return (stamps.dt.tz_localize(None) - pd.Timedelta(hours=cutoff)).dt.normalize()


def data_panel(rows):
    from replay import calendar

    if (
        rows.duplicated(["date", "dish"]).any()
        or not np.isfinite(rows.quantity).all()
        or (rows.quantity < 0).any()
    ):
        raise ValueError("Invalid or duplicate daily totals")
    return calendar(rows)


def strategies(values, dates, future):
    """Fit additive-error, level-only ETS by minimizing past one-step squared error."""
    count = np.isfinite(values).sum(axis=1)
    finite = [v[np.isfinite(v)] for v in values]
    fallback = np.array([v[-1] for v in finite])

    def repeat(x):
        return np.broadcast_to(x[:, None], (len(x), len(future))).copy()

    result = {"naive_last": repeat(fallback)}
    for k in (3, 7):
        result[f"rolling_mean_{k}"] = repeat(np.array([v[-k:].mean() for v in finite]))

    def average(mask):
        sample = values[:, mask]
        return np.divide(
            np.nansum(sample, axis=1),
            np.isfinite(sample).sum(axis=1),
            out=fallback.copy(),
            where=np.isfinite(sample).any(axis=1),
        )

    for key in ["seasonal_naive_7", "weekday_mean_4", "prior_month_mean"]:
        preds = []
        for d in future:
            if key == "prior_month_mean":
                mask = dates.to_period("M") == d.to_period("M") - 1
            else:
                weeks = 1 if key == "seasonal_naive_7" else 4
                mask = (dates.day_of_week == d.weekday()) & (
                    dates >= d - pd.Timedelta(weeks=weeks)
                )
            preds.append(average(mask))
        result[key] = np.stack(preds, axis=1)
    alpha = np.array([0.05, 0.15, 0.3, 0.5, 0.75, 1.0])
    level = np.tile([v[0] for v in finite], (len(alpha), 1)).astype(float)
    loss = np.zeros_like(level)
    for day in values.T:
        residual = np.nan_to_num(day - level)
        loss += residual**2
        level += alpha[:, None] * residual
    result["ets_or_arima"] = repeat(level[loss.argmin(axis=0), np.arange(len(count))])
    return result


def tier(values):
    mean = np.nanmean(values, axis=1)
    cv = np.divide(
        np.nanstd(values, axis=1), mean, out=np.full_like(mean, np.inf), where=mean > 0
    )
    return np.array(["Excellent", "Good", "Poor", "Very Poor"])[
        np.searchsorted([0.4, 0.8, 1.2], cv)
    ]


@lru_cache(maxsize=32)
def holidays_for(country, year):
    import holidays

    return holidays.country_holidays(
        country,
        years=[year - 1, year, year + 1],
        subdiv="ENG" if country == "GB" else None,
    )


def calendar_inputs(dates, country):
    holidays = holidays_for(country, dates[-1].year)
    names = [holidays.get(d.date(), "").lower() for d in dates]
    flags = {
        "weekday": dates.day_of_week,
        "weekend": dates.day_of_week >= 5,
        "first5": dates.day <= 5,
        "last3": dates.day > dates.days_in_month - 3,
        "holiday": [bool(n) for n in names],
    }
    for offset, key in [(-1, "after_holiday"), (1, "before_holiday")]:
        flags[key] = [(d + pd.Timedelta(days=offset)).date() in holidays for d in dates]
    for name in ["diwali", "holi", "eid", "christmas", "dussehra", "republic"]:
        flags[name] = [name in n for n in names]
    return {k: np.asarray(v, dtype="float32") for k, v in flags.items()}


def chronos(values, dates, future, mode="M1", country="IN", orders=None):
    if mode not in {"M1", "M2", "M3", "M4", "M5", "M4_calendar", "M5_calendar"}:
        raise ValueError("Unknown Chronos configuration")
    count = len(values)
    data = values.astype("float32")
    if mode in ("M5", "M5_calendar"):
        if orders is None:
            raise ValueError("M5 requires observed daily order counts")
        aggregates = np.asarray(orders, dtype="float32").T
        data = np.vstack([data, aggregates])
    if mode in ("M2", "M3", "M4_calendar", "M5_calendar"):
        from local_calendar import CalendarSettings, features, issued_weather

        all_dates = dates.append(future)
        if isinstance(country, CalendarSettings):
            flags = calendar_inputs(all_dates, country.country)
            flags.update(features(all_dates, dates[-1], country))
        else:
            flags = calendar_inputs(all_dates, country)
        if mode == "M3":
            flags.update(issued_weather(all_dates, dates[-1], country))
        inputs = [
            {
                "target": v,
                "past_covariates": {k: x[: len(dates)] for k, x in flags.items()},
                "future_covariates": {k: x[len(dates) :] for k, x in flags.items()},
            }
            for v in ([data] if mode.endswith("_calendar") else data)
        ]
    elif mode in ("M4", "M5"):
        inputs = [data]
    else:
        inputs = list(data)
    pred, _ = pipeline().predict_quantiles(
        inputs,
        prediction_length=len(future),
        quantile_levels=LEVELS.tolist(),
        batch_size=max(
            128, len(data) + (len(flags) if mode.endswith("_calendar") else 0)
        ),
    )
    result = np.concatenate([p.numpy() for p in pred])[:count]
    if (
        result.shape != (count, len(future), len(LEVELS))
        or not np.isfinite(result).all()
    ):
        raise ValueError("Unexpected Chronos forecast output")
    if (np.diff(result, axis=-1) < 0).any():
        warnings.warn("Reordered crossing quantiles", RuntimeWarning)
    return np.maximum(0, np.sort(result, axis=-1))


def forecast(panel, as_of_date, horizon_days=7, method="M1", country="IN", orders=None):
    if not 1 <= horizon_days <= 7:
        raise ValueError("Horizon must be 1 to 7")
    origin = pd.Timestamp(as_of_date)
    history = panel.loc[:origin].dropna(axis=1, how="all").asfreq("D")
    if history.empty:
        return pd.DataFrame()
    history = history.reindex(pd.date_range(history.index[0], origin))
    dates = pd.date_range(origin + pd.Timedelta(days=1), periods=horizon_days)
    values = history.to_numpy(dtype=float).T
    n = np.isfinite(values).sum(axis=1)
    base = strategies(values, history.index, dates)
    q = np.full((len(n), len(dates), len(LEVELS)), np.nan)
    mature = n >= 14
    if mature.any():
        if method in BASES:
            q[mature] = base[method][mature, :, None]
        else:
            q[mature] = chronos(
                values[mature], history.index, dates, method, country, orders
            )
    cold = (n >= 7) & (n < 14)
    q[cold] = base["rolling_mean_3"][cold, :, None]
    idx = pd.MultiIndex.from_product(
        [history.columns, dates], names=["item_id", "target_date"]
    )
    out = pd.DataFrame(
        q.reshape(-1, len(LEVELS)),
        index=idx,
        columns=[f"q{int(x * 100)}" for x in LEVELS],
    ).reset_index()
    out["horizon"] = np.tile(np.arange(1, len(dates) + 1), len(n))
    out["method_used"] = np.repeat(
        np.select(
            [n < 7, cold], ["insufficient history", "rolling_mean_3"], default=method
        ),
        len(dates),
    )
    out["confidence_flag"] = np.repeat(np.where(n < 28, "low", "normal"), len(dates))
    out["consistency_tier"] = np.repeat(tier(values), len(dates))
    out["auto_order_allowed"] = (out.confidence_flag == "normal") & (
        out.consistency_tier.isin(["Excellent", "Good"])
    )
    return out
