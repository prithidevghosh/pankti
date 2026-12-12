# Predicting which dishes will sell tomorrow

Chronos's p95 sale decision is the default for eligible next-day dish estimates. This study changes only the decision to predict a sale. Every candidate uses the same positive quantity from the existing Chronos estimator. The final week covers ten Delhi NCR delivery outlets and the reconstructed Jalgaon dine-in outlet. A hit is a prediction between 85% and 105% of actual sales, inclusive, on an eligible positive dish-day. Every positive portion predicted for a dish that sold zero counts against the zero-sale measure.

## Fresh default-service replay

We ran the ordinary forecast command with no mode flag for all 77 outlet-services. For each service the runner wrote the previous sales to the input file, computed the forecast, read the next-service JSON, checked the date, dish IDs and method, and compared each point estimate with recorded sales. Delhi scored 503/985 (51.1%) and Jalgaon scored 12/44 (27.3%). All 77 per-service scores matched the earlier local trial. The previous default had scored 157/985 (15.9%) and 9/44 (20.5%). [Default service scores](default-service-scores.csv) · [All 77 services](default-service-days.csv)

## Decision-rule experiments

| Dataset and rule | Hits / positive dish-days | Portions predicted when sales were zero | Zero-sale dish-days with a positive forecast |
|---|---:|---:|---:|
| Delhi, default | 503/985 (51.1%) | 2,774 | 2,275 |
| Delhi, same validation allowance | 518/985 (52.6%) | 2,534 | 2,309 |
| Delhi, 20% smaller validation allowance | 491/985 (49.8%) | 2,046 | 1,901 |
| Delhi, zero allowed in validation | 4/985 (0.4%) | 1 | 1 |
| Jalgaon, default | 12/44 (27.3%) | 114 | 75 |
| Jalgaon, same validation allowance | 10/44 (22.7%) | 74 | 59 |
| Jalgaon, 20% smaller validation allowance | 10/44 (22.7%) | 74 | 59 |
| Jalgaon, zero allowed in validation | 0/44 (0.0%) | 2 | 1 |

The new decision with the same validation allowance gained 15 hits and forecast 240 fewer portions on zero-sale days in Delhi. It made 34 more individual false sale calls, generally in smaller quantities. In Jalgaon it cost two hits and saved 40 portions. The stricter rule reduced both types of false prediction in Delhi, at the cost of 12 hits. Neither source achieved the requested combination of 80% positive-day hits and zero excess on zero-sale days.

## How the decision was tested

We derived three estimates of the chance that a dish sells: Chronos forecasting its binary sale history, a smoothed history rule using recent and same-weekday services, and an outlet-specific regularized logistic model. The logistic model uses Chronos signals, recent and weekday sale frequencies, time since last sale, expected size and the historical frequency of a quantity match. Each rule ranks dishes by estimated chance of a band hit divided by expected portions forecast on a zero-sale day. Missing observations remain unknown. The old p95 rule is eligible as a fallback at validation budgets that permit it.

For each outlet, the last seven services form the test. Earlier services generate time-ordered training and validation examples. Each validation forecast uses previous outcomes only. Before testing we choose the ranking and cutoff maximizing positive-day hits within a validation allowance for excess on zero-sale days. Ties favor fewer such portions. The fitted probability model and threshold are frozen before the test, while the history supplied on each test day can use completed services. We initially tried zero and 80% of the old rule's validation excess. The 100% allowance was an exploratory follow-up after inspecting those results. All test weeks had also been used in earlier Pankti experiments. The baseline is verified against the previously serialized default-equivalent forecast for each outlet and date.

## What limits the hit rate

In a hindsight check we supplied the correct sell/no-sell answer and kept every positive quantity fixed. This gives the highest attainable hit count for a decision-only change on the scored dates: **531/985 (53.9%) in Delhi** and **13/44 (29.5%) in Jalgaon**. The remaining positive-day misses require changes to portion quantities. Actual future sales were used solely for this diagnostic and scoring. The 80% goal requires at least 788 hits in Delhi and 36 in Jalgaon.

[Per-service scores](days.csv) · [Dataset totals](scores.csv) · [Frozen validation cutoffs](rules.csv) · [Backtest](../../study_dish_sale_decision.py)
