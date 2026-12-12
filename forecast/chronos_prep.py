"""The production prep sheet uses one direct Chronos-2 trajectory per eligible dish."""
import numpy as np
import pandas as pd
from engine import LEVELS, pipeline


def dish_week(history, orders, as_of, start, horizon, settings):
    first = pd.Timestamp(start)
    cutoff = pd.Timestamp(as_of)
    if not 1 <= horizon <= 7 or first <= cutoff:
        raise ValueError("Invalid service window")
    future = pd.date_range(first, periods=horizon)
    # Unclosed days between the sales cutoff and first service are missing observations.
    past = history.loc[:cutoff].reindex(pd.date_range(history.index.min(), first - pd.Timedelta(days=1)))
    eligible = past.loc[:, past.count() >= 7]
    if eligible.empty:
        raise ValueError("No unconstrained dish history")
    series = list(eligible.to_numpy(dtype=np.float32).T)
    has_orders = orders is not None and orders.reindex(past.index).count() >= 7
    if has_orders:
        series.append(orders.reindex(past.index).to_numpy(dtype=np.float32))
    dates = past.index.append(future)
    flags = {"weekday": dates.dayofweek.to_numpy(dtype=np.float32)}
    issued = pd.Timestamp(settings["inputs_as_of"]) if "inputs_as_of" in settings else (
        cutoff + pd.Timedelta(days=1, hours=settings.get("cutoff", 4))
    ).tz_localize("Asia/Kolkata")
    calendar = {r["date"]: bool(r["names"]) for r in settings.get("dashboard_days", [])
                if pd.Timestamp(r["known_at"]) <= issued}
    weather = {r["valid_date"]: r for r in sorted(settings.get("weather", []), key=lambda v:v["issued_at"])
               if pd.Timestamp(r["issued_at"]) <= issued and pd.Timestamp(r["issued_at"]) <
               pd.Timestamp(r["valid_date"], tz="Asia/Kolkata")}
    def add(name, values):
        values = np.asarray(values, dtype=np.float32)
        if np.isfinite(values[len(past):]).any():
            flags[name] = values
    keys = dates.strftime("%Y-%m-%d")
    add("listed_holiday", [calendar.get(day, np.nan) for day in keys])
    for field in ("rain_mm", "rain_probability", "temperature_c"):
        add(field, [weather.get(day, {}).get(field, np.nan) for day in keys])
    observed = {k: v[:len(past)] for k, v in flags.items()}
    known = {k: v[len(past):] for k, v in flags.items()}
    inputs = [dict(target=v, past_covariates=observed, future_covariates=known) for v in series]
    predictions, _ = pipeline().predict_quantiles(inputs, prediction_length=horizon,
                                                   quantile_levels=LEVELS.tolist())
    values = np.concatenate([p.cpu().numpy() for p in predictions])
    if values.shape != (len(series), horizon, len(LEVELS)) or not np.isfinite(values).all():
        raise ValueError("Incomplete Chronos-2 output")
    values = np.maximum(0, np.sort(values, axis=-1))
    index = pd.MultiIndex.from_product([eligible.columns, future], names=["item_id", "target_date"])
    frame = pd.DataFrame(values[:len(eligible.columns)].reshape(len(index), -1), index=index,
                         columns=[f"q{int(q*100)}" for q in LEVELS]).reset_index()
    frame["horizon"] = np.tile(np.arange(1, horizon+1), len(eligible.columns))
    frame["point_estimate"] = frame["typical_portions"] = frame.q50
    frame["method_used"] = frame["typical_method"] = "Chronos-2"
    frame["auto_order_allowed"] = False
    tickets = dict(zip(future.strftime("%Y-%m-%d"), values[-1, :, 2].astype(float))) if has_orders else {}
    return frame, tickets
