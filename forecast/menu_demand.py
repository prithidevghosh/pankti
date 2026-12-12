"""Outlet-level expected sales and empirical allocation of a daily portion budget."""

import numpy as np
import pandas as pd

DAY = pd.Timedelta(days=1)


def positive_sale_sizes(history, future):
    """Estimate the size of the next positive sale occasion for each dish."""
    from engine import LEVELS, chronos

    positives = [row[row > 0] for row in history.to_numpy(dtype=float).T]
    sizes = np.array([np.median(row) if len(row) else 0.0 for row in positives])
    modelled = [i for i, row in enumerate(positives) if len(row) >= 3]
    if modelled:
        length = max(len(positives[i]) for i in modelled)
        packed = np.full((len(modelled), length), np.nan)
        for j, i in enumerate(modelled):
            packed[j, -len(positives[i]):] = positives[i]
        sizes[modelled] = chronos(packed, history.index[-length:], future)[:, 0, list(LEVELS).index(0.5)]
    return sizes


def trial_dish_estimates(history, origin):
    """Next-day point estimates for the locally selected sale-size/p95 trial."""
    from engine import LEVELS, chronos

    past = history.loc[:origin]
    past = past.loc[:, past.count() >= 7]
    if past.empty:
        return pd.Series(dtype=float)
    past = past.reindex(pd.date_range(past.index.min(), origin))
    future = pd.DatetimeIndex([pd.Timestamp(origin) + DAY])
    q = chronos(past.to_numpy(dtype=float).T, past.index, future)
    gate = q[:, 0, list(LEVELS).index(0.95)] >= 0.5
    sizes = positive_sale_sizes(past, future)
    return pd.Series(np.where(gate, np.floor(sizes + 0.5), 0), index=past.columns)


def distribution(history, date, expected_traffic=None, recorded_volume=None):
    """Probability-weighted mean and expected marginal sales for each whole portion."""
    past = history.loc[history.index < date].dropna(how="all")
    eligible = past.columns[past.count() >= 7]
    recent = past[eligible].tail(56)
    age = (date - recent.index).days.to_numpy()
    weights = np.exp2(-age / 28) * (1 + (recent.index.weekday == date.weekday()))
    if expected_traffic is not None and np.isfinite(expected_traffic):
        traffic = (
            recent.sum(axis=1, min_count=1)
            if recorded_volume is None
            else recorded_volume.reindex(recent.index)
        ).to_numpy()
        distance = (np.log1p(traffic) - np.log1p(max(0, expected_traffic))) / 0.5
        similarity = 0.1 + 0.9 * np.exp(-0.5 * distance**2)
        weights = weights * np.where(np.isfinite(similarity), similarity, 1.0)
    means = pd.Series(np.nan, index=eligible, dtype=float)
    blocks = []
    for index, key in enumerate(eligible):
        y = recent[key].to_numpy(dtype=float)
        valid = np.isfinite(y)
        if not valid.any():
            continue
        y = y[valid]
        w = weights[valid]
        w = w / w.sum()
        means.at[key] = y @ w
        # Marginal expected sales are constant between consecutive integer breakpoints.
        edges = np.unique(np.r_[0, np.floor(y), np.ceil(y)]).astype(np.int64)
        if len(edges) > 1:
            widths = np.diff(edges)
            sale = np.clip(y[:, None] - (edges[1:] - 1), 0, 1)
            for width, probability in zip(widths, w @ sale):
                blocks.append((probability, index, width))
    blocks.sort(key=lambda x: -x[0])
    return means, blocks


def allocate(means, blocks, *, budget=None, fill_goal=None):
    """Select whole portions in descending expected incremental sales order."""
    if (budget is None) == (fill_goal is None):
        raise ValueError("Supply either a portion budget or a modeled fill goal")
    plan = pd.Series(0, index=means.index, dtype=int)
    remaining = float(budget) if budget is not None else fill_goal * means.sum()
    for probability, index, width in blocks:
        if remaining <= 1e-9 or probability <= 0:
            break
        cost = 1.0 if budget is not None else probability
        take = min(width, int(np.ceil((remaining - 1e-9) / cost)))
        plan.iat[index] += take
        remaining -= take * cost
    return plan.where(means.notna())


def traffic_mean(means, traffic_forecast):
    """Distribute the forecast for outlet volume using the expected dish shares."""
    if not np.isfinite(traffic_forecast) or means.sum() <= 0:
        return means.copy()
    return means * (max(0.0, traffic_forecast) / means.sum())


def kitchen_forecast(predictions, history, origin, settings, *, recorded_sales=None):
    """Build tomorrow's kitchen forecast after calibration and explicit owner choices."""
    from engine import chronos

    result = predictions.copy()
    result["typical_portions"] = result.point_estimate
    result["expected_portions"] = np.nan
    result["typical_method"] = result.method_used.astype(object)
    origin = pd.Timestamp(origin)
    target = origin + DAY
    past = history.loc[:origin]
    tomorrow = result.loc[result.horizon.eq(1) & result.recommended_portions.notna()]
    if tomorrow.empty:
        return result
    eligible = past.columns[(past.count() >= 7) & past.columns.isin(tomorrow.item_id)]
    if not len(eligible):
        return result
    # Limit the auxiliary volume model to the recent service regime. Dish model
    # selection and its calibrated intervals still use their own longer history.
    observed = past if recorded_sales is None else recorded_sales.reindex_like(past)
    volume_history = observed.loc[:, eligible].sum(axis=1, min_count=1)
    counts = volume_history.loc[origin - 62 * DAY : origin]
    means, blocks = distribution(past[eligible], target)
    if counts.count() >= 14:
        volume = float(
            chronos(
                counts.to_numpy()[None], counts.index, pd.date_range(target, periods=7)
            )[0, 0, 2]
        )
        conditional, matched_blocks = distribution(past[eligible], target, volume, volume_history)
        expected = traffic_mean(conditional, volume)
    else:
        expected, matched_blocks = means, blocks

    # A typical whole-portion estimate minimizes expected whole-portion absolute
    # loss: each further unit is worthwhile only while its marginal benefit > 1/2.
    typical_blocks = [block for block in matched_blocks if block[0] > 0.5]
    typical = allocate(means, typical_blocks, budget=sum(b[2] for b in typical_blocks))
    expected_map = tomorrow.item_id.map(expected)
    result.loc[tomorrow.index, "expected_portions"] = expected_map
    context_methods = {
        "M2",
        "M3",
        "M4_calendar",
        "M5_calendar",
        "owner analogue, category share",
    }
    flexible = ~tomorrow.method_used.isin(context_methods)
    valid = tomorrow.item_id.map(typical).notna() & flexible
    result.loc[tomorrow.index[valid], "typical_portions"] = tomorrow.loc[
        valid, "item_id"
    ].map(typical)
    result.loc[tomorrow.index[valid], "typical_method"] = (
        "dish history matched to predicted outlet volume"
        if counts.count() >= 14
        else "weighted dish history"
    )
    if (
        past.dropna(how="all").shape[0] < 42
        or "quantile" in settings
        or "rare_prep" in settings
    ):
        return result
    overrides = {
        key
        for key, spec in settings.get("items", {}).items()
        if "quantile" in spec
        or spec.get("highly_perishable")
        or {"shortage_cost", "surplus_cost"} <= spec.keys()
    }
    movable = tomorrow.loc[valid & ~tomorrow.item_id.isin(overrides)]
    # The original kitchen plan sets the ceiling; retain all protected dish plans.
    allowed = set(movable.item_id)
    free_blocks = [b for b in blocks if means.index[b[1]] in allowed]
    revised = allocate(means, free_blocks, budget=movable.recommended_portions.sum())
    result.loc[movable.index, "recommended_portions"] = movable.item_id.map(revised)
    result.loc[movable.index, "prep_policy"] = (
        "outlet portion budget allocated by expected sales"
    )
    result.loc[movable.index, ["quantile_used", "quantile_requested"]] = np.nan
    return result
