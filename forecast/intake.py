"""Build an as-of sales panel from a restaurant's own order lines and optional logs."""

import numpy as np
import pandas as pd
from engine import day_of_service


def availability_history(sales, observations, as_of):
    """Keep confirmed offered zeros and omit constrained dish-days from demand fitting."""
    if not observations:
        return sales
    history = sales.copy()
    open_days = set(sales.dropna(how="all").index)
    cutoff = pd.Timestamp(as_of)
    for observation in observations:
        day = pd.Timestamp(observation["date"])
        if day > cutoff or day not in open_days:
            continue
        item = observation["item"]
        if observation["status"] == "offered":
            if item not in history:
                history[item] = np.nan
            if pd.isna(history.at[day, item]):
                history.at[day, item] = 0
        elif observation["status"] == "constrained":
            if item in history:
                history.at[day, item] = np.nan
        else:
            raise ValueError("Unknown dish availability status")
    return history


def prepare(
    lines, restaurant_id, as_of, *, cutoff=4, operating=None, menu=None, stockouts=None
):
    if not 0 <= cutoff < 24:
        raise ValueError("Invalid cutoff hour")
    data = lines.loc[lines.restaurant_id.astype(str).eq(str(restaurant_id))].copy()
    if data.item_id.isna().any():
        raise ValueError("Missing menu item ID")
    data["item_id"] = data.item_id.astype(str)
    if (
        not data.order_ts.astype(str)
        .str.contains(r"(?:Z|[+-]\d{2}:?\d{2})$", regex=True)
        .all()
    ):
        raise ValueError("Order timestamps must include their UTC offset")
    stamps = pd.to_datetime(data.order_ts, utc=True, format="mixed").dt.tz_convert(
        "Asia/Kolkata"
    )
    if (stamps > pd.Timestamp.now(tz="Asia/Kolkata")).any():
        raise ValueError("Future order timestamp")
    data["date"] = day_of_service(stamps, cutoff)
    data["minute"] = (stamps.dt.hour * 60 + stamps.dt.minute - cutoff * 60) % 1440
    data = data.loc[
        (data.date <= pd.Timestamp(as_of))
        & ~data.status.str.lower().isin(["cancelled", "canceled", "refunded"])
    ]
    keys = ["order_id", "line_id"] if "line_id" in data else list(data.columns)
    if (
        data.duplicated(keys).any()
        or not np.isfinite(data.quantity).all()
        or (data.quantity < 0).any()
    ):
        raise ValueError("Duplicate line or invalid quantity")
    if data.empty:
        raise ValueError("No eligible order lines")
    counts = data.groupby("date").order_id.nunique()
    dates = pd.date_range(data.date.min(), as_of)
    quantities = data.pivot_table(
        index="date", columns="item_id", values="quantity", aggfunc="sum"
    ).reindex(dates)
    observed = pd.Series(dates.isin(counts.index), index=dates)
    if operating is not None:
        status = operating.set_index("date").is_open.copy()
        status.index = pd.to_datetime(status.index)
        if (observed & status.reindex(dates).eq(False)).any():
            raise ValueError("Orders recorded during a declared closure")
        observed |= status.reindex(dates).eq(True)
    launches = data.groupby("item_id").date.min()
    lives = {} if menu is None else menu.set_index("item_id").to_dict("index")
    for item in set(quantities.columns) | set(lives):
        life = lives.get(item, {})
        launch = pd.Timestamp(life.get("launch", launches.get(item, pd.NaT)))
        removal = pd.Timestamp(life.get("removal"))
        active = observed & (dates >= launch)
        if pd.notna(removal):
            active &= dates < removal
        if item not in quantities:
            quantities[item] = np.nan
        if quantities.loc[~active, item].notna().any():
            raise ValueError("Sales outside declared menu life")
        quantities.loc[active, item] = quantities.loc[active, item].fillna(0)
    censored = pd.DataFrame(False, index=dates, columns=quantities.columns)
    if stockouts is not None:
        for r in stockouts.itertuples():
            d = pd.Timestamp(r.date)
            if d in censored.index and r.item_id in censored:
                censored.at[d, r.item_id] = True
    last = (
        data.groupby(["date", "item_id"])
        .minute.max()
        .unstack()
        .reindex_like(quantities)
    )
    usual = last.rolling(28, min_periods=5).median().shift()
    shop_last = last.max(axis=1)
    probable = (last < usual - 120) & last.lt(shop_last - 120, axis=0)
    total = quantities.sum(axis=1, min_count=1)
    typical = total.groupby(dates.day_of_week).transform("median")
    mad = (total - typical).abs().groupby(dates.day_of_week).transform("median")
    outliers = (total - typical).abs() > 5 * 1.4826 * mad
    report = dict(
        open_days=int(observed.sum()),
        censored=int(censored.sum().sum()),
        probable_sellouts=int(probable.sum().sum()),
        flagged_dates=dates[outliers].strftime("%Y-%m-%d").tolist(),
        cold_items=quantities.columns[quantities.count() < 14].tolist(),
    )
    return (
        quantities.mask(censored),
        counts.reindex(dates).where(~observed, counts.reindex(dates, fill_value=0)),
        report,
    )
