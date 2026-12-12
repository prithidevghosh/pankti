"""Score the issued typical sales and standard prep separately, on matching dish-days."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from intake import availability_history
from menu_demand import kitchen_forecast
from release_backtest import DAY, configuration
from service import forecast, recommend_portions
from study_india_errors import REFERENCE, sources


def metrics(actual, prediction):
    y, p = actual.to_numpy(dtype=float), prediction.to_numpy(dtype=float)
    if not np.isfinite(p).all() or not np.isfinite(y).all():
        raise ValueError("Missing values on scored dishes")
    pos = y > 0
    return {
        "dish_days": len(y),
        "positive": int(pos.sum()),
        "sold": y.sum(),
        "hits": int(
            (pos & (100 * p >= 85 * y - 1e-9) & (100 * p <= 105 * y + 1e-9)).sum()
        ),
        "absolute": np.abs(y - p).sum(),
        "excess": np.maximum(p - y, 0).sum(),
        "filled": np.minimum(y, p).sum(),
        "prep_on_zero": p[~pos].sum(),
    }


def run(root, jalgaon, output):
    rows = []
    prior_points = pd.read_csv(
        Path(__file__).parent / "reports/delhi-jalgaon-local/days.csv", parse_dates=["date"]
    ).query("method == 'Chronos trial'").set_index(["outlet", "date"])
    for dataset, outlet, panel, bills in sources(root, jalgaon):
        dates = panel.dropna(how="all").index[-7:]
        start = max(panel.index.min(), dates[0] - 56 * DAY)
        state = {"Jalgaon": "MH"}.get(dataset)
        if dataset == "Delhi":
            state = {
                "DLF Phase 1": "HR",
                "Sector 135": "UP",
                "Vasant Kunj": "DL",
                "Shahdara": "DL",
                "Greater Kailash 2 (GK2)": "DL",
            }.get(outlet.split(" - ")[-1])
        cfg = configuration("IN", state, start, dates[-1])
        policy = None
        saved = (
            pd.read_csv(
                REFERENCE / "production" / f"{outlet}.csv", parse_dates=["date"]
            )
            .query("policy == 'updated'")
            .set_index("date")
        )
        for date in dates:
            origin = date - DAY
            recorded_sales = panel.loc[start:origin].dropna(axis=1, how="all")
            # These historical exports have no attributable item-level availability logs.
            hist = availability_history(recorded_sales, [], origin)
            raw = forecast(
                outlet,
                origin,
                7,
                panel=hist,
                country=cfg,
                frozen=policy,
                orders=bills.loc[hist.index[0] : origin]
                if dataset == "Delhi"
                else None,
            )
            policy = raw.attrs["policy"]
            issued = recommend_portions(
                outlet, origin, predictions=raw.query("horizon == 1")
            )
            sheet = kitchen_forecast(
                issued, hist, origin, {}, recorded_sales=recorded_sales
            ).set_index("item_id")
            valid = sheet.recommended_portions.notna() & sheet.typical_portions.notna()
            actual = panel.loc[date].reindex(sheet.index[valid]).dropna()
            ref = saved.loc[date]
            for label, col in [
                ("production typical", "typical_portions"),
                ("production prep", "recommended_portions"),
            ]:
                result = metrics(actual, sheet.loc[actual.index, col])
                if result["dish_days"] != ref.n or not np.isclose(
                    result["sold"], ref.actual
                ):
                    raise ValueError(
                        f"Benchmark dish population differs for {outlet} {date}"
                    )
                if label == "production typical" and not np.isclose(
                    result["absolute"], prior_points.loc[(outlet, date), "absolute"], atol=0.05
                ):
                    raise ValueError(f"Point replay differs for {outlet} {date}")
                if label == "production prep" and not np.allclose(
                    [result["filled"], result["excess"]],
                    [ref.filled, ref.surplus],
                    atol=0.05,
                ):
                    raise ValueError(f"Prep replay differs for {outlet} {date}")
                rows.append(
                    dict(
                        dataset=dataset,
                        outlet=outlet,
                        date=date.date(),
                        method=label,
                        **result,
                    )
                )
        print(dataset, outlet, flush=True)
    pd.DataFrame(rows).to_csv(output, index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["root", "jalgaon", "output"]:
        parser.add_argument("--" + key, type=Path, required=True)
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.output)
