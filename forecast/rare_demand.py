"""Two-part sales forecasts and a next-day prep target in units of recorded portions."""

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.special import expit, logit
from engine import LEVELS

DAY = pd.Timedelta(days=1)
POSITIVE_LEVELS = np.arange(1, 21) / 20
SIZES = [f"positive_{n}" for n in range(1, 21)]
# A common marginal sale probability allocates whole portions across the menu.
PREP_RANKS = np.r_[np.arange(500, 1000, 2) / 1000, 1.0]
TARGET = 0.83


def features(history, origin, horizons):
    """An unobserved dish-day has no weight. Size quantiles use positive sales only."""
    origin = pd.Timestamp(origin)
    past = history.loc[:origin]
    age = past.count()
    rare = past.eq(0).sum() > age / 2
    recent = past.dropna(how="all").tail(112)
    if recent.empty:
        return pd.DataFrame(
            columns=[
                "item",
                "date",
                "h",
                "intermittent",
                "age",
                "p_raw",
                "p_short",
                *SIZES,
            ]
        )
    values = recent.to_numpy(dtype=float).T
    valid = np.isfinite(values)
    positive = values > 0
    sort = np.argsort(values, axis=1)
    sorted_values = np.take_along_axis(values, sort, axis=1)
    days_ago = (recent.index[-1] - recent.index).days.to_numpy()
    slow = np.exp2(-days_ago / 28)
    fast = np.exp2(-days_ago / 7)
    parts = []
    for h in horizons:
        date = origin + h * DAY
        w = slow * (1 + (recent.index.weekday == date.weekday()).astype(int))
        n = valid @ w
        p = (positive @ w + 0.5) / (n + 1)
        fast_p = (positive @ fast + 4 * p) / (valid @ fast + 4)
        positive_weights = np.take_along_axis(positive * w, sort, axis=1)
        cumulative = np.cumsum(positive_weights, axis=1)
        sizes = np.ones((len(p), len(SIZES)))
        for i, mass in enumerate(cumulative):
            if mass[-1] > 0:
                sizes[i] = sorted_values[
                    i, np.searchsorted(mass, mass[-1] * POSITIVE_LEVELS)
                ]
        part = pd.DataFrame(sizes, index=past.columns, columns=SIZES)
        part["p_raw"], part["p_short"], part["age"], part["intermittent"] = (
            p,
            fast_p,
            age,
            rare,
        )
        parts.append(part.rename_axis("item").reset_index().assign(date=date, h=h))
    return pd.concat(parts, ignore_index=True)


def design(g):
    baseline = logit(np.clip(g.p_raw.to_numpy(), 1e-6, 1 - 1e-6))
    momentum = logit(np.clip(g.p_short.to_numpy(), 1e-6, 1 - 1e-6)) - baseline
    return baseline, np.column_stack(
        [np.ones(len(g)), baseline, np.clip(momentum, -4, 4)]
    )


def sale_probability(g, coefficients):
    baseline, x = design(g)
    return expit(baseline + x @ coefficients)


def fit_sale(g):
    baseline, x = design(g)
    y = (g.actual.to_numpy() > 0).astype(float)

    def objective(beta):
        z = baseline + x @ beta
        penalty = 10.0
        return (
            np.sum(np.logaddexp(0, z) - y * z) + penalty * (beta @ beta) / 2,
            x.T @ (expit(z) - y) + penalty * beta,
        )

    opt = minimize(
        objective,
        np.zeros(3),
        jac=True,
        method="L-BFGS-B",
        bounds=[(-4, 4), (-0.9, 2), (-2, 2)],
    )
    return opt.x.tolist() if opt.success else [0.0, 0.0, 0.0]


def quantities(g, p, ranks):
    ranks = np.asarray(ranks)
    conditional = 1 - (1 - ranks[None, :]) / np.maximum(np.asarray(p)[:, None], 1e-12)
    idx = np.clip(
        np.ceil(conditional * len(SIZES) - 1e-12).astype(int) - 1, 0, len(SIZES) - 1
    )
    sizes = np.take_along_axis(g[SIZES].to_numpy(), idx, axis=1)
    return np.where(conditional > 1e-12, sizes, 0.0)


def fit_rare(g):
    """Fit on earlier completed target dates, protecting the occurrence correction by date."""
    dates = np.sort(g.date.unique())
    identity = [0.0, 0.0, 0.0]
    coefficients = identity
    if len(dates) >= 10 and g.actual.gt(0).sum() >= 5:
        split = dates[len(dates) * 2 // 3]
        first, last = g[g.date < split], g[g.date >= split]
        proposal = fit_sale(first)
        y = last.actual.gt(0).to_numpy()
        if np.mean((sale_probability(last, proposal) - y) ** 2) < np.mean(
            (last.p_raw - y) ** 2
        ):
            coefficients = fit_sale(g)
    p = sale_probability(g, coefficients)
    ranks = np.arange(1, 100) / 100
    pred = quantities(g, p, ranks)
    err = g.actual.to_numpy()[:, None] - pred
    coverage = (err <= 0).mean(axis=0)
    loss = np.maximum(0.85 * err, -0.15 * err).mean(axis=0)
    # Zero sales impose a lower bound on inclusive coverage for every nonnegative forecast.
    # First target the attainable coverage, then minimize quantile loss among tied ranks.
    attainable = max(0.85, g.actual.eq(0).mean())
    index = np.lexsort(
        (abs(ranks - 0.85), loss, np.round(abs(coverage - attainable), 10))
    )[0]
    return dict(
        coefficients=coefficients,
        q85_rank=float(ranks[index]),
        zero_floor=float(g.actual.eq(0).mean()),
    )


def rare_quantiles(g, spec):
    p = sale_probability(g, spec["coefficients"])
    ranks = np.interp(LEVELS, [0, 0.85, 1], [0, spec["q85_rank"], 1])
    return p, quantities(g, p, ranks)


def all_probabilities(g, spec):
    p = g.p_raw.to_numpy().copy()
    rare = g.intermittent.to_numpy(dtype=bool)
    if spec and rare.any():
        p[rare] = sale_probability(g.loc[rare], spec["coefficients"])
    return p


def daily_evidence(g, spec):
    y = g.actual.to_numpy()[:, None]
    planned = np.ceil(quantities(g, all_probabilities(g, spec), PREP_RANKS))
    return (float(y.sum()), np.minimum(y, planned).sum(axis=0))


def operating_rank(days, guard=False):
    """Use only completed services supplied by the caller. Quantities increase by rank."""
    if not days:
        return None
    demand = np.array([x[0] for x in days])
    if not demand.sum():
        return None
    filled = np.stack([x[1] for x in days])
    gap = filled - TARGET * demand[:, None]
    difference = gap.sum(axis=0)
    if guard and len(days) >= 14:
        weekly = np.stack(
            [
                gap[max(0, len(days) - k - 7) : len(days) - k].sum(axis=0)
                for k in range(0, len(days), 7)
            ]
        )
        difference -= weekly.std(axis=0, ddof=1) * np.sqrt(len(weekly))
    ok = np.flatnonzero(difference >= 0)
    return float(PREP_RANKS[ok[0] if len(ok) else -1])


def historical_day(panel, date, context=None):
    hist = panel.loc[: date - DAY]
    if context:
        hist = hist.tail(context)
    f = features(hist, date - DAY, [1])
    return f.assign(actual=f.item.map(panel.loc[date])).loc[
        lambda g: g.age.ge(14) & g.actual.notna()
    ]


def recent_rank(panel, origin, spec, guard=False):
    panel = panel.loc[:origin]
    days = []
    for date in panel.dropna(how="all").index[-28:]:
        rows = historical_day(panel, date)
        if len(rows):
            days.append(daily_evidence(rows, spec))
    return operating_rank(days, guard)


def validation_features(rows, history, origin):
    if rows.empty:
        return rows
    f = features(history, origin, range(1, 8))
    return rows.merge(
        f.drop(columns=["age", "intermittent"]),
        on=["item", "date", "h"],
        how="left",
        validate="one_to_one",
    )


def apply_service(raw, history, origin, evidence, mode):
    """Keep low-confidence dishes on the existing cold-start path. Explicit owner overrides run later."""
    specs = evidence.get("rare_specs", {})
    if not evidence.get("selections") or not specs and mode == "previous":
        return
    dates = sorted(raw.horizon.unique())
    f = features(history, origin, dates).rename(
        columns={"item": "item_id", "date": "target_date"}
    )
    aligned = raw[["item_id", "target_date"]].merge(
        f, on=["item_id", "target_date"], how="left", validate="one_to_one"
    )
    ready = raw.calibrated & raw.confidence_flag.eq("normal") & aligned.p_raw.notna()
    for key, spec in specs.items():
        mask = ready & raw.horizon.eq(int(key)) & raw.intermittent
        if mask.any():
            p, q = rare_quantiles(aligned.loc[mask], spec)
            raw.loc[mask, [f"q{int(v * 100)}" for v in LEVELS]] = q
            raw.loc[mask, "sale_probability"] = p
            raw.loc[mask, "validation_zero_share"] = spec["zero_floor"]
            raw.loc[mask, "quantile_method"] = "sale probability and positive portions"
    mask = ready & raw.horizon.eq(1)
    if mode != "previous" and mask.any():
        rank = recent_rank(
            history, origin, specs.get("1"), guard=mode == "weekly guard"
        )
        if rank is not None:
            day = aligned.loc[mask]
            p = all_probabilities(day, specs.get("1"))
            raw.loc[mask, "fill_target_portions"] = np.ceil(
                quantities(day, p, [rank])[:, 0]
            )
            raw.loc[mask, "prep_rank"] = rank
            raw.loc[mask, "allocation_method"] = (
                "83% portion fill"
                if mode == "target"
                else "83% portion fill with weekly guard"
            )
