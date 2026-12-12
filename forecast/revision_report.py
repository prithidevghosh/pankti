"""Summarize the paired forecast and kitchen decisions without pooling test periods."""

from itertools import product
from pathlib import Path
import numpy as np
import pandas as pd

LABELS = {
    "delhi": "Delhi, original period",
    "delhi-earlier": "Delhi, separate earlier period",
    "balaji": "Balaji",
    "london": "London",
    "indonesia": "Indonesia",
}


def paired_p(changes):
    # Enumerate outlet-level label swaps on matched sales. Both policies see the same demand.
    values = np.asarray(changes)
    values = values[values != 0]
    if not len(values):
        return 1.0
    return np.mean(
        [
            abs(np.dot(signs, values)) >= abs(values.sum()) - 1e-10
            for signs in product((-1, 1), repeat=len(values))
        ]
    )


def write(out):
    groups = pd.read_csv(out / "groups.csv")
    rows = pd.read_csv(out / "service.csv")
    alloc = pd.read_csv(out / "allocation.csv").drop_duplicates(["dataset", "outlet"])
    detail = rows.groupby(["dataset", "outlet", "policy"]).sum(numeric_only=True)
    detail["fill_rate"] = detail.filled / detail.actual
    detail.to_csv(out / "outlet-comparison.csv")
    pieces = []
    for ds, g in groups.groupby("dataset"):
        sales = detail.loc[ds]
        total = sales.groupby("policy").sum(numeric_only=True)
        a, b = total.loc["original"], total.loc["revised prep"]
        h1 = g[g.h.eq(1)]
        matched = sales.unstack()
        pieces.append(
            dict(
                dataset=ds,
                outlets=len(matched),
                changed_plans=(
                    alloc.loc[alloc.dataset == ds, "mode"] != "original"
                ).sum(),
                item_days=int(a.n),
                demand=int(a.actual),
                old_filled=int(a.filled),
                revised_filled=int(b.filled),
                old_fill=a.filled / a.actual,
                revised_fill=b.filled / b.actual,
                old_surplus=int(a.surplus),
                revised_surplus=int(b.surplus),
                old_shortage_rate=a.shortages / a.n,
                new_shortage_rate=b.shortages / b.n,
                old_prepared=int(a.prepared),
                new_prepared=int(b.prepared),
                old_mae=np.average(h1.old_mae, weights=h1.n),
                new_mae=np.average(h1.new_mae, weights=h1.n),
                old_q85=np.average(h1.old_q85, weights=h1.n),
                new_q85=np.average(h1.new_q85, weights=h1.n),
                groups=len(g),
                old_accuracy=int(g.old_accuracy_pass.sum()),
                new_accuracy=int(g.new_accuracy_pass.sum()),
                old_calibration=int(g.old_coverage_pass.sum()),
                new_calibration=int(g.new_coverage_pass.sum()),
                zero_floor_above_90=int((g.share_zero > 0.90000001).sum()),
                old_rounding_zero=int(a.rounded_up_on_zero),
                paired_fill_p=paired_p(
                    matched.filled["revised prep"] - matched.filled.original
                ),
                paired_surplus_p=paired_p(
                    matched.surplus["revised prep"] - matched.surplus.original
                ),
            )
        )
    summary = (
        pd.DataFrame(pieces)
        .set_index("dataset")
        .loc[list(ds for ds in LABELS if ds in groups.dataset.unique())]
    )
    summary.to_csv(out / "summary.csv")
    d = summary.loc["delhi"]
    lines = [
        "# Pankti prep revision",
        "",
        f"On the original Delhi test window, the prior plan covered {int(d.old_filled):,} of {int(d.demand):,} recorded portions. The revised plan covered {int(d.revised_filled):,}, with {int(d.old_surplus - d.revised_surplus):,} fewer simulated leftovers. It changed the prep rule at {int(d.changed_plans)} of {int(d.outlets)} outlets. The two-sided paired outlet randomization p-values for fill and surplus are {d.paired_fill_p:.2f} and {d.paired_surplus_p:.2f}. These figures describe this historical sample.",
        "",
        "## Same orders, different prep plans",
        "",
        "Fill counts portions customers ordered that the plan could have served. Surplus counts planned portions above recorded sales. Each row compares the same outlet, dish and dates for both plans. No source measured kitchen discards or lost orders.",
        "",
        "| Dataset | Outlets | Dish-days | Prior fill | Revised fill | Prior surplus | Revised surplus |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for ds, r in summary.iterrows():
        lines.append(
            f"| {LABELS[ds]} | {int(r.outlets)} | {int(r.item_days):,} | {r.old_fill:.2%} | {r.revised_fill:.2%} | {int(r.old_surplus):,} | {int(r.revised_surplus):,} |"
        )
    published = pd.read_csv(out.parent / "2026-12-12" / "ordering-policies.csv")
    simple = published[
        (published.dataset == "delhi") & (published.policy == "B buffered baseline")
    ].iloc[0]
    lines.extend(
        [
            "",
            f"For comparison, the original simple rule with a safety buffer covered {simple.simulated_fill_rate:.2%} of Delhi portions and produced {int(simple.simulated_surplus_units):,} extra portions. The revision retained a higher fill rate with {int(d.revised_surplus - simple.simulated_surplus_units):,} more extras than that simple rule.",
        ]
    )
    lines += [
        "",
        "## Forecast accuracy and calibration",
        "",
        "An accuracy pass requires lower scaled error than the naive scale (MASE below 1) and performance at least as good as the strongest simple rule on the test window. A calibration pass requires the forecast labelled 85% to cover 80–90% of observed quantities, including ties. Groups are outlet × forecast horizon × sales intermittency.",
        "",
        "| Dataset | Next-day error, old → revised (portions) | Groups | Accuracy passes, old → revised | Calibration passes, old → revised |",
        "|---|---:|---:|---:|---:|",
    ]
    for ds, r in summary.iterrows():
        lines.append(
            f"| {LABELS[ds]} | {r.old_mae:.3f} → {r.new_mae:.3f} | {int(r.groups)} | {int(r.old_accuracy)} → {int(r.new_accuracy)} | {int(r.old_calibration)} → {int(r.new_calibration)} |"
        )
    lines += [
        "",
        "## What caused the misses",
        "",
        f"- On the original Delhi test, {int(d.old_rounding_zero):,} dish-days had zero sales and a positive forecast below one portion. Rounding up made one surplus portion each time. The old rule pooled the same residual adjustment across dishes within a broad group, although their selling frequencies differed.",
        f"- {int((groups.loc[groups.dataset == 'delhi', 'old_mase'] < 1).sum())} previous forecasts out of {int(d.groups)} groups already beat the naive scale. Only {int(d.old_accuracy)} also matched or beat the best simple method in hindsight. The best method on a short validation period can change in the test period.",
        "- The selector used a squared-error significance test to vet forecasts judged by scaled absolute error. Means can be reasonable for total demand while giving a poor typical-day prediction for a dish that usually sells zero. The new median challenger uses paired scaled absolute errors on earlier days. It can predict zero for a typical day while the prep rule still provides for occasional sales.",
        f"- In {int(d.zero_floor_above_90)} of {int(d.groups)} Delhi groups, zero sales alone exceeded 90% of observations. Every nonnegative upper forecast covers those zeros. The guide’s inclusive target is mathematically unreachable in those groups. Other misses remain. coverage.csv lists both strict and inclusive coverage as well as quantile loss; the acceptance counts still use the original inclusive test.",
        "",
        "## How the revision was tested",
        "",
        "Dish-level distributions use up to 112 observed service days, a 28-calendar-day weight half-life and double weight for the same weekday. Unknown dates contribute no observations. The point forecast switches to the dish median only when validation MASE and paired scaled absolute loss support it. The q85 adjustment must improve both coverage error and quantile loss on a later validation split (a tie is allowed for loss).",
        "",
        "The next-day prep rule compares the previous plan with dish-specific whole portions, including a variant limiting increases to one portion above the old plan per dish. It selects the smallest validation surplus among candidates whose paired fill difference has a nonnegative one-sided 95% lower t bound across weekly blocks. With fewer than three blocks or no eligible saving it keeps the old plan. The bound screens candidates and is not a guarantee on future days. An explicit owner cost or quantile setting takes precedence.",
        "",
        "The original Delhi test informed development. A first exploratory rule targeting 85% aggregate validation fill raised test fill to 86.98% and surplus to 19,250. Matching earlier fill without the weekly guard lowered surplus to 15,304 but also lowered fill to 82.09%. The final rule and its numerical settings were fixed before scoring the separate earlier Delhi window. That check uses the last 28 recorded service dates through 24 November 2024 at the DLF Phase 1 outlet of each brand. These older dates belong to the same public source. London and Indonesia replay their original 90-day-context model choices. Balaji was first scored during this revision.",
        "",
        "The benchmark replays the original validated method choices and re-estimates their original q85 adjustments from validation where needed. All horizons score the same eligible dish-days as their original comparator, beginning at 14 observed days. The kitchen service applies its normal-confidence gate at 28 observed days. The separate next-day service replay also includes cold starts and real policy refreshes. It covers the two outlets whose main-period prep rule changed and one unchanged control.",
        "",
    ]
    if (out / "serving.csv").exists():
        svc = pd.read_csv(out / "serving.csv")
        lines += [
            "## Kitchen service replay",
            "",
            "| Outlet | Issued dish-days | Prior fill | Revised fill | Prior surplus | Revised surplus |",
            "|---|---:|---:|---:|---:|---:|",
        ]
        for outlet, g in svc.groupby("outlet"):
            t = g.groupby("policy").sum(numeric_only=True)
            a, b = t.loc["original"], t.loc["revised"]
            lines.append(
                f"| {outlet} | {int(a.n):,} | {a.filled / a.actual:.2%} | {b.filled / b.actual:.2%} | {int(a.surplus):,} | {int(b.surplus):,} |"
            )
        lines.append("")
    lines += [
        "## Reproduction",
        "",
        "From the repository root run `PANKTI_FORECAST_DEVICE=mps .data/forecast-env/bin/python forecast/revision_backtest.py`. The original report folder and its pinned inputs identify the frozen references. Intermediate candidate forecasts are stored under the ignored .data/rebuild/revision-cache directory. The CSV files include the group checks, coverage at all seven quantiles and per-outlet decisions. Original study files are preserved.",
        "",
    ]
    (out / "README.md").write_text("\n".join(lines))


if __name__ == "__main__":
    write(Path("forecast/reports/2026-12-12-revision"))
