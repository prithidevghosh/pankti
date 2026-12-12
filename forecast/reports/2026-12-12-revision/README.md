# Pankti prep revision

On the original Delhi test window, the prior plan covered 5,597 of 6,735 recorded portions. The revised plan covered 5,616, with 337 fewer simulated leftovers. It changed the prep rule at 2 of 10 outlets. The two-sided paired outlet randomization p-values for fill and surplus are 0.50 and 0.50. These figures describe this historical sample.

## Same orders, different prep plans

Fill counts portions customers ordered that the plan could have served. Surplus counts planned portions above recorded sales. Each row compares the same outlet, dish and dates for both plans. No source measured kitchen discards or lost orders.

| Dataset | Outlets | Dish-days | Prior fill | Revised fill | Prior surplus | Revised surplus |
|---|---:|---:|---:|---:|---:|---:|
| Delhi, original period | 10 | 19,243 | 83.10% | 83.39% | 17,553 | 17,216 |
| Delhi, separate earlier period | 2 | 3,239 | 76.91% | 76.77% | 3,444 | 3,135 |
| Balaji | 1 | 196 | 74.30% | 74.30% | 1,704 | 1,704 |
| London | 2 | 15,400 | 86.53% | 86.53% | 11,822 | 11,822 |
| Indonesia | 3 | 7,896 | 93.33% | 93.43% | 11,016 | 11,088 |

For comparison, the original simple rule with a safety buffer covered 78.87% of Delhi portions and produced 14,685 extra portions. The revision retained a higher fill rate with 2,531 more extras than that simple rule.

## Forecast accuracy and calibration

An accuracy pass requires lower scaled error than the naive scale (MASE below 1) and performance at least as good as the strongest simple rule on the test window. A calibration pass requires the forecast labelled 85% to cover 80–90% of observed quantities, including ties. Groups are outlet × forecast horizon × sales intermittency.

| Dataset | Next-day error, old → revised (portions) | Groups | Accuracy passes, old → revised | Calibration passes, old → revised |
|---|---:|---:|---:|---:|
| Delhi, original period | 0.385 → 0.317 | 140 | 47 → 110 | 80 → 79 |
| Delhi, separate earlier period | 0.478 → 0.373 | 28 | 6 → 16 | 19 → 19 |
| Balaji | 5.047 → 3.454 | 7 | 0 → 7 | 7 → 7 |
| London | 0.326 → 0.293 | 28 | 21 → 28 | 23 → 23 |
| Indonesia | 0.697 → 0.639 | 35 | 21 → 30 | 26 → 26 |

## What caused the misses

- On the original Delhi test, 8,127 dish-days had zero sales and a positive forecast below one portion. Rounding up made one surplus portion each time. The old rule pooled the same residual adjustment across dishes within a broad group, although their selling frequencies differed.
- 126 previous forecasts out of 140 groups already beat the naive scale. Only 47 also matched or beat the best simple method in hindsight. The best method on a short validation period can change in the test period.
- The selector used a squared-error significance test to vet forecasts judged by scaled absolute error. Means can be reasonable for total demand while giving a poor typical-day prediction for a dish that usually sells zero. The new median challenger uses paired scaled absolute errors on earlier days. It can predict zero for a typical day while the prep rule still provides for occasional sales.
- In 25 of 140 Delhi groups, zero sales alone exceeded 90% of observations. Every nonnegative upper forecast covers those zeros. The guide’s inclusive target is mathematically unreachable in those groups. Other misses remain. coverage.csv lists both strict and inclusive coverage as well as quantile loss; the acceptance counts still use the original inclusive test.

## How the revision was tested

Dish-level distributions use up to 112 observed service days, a 28-calendar-day weight half-life and double weight for the same weekday. Unknown dates contribute no observations. The point forecast switches to the dish median only when validation MASE and paired scaled absolute loss support it. The q85 adjustment must improve both coverage error and quantile loss on a later validation split (a tie is allowed for loss).

The next-day prep rule compares the previous plan with dish-specific whole portions, including a variant limiting increases to one portion above the old plan per dish. It selects the smallest validation surplus among candidates whose paired fill difference has a nonnegative one-sided 95% lower t bound across weekly blocks. With fewer than three blocks or no eligible saving it keeps the old plan. The bound screens candidates and is not a guarantee on future days. An explicit owner cost or quantile setting takes precedence.

The original Delhi test informed development. A first exploratory rule targeting 85% aggregate validation fill raised test fill to 86.98% and surplus to 19,250. Matching earlier fill without the weekly guard lowered surplus to 15,304 but also lowered fill to 82.09%. The final rule and its numerical settings were fixed before scoring the separate earlier Delhi window. That check uses the last 28 recorded service dates through 24 November 2024 at the DLF Phase 1 outlet of each brand. These older dates belong to the same public source. London and Indonesia replay their original 90-day-context model choices. Balaji was first scored during this revision.

The benchmark replays the original validated method choices and re-estimates their original q85 adjustments from validation where needed. All horizons score the same eligible dish-days as their original comparator, beginning at 14 observed days. The kitchen service applies its normal-confidence gate at 28 observed days. The separate next-day service replay also includes cold starts and real policy refreshes. It covers the two outlets whose main-period prep rule changed and one unchanged control.

## Kitchen service replay

| Outlet | Issued dish-days | Prior fill | Revised fill | Prior surplus | Revised surplus |
|---|---:|---:|---:|---:|---:|
| Aura Pizzas - DLF Phase 1 | 1,863 | 90.51% | 90.51% | 2,541 | 2,541 |
| Aura Pizzas - Sector 4 | 1,889 | 87.37% | 87.83% | 3,002 | 2,898 |
| Aura Pizzas - Vasant Kunj | 1,611 | 76.51% | 79.42% | 1,408 | 1,215 |

## Reproduction

From the repository root run `PANKTI_FORECAST_DEVICE=mps .data/forecast-env/bin/python forecast/revision_backtest.py`. The original report folder and its pinned inputs identify the frozen references. Intermediate candidate forecasts are stored under the ignored .data/rebuild/revision-cache directory. The CSV files include the group checks, coverage at all seven quantiles and per-outlet decisions. Original study files are preserved.
