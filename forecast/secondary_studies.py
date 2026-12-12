"""Supplementary tests on price and promotion records and Delhi's earlier Diwali week."""

import zipfile
from pathlib import Path
import pandas as pd
import numpy as np
from engine import pipeline, chronos, strategies
from datasets import load


def promotions(root, out):
    with zipfile.ZipFile(root / "genpact.zip") as z:
        weekly = pd.read_csv(z.open("train.csv"))
    # Preselect the longest-observed centre using only weeks through 110.
    first = weekly[weekly.week <= 110]
    centre = first.groupby("center_id").week.nunique().sort_index().idxmax()
    data = weekly[weekly.center_id == centre]
    measures = []
    for week in range(118, 146):
        past = data[data.week < week]
        future = data[data.week == week].set_index("meal_id")
        inputs = []
        targets = []
        for meal, g in past.groupby("meal_id"):
            if meal not in future.index or len(g) < 28:
                continue
            g = g.set_index("week").reindex(range(g.week.min(), week))
            inputs.append(
                dict(
                    target=g.num_orders.to_numpy(dtype="float32"),
                    past_covariates={
                        k: g[k].to_numpy(dtype="float32")
                        for k in [
                            "checkout_price",
                            "base_price",
                            "emailer_for_promotion",
                            "homepage_featured",
                        ]
                    },
                )
            )
            targets.append(future.at[meal, "num_orders"])
        for mode, batch in [
            ("history", [x["target"] for x in inputs]),
            ("past price and promotions", inputs),
        ]:
            q, _ = pipeline().predict_quantiles(
                batch, prediction_length=1, quantile_levels=[0.5]
            )
            for y, p in zip(targets, q):
                measures.append(
                    dict(
                        week=week,
                        centre=centre,
                        mode=mode,
                        actual=y,
                        error=max(0, p.item()) - y,
                    )
                )
    result = pd.DataFrame(measures)
    result.groupby("mode").agg(
        rows=("error", "size"),
        mae=("error", lambda x: x.abs().mean()),
        bias=("error", "mean"),
    ).to_csv(out / "genpact-weekly.csv")


def diwali(root, out):
    records = []
    for name, panel, orders in load(root, "delhi"):
        for d in pd.date_range("2024-10-28", "2024-11-03"):
            past = panel.loc[panel.index < d]
            if len(past.dropna(how="all")) < 28 or d not in panel.index:
                continue
            past = past.loc[:, past.count() >= 14]
            if past.empty:
                continue
            v = past.to_numpy(dtype=float).T
            date = pd.DatetimeIndex([d])
            base = strategies(v, past.index, date)
            for mode in ["M1", "M2"]:
                base[mode] = chronos(v, past.index, date, mode)[:, :, 2]
            for method, pred in base.items():
                e = pred[:, 0] - panel.loc[d, past.columns].to_numpy()
                valid = np.isfinite(e)
                if valid.any():
                    records.append(
                        dict(
                            outlet=name,
                            date=d,
                            method=method,
                            n=int(valid.sum()),
                            sum_abs_error=np.abs(e[valid]).sum(),
                            sum_error=e[valid].sum(),
                        )
                    )
    pd.DataFrame(records).to_csv(out / "diwali-exploratory.csv", index=False)


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, default=Path(".data/rebuild"))
    p.add_argument("--out", type=Path, default=Path("forecast/reports/2026-12-12"))
    p.add_argument("--study", choices=["diwali", "promotions"], required=True)
    args = p.parse_args()
    (diwali if args.study == "diwali" else promotions)(args.data, args.out)
