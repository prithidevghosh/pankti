"""Download checked source files, run the prespecified study, then produce an owner report."""

import argparse
from datetime import datetime
from zoneinfo import ZoneInfo
import hashlib
import importlib.metadata
import json
from pathlib import Path
import urllib.request
import zipfile
from xml.etree import ElementTree
import pandas as pd
from datasets import load
from engine import REVISION
from evaluate_service import run

SOURCES = {
    "delhi.csv": (
        "https://raw.githubusercontent.com/anushka123416-cell/food-delivery-order-analysis/main/order_history_kaggle_data.csv",
        "ca13b4cb8ce6cd57c5be6af7b0c1d19fc983008ffcb48321739d22d5e20100d6",
    ),
    "london.zip": (
        "https://www.kaggle.com/api/v1/datasets/download/henslersoftware/19560-indian-takeaway-orders",
        "70bc84c302ecedae25fbc5c680ffaa6e327dd3e79ecf55f3fa2f2adaa204cdb4",
    ),
    "balaji.zip": (
        "https://www.kaggle.com/api/v1/datasets/download/rajatsurana979/fast-food-sales-report",
        "3b1a3fa2ecf503a2174b4e350c11fa4997aeb9db453b87bd80bcaeda9a00f32e",
    ),
    "indonesia-all.zip": (
        "https://data.mendeley.com/public-api/zip/kcgf45y24m/download/1",
        "213b5a58ebf36058ea0512663c661d21143001c940645a926c7ed14eeca72844",
    ),
    "dhaka.zip": (
        "https://www.kaggle.com/api/v1/datasets/download/shakhawath07/sugar-and-spice-restaurant-data",
        "0b709416db281c4ebf6c665bbc91d968775be073b24af1be93740eafeeceeefe",
    ),
    "genpact.zip": (
        "https://datahack-prod.s3.amazonaws.com/train_file/train_GzS76OK.zip",
        "f0d2a8d27fde4bac7a725e7eaf45fbaace854f71ae8b809eea357dd877201fb1",
    ),
}


def acquire(root):
    root.mkdir(exist_ok=True, parents=True)
    for name, (url, digest) in SOURCES.items():
        path = root / name
        if not path.exists():
            tmp = path.with_suffix(".part")
            urllib.request.urlretrieve(url, tmp)
            if hashlib.sha256(tmp.read_bytes()).hexdigest() != digest:
                raise ValueError(f"Source revision changed: {name}")
            tmp.replace(path)
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected checksum for {name}")


def inventory(root, out):
    outlet, panel, orders = next(load(root, "balaji"))
    with zipfile.ZipFile(root / "genpact.zip") as z:
        weekly = pd.read_csv(z.open("train.csv"))
    with zipfile.ZipFile(root / "dhaka.zip") as z:
        from io import BytesIO

        with zipfile.ZipFile(BytesIO(z.read("dataset.xlsx"))) as book:
            sheet = ElementTree.fromstring(book.read("xl/worksheets/sheet1.xml"))
            dimensions = sheet.find("{*}dimension").attrib["ref"]
    document = dict(
        downloaded={
            k: datetime.fromtimestamp(
                (root / k).stat().st_mtime, ZoneInfo("Asia/Kolkata")
            )
            .date()
            .isoformat()
            for k in SOURCES
        },
        sources=SOURCES,
        model_revision=REVISION,
        seed=0,
        packages={
            k: importlib.metadata.version(k)
            for k in (
                "numpy",
                "pandas",
                "torch",
                "scipy",
                "holidays",
                "chronos-forecasting",
                "transformers",
            )
        },
        balaji=dict(
            items=len(panel.columns),
            recorded_days=int(orders.count()),
            transactions=int(orders.sum()),
        ),
        genpact=dict(
            weeks=int(weekly.week.nunique()),
            centres=int(weekly.center_id.nunique()),
            rows=len(weekly),
        ),
        dhaka=dict(
            workbook_dimensions=dimensions,
            granularity="Monthly covariate workbook; no order-line timestamps",
        ),
    )
    (out / "sources.json").write_text(json.dumps(document, indent=2) + "\n")


def summarize(out):
    tables = []
    for file in sorted(out.glob("*/*/*/data.json")):
        dataset, outlet, context = file.relative_to(out).parts[:3]
        scores = pd.read_csv(file.with_name("scores.csv"))
        s = scores.loc[(scores.h == 1) & (scores.method == "selected")]
        sim = (
            pd.read_csv(file.with_name("simulation.csv"))
            .groupby("policy")
            .sum(numeric_only=True)
        )
        full = sim.loc["selected"]
        base = sim.loc["A baseline"]
        coverage = pd.read_csv(file.with_name("coverage.csv"))
        cov = coverage.loc[
            (coverage.h == 1) & (coverage.stage == "calibrated") & (coverage.q == 0.85)
        ]
        table = dict(
            dataset=dataset,
            outlet=outlet,
            context=int(context),
            days=json.loads(file.read_text())["test"],
            item_days=int(s.n.sum()),
            mae=(s.mae * s.n).sum() / s.n.sum(),
            coverage=(cov.coverage * cov.n).sum() / cov.n.sum(),
        )
        for prefix, policy in [("selected", full), ("baseline", base)]:
            table[prefix + "_shortage_rate"] = policy.stockout_days / policy.n
            table[prefix + "_fill_rate"] = policy.filled / policy.actual
            table[prefix + "_surplus"] = policy.simulated_surplus_units
        tables.append(table)
    pd.DataFrame(tables).to_csv(out / "outlets.csv", index=False)
    return pd.DataFrame(tables)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, default=Path(".data/rebuild"))
    p.add_argument(
        "--out",
        type=Path,
        default=Path("forecast/reports")
        / datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat(),
    )
    p.add_argument("--summarize-only", action="store_true")
    p.add_argument(
        "--operations",
        type=Path,
        help="Pilot directory containing issued-decisions.csv, ingredient-usage.csv and ingredient-master.csv",
    )
    a = p.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    acquire(a.data)
    inventory(a.data, a.out)
    from quality import describe

    describe(a.data, a.out)
    if not a.summarize_only:
        for dataset, country, contexts, modes in [
            ("delhi", "IN", [8192], ["M1", "M2", "M4", "M5"]),
            ("london", "GB", [30, 60, 90, 180], ["M1"]),
            ("indonesia", "ID", [90], ["M1", "M4", "M5"]),
        ]:
            for name, panel, orders in load(a.data, dataset):
                for context in contexts:
                    run(
                        panel,
                        orders,
                        name,
                        country,
                        a.out / dataset / name / str(context),
                        context,
                        modes,
                    )
        from audit_choices import audit, serving_replay

        audit(a.data, a.out, a.data / "audited-predictions")
        serving_replay(a.data, a.out)
        from transfer_study import study as transfer

        transfer(a.data, a.out)
        from secondary_studies import promotions, diwali
        from weather_replay import study

        promotions(a.data, a.out)
        diwali(a.data, a.out)
        study(a.data, a.out)
        from lead_time import study as lead_time_study

        lead_time_study(a.data, a.out)
    if a.operations:
        from ingredients import evaluate_inventory

        inventory_scores = evaluate_inventory(
            *(
                pd.read_csv(a.operations / file)
                for file in (
                    "issued-decisions.csv",
                    "ingredient-usage.csv",
                    "ingredient-master.csv",
                )
            )
        )
        inventory_scores.to_csv(a.out / "ingredient-simulation.csv", index=False)
    from reporting import write_report

    write_report(a.out, summarize(a.out))


if __name__ == "__main__":
    main()
