"""Compare weekday and recent sales against the saved India release predictions."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from benchmarks.kolkata.evaluate import load_sales
from datasets import load
from engine import chronos, data_panel
from menu_demand import distribution, kitchen_forecast
from release_backtest import configuration
from replay import read_sales
from service import forecast, recommend_portions

HERE = Path(__file__).resolve().parent
REFERENCE = HERE / "reports" / "2026-12-12-menu-demand"


def sources(root, jalgaon):
    for outlet, panel, bills in load(root, "delhi"):
        yield "Delhi", outlet, panel, bills
    book = root / "earlier/kolkata.xlsx"
    panel, _ = load_sales(book)
    invoices = pd.read_excel(
        book,
        sheet_name="COMBINED_MASTER",
        usecols=["Date", "Invoice No.", "Order Type", "Status"],
    )
    dine_in = invoices.loc[
        invoices["Order Type"].eq("Dine In") & invoices.Status.eq("Success")
    ]
    dates = pd.to_datetime(dine_in.Date, format="mixed").dt.normalize()
    bills = dine_in.groupby(dates)["Invoice No."].nunique()
    yield "Kolkata", "Royale Place", panel, bills
    yield "Jalgaon", "Jalgaon", data_panel(read_sales(jalgaon)), None


def score(summary, method, predicted_total, dish_absolute):
    actual = summary["actual_total"]
    miss = abs(predicted_total - actual)
    if not np.isfinite(predicted_total):
        raise ValueError(f"Missing {method} forecast on {summary}")
    return dict(
        **summary,
        method=method,
        predicted_total=predicted_total,
        total_absolute=miss,
        percent_error=100 * miss / actual if actual > 0 else np.nan,
        inside_band=(0.90 * actual <= predicted_total <= 1.05 * actual)
        if actual > 0
        else np.nan,
        dish_absolute=dish_absolute,
    )


def forecast_total(series, date):
    if series.count() < 14:
        return series.dropna().tail(7).mean()
    return float(
        chronos(series.to_numpy()[None], series.index, pd.date_range(date, periods=7))[
            0, 0, 2
        ]
    )


def previous_jalgaon_dishes(outlet, date, panel, config, policy):
    origin = date - pd.Timedelta(days=1)
    issued = forecast(outlet, origin, 7, panel=panel, country=config, frozen=policy)
    proposed = recommend_portions(
        outlet, origin, predictions=issued.query("horizon == 1")
    )
    typical = (
        kitchen_forecast(proposed, panel, origin, {})
        .set_index("item_id")
        .typical_portions
    )
    return typical.dropna(), issued.attrs["policy"]


def replay(dataset, outlet, panel, bills):
    reference = pd.read_csv(
        REFERENCE / "production" / f"{outlet}.csv", parse_dates=["date"]
    )
    saved = reference.query("policy == 'updated'").set_index("date")
    dates = panel.dropna(how="all").index
    if not dates[-7:].equals(saved.index):
        raise ValueError(f"Release dates differ for {outlet}")
    weeks = [("previous week", dates[-14:-7]), ("release week", dates[-7:])]
    for weeks_back in range(3, 9):
        end = len(dates) - 7 * (weeks_back - 1)
        if end - 7 >= 14:
            group = "older weeks" if weeks_back <= 6 else "additional earlier check"
            weeks.append((group, dates[end - 7 : end]))
    for window, evaluation in weeks:
        start = evaluation[0] - pd.Timedelta(days=56)
        policy = None
        jalgaon_replay = dataset == "Jalgaon" and window == "previous week"
        if jalgaon_replay:
            config = configuration(
                "IN", "MH", max(start, panel.index.min()), evaluation[-1]
            )
        for date in evaluation:
            prior = panel.loc[(panel.index >= start) & (panel.index < date)]
            history = prior.dropna(how="all")
            eligible = history.columns[history.count() >= 7]
            if not len(eligible):
                # The production service has no numerical dish forecast for this origin.
                if date in saved.index:
                    raise ValueError(f"Unexpected empty release menu for {outlet}")
                continue
            actual = panel.loc[date, eligible].dropna()
            sales = history[eligible]
            total_history = history.sum(axis=1, min_count=1)
            # Use calendar-day spacing, including unknown services, as production does.
            model_panel = prior[eligible]
            model_totals = model_panel.loc[date - pd.Timedelta(days=63) :].sum(
                axis=1, min_count=1
            )
            if model_totals.count() >= 14:
                production_total = forecast_total(model_totals, date)
            else:
                production_total = distribution(model_panel, date)[0].sum()
            recent = total_history.tail(14).median()
            weekday = total_history[
                total_history.index.day_of_week == date.day_of_week
            ].tail(8)
            # Two recent-history pseudo-observations reduce reliance on a sparse weekday.
            total = (weekday.sum() + 2 * recent) / (len(weekday) + 2)
            # A median limits the influence of isolated large orders on a typical dish.
            typical = sales.tail(28).median().fillna(sales.median())
            simple = sales.apply(lambda col: col.dropna().tail(7).mean())
            summary = {
                "dataset": dataset,
                "outlet": outlet,
                "date": date.date(),
                "window": window,
                "actual_total": panel.loc[date].sum(),
                "dishes": len(actual),
                "actual_scored": actual.sum(),
            }
            yield score(
                summary, "seven-day", simple.sum(), (simple - actual).abs().sum()
            )
            yield score(
                summary, "weekday + recent", total, (typical - actual).abs().sum()
            )
            production_error = np.nan
            whole_menu = prior.sum(axis=1, min_count=1)
            all_items_forecast = forecast_total(whole_menu, date)
            yield score(summary, "whole-menu total", all_items_forecast, np.nan)
            if bills is not None:
                past_bills = bills.reindex(whole_menu.index)
                recent_dates = whole_menu.dropna().index.intersection(
                    past_bills.dropna().index
                )[-28:]
                portions_per_bill = (
                    whole_menu[recent_dates].sum() / past_bills[recent_dates].sum()
                )
                forecast_bills = forecast_total(past_bills, date)
                yield score(
                    summary,
                    "bill count x portions per bill",
                    forecast_bills * portions_per_bill,
                    np.nan,
                )
                daily_bill_size = whole_menu[recent_dates] / past_bills[recent_dates]
                yield score(
                    summary,
                    "bill count x median daily bill size",
                    forecast_bills * daily_bill_size.median(),
                    np.nan,
                )
            if date in saved.index:
                record = saved.loc[date]
                if (
                    record.n != len(actual)
                    or not np.isclose(record.actual, actual.sum())
                    or not np.isclose(record.demand, summary["actual_total"])
                ):
                    raise ValueError(
                        f"Release scoring population differs for {outlet} on {date}"
                    )
                if not np.isclose(production_total, record.expected, atol=0.05):
                    raise ValueError(
                        f"Volume replay differs for {outlet} on {date}: "
                        f"{production_total} vs {record.expected}"
                    )
                production_total = record.expected
                production_error = record.absolute
            if jalgaon_replay:
                typical_issued, policy = previous_jalgaon_dishes(
                    outlet, date, prior.dropna(axis=1, how="all"), config, policy
                )
                if set(typical_issued.index) != set(actual.index):
                    raise ValueError(f"Jalgaon menu mismatch on {date}")
                production_error = (typical_issued - actual).abs().sum()
            yield score(summary, "production", production_total, production_error)
            yield score(
                summary,
                "50/50 outlet blend",
                (production_total + total) / 2,
                production_error,
            )


def summarize(results):
    results = pd.concat(
        [results, results.assign(window="all scored dates")], ignore_index=True
    )
    rows = []
    for (dataset, window, method), g in results.groupby(
        ["dataset", "window", "method"]
    ):
        dish_scores = g.dropna(subset=["dish_absolute"])
        has_dish_scores = not dish_scores.empty
        rows.append(
            {
                "dataset": dataset,
                "window": window,
                "method": method,
                "days": len(g),
                "dish_scored_days": len(dish_scores),
                "dish_mae": (
                    dish_scores.dish_absolute.sum() / dish_scores.dishes.sum()
                    if has_dish_scores
                    else np.nan
                ),
                "dish_wape": (
                    100
                    * dish_scores.dish_absolute.sum()
                    / dish_scores.actual_scored.sum()
                    if has_dish_scores
                    else np.nan
                ),
                "outlet_mae": g.total_absolute.mean(),
                "outlet_wape": 100 * g.total_absolute.sum() / g.actual_total.sum(),
                "outlet_mape": g.percent_error.mean(),
                "positive_days": g.percent_error.count(),
                "band_hits": int(g.inside_band.eq(True).sum()),
            }
        )
    return pd.DataFrame(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--jalgaon", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    records = [
        row
        for dataset, outlet, panel, bills in sources(args.root, args.jalgaon)
        for row in replay(dataset, outlet, panel, bills)
    ]
    results = pd.DataFrame(records)
    args.output.mkdir(exist_ok=True, parents=True)
    results.to_csv(args.output / "days.csv", index=False)
    summary = summarize(results)
    summary.to_csv(args.output / "scores.csv", index=False, float_format="%.6f")
    print(summary.round(2).to_string(index=False))
