"""Publish the complete dataset matrix. A missing source cannot silently pass the check."""

import json
import numpy as np
import pandas as pd
from rare_backtest import OUT
from revision_report import paired_p

SETS = ["delhi", "delhi-earlier", "delhi-december", "london", "indonesia", "balaji"]
NAMES = {
    "delhi": "Delhi NCR",
    "delhi-earlier": "Delhi, November check",
    "delhi-december": "Delhi, new December check",
    "london": "London takeaways",
    "indonesia": "Indonesian POS",
    "balaji": "Balaji Fast Food",
    "kolkata": "Royale Place, Kolkata",
    "bistro": "Anonymized bistro",
    "jalgaon": "Jalgaon",
    "genpact": "Genpact (weekly)",
}


def write(out=OUT, require_serving=True):
    all_prep = [pd.read_csv(out / (ds + "-prep.csv")) for ds in SETS]
    all_prep.extend(
        pd.read_csv(out / name)
        for name in ["earlier-pos-prep.csv", "genpact-weekly-prep.csv"]
    )
    prep = pd.concat(all_prep, ignore_index=True)
    assert set(prep.dataset) == set(NAMES)
    dhaka = json.loads((out / "dhaka-schema.json").read_text())
    if dhaka["date_columns"] or dhaka["portion_units_verified"]:
        raise ValueError("Recheck Dhaka eligibility before producing this report.")
    records = []
    for (ds, policy), g in prep.groupby(["dataset", "policy"]):
        sites = g.groupby("outlet")[["filled", "demand"]].sum()
        r = g[["demand", "filled", "surplus", "n", "shortages"]].sum()
        records.append(
            dict(
                dataset=ds,
                policy=policy,
                issued=int(r.n),
                outlets=len(sites),
                outlets_at_target=int((sites.filled / sites.demand >= 0.83).sum()),
                demand=r.demand,
                filled=r.filled,
                fill=r.filled / r.demand,
                surplus=r.surplus,
                shortage_rate=r.shortages / r.n,
            )
        )
    summary = pd.DataFrame(records).set_index(["dataset", "policy"])
    summary.to_csv(out / "summary.csv")
    coverage = pd.concat(
        [pd.read_csv(out / (ds + "-calibration.csv")) for ds in SETS], ignore_index=True
    )
    summed = []
    for (ds, stage), g in coverage[coverage.rare].groupby(["dataset", "policy"]):
        summed.append(
            dict(
                dataset=ds,
                policy=stage,
                groups=len(g),
                guide_pass=int(g.guide_pass.sum()),
                zero_floor_above_90=int((g.zero > 0.90000001).sum()),
                discrete_bracket=int(g.discrete_bracket.sum()),
                inclusive=np.average(g.inclusive, weights=g.n),
                pinball=np.average(g.pinball, weights=g.n),
            )
        )
    cal = pd.DataFrame(summed).set_index(["dataset", "policy"])
    cal.to_csv(out / "rare-calibration-summary.csv")
    rates = pd.concat(
        [pd.read_csv(out / (ds + "-occurrence.csv")) for ds in SETS], ignore_index=True
    )
    stats = []
    for (ds, stage), g in rates[rates.h == 1].groupby(["dataset", "stage"]):
        t = g.groupby("bin")[["predicted", "sold", "n", "brier_sum"]].sum()
        stats.append(
            dict(
                dataset=ds,
                stage=stage,
                n=int(t.n.sum()),
                predicted=t.predicted.sum() / t.n.sum(),
                sold=t.sold.sum() / t.n.sum(),
                brier=t.brier_sum.sum() / t.n.sum(),
                calibration_gap=(t.predicted - t.sold).abs().sum() / t.n.sum(),
            )
        )
    occ = pd.DataFrame(stats).set_index(["dataset", "stage"])
    occ.to_csv(out / "sale-probability-summary.csv")
    old, new, simple = [
        summary.loc["delhi", k] for k in ["previous", "target", "simple"]
    ]
    a, b = [cal.loc["delhi", k] for k in ["previous", "new"]]
    u, v = [occ.loc["delhi", k] for k in ["uncalibrated", "calibrated"]]
    london = summary.loc["london", "target"]
    indonesia = summary.loc["indonesia", "target"]
    lines = [
        "# Rare-dish calibration and the 83% prep target",
        "",
        f"Across {int(new.issued):,} Delhi dish-days, the new plan would have served {int(new.filled):,} of {int(new.demand):,} ordered portions ({new.fill:.2%}) and left {int(new.surplus):,} extra portions. The previous Pankti plan would have served {int(old.filled):,} portions with {int(old.surplus):,} extra. The gap to the simple rule narrowed by {int(old.surplus - new.surplus):,} portions, or {(old.surplus - new.surplus) / (old.surplus - simple.surplus):.1%}. The revised plan still produced {int(new.surplus - simple.surplus):,} more extras than the simple rule. {int(new.outlets_at_target)} of the {int(new.outlets)} Delhi outlets reached 83% individually.",
        "",
        "## Tests by dataset",
        "",
        f"In London the proposed plan could serve {int(london.filled):,} of {int(london.demand):,} ordered portions ({london.fill:.2%}). In Indonesia it could serve {int(indonesia.filled):,} of {int(indonesia.demand):,} ({indonesia.fill:.2%}). A portion counts as served when enough of that same dish was prepared at that outlet on that day. A ticket can contain several portions.",
        "",
        "Fill measures service. Forecast accuracy measures how closely the predicted quantity matched sales. Preparing 120 portions of a dish when 100 sell gives 100% fill and 20 extra portions. The earlier [point forecast evaluation](../2026-12-12-revision/README.md#forecast-accuracy-and-calibration) reports the average absolute prediction error in portions per dish-day.",
        "",
        "Each comparison uses matched dish-days or, for Genpact, reported meal-weeks. A dash means that the historical plan was unavailable on this sample.",
        "",
        "| Source | Simple fill / extras | Previous Pankti fill / extras | 83% rule fill / extras | Weekly guard fill / extras | Outlets at 83%, primary rule |",
        "|---|---:|---:|---:|---:|---:|",
    ]

    def cell(ds, k):
        if (ds, k) not in summary.index:
            return "—"
        r = summary.loc[ds, k]
        return f"{r.fill:.2%} / {int(r.surplus):,}"

    for ds in NAMES:
        if ds == "jalgaon":
            continue
        s = summary.loc[ds, "target"]
        lines.append(
            f"| {NAMES[ds]} | {cell(ds, 'simple')} | {cell(ds, 'previous')} | {cell(ds, 'target')} | {cell(ds, 'weekly guard')} | {int(s.outlets_at_target)}/{int(s.outlets)} |"
        )
    j = summary.loc["jalgaon", "cold start"]
    lines += [
        "",
        f"Jalgaon has 31 recorded service days, below the service’s 42-day training minimum. On its final seven recorded dates the actual short-history service issued {int(j.issued)} dish forecasts, covered {int(j.filled)} of {int(j.demand)} portions ({j.fill:.2%}) and left {int(j.surplus)} extra. This tests the fallback. The rare-dish rule could not activate.",
        "",
        f"Dhaka Sugar & Spice has {dhaka['populated_product_rows']} populated aggregate rows for five products. The workbook supplies neither dated dish-level order quantities nor verified portion units. A prep fill rate cannot be calculated. Genpact’s weekly centre counts are positive wherever reported. Missing meal-weeks were kept unknown, so the weekly comparison tests quantity planning only. Daily and weekly quantities are reported separately.",
        "",
        "## Rare-dish calibration",
        "",
        f"For next-day intermittent dishes in Delhi, observed sale frequency was {v.sold:.2%}. The unadjusted estimate was {u.predicted:.2%} and the adjusted estimate was {v.predicted:.2%}. The weighted absolute gap across fixed ten-percentage-point probability bins moved from {u.calibration_gap:.2%} to {v.calibration_gap:.2%}. The Brier score (lower is better) moved from {u.brier:.5f} to {v.brier:.5f}. Calibrating the average sale probability did not improve every probability forecast.",
        "",
        f"Across all seven horizons, the guide’s inclusive q85 coverage check passed in {int(b.guide_pass)} of {int(b.groups)} Delhi rare-dish groups, previously {int(a.guide_pass)}. In {int(b.zero_floor_above_90)} groups zero sales alone exceeded 90%, so no nonnegative forecast can satisfy the guide’s 80–90% band. The discrete check asks whether 85% lies between the strict and inclusive coverage rates. It passed in {int(b.discrete_bracket)} groups, previously {int(a.discrete_bracket)}. This diagnostic leaves the guide’s original acceptance test intact. Quantile loss moved from {a.pinball:.5f} to {b.pinball:.5f} (lower is better).",
        "",
        "The rare-calibration-summary and sale-probability-summary CSVs give the same checks for every established matched benchmark. The earlier POS calibration file reports the eligible rare dish-days for Kolkata and the bistro.",
        "",
        "## What was replayed",
        "",
        "At each origin, rare dishes have zero sales on over half their known service days. A two-part model estimates the chance of a sale and the size of positive sales separately. Its probability correction has shrinkage and a chronological validation check. The conditional distribution uses the last 112 observed service dates, recent evidence, and matching weekdays. If no positive size is available in that lookback, its hypothetical first sale uses one portion. Q85 remains zero when the fitted distribution puts enough probability at zero. No random portions or tie-breaking adjustments are used to improve the coverage score.",
        "",
        "The candidate assigns whole quantities across the menu at a common sale-probability cutoff. It chooses the smallest cutoff rank whose estimated quantities covered 83% of portions over up to 28 already completed services. The optional weekly guard requires one standard error of additional headroom across service blocks. Each shop’s decisions use only that shop’s history. The December comparison uses the last 28 recorded service dates through 24 December 2024 at both DLF Phase 1 outlets and was specified before scoring. None of these runs measured actual discards, lost sales or money saved.",
        "",
        "Kolkata and the bistro use the prior benchmarks’ dine-in filters on all eligible prepared foods, with 35 earlier validation services and a 28-service holdout. The simple comparator is the validation-selected baseline with a q85 residual buffer. Jalgaon uses reconstructed sales. Genpact uses the final 28 weeks per centre, a buffered seven-week comparator and the two-part rule at weekly frequency. The weekly horizon and the lack of observed zeros limit comparability. File hashes for the earlier POS sources are included; raw export workbooks are excluded.",
        "",
    ]
    site = (
        prep[prep.dataset.eq("delhi")]
        .groupby(["outlet", "policy"])[["filled", "surplus"]]
        .sum()
        .unstack()
    )
    lines.append(
        f"Two-sided paired sign-flip p-values across Delhi outlets were {paired_p(site.filled.target - site.filled.previous):.3f} for fill and {paired_p(site.surplus.target - site.surplus.previous):.3f} for surplus. These comparisons describe the sampled outlets."
    )
    files = sorted((out / "serving").glob("*.csv"))
    if require_serving and len(files) != 10:
        raise ValueError("Expected ten completed Delhi kitchen-service replays")
    if len(files) == 10:
        service = pd.concat([pd.read_csv(f) for f in files], ignore_index=True)
        assert service.groupby(["outlet", "policy"]).date.nunique().eq(28).all()
        total = service.groupby("policy")[
            ["n", "filled", "demand", "surplus", "total_recorded"]
        ].sum()
        total["issued_fill"] = total.filled / total.demand
        total["all_recorded_fill"] = total.filled / total.total_recorded
        total.to_csv(out / "serving-summary.csv")
        old_s, new_s = total.loc["previous"], total.loc["target"]
        lines += [
            "",
            "## Full kitchen service, ten Delhi outlets",
            "",
            f"The service reran its real model selection, 28-day policy cache, confidence gates and short-history paths. On {int(new_s.n):,} issued dish-days the previous and proposed plans covered {old_s.issued_fill:.2%} and {new_s.issued_fill:.2%} of recorded portions, with {int(old_s.surplus):,} and {int(new_s.surplus):,} extra. Counting every recorded portion, including newly launched or insufficient-history dishes without an issued forecast, gives {new_s.all_recorded_fill:.2%} coverage for the proposal. The fixed comparison above begins at 14 observed item-days. The service uses the calibrated model at normal confidence and its existing fallback for younger dishes.",
        ]
    lines += [
        "",
        "## Local use and reproduction",
        "",
        "Rare-dish distribution calibration is active on the service path. The experimental prep rule is opt-in because the 83% goal failed on multiple holdouts. Set the shop forecast setting `rare_prep` to `target` to use it. An explicit shop or item quantile or item cost setting takes precedence. The default `previous` retains the earlier kitchen quantities. See the forecast README for the commands and full benchmark inventory.",
        "",
    ]
    (out / "README.md").write_text("\n".join(lines))


def check_target():
    summary = pd.read_csv(OUT / "summary.csv")
    eligible = summary[summary.policy.eq("target") & summary.dataset.ne("genpact")]
    failed = eligible[
        eligible.fill.lt(0.83) | eligible.outlets_at_target.lt(eligible.outlets)
    ]
    if not failed.empty:
        raise SystemExit(
            "83% rollout check failed at one or more outlets: "
            + ", ".join(failed.dataset)
        )


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--check-target", action="store_true")
    args = parser.parse_args()
    write()
    if args.check_target:
        check_target()
