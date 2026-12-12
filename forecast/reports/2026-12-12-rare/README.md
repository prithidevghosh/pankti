# Rare-dish calibration and the 83% prep target

Across 19,243 Delhi dish-days, the new plan would have served 5,634 of 6,735 ordered portions (83.65%) and left 16,933 extra portions. The previous Pankti plan would have served 5,616 portions with 17,216 extra. The gap to the simple rule narrowed by 283 portions, or 11.2%. The revised plan still produced 2,248 more extras than the simple rule. 5 of the 10 Delhi outlets reached 83% individually.

## Tests by dataset

In London the proposed plan could serve 5,487 of 6,580 ordered portions (83.39%). In Indonesia it could serve 4,845 of 5,920 (81.84%). A portion counts as served when enough of that same dish was prepared at that outlet on that day. A ticket can contain several portions.

Fill measures service. Forecast accuracy measures how closely the predicted quantity matched sales. Preparing 120 portions of a dish when 100 sell gives 100% fill and 20 extra portions. The earlier [point forecast evaluation](../2026-12-12-revision/README.md#forecast-accuracy-and-calibration) reports the average absolute prediction error in portions per dish-day.

Each comparison uses matched dish-days or, for Genpact, reported meal-weeks. A dash means that the historical plan was unavailable on this sample.

| Source | Simple fill / extras | Previous Pankti fill / extras | 83% rule fill / extras | Weekly guard fill / extras | Outlets at 83%, primary rule |
|---|---:|---:|---:|---:|---:|
| Delhi NCR | 78.87% / 14,685 | 83.39% / 17,216 | 83.65% / 16,933 | 85.61% / 19,709 | 5/10 |
| Delhi, November check | 76.91% / 3,444 | 76.77% / 3,135 | 81.72% / 4,053 | 84.20% / 4,762 | 1/2 |
| Delhi, new December check | 79.18% / 2,891 | 78.77% / 2,598 | 83.50% / 3,569 | 84.85% / 4,023 | 1/2 |
| London takeaways | 74.94% / 6,913 | 86.53% / 11,822 | 83.39% / 9,712 | 84.97% / 10,681 | 1/2 |
| Indonesian POS | 93.67% / 11,175 | 93.43% / 11,088 | 81.84% / 6,441 | 82.62% / 6,663 | 0/3 |
| Balaji Fast Food | 74.30% / 1,704 | 74.30% / 1,704 | 77.10% / 1,866 | 80.80% / 1,983 | 0/1 |
| Royale Place, Kolkata | 40.72% / 935 | — | 80.60% / 3,881 | 82.73% / 4,640 | 0/1 |
| Anonymized bistro | 76.19% / 10,164 | — | 79.93% / 8,518 | 81.07% / 8,917 | 0/1 |
| Genpact (weekly) | 88.13% / 11,388,144 | — | 85.36% / 8,034,978 | 86.90% / 9,365,570 | 77/77 |

Jalgaon has 31 recorded service days, below the service’s 42-day training minimum. On its final seven recorded dates the actual short-history service issued 119 dish forecasts, covered 113 of 119 portions (94.96%) and left 363 extra. This tests the fallback. The rare-dish rule could not activate.

Dhaka Sugar & Spice has 15 populated aggregate rows for five products. The workbook supplies neither dated dish-level order quantities nor verified portion units. A prep fill rate cannot be calculated. Genpact’s weekly centre counts are positive wherever reported. Missing meal-weeks were kept unknown, so the weekly comparison tests quantity planning only. Daily and weekly quantities are reported separately.

## Rare-dish calibration

For next-day intermittent dishes in Delhi, observed sale frequency was 13.04%. The unadjusted estimate was 15.44% and the adjusted estimate was 14.22%. The weighted absolute gap across fixed ten-percentage-point probability bins moved from 2.41% to 1.18%. The Brier score (lower is better) moved from 0.09844 to 0.09880. Calibrating the average sale probability did not improve every probability forecast.

Across all seven horizons, the guide’s inclusive q85 coverage check passed in 37 of 70 Delhi rare-dish groups, previously 36. In 25 groups zero sales alone exceeded 90%, so no nonnegative forecast can satisfy the guide’s 80–90% band. The discrete check asks whether 85% lies between the strict and inclusive coverage rates. It passed in 66 groups, previously 45. This diagnostic leaves the guide’s original acceptance test intact. Quantile loss moved from 0.12635 to 0.12696 (lower is better).

The rare-calibration-summary and sale-probability-summary CSVs give the same checks for every established matched benchmark. The earlier POS calibration file reports the eligible rare dish-days for Kolkata and the bistro.

## What was replayed

At each origin, rare dishes have zero sales on over half their known service days. A two-part model estimates the chance of a sale and the size of positive sales separately. Its probability correction has shrinkage and a chronological validation check. The conditional distribution uses the last 112 observed service dates, recent evidence, and matching weekdays. If no positive size is available in that lookback, its hypothetical first sale uses one portion. Q85 remains zero when the fitted distribution puts enough probability at zero. No random portions or tie-breaking adjustments are used to improve the coverage score.

The candidate assigns whole quantities across the menu at a common sale-probability cutoff. It chooses the smallest cutoff rank whose estimated quantities covered 83% of portions over up to 28 already completed services. The optional weekly guard requires one standard error of additional headroom across service blocks. Each shop’s decisions use only that shop’s history. The December comparison uses the last 28 recorded service dates through 24 December 2024 at both DLF Phase 1 outlets and was specified before scoring. None of these runs measured actual discards, lost sales or money saved.

Kolkata and the bistro use the prior benchmarks’ dine-in filters on all eligible prepared foods, with 35 earlier validation services and a 28-service holdout. The simple comparator is the validation-selected baseline with a q85 residual buffer. Jalgaon uses reconstructed sales. Genpact uses the final 28 weeks per centre, a buffered seven-week comparator and the two-part rule at weekly frequency. The weekly horizon and the lack of observed zeros limit comparability. File hashes for the earlier POS sources are included; raw export workbooks are excluded.

Two-sided paired sign-flip p-values across Delhi outlets were 0.891 for fill and 0.877 for surplus. These comparisons describe the sampled outlets.

## Full kitchen service, ten Delhi outlets

The service reran its real model selection, 28-day policy cache, confidence gates and short-history paths. On 19,712 issued dish-days the previous and proposed plans covered 83.62% and 83.53% of recorded portions, with 18,156 and 17,489 extra. Counting every recorded portion, including newly launched or insufficient-history dishes without an issued forecast, gives 82.55% coverage for the proposal. The fixed comparison above begins at 14 observed item-days. The service uses the calibrated model at normal confidence and its existing fallback for younger dishes.

## Local use and reproduction

Rare-dish distribution calibration is active on the service path. The experimental prep rule is opt-in because the 83% goal failed on multiple holdouts. Set the shop forecast setting `rare_prep` to `target` to use it. An explicit shop or item quantile or item cost setting takes precedence. The default `previous` retains the earlier kitchen quantities. See the forecast README for the commands and full benchmark inventory.
