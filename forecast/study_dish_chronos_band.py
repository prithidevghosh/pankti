"""Select a next-day Chronos dish forecast on earlier services and evaluate the final week."""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from engine import LEVELS, chronos
from study_dish_production import metrics
from study_india_errors import HERE, sources

DAY = pd.Timedelta(days=1)
LIVE = HERE / "reports/delhi-jalgaon-local/days.csv"
LEVEL_PCTS = (50, 75, 85, 90, 95)
GATE_PCTS = (75, 85, 95)
MEASURES = ["dish_days", "positive", "sold", "hits", "absolute", "filled", "excess", "prep_on_zero"]


def positive_sale_sizes(history, future):
    """Estimate the size of the next positive sale occasion for each dish."""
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


def whole(values):
    return np.floor(values + 0.5)


def candidates(history, date):
    values = history.to_numpy(dtype=float).T
    future = pd.DatetimeIndex([date])
    forecasts = {
        "one each": np.ones(len(values)),
        "seven-service mean": whole(history.apply(lambda s: s.dropna().tail(7).mean()).to_numpy()),
    }
    indices = {p: np.abs(LEVELS - p / 100).argmin() for p in LEVEL_PCTS}
    historical = np.nanquantile(values, np.array(LEVEL_PCTS) / 100, axis=1)
    for p, estimate in zip(LEVEL_PCTS, historical):
        forecasts[f"historical p{p}"] = whole(estimate)
    for label, mode in [("individual", "M1"), ("joint menu", "M4")]:
        quantiles = chronos(values, history.index, future, mode)[:, 0]
        for p in LEVEL_PCTS:
            forecasts[f"{label} p{p}"] = whole(quantiles[:, indices[p]])
        if mode == "M1":
            individual = quantiles

    # One model step here denotes the next sale occasion, irrespective of its date.
    # Left pad to align the last sale of each dish at the forecast origin.
    positives = [row[row > 0] for row in values]
    sizes = np.array([np.median(row) if len(row) else 0.0 for row in positives])
    for p in GATE_PCTS:
        gate = historical[LEVEL_PCTS.index(p)] >= 0.5
        forecasts[f"historical sale size, p{p} gate"] = np.where(gate, whole(sizes), 0)
    sizes = positive_sale_sizes(history, future)
    for p in GATE_PCTS:
        forecasts[f"sale size, p{p} gate"] = np.where(
            individual[:, indices[p]] >= 0.5, whole(sizes), 0
        )
    return forecasts


def select(validation, families):
    pool = validation[validation.method.str.startswith(families)]
    scores = pool.groupby("method")[["hits", "absolute"]].sum()
    return scores.sort_values(["hits", "absolute"], ascending=[False, True]).index[0]


def run(root, jalgaon, output):
    live = pd.read_csv(LIVE, parse_dates=["date"]).query("method == 'current'")
    records, choices = [], []
    for dataset, outlet, panel, _ in sources(root, jalgaon):
        benchmark = live[live.outlet == outlet].set_index("date").sort_index()
        dates = panel.dropna(how="all").index
        test = dates[-7:]
        if not test.equals(benchmark.index):
            raise ValueError(f"Release dates differ for {outlet}")
        local = []
        for phase, days in [("validation", dates[:-7][-28:]), ("test", test)]:
            if phase == "test":
                validation = pd.DataFrame(local)
                choices_by_model = {
                    "selected Chronos": select(validation, ("individual ", "joint menu ", "sale size,")),
                    "selected historical": select(validation, ("historical ",)),
                }
            for day in days:
                # Identical final-week eligibility and history window to the live benchmark.
                past = panel.loc[days[0] - 56 * DAY:day - DAY]
                hist = past.loc[:, past.count() >= 7]
                if hist.empty:
                    continue
                y = panel.loc[day, hist.columns].dropna()
                if y.empty:
                    continue
                keys = dict(dataset=dataset, outlet=outlet, date=day, phase=phase)
                if phase == "test":
                    ref = benchmark.loc[day]
                    if (len(y) != ref.dish_days or (y > 0).sum() != ref.positive
                            or not np.isclose(y.sum(), ref.sold)):
                        raise ValueError(f"Unmatched dish population for {outlet} {day}")
                    local.append(dict(keys, method="current typical", **ref[MEASURES].to_dict()))
                for method, pred in candidates(hist, day).items():
                    point = pd.Series(pred, index=hist.columns).loc[y.index]
                    row = dict(keys, method=method, **metrics(y, point))
                    local.append(row)
                    if phase == "test":
                        for label, choice in choices_by_model.items():
                            if method == choice:
                                local.append(dict(row, method=label))
        choices.append(dict(
            dataset=dataset, outlet=outlet, chronos=choices_by_model["selected Chronos"],
            historical=choices_by_model["selected historical"],
            validation_services=validation.date.nunique(),
        ))
        records.extend(local)
        print(dataset, outlet, choices_by_model, flush=True)
    totals = pd.DataFrame(records).groupby(["dataset", "phase", "method"])[MEASURES].sum().reset_index()
    totals["hit_pct"] = 100 * totals.hits / totals.positive
    totals["mae"] = totals.absolute / totals.dish_days
    output.mkdir(exist_ok=True, parents=True)
    totals.to_csv(output / "scores.csv", index=False, float_format="%.6f")
    pd.DataFrame(choices).to_csv(output / "selections.csv", index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["root", "jalgaon", "output"]:
        parser.add_argument("--" + key, type=Path, required=True)
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.output)
