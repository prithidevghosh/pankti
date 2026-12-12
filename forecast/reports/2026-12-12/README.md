# Pankti forecast backtest

A date with a receipt is treated as an open day for that outlet. An item is treated as available from its first recorded sale. Missing outlet dates are unknown. Sales are a proxy for demand. No source records everything a customer tried to buy.

## What the kitchen can infer

Each forecast answers how many units of a menu item the outlet might sell over the next seven days. The table below summarizes tomorrow only. MAE is the average absolute miss in portions. Fill is the share of recorded demand a simulated prep policy would cover. Surplus is the total number of extra portions the simulation prepared over the test.

| Dataset | Outlets | Predictions for tomorrow | MAE | 85% coverage | Simulated stockout days, selected / buffered baseline | Simulated fill, selected / buffered baseline | Simulated surplus, selected / buffered baseline |
|---|---:|---:|---:|---:|---:|---:|---:|
| Delhi | 10 | 19,243 | 0.385 | 89.9% | 3.6% / 4.8% | 83.1% / 78.9% | 17,553 / 14,685 |
| Indonesia | 3 | 7,896 | 0.697 | 84.5% | 4.0% / 3.7% | 93.3% / 93.7% | 11,016 / 11,175 |
| London | 2 | 15,400 | 0.326 | 89.8% | 4.0% / 7.5% | 86.5% / 74.9% | 11,822 / 6,913 |

The comparator is the simple method selected before the test with a prep buffer. London uses a 90-day context in this table. Each outlet’s simulation.csv and the combined ordering-policies.csv include stockout incidence, fill rate and surplus side by side, including the unbuffered simple baseline and both Chronos policies. These simulations apply the specified quantities to all scored items, including dishes that require owner review. Ingredient costs, shelf lives, actual prep, inventory, stockouts and weighed waste were unavailable, so monetary spoilage, retained inventory and real waste savings are unknown.

## Acceptance checks

| Dataset | Outlet × horizon × sparsity groups | MASE below 1 and no higher than best test baseline | Q85 coverage within 5 points |
|---|---:|---:|---:|
| Delhi | 140 | 47 | 80 |
| Indonesia | 35 | 21 | 26 |
| London | 112 | 90 | 96 |

Delhi validation chose a simple method for 18 of 20 next-day outlet and sparsity groups. The selected prep policy produced 2,868 more simulated surplus portions than the buffered simple policy. The accuracy and coverage criteria require a pass in every group. Delhi fell short on accuracy and coverage. The public data cannot establish waste savings.

Coverage counts observations at or below the forecast quantile. For low-volume items, many observations tie at zero. The nominal coverage target can fail even when the forecast is close in portions. A failed test group remains visible. Test results never choose the serving method.

## Reproduce and inspect

Run `python forecast/run_study.py` from the repository root with the forecast environment. sources.json pins input-file hashes, package versions, the model revision and seed. The recorded run used CPU for three Delhi outlets (Aura Pizzas DLF Phase 1, Greater Kailash 2 and Sector 135), the standalone London history-length experiment and several supplementary checks. The remaining Delhi outlets and the final 90-day London and Indonesia model comparisons used Apple MPS. The CLI defaults to CPU. PANKTI_FORECAST_DEVICE=mps enables the optional accelerator. Every outlet folder includes its exact date bounds, horizon scores, validation-selected methods, calibration before and after adjustment, and weekday/weekend, holiday and consistency-tier breakdowns. outlets.csv lists every context, including the 30/60/90/180-day London comparison. london-history.csv compares history-only Chronos at each context length and horizon. acceptance.csv contains the individual checks.

Each outlet holds out its last 28 recorded service days. Selection and quantile offsets use an earlier validation period of up to 35 open days. All scored targets fall inside their own partition. For comparable model scores, the benchmark includes dishes with at least 14 observed item-days at the forecast origin. It scores the validation-selected policy on those dishes. The live service separately flags young items for review and waits for normal confidence before applying the selected policy. Later horizons have fewer eligible origins near the end of the window. MASE uses the context-only mean absolute change between adjacent observed calendar days and averages scaled errors across items. The tables count undefined scales. Reported p-values compare daily mean squared errors against the validation-chosen baseline, with a two-sided paired Diebold–Mariano statistic and Bartlett HAC lags 1 through h−1. These short windows have low power.

Seven simple methods compete with a frozen Chronos-2. ETS selects a level smoothing parameter from an explicit grid using only past one-step errors. Prior-month and weekday rules use the last observation when their calendar lookback is unavailable. Baseline intervals use earlier signed residuals. Point forecast errors and calibrated quantile coverage are reported separately. Coverage files measure each independently adjusted level. Serving preserves the q85 ordering threshold when reconciling crossings across levels.

Delhi compares independent history-only inference, calendar flags, joint dish inference and joint inference with outlet order counts. London isolates history length against the same baselines. Indonesia checks joint learning on anonymized multi-outlet receipts. Balaji tests order ingestion. Genpact has weekly centre/meal records, and the Dhaka workbook contains aggregated monthly columns. Neither supplies daily restaurant order lines.

Delhi delivery provenance is unconfirmed. London uses local wall-clock service days. Exact repeated London rows (97 and 178 respectively) were removed because the export has no line identifier. A closed kitchen and a day with no aggregator orders cannot be distinguished from these exports. Missing stockout logs, menu removals, item categories in some sources and restaurant-level operational records limit the conclusions.

## Supporting checks

The kitchen service was separately replayed on each of the final 28 service dates at Aura Pizzas - DLF Phase 1, the first Delhi outlet alphabetically. It issued 1,863 next-day recommendations and flagged 35 known dish-days with insufficient history. Its point forecasts missed by 0.497 portions on average across the issued recommendations. This check exercised cold starts, confidence flags, validation, the saved policy and the served ordering rule.

During the earlier Diwali week (28 October through 3 November 2024), history-only Chronos averaged 0.575 portions of absolute error and the calendar model averaged 0.571. This single exploratory week is outside the final test.

The matched Delhi weather comparison contains 14 outlet–horizon pairs. See weather-summary.csv for both errors and paired p-values. It uses archived seven-day-old GFS forecasts for the first four local hours, anchored to the Delhi grid point. It cannot establish the effect of afternoon monsoon rainfall.

lead-time-coverage.csv tests three- and seven-day totals directly. Each target is the sum sold over the entire coverage period, with a separate validation adjustment for each quantile.
Across eligible Delhi targets, the 85th-percentile quantity covered 81.8% of three-day totals and 83.0% of seven-day totals.

At a Genpact fulfilment centre selected from the historical window, held-out weekly meal-count MAE was 128.07 from history alone and 128.73 with past price and promotion fields. Future promotions were unavailable at the forecast origin.

quality.csv shows zero sales, unobserved days and flagged outliers. probable-stockouts.csv records the Delhi early-last-sale heuristic. Stockout logs are required to verify lost demand. Raw inputs and personally identifying fields are excluded from the report.
