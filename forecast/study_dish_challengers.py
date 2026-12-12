"""Next-day, dish-first forecasts with a fixed, prospective kitchen budget."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from local_calendar import features
from release_backtest import DAY, configuration
from study_dish_production import metrics
from study_india_errors import HERE, REFERENCE, sources


def choose_batches(utilities, budget):
    """Maximize total expected utility with at most the available number of portions."""
    best = np.zeros(budget + 1)
    choices = np.zeros((len(utilities), budget + 1), dtype=int)
    for i, options in enumerate(utilities):
        updated = best.copy()
        for q, value in enumerate(options[1 : budget + 1], start=1):
            candidate = best[:-q] + value
            take = candidate > updated[q:] + 1e-12
            updated[q:] = np.where(take, candidate, updated[q:])
            choices[i, q:][take] = q
        best = updated
    out = np.zeros(len(utilities), dtype=int)
    remaining = budget
    for i in reversed(range(len(utilities))):
        out[i] = choices[i, remaining]
        remaining -= out[i]
    return out


def plans(history, weights, budget):
    """Estimate a count distribution per dish. Missing observations carry no weight."""
    values = history.to_numpy(dtype=float)
    valid = np.isfinite(values)
    mass = weights @ valid
    filled = np.nan_to_num(values)
    hit_proposals = []
    marginal_units = []
    marginal_sales = []
    for quantity in range(1, int(np.ceil(filled.max())) + 1):
        hit_prob = (
            weights
            @ (
                valid
                & (100 * quantity >= 85 * filled - 1e-9)
                & (100 * quantity <= 105 * filled + 1e-9)
            )
            / mass
        )
        hit_proposals.append(hit_prob)
        extra_sale = weights @ np.clip(filled - (quantity - 1), 0, 1) / mass
        marginal_sales.append(extra_sale)
        marginal_units.extend(
            (prob, quantity, index) for index, prob in enumerate(extra_sale) if prob > 0
        )
    n = len(mass)
    target = np.zeros(n)
    if hit_proposals:
        probabilities = np.stack(hit_proposals)
        sizes = probabilities.argmax(axis=0) + 1
        chance = probabilities.max(axis=0)
        # Budget the usual positive batch by probability of a hit per portion.
        remaining = budget
        for i in np.argsort(-chance / sizes, kind="stable"):
            if chance[i] > 0 and sizes[i] <= remaining:
                target[i] = sizes[i]
                remaining -= sizes[i]
    cover = np.zeros(n)
    # The next unit goes to the dish most likely to sell it. Smaller unit index wins ties.
    marginal_units.sort(key=lambda unit: (-unit[0], unit[1], unit[2]))
    for _, _, i in marginal_units[:budget]:
        cover[i] += 1
    joint = np.zeros(n)
    if hit_proposals:
        q = np.arange(1, len(hit_proposals) + 1)[:, None]
        served = np.cumsum(marginal_sales, axis=0)
        # Illustrative tradeoff: one point per filled portion or hit and a 0.1-point
        # penalty per surplus portion. The same weights apply at every outlet.
        utility = served + np.stack(hit_proposals) - 0.1 * (q - served)
        options = np.vstack([np.zeros(n), utility]).T
        joint = choose_batches(options, budget)
    return tuple(
        pd.Series(values, index=history.columns) for values in (target, cover, joint)
    )


def run(root, jalgaon, saved_days):
    references = pd.read_csv(saved_days, parse_dates=["date"]).query(
        "method == 'production'"
    )
    records = []
    for ds, outlet, panel, _ in sources(root, jalgaon):
        ref = references[references.outlet.eq(outlet)].set_index("date")
        issued = (
            pd.read_csv(
                REFERENCE / "production" / f"{outlet}.csv", parse_dates=["date"]
            )
            .query("policy=='updated'")
            .set_index("date")
        )
        dates = panel.dropna(how="all").index
        state = {"Jalgaon": "MH", "Kolkata": "WB"}.get(ds)
        if ds == "Delhi":
            state = {
                "DLF Phase 1": "HR",
                "Sector 135": "UP",
                "Vasant Kunj": "DL",
                "Shahdara": "DL",
                "Greater Kailash 2 (GK2)": "DL",
            }.get(outlet.split(" - ")[-1])
        cfg = configuration("IN", state, dates[0], dates[-1])
        for date, row in ref.iterrows():
            i = dates.get_loc(date)
            week_start = dates[len(dates) - 7 * ((len(dates) - i + 6) // 7)]
            prior = panel.loc[week_start - 56 * DAY : date - DAY].dropna(how="all")
            hist = prior.loc[:, prior.count() >= 7].tail(56)
            actual = panel.loc[date, hist.columns].dropna()
            if len(actual) != row.dishes or not np.isclose(
                actual.sum(), row.actual_scored
            ):
                raise ValueError(f"Unmatched historical population {outlet} {date}")
            w = np.exp2(-(date - hist.index).days.to_numpy() / 28) * (
                1 + (hist.index.day_of_week == date.day_of_week).astype(int)
            )
            flags = features(
                hist.index.append(pd.DatetimeIndex([date])), date - DAY, cfg
            )
            special = flags["state_holiday"].astype(bool) | np.asarray(
                flags.get("listed_festival", False), dtype=bool
            )
            # Match special days when tomorrow is a listed holiday; ordinary days keep the control weights.
            calendar_w = w * (1 + special[:-1].astype(int)) if special[-1] else w
            capacity = int(
                np.floor(prior.sum(axis=1, min_count=1).tail(7).mean() + 0.5)
            )
            batch, cover, joint = plans(hist, w, capacity)
            cal_batch, _, _ = (
                plans(hist, calendar_w, capacity)
                if special[-1]
                else (batch, None, None)
            )
            methods = {
                "one each (diagnostic)": pd.Series(1.0, index=hist.columns),
                "rounded seven-service mean": np.floor(
                    hist.apply(lambda c: c.dropna().tail(7).mean()) + 0.5
                ),
                "sale-size batches": batch,
                "sale-size batches with calendar": cal_batch,
                "fill-first allocation": cover,
                "joint hit-fill-surplus": joint,
            }
            if date in issued.index:
                cap = int(issued.loc[date, "prepared"])
                same_target, same_cover, same_joint = plans(hist, w, cap)
                methods.update(
                    {
                        "sale-size batches at production budget": same_target,
                        "fill-first at production budget": same_cover,
                        "joint at production budget": same_joint,
                    }
                )
            for name, plan in methods.items():
                score = metrics(actual, plan.reindex(actual.index))
                records.append(
                    dict(
                        dataset=ds,
                        period="final seven" if date in issued.index else "earlier",
                        method=name,
                        holiday=int(special[-1]),
                        menu_sold=row.actual_total,
                        **score,
                    )
                )
    sums = (
        pd.DataFrame(records)
        .groupby(["dataset", "period", "method"], as_index=False)
        .sum(numeric_only=True)
    )
    return sums


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["root", "jalgaon", "output"]:
        parser.add_argument("--" + key, type=Path, required=True)
    parser.add_argument(
        "--saved-days",
        type=Path,
        default=HERE / "reports/2026-12-12-india-errors/days.csv",
    )
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.saved_days).to_csv(args.output, index=False)
