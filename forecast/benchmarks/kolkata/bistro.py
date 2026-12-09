"""Sales-only external check on the anonymized bistro. Read only nonpersonal POS fields."""
import argparse
import json
from pathlib import Path

import pandas as pd
from evaluate import MODEL, REVISION, Chronos2Pipeline, evaluate, snapshot_download, summary, torch

FOOD_CATEGORIES = (r"\b(?:appeti[sz]ers?|appertizers?|breads?|biryani|pilaf|main courses?|butter chicken|"
                   r"desserts?|kebab|pizza|pasta|rice|noodles?|salads?|sizzlers?|soups?|small plates?|"
                   r"large plates?|indian combo|main combo|starters?|side dish(?:es)?|sides)\b")
COLUMNS = ["Order Type", "Status", "Date", "Item", "Qty.", "Category", "Invoice No.", "Area"]


def food_history(folder):
    daily, bill_count, line_count = [], 0, 0
    for path in sorted(folder.glob("*.xlsx")):
        sheets = pd.read_excel(path, sheet_name=None, usecols=lambda k: k in COLUMNS)
        for sheet in sheets.values():
            if "Order Type" not in sheet:
                continue
            dine = sheet.loc[(sheet["Order Type"] == "Dine In") & (sheet.Status == "Success")
                             & sheet.Area.isin(["Restaurant", "LOUNGE"])].copy()
            dine = dine[dine.Item.notna() & pd.to_numeric(dine["Qty."],errors="coerce").gt(0)].copy()
            dine["date"] = pd.to_datetime(dine.Date).dt.normalize()
            bill_count += len(dine[["date", "Invoice No."]].drop_duplicates())
            line_count += len(dine)
            dine["dish"] = dine.Item.str.strip().str.casefold()
            food = dine[dine.Category.str.casefold().str.replace(r"\s+", " ", regex=True)
                        .str.contains(FOOD_CATEGORIES, regex=True, na=False)]
            daily.append(food.groupby(["date", "dish"])["Qty."].sum())
    sales = pd.concat(daily).groupby(level=[0,1]).sum().unstack()
    assert sales.index.equals(pd.date_range("2023-01-01","2024-12-31"))
    first = sales.apply(pd.Series.first_valid_index)
    sales = sales.fillna(0.)
    for dish, day in first.items():
        sales.loc[sales.index < day, dish] = float("nan")
    return sales, bill_count, line_count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("order_folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    wide, bills, lines = food_history(args.order_folder)
    torch.set_num_threads(4)
    path = snapshot_download(MODEL, revision=REVISION, allow_patterns=["config.json","model.safetensors"])
    model = Chronos2Pipeline.from_pretrained(path, device_map="cpu")
    rows = evaluate(model, wide, {}, "weekday", start="2024-11-02", end="2024-12-31")
    result = {"revision": REVISION, "days_in_source": len(wide), "dine_in_bills": bills,
              "dine_in_lines": lines, "food_items": wide.shape[1], "food_units": wide.sum().sum(),
              "chronos": summary(rows), "baseline": summary([r["baseline"] for r in rows])}
    args.output.write_text(json.dumps(result, indent=2, default=lambda x: x.item())+"\n")
