"""Full 90-day-context model comparisons on the two independent transfer datasets."""

import zipfile
import pandas as pd
from datasets import load
from evaluate_service import run


def category_orders(root, panel, counts):
    with zipfile.ZipFile(root / "indonesia-all.zip") as z:
        products = pd.read_csv(
            z.open("Anonymous Transactional Dataset/Products.csv"), sep=";"
        )
    labels = (
        (
            products.ProductName
            + products.Variant.fillna("").map(
                lambda value: " (" + value + ")" if value else ""
            )
        )
        .str.strip()
        .str.lower()
    )
    lookup = dict(zip(labels, products.Category))
    grouped = {"orders": counts}
    for category in products.Category.dropna().unique():
        ids = [name for name in panel if lookup.get(name) == category]
        if ids:
            grouped["category_" + category] = panel[ids].sum(axis=1, min_count=1)
    return pd.DataFrame(grouped, index=panel.index)


def study(root, out):
    for dataset, country in [("indonesia", "ID"), ("london", "GB")]:
        for name, panel, counts in load(root, dataset):
            related = (
                category_orders(root, panel, counts)
                if dataset == "indonesia"
                else counts
            )
            run(
                panel,
                related,
                name,
                country,
                out / dataset / name / "90",
                90,
                ["M1", "M2", "M4", "M5", "M4_calendar", "M5_calendar"],
            )


if __name__ == "__main__":
    from pathlib import Path

    study(Path(".data/rebuild"), Path("forecast/reports/2026-12-12"))
