"""Replay the local forecast command from sales input to next-service JSON on Delhi and Jalgaon."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import pandas as pd

from release_backtest import DAY, configuration, panels
from service import main as forecast_command
from study_dish_production import metrics


def compare_outlet(dataset, outlet, panel, orders, country, state, work):
    dates = panel.dropna(how="all").index[-7:]
    start = max(panel.index.min(), dates[0] - 56 * DAY)
    calendar = configuration(country, state, start, dates[-1])
    settings = dict(country=country, state=state, dashboard_days=json.loads(calendar.dashboard_json))
    for date in dates:
        origin = date - DAY
        history = panel.loc[start:origin].dropna(axis=1, how="all")
        history.rename_axis(index="date", columns="dish").stack().dropna().rename("quantity").to_csv(work / "daily.csv")
        args = [
            "--input", str(work / "daily.csv"), "--output", str(work / "next.json"),
            "--settings", str(work / "settings.json"), "--restaurant", outlet,
            "--source", dataset, "--as-of", str(origin.date()),
        ]
        if orders is not None:
            orders.loc[start:origin].rename_axis("date").rename("orders").to_csv(work / "orders.csv")
            args.extend(["--orders", str(work / "orders.csv")])
        expected = panel.loc[date, history.columns[history.count() >= 7]].dropna()
        for label, switches in [("current", []), ("Chronos trial", ["--trial-dish-forecast"])]:
            (work / "settings.json").write_text(json.dumps(settings))
            forecast_command(args + switches)
            bundle = json.loads((work / "next.json").read_text())
            sheet = bundle["nextService"]
            if sheet["date"] != str(date.date()) or sheet["asOf"] != str(origin.date()):
                raise ValueError(f"Forecast date mismatch for {outlet} {date}")
            dishes = pd.DataFrame(sheet["dishes"]).set_index("itemId")
            if not dishes.index.is_unique or set(dishes.index) != set(expected.index):
                raise ValueError(f"Different dish populations for {outlet} {date}")
            dishes = dishes.reindex(expected.index)
            if not switches:
                # The trial reuses this origin's fitted policy. No target sales enter the fit.
                settings["frozen_policy"] = bundle["forecastPolicy"]
                standard_prep = dishes.plans.to_dict()
            elif (dishes.plans.to_dict() != standard_prep or
                  not dishes.typicalMethod.eq("Chronos sale-size trial (p95 gate)").all()):
                raise ValueError(f"Trial estimator or kitchen plan mismatch for {outlet} {date}")
            score = metrics(expected, dishes.pointEstimate)
            yield dict(dataset=dataset, outlet=outlet, date=date.date(), method=label, **score)


def run(root, jalgaon, output):
    rows = []
    with TemporaryDirectory() as tmp:
        for inputs in panels(root, jalgaon):
            rows.extend(compare_outlet(*inputs, Path(tmp)))
            print(inputs[0], inputs[1], flush=True)
    by_day = pd.DataFrame(rows)
    if by_day.duplicated(["outlet", "date", "method"]).any():
        raise ValueError("Duplicate forecast scores")
    scores = by_day.groupby(["dataset", "method"]).sum(numeric_only=True)
    scores["hit_pct"] = 100 * scores.hits / scores.positive
    scores["mae"] = scores.absolute / scores.dish_days
    output.mkdir(parents=True, exist_ok=True)
    by_day.to_csv(output / "days.csv", index=False)
    scores.to_csv(output / "scores.csv", float_format="%.6f")
    print(scores[["hits", "positive", "hit_pct", "mae"]].round(3))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=Path("forecast/daily.csv"))
    parser.add_argument("--output", type=Path, default=Path(".data/forecast-evaluation"))
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.output)
