"""Paired rolling replay. Reuse the original validation choices, never the test winners."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from datasets import load
from engine import BASES, LEVELS
from evaluate_service import origin_predictions, run, metrics

DAY = pd.Timedelta(days=1)
ROOT = Path(".data/rebuild")
ORIGINAL = Path("forecast/reports/2026-12-12")
REPORT = Path("forecast/reports/2026-12-12-revision")
CACHE = ROOT / "revision-cache"


DATASETS = ("delhi", "balaji", "london", "indonesia", "delhi-earlier")


def outlets(dataset):
    cutoff = {"delhi-earlier": "2024-11-24", "delhi-december": "2024-12-24"}.get(
        dataset
    )
    source = "delhi" if cutoff else dataset
    for name, panel, orders in load(ROOT, source):
        if cutoff:
            if name not in {"Aura Pizzas - DLF Phase 1", "Swaad - DLF Phase 1"}:
                continue
            panel = panel.loc[:cutoff]
            orders = orders.reindex(panel.index)
        if dataset == "indonesia":
            from transfer_study import category_orders

            orders = category_orders(ROOT, panel, orders)
        yield name, panel, orders


def cache_path(dataset, name):
    prefix = {"delhi-earlier": "earlier-", "delhi-december": "december-"}.get(
        dataset, ""
    )
    return CACHE / (prefix + name + ".pkl.gz")


def extract(dataset, reference_root=REPORT):
    CACHE.mkdir(exist_ok=True)
    for name, panel, orders in outlets(dataset):
        folder = (
            ORIGINAL / dataset / name / ("8192" if dataset == "delhi" else "90")
            if dataset in {"delhi", "london", "indonesia"}
            else reference_root / "original" / dataset / name
        )
        if (
            dataset in {"balaji", "delhi-earlier", "delhi-december"}
            and not (folder / "selection.csv").exists()
        ):
            run(panel, orders, name, "IN", folder, 8192, ["M1", "M2", "M4", "M5"])
        destination = cache_path(dataset, name)
        if destination.exists() and "raw_q85" in pd.read_pickle(destination):
            continue
        meta = json.loads((folder / "data.json").read_text())
        choices = pd.read_csv(folder / "selection.csv")
        selection = choices.set_index(["h", "intermittent"]).to_dict("index")
        modes = sorted(set(choices.method) - set(BASES))
        calendar_groups = choices.loc[choices.method.eq("M2"), "intermittent"].unique()
        separate_calendar = modes == ["M2"] and len(calendar_groups) == 1
        rows = []
        val, test, end = map(
            pd.Timestamp, [meta["validation"], meta["test"], meta["last"]]
        )
        for origin in pd.date_range(val - DAY, end - DAY):
            history = panel.loc[:origin].tail(meta["context"])
            country = {"london": "GB", "indonesia": "ID"}.get(dataset, "IN")
            raw = origin_predictions(
                history,
                orders,
                panel,
                origin,
                country,
                [] if separate_calendar else modes,
            )
            if separate_calendar and not raw.empty:
                # M2 is independent across dishes. Joint models must retain the full panel.
                ids = raw.loc[raw.intermittent.eq(calendar_groups[0]), "item"].unique()
                if len(ids):
                    predicted = origin_predictions(
                        history.loc[:, ids], orders, panel, origin, country, ["M2"]
                    )
                    raw = raw.merge(
                        predicted[["item", "h", "M2", "M2_0.85"]],
                        on=["item", "h"],
                        how="left",
                        validate="one_to_one",
                    )
            if raw.empty:
                continue
            raw = raw.loc[(raw.date < test) | (raw.origin >= test - DAY)]
            for key, g in raw.groupby(["h", "intermittent"]):
                if key not in selection:
                    continue
                spec = selection[key]
                method = spec["method"]
                q85 = g[f"{method}_0.85"] if method in modes else g[method]
                part = g[
                    [
                        "origin",
                        "date",
                        "item",
                        "h",
                        "actual",
                        "scale",
                        "intermittent",
                        *BASES,
                    ]
                ].copy()
                part["point"] = g[method]
                part["raw_q85"] = q85
                part["phase"] = np.where(g.date < test, "validation", "test")
                rows.append(part)
        joined = pd.concat(rows, ignore_index=True)
        for _, group in joined.groupby(["h", "intermittent"]):
            valid = group[group.phase == "validation"]
            adjust = (valid.actual - valid.raw_q85).quantile(
                0.85, interpolation="higher"
            )
            joined.loc[group.index, "old_q85"] = (group.raw_q85 + adjust).clip(lower=0)
        tmp = destination.with_suffix(".tmp")
        joined.to_pickle(tmp, compression="gzip")
        tmp.replace(destination)
        print("Cached", name, len(joined), flush=True)


def compare(dataset, result):
    from count_policy import (
        COLUMNS,
        RANKS,
        attach_counts,
        apply_group,
        fit_group,
        fit_prep,
        issue_prep,
    )
    from evaluate_service import dm

    for name, panel, orders in outlets(dataset):
        cached = pd.read_pickle(cache_path(dataset, name))
        pieces = []
        for origin, rows in cached.groupby("origin"):
            history = panel.loc[:origin]
            if dataset in {"london", "indonesia"}:
                history = history.tail(90)
            piece = attach_counts(rows, history, origin)
            piece["age"] = piece.item.map(history.count())
            pieces.append(piece)
        data = pd.concat(pieces, ignore_index=True)
        assert data[COLUMNS[0]].notna().all()
        validation = data.loc[data.phase == "validation"]
        test = data.loc[data.phase == "test"].copy()
        assert (
            validation.date.max() < test.date.min()
            and validation.date.max() <= test.origin.min()
        )
        decision = fit_prep(validation.loc[validation.h.eq(1)])
        rank = decision["rank"]
        for key, g in test.groupby(["h", "intermittent"]):
            h, sparse = key
            valid = validation.loc[
                (validation.h == h) & (validation.intermittent == sparse)
            ]
            spec = fit_group(valid)
            point, q = apply_group(g, spec, g.point)
            old = metrics(g, "point")
            scored = g.assign(revised=point)
            new = metrics(scored, "revised")
            best = min(metrics(g, b)["mase"] for b in BASES)
            loss = (
                ((scored.revised - scored.actual).abs() - (g.point - g.actual).abs())
                .groupby(g.date)
                .mean()
            )
            old_coverage = (g.actual <= g.old_q85).mean()
            new_coverage = (g.actual <= q[:, 4]).mean()
            result["groups"].append(
                dict(
                    dataset=dataset,
                    outlet=name,
                    h=h,
                    intermittent=sparse,
                    n=len(g),
                    old_mase=old["mase"],
                    new_mase=new["mase"],
                    best_baseline_mase=best,
                    old_mae=old["mae"],
                    new_mae=new["mae"],
                    paired_absolute_error_p=dm(loss, h),
                    old_accuracy_pass=old["mase"] < 1 and old["mase"] <= best + 1e-12,
                    new_accuracy_pass=new["mase"] < 1 and new["mase"] <= best + 1e-12,
                    old_q85=old_coverage,
                    new_q85=new_coverage,
                    old_coverage_pass=abs(old_coverage - 0.85) <= 0.05000001,
                    new_coverage_pass=abs(new_coverage - 0.85) <= 0.05000001,
                    share_zero=g.actual.eq(0).mean(),
                    median_selected=spec["use_median"],
                )
            )
            for i, level in enumerate(LEVELS):
                residual = g.actual - q[:, i]
                result["coverage"].append(
                    dict(
                        dataset=dataset,
                        outlet=name,
                        h=h,
                        intermittent=sparse,
                        quantile=level,
                        n=len(g),
                        strict=(residual < 0).mean(),
                        inclusive=(residual <= 0).mean(),
                        pinball=np.maximum(
                            level * residual, (level - 1) * residual
                        ).mean(),
                    )
                )
            if h != 1:
                continue
            for policy, prepared in [
                ("original", np.ceil(g.old_q85)),
                ("dish q85", np.ceil(q[:, 4])),
                (
                    "revised prep",
                    issue_prep(g, decision),
                ),
            ]:
                for date, day in g.assign(prep=np.asarray(prepared)).groupby("date"):
                    result["service"].append(
                        dict(
                            dataset=dataset,
                            outlet=name,
                            date=date,
                            h=h,
                            intermittent=sparse,
                            policy=policy,
                            n=len(day),
                            actual=day.actual.sum(),
                            filled=np.minimum(day.actual, day.prep).sum(),
                            surplus=(day.prep - day.actual).clip(lower=0).sum(),
                            shortages=(day.prep < day.actual).sum(),
                            prepared=day.prep.sum(),
                            rounded_up_on_zero=(
                                (day.actual == 0)
                                & (day.old_q85 > 0)
                                & (day.old_q85 < 1)
                            ).sum()
                            if policy == "original"
                            else None,
                        )
                    )
            result["allocation"].append(
                dict(
                    dataset=dataset,
                    outlet=name,
                    intermittent=sparse,
                    rank=RANKS[rank] if rank is not None else None,
                    mode=decision["mode"],
                    planned=issue_prep(g, decision).sum(),
                    age_below28=(g.age < 28).sum(),
                )
            )
        print("Scored", name, flush=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--extract", choices=DATASETS)
    args = p.parse_args()
    if args.extract:
        extract(args.extract)
        return
    REPORT.mkdir(exist_ok=True)
    from run_study import acquire

    acquire(ROOT)
    result = {k: [] for k in ("groups", "coverage", "service", "allocation")}
    for dataset in DATASETS:
        extract(dataset)
        compare(dataset, result)
    for key, rows in result.items():
        pd.DataFrame(rows).to_csv(REPORT / (key + ".csv"), index=False)
    from replay_prep_revision import run as replay_service
    from revision_report import write

    replay_service()
    write(REPORT)


if __name__ == "__main__":
    main()
