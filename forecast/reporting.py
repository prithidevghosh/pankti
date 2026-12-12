"""Convert per-outlet CSVs to an owner-readable report without pooling horizons."""

import numpy as np
import pandas as pd


def write_report(out, outlets):
    rows = []
    london_history = []
    for path in sorted(out.glob("*/*/*/data.json")):
        dataset, outlet, context = path.relative_to(out).parts[:3]
        scores = pd.read_csv(path.with_name("scores.csv"))
        if dataset == "london":
            for h, group in scores.loc[scores.method == "M1"].groupby("h"):
                london_history.append(
                    dict(
                        outlet=outlet,
                        context_days=int(context),
                        h=h,
                        n=group.n.sum(),
                        mae=np.average(group.mae, weights=group.n),
                    )
                )
        calibration = pd.read_csv(path.with_name("coverage.csv"))
        for (h, sparse), g in scores.groupby(["h", "intermittent"]):
            chosen = g.loc[g.method == "selected"].iloc[0]
            baselines = g.loc[~g.method.str.startswith("M") & g.method.ne("selected")]
            cov = (
                calibration.loc[
                    (calibration.h == h)
                    & (calibration.intermittent == sparse)
                    & (calibration.q == 0.85)
                    & (calibration.stage == "calibrated")
                ]
                .iloc[0]
                .coverage
            )
            rows.append(
                dict(
                    dataset=dataset,
                    outlet=outlet,
                    context=context,
                    h=h,
                    intermittent=sparse,
                    selected_mase=chosen.mase,
                    best_baseline_test_mase=baselines.mase.min(),
                    accuracy_pass=chosen.mase < 1
                    and chosen.mase <= baselines.mase.min() + 1e-12,
                    q85_coverage=cov,
                    coverage_pass=abs(cov - 0.85) <= 0.05000001,
                )
            )
    if london_history:
        pd.DataFrame(london_history).sort_values(
            ["outlet", "context_days", "h"]
        ).to_csv(out / "london-history.csv", index=False)
    gates = pd.DataFrame(rows)
    gates.to_csv(out / "acceptance.csv", index=False)
    lines = [
        "# Pankti forecast backtest",
        "",
        "A date with a receipt is treated as an open day for that outlet. An item is treated as available from its first recorded sale. Missing outlet dates are unknown. Sales are a proxy for demand. No source records everything a customer tried to buy.",
        "",
        "## What the kitchen can infer",
        "",
        "Each forecast answers how many units of a menu item the outlet might sell over the next seven days. The table below summarizes tomorrow only. MAE is the average absolute miss in portions. Fill is the share of recorded demand a simulated prep policy would cover. Surplus is the total number of extra portions the simulation prepared over the test.",
        "",
        "| Dataset | Outlets | Predictions for tomorrow | MAE | 85% coverage | Simulated stockout days, selected / buffered baseline | Simulated fill, selected / buffered baseline | Simulated surplus, selected / buffered baseline |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    decomposition = []
    for dataset, g in outlets.groupby("dataset"):
        if dataset == "london":
            g = g[g.context == 90]
        policies = []
        for o in g.itertuples():
            policies.append(
                pd.read_csv(
                    out / dataset / o.outlet / str(o.context) / "simulation.csv"
                )
            )
        if not policies:
            continue
        sim = pd.concat(policies).groupby("policy").sum(numeric_only=True)
        for policy, r in sim.iterrows():
            decomposition.append(
                dict(
                    dataset=dataset,
                    policy=policy,
                    item_days=int(r.n),
                    simulated_surplus_units=r.simulated_surplus_units,
                    simulated_stockout_rate=r.stockout_days / r.n,
                    simulated_fill_rate=r.filled / r.actual,
                    simulated_spoilage_cost=None,
                )
            )
        s = sim.loc["selected"]
        b = sim.loc["B buffered baseline"]
        lines.append(
            f"| {dataset.title()} | {len(g)} | {g.item_days.sum():,} | {np.average(g.mae, weights=g.item_days):.3f} | {np.average(g.coverage, weights=g.item_days):.1%} | {s.stockout_days / s.n:.1%} / {b.stockout_days / b.n:.1%} | {s.filled / s.actual:.1%} / {b.filled / b.actual:.1%} | {s.simulated_surplus_units:,.0f} / {b.simulated_surplus_units:,.0f} |"
        )
    lines += [
        "",
        "The comparator is the simple method selected before the test with a prep buffer. London uses a 90-day context in this table. Each outlet’s simulation.csv and the combined ordering-policies.csv include stockout incidence, fill rate and surplus side by side, including the unbuffered simple baseline and both Chronos policies. These simulations apply the specified quantities to all scored items, including dishes that require owner review. Ingredient costs, shelf lives, actual prep, inventory, stockouts and weighed waste were unavailable, so monetary spoilage, retained inventory and real waste savings are unknown.",
        "",
        "## Acceptance checks",
        "",
        "| Dataset | Outlet × horizon × sparsity groups | MASE below 1 and no higher than best test baseline | Q85 coverage within 5 points |",
        "|---|---:|---:|---:|",
    ]
    pd.DataFrame(decomposition).to_csv(out / "ordering-policies.csv", index=False)
    for dataset, g in gates.groupby("dataset"):
        lines.append(
            f"| {dataset.title()} | {len(g)} | {g.accuracy_pass.sum()} | {g.coverage_pass.sum()} |"
        )
    delhi_policies = {r["policy"]: r for r in decomposition if r["dataset"] == "delhi"}
    if "selected" in delhi_policies and "B buffered baseline" in delhi_policies:
        chosen = delhi_policies["selected"]
        comparison = delhi_policies["B buffered baseline"]
        delta = (
            chosen["simulated_surplus_units"] - comparison["simulated_surplus_units"]
        )
        changes = pd.concat(
            [
                pd.read_csv(path)
                for path in sorted((out / "delhi").glob("*/*/selection.csv"))
            ]
        )
        tomorrow = changes.loc[changes.h == 1]
        delhi_gates = gates.loc[gates.dataset == "delhi"]
        failed = [
            label
            for label, column in [
                ("accuracy", "accuracy_pass"),
                ("coverage", "coverage_pass"),
            ]
            if not delhi_gates[column].all()
        ]
        verdict = (
            ("Delhi fell short on " + " and ".join(failed) + ".")
            if failed
            else "Delhi met both criteria."
        )
        baseline_count = (~tomorrow.method.str.startswith("M")).sum()
        lines += [
            "",
            f"Delhi validation chose a simple method for {baseline_count} of {len(tomorrow)} next-day outlet and sparsity groups. The selected prep policy produced {abs(delta):,.0f} {'more' if delta >= 0 else 'fewer'} simulated surplus portions than the buffered simple policy. The accuracy and coverage criteria require a pass in every group. {verdict} The public data cannot establish waste savings.",
        ]
    lines += [
        "",
        "Coverage counts observations at or below the forecast quantile. For low-volume items, many observations tie at zero. The nominal coverage target can fail even when the forecast is close in portions. A failed test group remains visible. Test results never choose the serving method.",
        "",
        "## Reproduce and inspect",
        "",
        "Run `python forecast/run_study.py` from the repository root with the forecast environment. sources.json pins input-file hashes, package versions, the model revision and seed. The recorded run used CPU for three Delhi outlets (Aura Pizzas DLF Phase 1, Greater Kailash 2 and Sector 135), the standalone London history-length experiment and several supplementary checks. The remaining Delhi outlets and the final 90-day London and Indonesia model comparisons used Apple MPS. The CLI defaults to CPU. PANKTI_FORECAST_DEVICE=mps enables the optional accelerator. Every outlet folder includes its exact date bounds, horizon scores, validation-selected methods, calibration before and after adjustment, and weekday/weekend, holiday and consistency-tier breakdowns. outlets.csv lists every context, including the 30/60/90/180-day London comparison. london-history.csv compares history-only Chronos at each context length and horizon. acceptance.csv contains the individual checks.",
        "",
        "Each outlet holds out its last 28 recorded service days. Selection and quantile offsets use an earlier validation period of up to 35 open days. All scored targets fall inside their own partition. For comparable model scores, the benchmark includes dishes with at least 14 observed item-days at the forecast origin. It scores the validation-selected policy on those dishes. The live service separately flags young items for review and waits for normal confidence before applying the selected policy. Later horizons have fewer eligible origins near the end of the window. MASE uses the context-only mean absolute change between adjacent observed calendar days and averages scaled errors across items. The tables count undefined scales. Reported p-values compare daily mean squared errors against the validation-chosen baseline, with a two-sided paired Diebold–Mariano statistic and Bartlett HAC lags 1 through h−1. These short windows have low power.",
        "",
        "Seven simple methods compete with a frozen Chronos-2. ETS selects a level smoothing parameter from an explicit grid using only past one-step errors. Prior-month and weekday rules use the last observation when their calendar lookback is unavailable. Baseline intervals use earlier signed residuals. Point forecast errors and calibrated quantile coverage are reported separately. Coverage files measure each independently adjusted level. Serving preserves the q85 ordering threshold when reconciling crossings across levels.",
        "",
        "Delhi compares independent history-only inference, calendar flags, joint dish inference and joint inference with outlet order counts. London isolates history length against the same baselines. Indonesia checks joint learning on anonymized multi-outlet receipts. Balaji tests order ingestion. Genpact has weekly centre/meal records, and the Dhaka workbook contains aggregated monthly columns. Neither supplies daily restaurant order lines.",
        "",
        "Delhi delivery provenance is unconfirmed. London uses local wall-clock service days. Exact repeated London rows (97 and 178 respectively) were removed because the export has no line identifier. A closed kitchen and a day with no aggregator orders cannot be distinguished from these exports. Missing stockout logs, menu removals, item categories in some sources and restaurant-level operational records limit the conclusions.",
    ]
    lines += ["", "## Supporting checks", ""]
    if (out / "serving-replay.csv").exists():
        served = pd.read_csv(out / "serving-replay.csv")
        totals = served.sum(numeric_only=True)
        lines += [
            f"The kitchen service was separately replayed on each of the final {served.date.nunique()} service dates at {served.outlet.iloc[0]}, the first Delhi outlet alphabetically. It issued {int(totals.issued):,} next-day recommendations and flagged {int(totals.insufficient_history):,} known dish-days with insufficient history. Its point forecasts missed by {totals.absolute_point_error / totals.issued:.3f} portions on average across the issued recommendations. This check exercised cold starts, confidence flags, validation, the saved policy and the served ordering rule.",
            "",
        ]
    if (out / "diwali-exploratory.csv").exists():
        festival = (
            pd.read_csv(out / "diwali-exploratory.csv")
            .groupby("method")
            .sum(numeric_only=True)
        )
        lines.append(
            f"During the earlier Diwali week (28 October through 3 November 2024), history-only Chronos averaged {festival.at['M1', 'sum_abs_error'] / festival.at['M1', 'n']:.3f} portions of absolute error and the calendar model averaged {festival.at['M2', 'sum_abs_error'] / festival.at['M2', 'n']:.3f}. This single exploratory week is outside the final test."
        )
    if (out / "weather-summary.csv").exists():
        weather = pd.read_csv(out / "weather-summary.csv")
        lines += [
            "",
            f"The matched Delhi weather comparison contains {len(weather)} outlet–horizon pairs. See weather-summary.csv for both errors and paired p-values. It uses archived seven-day-old GFS forecasts for the first four local hours, anchored to the Delhi grid point. It cannot establish the effect of afternoon monsoon rainfall.",
        ]
    if (out / "lead-time-coverage.csv").exists():
        lead = pd.read_csv(out / "lead-time-coverage.csv")
        coverage85 = {
            h: np.average(group.calibrated_coverage, weights=group.scored_totals)
            for h, group in lead[lead["quantile"] == 0.85].groupby("h")
        }
        lines += [
            "",
            "lead-time-coverage.csv tests three- and seven-day totals directly. Each target is the sum sold over the entire coverage period, with a separate validation adjustment for each quantile.",
            f"Across eligible Delhi targets, the 85th-percentile quantity covered {coverage85[3]:.1%} of three-day totals and {coverage85[7]:.1%} of seven-day totals."
            if {3, 7} <= coverage85.keys()
            else "",
        ]
    if (out / "genpact-weekly.csv").exists():
        promo = pd.read_csv(out / "genpact-weekly.csv").set_index("mode")
        lines += [
            "",
            f"At a Genpact fulfilment centre selected from the historical window, held-out weekly meal-count MAE was {promo.at['history', 'mae']:.2f} from history alone and {promo.at['past price and promotions', 'mae']:.2f} with past price and promotion fields. Future promotions were unavailable at the forecast origin.",
        ]
    lines += [
        "",
        "quality.csv shows zero sales, unobserved days and flagged outliers. probable-stockouts.csv records the Delhi early-last-sale heuristic. Stockout logs are required to verify lost demand. Raw inputs and personally identifying fields are excluded from the report.",
    ]
    (out / "README.md").write_text("\n".join(lines) + "\n")
