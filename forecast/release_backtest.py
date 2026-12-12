"""Replay the release's default kitchen policy. No historical weather is fetched or substituted."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import pandas as pd

from datasets import load
from engine import data_panel
from local_calendar import CalendarSettings
from replay import read_sales
from service import forecast, recommend_portions

HERE = Path(__file__).resolve().parent
DAY = pd.Timedelta(days=1)
OUTPUT = HERE / "reports/2026-12-12-release"


def panels(root, jalgaon):
    for dataset, country in [
        ("Balaji", "IN"),
        ("Delhi", "IN"),
        ("Indonesia", "ID"),
        ("London", "GB"),
    ]:
        for outlet, panel, orders in load(root, dataset.lower()):
            state = {
                "DLF Phase 1": "HR",
                "Sector 135": "UP",
                "Vasant Kunj": "DL",
                "Shahdara": "DL",
                "Greater Kailash 2 (GK2)": "DL",
            }.get(outlet.split(" - ")[-1])
            yield dataset, outlet, panel, orders, country, state
    sys.path.insert(0, str(HERE / "benchmarks/kolkata"))
    from evaluate import load_sales
    from bistro import food_history

    yield "Jalgaon", "Jalgaon", data_panel(read_sales(jalgaon)), None, "IN", "MH"
    yield (
        "Kolkata",
        "Royale Place",
        load_sales(root / "earlier/kolkata.xlsx")[0],
        None,
        "IN",
        "WB",
    )
    yield (
        "Bistro",
        "Bistro",
        food_history(root / "earlier/bistro-orders")[0],
        None,
        "IN",
        None,
    )


def repeat_peak(panel, target):
    """Flag a recurring high-demand quarter using two complete prior calendar years."""
    matched = pd.Series(True, index=panel.columns)
    for year in [target.year - 2, target.year - 1]:
        data = panel[panel.index.year == year]
        if data.empty:
            return matched & False
        q = data.groupby(data.index.quarter)
        means = q.mean().reindex([1, 2, 3, 4])
        matched &= q.count().reindex([1, 2, 3, 4]).fillna(0).min() >= 28
        matched &= data.sum() >= 12
        matched &= means.loc[target.quarter] > 1.5 * means.drop(target.quarter).mean()
    return matched


def configuration(country, state, start, end):
    rows = []
    if country == "IN" and state:
        script = "import {calendarWindow} from './forecast/outlet-context.mjs'; console.log(JSON.stringify(calendarWindow(...process.argv.slice(1))))"
        rows = json.loads(
            subprocess.check_output(
                [
                    "node",
                    "--input-type=module",
                    "-e",
                    script,
                    state,
                    str(start.date()),
                    str(end.date()),
                    str(end.date()),
                ],
                cwd=HERE.parent,
            )
        )
    return CalendarSettings.from_settings(
        dict(
            country=country,
            state=state or ("ENG" if country == "GB" else None),
            dashboard_days=rows,
            timezone={
                "IN": "Asia/Kolkata",
                "GB": "Europe/London",
                "ID": "Asia/Jakarta",
            }[country],
        )
    )


def run(args):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for dataset, outlet, panel, orders, country, state in panels(
        args.root, args.jalgaon
    ):
        if args.only and dataset not in args.only:
            continue
        output = OUTPUT / (outlet + ".csv")
        if args.resume and output.exists():
            continue
        dates = panel.dropna(how="all").index[-7:]
        start = max(panel.index.min(), dates[0] - 56 * DAY)
        config = configuration(country, state, start, dates[-1])
        frozen = None
        records = []
        for date in dates:
            hist = panel.loc[start : date - DAY].dropna(axis=1, how="all")
            forecasted = forecast(
                outlet,
                date - DAY,
                7,
                panel=hist,
                orders=None
                if orders is None
                else orders.loc[hist.index[0] : date - DAY],
                country=config,
                frozen=frozen,
            )
            frozen = forecasted.attrs["policy"]
            issued = recommend_portions(
                outlet, date - DAY, predictions=forecasted.query("horizon == 1")
            ).set_index("item_id")
            point, prep = issued.point_estimate, issued.recommended_portions
            actual = panel.loc[date].reindex(issued.index)
            sale_rate = (hist > 0).sum() / hist.count()
            eligible = actual.notna() & point.notna() & prep.notna()
            freq = sale_rate.reindex(issued.index)
            peak = repeat_peak(panel.loc[: date - DAY], date).reindex(
                issued.index, fill_value=False
            )
            last7 = hist.apply(lambda s: s.dropna().tail(7).mean()).reindex(
                issued.index
            )
            for group, mask in {
                "all": eligible,
                "frequent": freq.ge(0.8),
                "occasional": freq.ge(0.5) & freq.lt(0.8),
                "rare": freq.lt(0.5),
                "rare_sale": freq.lt(0.5) & actual.gt(0),
                "recurring_peak": peak,
            }.items():
                use = eligible & mask
                y, p, q, base = actual[use], point[use], prep[use], last7[use]
                err = p - y
                records.append(
                    dict(
                        dataset=dataset,
                        outlet=outlet,
                        date=str(date.date()),
                        group=group,
                        n=len(y),
                        actual=y.sum(),
                        predicted=p.sum(),
                        absolute=abs(err).sum(),
                        base_absolute=abs(base - y).sum(),
                        within_one=(abs(err) <= 1).sum(),
                        filled=np.minimum(q, y).sum(),
                        surplus=(q - y).clip(lower=0).sum(),
                        total_menu_demand=panel.loc[date].sum()
                        if group == "all"
                        else np.nan,
                    )
                )
        pd.DataFrame(records).to_csv(output, index=False)
        print("Completed", dataset, outlet, flush=True)


def summarize(directory=OUTPUT):
    frames = [
        pd.read_csv(path)
        for path in sorted(directory.glob("*.csv"))
        if path.name != "summary.csv"
    ]
    d = pd.concat(frames, ignore_index=True)
    expected = {
        "Delhi": 10,
        "London": 2,
        "Indonesia": 3,
        "Balaji": 1,
        "Kolkata": 1,
        "Bistro": 1,
        "Jalgaon": 1,
    }
    assert d.groupby("dataset").outlet.nunique().to_dict() == expected
    assert d.groupby(["dataset", "outlet", "group"]).date.nunique().eq(7).all()
    assert not d.duplicated(["dataset", "outlet", "date", "group"]).any()
    fields = [
        "n",
        "actual",
        "predicted",
        "absolute",
        "base_absolute",
        "within_one",
        "filled",
        "surplus",
        "total_menu_demand",
    ]
    by = d.groupby(["dataset", "group"])[fields].sum()
    all_sets = d.groupby("group")[fields].sum()
    all_sets["dataset"] = "Combined"
    table = pd.concat([by, all_sets.reset_index().set_index(["dataset", "group"])])
    table["mae"] = table.absolute / table.n.where(table.n > 0)
    table["absolute_error_per_ordered_portion"] = table.absolute / table.actual.where(
        table.actual > 0
    )
    table["baseline_mae"] = table.base_absolute / table.n.where(table.n > 0)
    table["within_one_rate"] = table.within_one / table.n.where(table.n > 0)
    table["issued_fill"] = table.filled / table.actual.where(table.actual > 0)
    table["all_menu_fill"] = table.filled / table.total_menu_demand.where(
        table.total_menu_demand > 0
    )
    table["mean_error"] = (table.predicted - table.actual) / table.n.where(table.n > 0)
    table.to_csv(directory / "summary.csv")
    return table


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=HERE / "daily.csv")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--only", nargs="+")
    parser.add_argument("--summarize-only", action="store_true")
    parser.add_argument(
        "--weekly",
        action="store_true",
        help="Also replay the separate weekly Genpact benchmark and verify the Dhaka schema",
    )
    args = parser.parse_args()
    if not args.summarize_only:
        run(args)
        if args.weekly:
            import rare_other_sources as weekly

            weekly.ROOT, weekly.OUT = args.root, OUTPUT / "weekly"
            weekly.run(None, None, weekly_only=True)
    if not args.only:
        summarize()
