"""Dish-level empirical demand, calibrated on earlier completed services."""

import numpy as np
import pandas as pd
from engine import LEVELS

# More resolution in the upper tail where whole portions change the service level.
RANKS = np.unique(np.r_[np.arange(1, 100) / 100, 0.995, 1.0])
COLUMNS = [f"rank_{p:g}" for p in RANKS]


def distribution(history, future):
    """Weighted sample quantiles. Missing dates carry no weight, observed zeros do."""
    future = pd.DatetimeIndex(future)
    origin = future[0] - pd.Timedelta(days=1)
    recent = history.loc[:origin].dropna(how="all").tail(112)
    data = recent.to_numpy(dtype=float).T
    order = np.argsort(data, axis=1)
    values = np.take_along_axis(data, order, axis=1)
    valid = np.isfinite(data)
    if recent.empty:
        return pd.DataFrame(columns=["item", "date", *COLUMNS])
    age = (recent.index[-1] - recent.index).days.to_numpy()
    recency = 0.5 ** (age / 28.0)
    parts = []
    for date in future:
        weights = recency * (1 + (recent.index.weekday == date.weekday()).astype(int))
        cumulative = np.cumsum(
            np.take_along_axis(valid * weights, order, axis=1), axis=1
        )
        q = np.full((len(data), len(RANKS)), np.nan)
        for i, row in enumerate(cumulative):
            if row[-1] > 0:
                q[i] = values[i, np.searchsorted(row, RANKS * row[-1], side="left")]
        parts.append(
            pd.DataFrame(q, index=recent.columns, columns=COLUMNS)
            .rename_axis("item")
            .reset_index()
            .assign(date=date)
        )
    return pd.concat(parts, ignore_index=True)


def select_ranks(g):
    """Match validation coverage, breaking ties using quantile loss."""
    actual = g.actual.to_numpy()[:, None]
    quantities = g[COLUMNS].to_numpy()
    residual = actual - quantities
    covered = (residual <= 0).mean(axis=0)
    ranks = []
    for level in LEVELS:
        gap = abs(covered - level)
        loss = np.maximum(level * residual, (level - 1) * residual).mean(axis=0)
        ranks.append(int(np.lexsort((abs(RANKS - level), loss, gap.round(10)))[0]))
    # Keep the default q85 fixed, reconcile ranks on both sides before serving or scoring.
    anchor = list(LEVELS).index(0.85)
    return np.r_[
        np.minimum.accumulate(ranks[: anchor + 1][::-1])[::-1][:-1],
        np.maximum.accumulate(ranks[anchor:]),
    ].tolist()


def prep_quantities(counts, previous, mode):
    if mode == "limited":
        return np.minimum(counts, previous + 1)
    if mode == "counts":
        return counts
    if mode == "original":
        return previous
    raise ValueError(f"Unknown prep rule: {mode}")


def fit_prep(next_day):
    """Minimize validation surplus subject to filling at least as many portions as before."""
    from scipy.stats import t

    actual = next_day.actual.to_numpy()[:, None]
    previous = np.ceil(next_day.old_q85.to_numpy()[:, None])
    old_filled = np.minimum(previous, actual).sum()
    best_surplus = np.maximum(0, previous - actual).sum()
    decision = dict(mode="original", rank=None)
    week = ((next_day.date - next_day.date.min()).dt.days // 7).to_numpy()
    blocks = np.unique(week)
    if not old_filled or len(blocks) < 3:
        return decision
    grid = np.ceil(next_day[COLUMNS].to_numpy())
    for mode in ("limited", "counts"):
        plans = prep_quantities(grid, previous, mode)
        surplus = np.maximum(0, plans - actual).sum(axis=0)
        difference = np.minimum(plans, actual) - np.minimum(previous, actual)
        weekly = np.stack([difference[week == k].sum(axis=0) for k in blocks])
        lower = weekly.mean(axis=0) - t.ppf(0.95, len(blocks) - 1) * weekly.std(
            axis=0, ddof=1
        ) / np.sqrt(len(blocks))
        eligible = np.flatnonzero(lower >= 0)
        if len(eligible):
            idx = int(eligible[np.argmin(surplus[eligible])])
            if surplus[idx] < best_surplus:
                decision = dict(mode=mode, rank=idx)
                best_surplus = surplus[idx]
    return decision


def issue_prep(g, decision):
    previous = np.ceil(g.old_q85.to_numpy())
    if decision["mode"] == "original":
        return previous
    counts = np.ceil(g[COLUMNS[decision["rank"]]].to_numpy())
    return prep_quantities(counts, previous, decision["mode"])


def fit_group(g):
    from evaluate_service import dm, metrics

    median = COLUMNS[np.searchsorted(RANKS, 0.5)]
    scale = g.scale.where(g.scale > 0)
    delta = ((g[median] - g.actual).abs() - (g.point - g.actual).abs()) / scale
    daily = delta.groupby(g.date).mean().dropna()
    use_median = (
        metrics(g, median)["mase"] < metrics(g, "point")["mase"]
        and not daily.empty
        and daily.mean() < 0
        and dm(daily, int(g.h.iloc[0])) < 0.05
    )
    ranks = select_ranks(g)
    # Reserve later validation dates for checking the q85 adjustment against the incumbent.
    dates = np.sort(g.date.unique())
    weight = 0.0
    if len(dates) >= 14:
        split = dates[len(dates) * 3 // 5]
        earlier, later = g[g.date < split], g[g.date >= split]
        candidate = COLUMNS[select_ranks(earlier)[4]]
        offset = (earlier.actual - earlier.raw_q85).quantile(
            0.85, interpolation="higher"
        )

        def losses(rows, w):
            q = (1 - w) * (rows.raw_q85 + offset).clip(lower=0) + w * rows[candidate]
            residual = rows.actual - q
            return (
                round(abs((residual <= 0).mean() - 0.85), 10),
                np.maximum(0.85 * residual, -0.15 * residual).mean(),
            )

        proposed = min((0.0, 0.5, 1.0), key=lambda w: losses(earlier, w))
        old_gap, old_loss = losses(later, 0.0)
        gap, loss = losses(later, proposed)
        if old_gap > 0.05 and gap < old_gap and loss <= old_loss:
            weight = proposed
    return dict(ranks=ranks, use_median=bool(use_median), empirical_weight=weight)


def apply_group(frame, spec, point):
    grid = frame[COLUMNS].to_numpy()
    estimate = (
        grid[:, np.searchsorted(RANKS, 0.5)]
        if spec["use_median"]
        else np.asarray(point)
    )
    quantiles = grid[:, spec["ranks"]].copy()
    weight = spec["empirical_weight"]
    quantiles[:, 4] = (1 - weight) * frame.old_q85.to_numpy() + weight * quantiles[:, 4]
    quantiles[:, :4] = np.minimum(quantiles[:, :4], quantiles[:, 4, None])
    quantiles[:, 5:] = np.maximum(quantiles[:, 5:], quantiles[:, 4, None])
    return estimate, quantiles


def attach_counts(rows, history, origin):
    if rows.empty:
        return rows
    dates = pd.date_range(origin + pd.Timedelta(days=1), periods=7)
    return rows.merge(
        distribution(history, dates),
        on=["item", "date"],
        how="left",
        validate="many_to_one",
    )
