"""Walk-forward ranking evaluation on the public Royale Place POS export."""
import argparse
import json
from pathlib import Path
import sys

import pandas as pd
import torch
from chronos import Chronos2Pipeline
from huggingface_hub import snapshot_download

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from replay import MODEL, REVISION, forecast_day  # noqa: E402


def load_sales(workbook):
    items = pd.read_excel(workbook, sheet_name="COMBINED_ITEM_WISE",
                          usecols=["Date", "Invoice No.", "Item Name", "Qty.", "Category"])
    bills = pd.read_excel(workbook, sheet_name="COMBINED_MASTER",
                          usecols=["Date", "Invoice No.", "Order Type", "Status"])
    rows = items.merge(bills, on="Invoice No.", suffixes=("", "_bill"), how="left",
                       validate="many_to_one", indicator=True)
    assert rows["_merge"].eq("both").all()
    rows["date"] = pd.to_datetime(rows.Date, format="mixed").dt.normalize()
    assert rows.date.eq(pd.to_datetime(rows.Date_bill, format="mixed").dt.normalize()).all()
    dine = rows[(rows["Order Type"] == "Dine In") & (rows.Status == "Success")].copy()
    assert len(dine["Invoice No."].unique()) == len(bills[(bills["Order Type"] == "Dine In") & (bills.Status == "Success")])
    assert dine["Qty."].gt(0).all()
    days = pd.DatetimeIndex(sorted(dine.date.unique()))
    assert days.equals(pd.date_range("2025-01-01", "2025-03-31"))
    dine["dish"] = (dine["Item Name"].str.strip().str.replace(r"\s+", " ", regex=True)
                    .str.replace(r"\s*\(rp\)$", "", case=False, regex=True).str.strip().str.casefold())
    food = dine[~dine.Category.isin(["Soft Beverages", "OPEN ITEM", "Mocktail", "HOOKAH"])
                & ~dine.dish.isin(["black coffee", "black tea", "hot milk"])]
    sums = food.groupby(["date", "dish"])["Qty."].sum()
    wide = sums.unstack().reindex(days).fillna(0.)
    for dish, first in food.groupby("dish").date.min().items():
        wide.loc[wide.index < first, dish] = float("nan")
    counts = {"dine_in_bills": len(dine["Invoice No."].unique()), "dine_in_lines": len(dine),
              "food_bills": len(food["Invoice No."].unique()), "food_lines": len(food),
              "food_units": float(food["Qty."].sum()), "food_dishes": wide.shape[1],
              "recorded_days": len(days), "days_with_food": food.date.nunique()}
    return wide, counts


def rankings(predictions, actual, full_actual):
    top_value, low_value = max(actual.values()), min(actual.values())
    top = sorted(k for k, v in actual.items() if v == top_value)
    low = sorted(k for k, v in actual.items() if v == low_value)
    first = min(predictions, key=lambda k: (-predictions[k], k))
    last = min(predictions, key=lambda k: (predictions[k], k))
    return {
        "first": first, "last": last, "top_hit": first in top, "low_hit": last in low,
        "top_ties": len(top), "low_ties": len(low), "discriminating": top_value > low_value,
        "whole_menu_food_sold": full_actual.max() > 0,
        "whole_menu_top_hit": actual[first] == full_actual.max(),
        "sum_abs_error": sum(abs(actual[k] - v) for k, v in predictions.items()),
        "n": len(predictions)
    }


def evaluate(model, wide, records, mode, all_active=False, *, start="2025-03-01", end="2025-03-31"):
    results = []
    for target in pd.date_range(start, end):
        # Mirror the live active-menu selection; the 84-day ledger query includes the cutoff date.
        history = wide.loc[wide.index < target].tail(84)
        volume = history.tail(28).sum(min_count=1)
        active = volume[(history.tail(14) > 0).any() & (volume > 0)]
        menu = sorted(active.index, key=lambda k: (-active[k], k))
        if not all_active:
            menu = menu[:7]
        dishes = forecast_day(model, history[menu], target, len(history), records)
        values = {d["name"]: d["median"] if d["median"] is not None else d["baseline"] for d in dishes}
        base = {d["name"]: d["baseline"] for d in dishes}
        assert set(values) == set(menu)
        truth = wide.loc[target, menu].to_dict()
        row = rankings(values, truth, wide.loc[target])
        row.update(date=target.date().isoformat(), mode=mode, actual=truth, predicted=values,
                   fallbacks=[d["name"] for d in dishes if d["median"] is None],
                   baseline=rankings(base, truth, wide.loc[target]))
        results.append(row)
    return results


def summary(rows):
    scored = [r for r in rows if r["discriminating"]]
    sold = [r for r in rows if r["whole_menu_food_sold"]]
    return {"rank_days": len(scored), "tied_all_skipped": len(rows)-len(scored),
            "top_hits": sum(r["top_hit"] for r in scored), "low_hits": sum(r["low_hit"] for r in scored),
            "unique_top_days": sum(r["top_ties"] == 1 for r in scored),
            "unique_top_hits": sum(r["top_hit"] and r["top_ties"] == 1 for r in scored),
            "unique_low_days": sum(r["low_ties"] == 1 for r in scored),
            "unique_low_hits": sum(r["low_hit"] and r["low_ties"] == 1 for r in scored),
            "uniform_chance_top": sum(r["top_ties"]/r["n"] for r in scored)/len(scored),
            "uniform_chance_low": sum(r["low_ties"]/r["n"] for r in scored)/len(scored),
            "all_menu_top_days": len(sold), "all_menu_top_hits": sum(r["whole_menu_top_hit"] for r in sold),
            "mae": sum(r["sum_abs_error"] for r in rows)/sum(r["n"] for r in rows)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("context", type=Path, help="JSON keyed by date with holiday, festival, temperature_c, rain_mm")
    parser.add_argument("output", type=Path)
    parser.add_argument("--all-active", action="store_true", help="Rank every dish sold in the prior 14 days instead of the seven shown by the app")
    args = parser.parse_args()
    torch.set_num_threads(4)
    model = Chronos2Pipeline.from_pretrained(snapshot_download(MODEL, revision=REVISION,
        allow_patterns=["config.json","model.safetensors"]), device_map="cpu")
    wide, counts = load_sales(args.workbook)
    features = json.loads(args.context.read_text())
    assert set(features) == set(wide.index.strftime("%Y-%m-%d"))
    report = {"model": MODEL, "revision": REVISION, "counts": counts, "all_active": args.all_active, "runs": {}, "scores": {}}
    for mode, keys in {"weekday": [], "weather": ["temperature_c","rain_mm"],
                       "festival": ["holiday","festival"], "both": ["holiday","festival","temperature_c","rain_mm"]}.items():
        records = {d: {"features": {k: v[k] for k in keys}} for d,v in features.items()}
        rows = evaluate(model, wide, records, mode, args.all_active)
        report["runs"][mode] = [{k:v for k,v in r.items() if k != "baseline"} for r in rows]
        scores = summary(rows)
        report["scores"][mode] = scores
        report["scores"]["baseline"] = summary([r["baseline"] for r in rows])
        print(mode, scores, flush=True)
    args.output.write_text(json.dumps(report, indent=2, default=lambda x: x.item())+"\n")
