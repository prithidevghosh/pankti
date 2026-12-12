"""Walk-forward calibration of whether to issue Chronos's existing positive dish quantity."""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.special import expit

from engine import LEVELS, chronos
from menu_demand import DAY
from study_dish_chronos_band import positive_sale_sizes
from release_backtest import panels
from study_dish_production import metrics

FEATURES = ["binary_chronos", "count_chronos", "long_rate", "recent_rate", "weekday_rate",
            "last_sold", "log_size", "size_match"]
RANKINGS = ["binary_chronos", "historical", "fitted"]
PREVIOUS = "former Chronos trial (p95)"


def signals(history, target):
    """Only completed dates enter features, the historical size check and the size forecast."""
    values = history.to_numpy(dtype=float).T
    future = pd.DatetimeIndex([target])
    sale = np.where(np.isfinite(values), (values > 0).astype(float), np.nan)
    # Batch independent series. The binary series asks about occurrence directly.
    combined = chronos(np.r_[values, sale], history.index, future)[:, 0]
    counts, binary = np.split(combined, 2)
    sizes = np.floor(positive_sale_sizes(history, future) + 0.5)
    quantile_grid = np.r_[0, LEVELS, 1]
    binary = np.clip(binary[:, [0, *range(len(LEVELS)), -1]], 0, 1)
    prob = np.trapezoid(binary, x=quantile_grid, axis=1)
    inside = ((sizes[:, None] * 100 >= 85 * values - 1e-9)
              & (sizes[:, None] * 100 <= 105 * values + 1e-9) & (values > 0))
    days = (target - history.index).days.to_numpy()
    freq = (np.nansum(sale, axis=1) + 1) / (np.isfinite(sale).sum(axis=1) + 2)

    def smoothed(weights):
        return (np.nansum(sale * weights, axis=1) + 4 * freq) / (
            np.isfinite(sale) @ weights + 4)

    last = np.min(np.where(sale == 1, days, 90), axis=1)
    match = (inside.sum(axis=1) + 1) / (np.nansum(sale, axis=1) + 2)
    # Approximate probability of at least half a portion from the daily count quantiles.
    weights = np.diff(np.r_[0, (LEVELS[1:] + LEVELS[:-1]) / 2, 1])
    return pd.DataFrame(dict(
        size=sizes, old=counts[:, -1] >= 0.5, binary_chronos=prob,
        count_chronos=(counts >= 0.5) @ weights, long_rate=freq,
        recent_rate=smoothed(np.exp2(-days / 7)),
        weekday_rate=smoothed((history.index.day_of_week == target.weekday()).astype(float)),
        last_sold=np.exp2(-last / 7), log_size=np.log1p(sizes), size_match=match,
    ), index=history.columns)


def occurrence_model(past):
    """Regularized, outlet-specific probability model trained on earlier observed sales."""
    if not past:
        return None
    data = pd.concat(past)
    y = (data.actual.to_numpy() > 0).astype(float)
    if len(y) < 30 or len(np.unique(y)) < 2:
        return None
    x = np.column_stack([np.ones(len(y)), data[FEATURES]])
    penalty = np.r_[0, np.full(len(FEATURES), 2.)]

    def objective(b):
        logits = x @ b
        loss = np.sum(np.logaddexp(0, logits) - y * logits) + (penalty * b) @ b / 2
        return loss, x.T @ (expit(logits) - y) + penalty * b

    fit = minimize(objective, np.zeros(x.shape[1]), jac=True, method="L-BFGS-B")
    if not fit.success:
        raise RuntimeError(fit.message)
    return fit.x


def rank_dishes(rows, model):
    # Expected chance of a band hit per expected portion forecast on a zero-sale day.
    history = (rows.weekday_rate + rows.recent_rate + rows.long_rate) / 3
    fitted = history if model is None else expit(model[0] + rows[FEATURES] @ model[1:])
    for name, p in zip(RANKINGS, [rows.binary_chronos, history, fitted]):
        p = np.clip(p, 0.001, 0.999)
        rows[name + "_score"] = p * rows.size_match / ((1 - p) * rows["size"].clip(lower=1))
    return rows


def options(validation):
    """Sweep attainable thresholds, including abstention and ties, on validation only."""
    candidates = []
    for name in RANKINGS:
        ranked = validation[validation["size"] > 0].sort_values(name + "_score", ascending=False)
        point = ranked["size"]
        y = ranked.actual
        per = pd.DataFrame({
            "threshold": ranked[name + "_score"],
            "hits": (y.gt(0) & (100 * point >= 85 * y - 1e-9) & (100 * point <= 105 * y + 1e-9)).astype(int),
            "zero": point.where(y.eq(0), 0),
        })
        prefix = per.groupby("threshold").sum().sort_index(ascending=False).cumsum().reset_index()
        candidates.append(prefix.assign(ranking=name))
    candidates.append(pd.DataFrame([dict(threshold=np.inf, hits=0, zero=0, ranking="historical")]))
    return pd.concat(candidates, ignore_index=True)


def choose(candidates, limit):
    feasible = candidates[candidates.zero <= limit]
    return feasible.sort_values(["hits", "zero", "threshold"], ascending=[False, True, False]).iloc[0]


def run(root, jalgaon, output):
    days, rules = [], []
    for ds, outlet, panel, *_ in panels(root, jalgaon):
        dates = panel.dropna(how="all").index
        test = dates[-7:]
        nval = min(21, max(7, (len(dates) - 14) // 3))
        val = dates[-7-nval:-7]
        train = dates[:-7-nval][-42:]
        past, validation = [], []
        for stage, block in [("train", train), ("validation", val), ("test", test)]:
            if stage == "test":
                v = pd.concat(validation, ignore_index=True)
                old_zero = float(v.loc[v.old & v.actual.eq(0), "size"].sum())
                thresholds = options(v)
                incumbent = metrics(v.actual, v["size"].where(v.old, 0))
                thresholds = pd.concat([
                    thresholds,
                    pd.DataFrame([dict(threshold=0.5, hits=incumbent["hits"], zero=old_zero,
                                       ranking="old")]),
                ], ignore_index=True)
                selected = {}
                for name, budget in [("same validation budget", old_zero),
                                     ("reduced zero-day portions", 0.8 * old_zero),
                                     ("zero on validation", 0.)]:
                    rule = choose(thresholds, budget)
                    selected[name] = rule
                    rules.append(dict(dataset=ds, outlet=outlet, method=name,
                                      validation_end=val[-1].date(), test_start=test[0].date(),
                                      ranking=rule.ranking, threshold=rule.threshold,
                                      budget=budget, validation_zero=rule.zero))
                model = occurrence_model(past)
            for date in block:
                origin = date - DAY
                start = max(block[0] - 56 * DAY, origin - 62 * DAY)
                h = panel.loc[start:origin]
                h = h.loc[:, h.count() >= 7]
                if h.empty:
                    continue
                row = signals(h, date)
                if stage == "validation":
                    row = rank_dishes(row, occurrence_model(past))
                if stage == "test":
                    row = rank_dishes(row, model)
                row["actual"] = panel.loc[date, row.index]
                row = row.dropna(subset=["actual"])
                if stage != "test":
                    past.append(row)
                    if stage == "validation":
                        validation.append(row)
                    continue
                gates = {PREVIOUS: row.old, "perfect sale decision (hindsight)": row.actual.gt(0)}
                for name, rule in selected.items():
                    gates[name] = (row.old if rule.ranking == "old"
                                   else row[rule.ranking + "_score"] >= rule.threshold)
                for name, gate in gates.items():
                    pred = row["size"].where(gate, 0)
                    score = metrics(row.actual, pred)
                    days.append(dict(dataset=ds, outlet=outlet, date=date.date(), method=name,
                                     false_sale_calls=int((pred.gt(0) & row.actual.eq(0)).sum()),
                                     **score))
        print(ds, outlet, flush=True)
    daily = pd.DataFrame(days)
    reference = Path(__file__).parent / "reports/delhi-jalgaon-local/days.csv"
    keys = ["dataset", "outlet", "date"]
    totals = ["dish_days", "positive", "hits", "absolute", "sold", "prep_on_zero"]
    before = daily[daily.method.eq(PREVIOUS)].copy()
    before["date"] = before.date.astype(str)
    prior = pd.read_csv(reference).query("method == 'Chronos trial'")
    pd.testing.assert_frame_equal(
        before.set_index(keys)[totals].sort_index(),
        prior.set_index(keys)[totals].sort_index(), check_dtype=False,
    )
    output.mkdir(parents=True, exist_ok=True)
    daily.to_csv(output / "days.csv", index=False)
    pd.DataFrame(rules).to_csv(output / "rules.csv", index=False)
    scores = daily.groupby(["dataset", "method"]).sum(numeric_only=True)
    scores["hit_pct"] = 100 * scores.hits / scores.positive
    scores["mae"] = scores.absolute / scores.dish_days
    scores.to_csv(output / "scores.csv", float_format="%.6f")
    print(scores[["hits","positive","hit_pct","prep_on_zero","false_sale_calls","mae"]].round(3))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ["root", "jalgaon", "output"]:
        parser.add_argument("--" + field, type=Path, required=True)
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.output)
