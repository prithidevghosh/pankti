# What lowered forecast error on the three existing Indian datasets?

The clearest outlet-level result was in Kolkata. Forecasting tomorrow’s bill count and multiplying it by a typical number of food portions per bill reduced both daily MAE and MAPE over 56 services. The final seven services were worse on both measures, and the narrow 90–105% target was hit less often overall. In Jalgaon, a 28-service median reduced per-dish MAE in each of two weeks. Delhi’s production forecast was already competitive. This is a retrospective comparison of next-day forecasts. Prep quantities and production behavior were outside the experiment.

## Results across the scored dates

| Source and method | Outlet-days | Daily total MAE, portions | Daily total MAPE | Daily total WAPE | Days in the 90–105% band / positive days |
|---|---:|---:|---:|---:|---:|
| Delhi delivery, current | 553 | 11.58 | 56.9% | 42.9% | 72 / 553 |
| Delhi, bills × typical portions per bill | 553 | 11.56 | 59.5% | 42.8% | 76 / 553 |
| Delhi, seven-day average | 553 | 13.07 | 74.9% | 48.4% | 58 / 553 |
| Kolkata dine-in, current | 56 | 14.54 | 197.0% | 76.2% | 2 / 52 |
| Kolkata, bills × typical portions per bill | 56 | 13.90 | 170.8% | 72.8% | 1 / 52 |
| Kolkata, seven-day average | 56 | 13.93 | 196.9% | 73.0% | 2 / 52 |
| Jalgaon reconstructed dine-in, current | 14 | 11.36 | 79.2% | 51.6% | 1 / 14 |
| Jalgaon, weekday and recent outlet totals | 14 | 13.54 | 81.9% | 61.5% | 0 / 14 |
| Jalgaon, seven-day average | 14 | 12.48 | 81.9% | 56.7% | 1 / 14 |

MAE counts portions. If an outlet sells 20 and we forecast 25, the absolute miss is five portions. MAPE averages each positive day’s percentage miss. A five-portion miss on a two-portion day contributes 250%. Kolkata had six positive days with at most two recorded portions, and four zero days. Daily WAPE divides the sum of absolute misses by total sales. It gives a complementary view of the error across portions. Zero days enter MAE and WAPE. MAPE and the ratio target use positive days only. [Scores by window](scores.csv) · [Daily comparisons](days.csv)

## Results that matter for a rollout decision

**Kolkata.** We predicted successful dine-in bills with the pinned Chronos-2 model using only earlier bill counts. For each of the last 28 observed services we divided retained food portions by all successful dine-in bills, including bills with no retained food. We multiplied tomorrow’s predicted bill count by the median of those daily ratios. On an additional, earlier 14-service check, MAE fell from 12.01 to 11.16 and MAPE from 310.8% to 279.1%. On the final seven services, MAE rose from 15.23 to 16.25 and MAPE from 134.1% to 144.1%. Across all 56 services, the MAE advantage over the seven-day rule was only 0.03 portions. The bill method predicts a restaurant total. The experiment provides no evidence of improved dish selection, fill or surplus.

**Jalgaon.** Using each dish’s median on the most recent 28 observed services reduced its average absolute miss from 1.62 to 1.51 portions in the earlier week and from 0.86 to 0.80 in the final week. Across the 238 dish-days the change was 1.24 to 1.16 portions, a 6.8% reduction. The seven-day average missed by 1.40 portions. This supports testing the median for individual dish quantities while retaining the current outlet-volume estimate. The sales amounts were reconstructed and there were only 14 scored services. The available daily input has no bill counts.

**Delhi NCR.** On the final 70 outlet-days, the current outlet forecast missed by 11.06 portions, versus 11.13 using bill counts and typical portions per bill. Across all 553 days the small change in MAE favored the bill model, but MAPE favored production. Replacing typical dish forecasts with a recent median also failed to improve final-week dish MAE (0.3159 current, 0.3164 candidate). These are delivery orders from ten outlets.

## How we tested

- We loaded the existing Delhi, Royale Place and Jalgaon inputs using the same adapters as the release. Every replay saw only data from before the forecast day. No new restaurant data or external weather entered the comparison.
- We replayed disjoint blocks of seven observed service dates. Each block began with up to 56 prior calendar days and gained only completed dates. Beyond the last two weeks, a block required at least 14 earlier observed services. Seven historical Delhi outlet-days had no eligible dish in the available history and were excluded for every method. The 84 outlet-days in the original release comparison were all retained.
- We first tested weekday history and a 50/50 blend with the production outlet forecast. We also tested forecasting the whole menu, including newly observed items, and forecasting historical bill counts multiplied by recent portion sales per bill. After inspecting the first bill-count results, we tested the median daily bill size to reduce the influence of unusually large orders. Two additional, older seven-service blocks were included where history permitted. These were an extra historical check, not prospective observations. The same bill-size formula was used for both Delhi and Kolkata.
- The weekday total uses up to eight recent matching weekdays and two extra observations at the recent 14-service median. Its accompanying dish forecast uses the median on the last 28 observed services, with the historical median as a fallback. The seven-day comparator uses each eligible dish’s last seven observed sales. Each method was compared within the same outlet and date.
- Production’s outlet-volume computation was replayed on every scored date. The final seven forecasts per outlet were verified against the saved production totals (absolute tolerance 0.05 portions) and scoring populations. Published dish scores were reused on the release dates. We additionally ran the production dish forecast end to end for Jalgaon’s previous seven services. The output reports how many days have scores for individual dishes. Blank dish scores indicate an outlet-volume-only comparison or dates without a saved dish-level result.
- Historical sales measure recorded demand. The study did not estimate lost demand, use future bill counts, or simulate kitchen prep.

Run from the repository root using the pinned forecast environment, the existing source data and cached Chronos-2 weights:

```sh
HF_HUB_OFFLINE=1 PANKTI_FORECAST_DEVICE=mps \
  .data/forecast-env/bin/python forecast/study_india_errors.py \
  --root .data/rebuild --jalgaon forecast/daily.csv \
  --output forecast/reports/2026-12-12-india-errors
```

Use the CPU runtime on systems without Apple acceleration. [Evaluation code](../../study_india_errors.py) · [Release reference forecasts](../2026-12-12-menu-demand/production)

## Could 80% of service days fall between 85% and 105% of actual sales?

We scored the same outlet-days at the wider band and tried two rules that optimize hits directly. A hit uses the unrounded next-service outlet total. Four Kolkata dates with zero retained food portions are excluded from the percentage and included in MAE.

| Dataset | Production hits | Recent-sales target hits | Calibrated production hits | Minimum hits for 80% |
|---|---:|---:|---:|---:|
| Delhi delivery | 96 / 553 (17.4%) | 118 / 553 (21.3%) | 97 / 553 (17.5%) | 443 / 553 |
| Kolkata dine-in | 3 / 52 (5.8%) | 4 / 52 (7.7%) | 4 / 52 (7.7%) | 42 / 52 |
| Jalgaon reconstructed dine-in | 1 / 14 (7.1%) | 3 / 14 (21.4%) | 0 / 14 (0%) | 12 / 14 |

The recent-sales rule chooses the portion count that would have hit the band on the most heavily weighted earlier days. It uses the preceding 56 calendar days, halves the weight every 28 days, and doubles the weight for the matching weekday. An exact search over interval boundaries and their midpoints allows fractional portions. Ties favor the estimate closest to the production forecast. The second rule scales the production estimate by 60–150%, in five-percentage-point steps. It uses up to 28 earlier scored positive services in the preceding 56 days, needs at least seven, and breaks ties in favor of the scale nearest one. Both produce their forecasts before looking at the target-day outcome. This comparison reuses previously examined historical dates.

The recent-sales rule raised hit counts on all three sources but also increased average absolute misses on all three. Kolkata's MAE rose from 14.54 to 16.34 portions. Improving the hit count alone can make misses on other days more costly.

As a separate hindsight diagnostic, we supplied the actual target-day bill count and multiplied it by the median food portions per bill from up to 28 earlier matched service days within the 56-day history. This estimates what that particular rule would do with perfect knowledge of bill volume. It hit 201/553 Delhi days (36.3%) and 4/52 Kolkata days (7.7%). Jalgaon's daily input has no bill counts. Actual future bill counts are unavailable to the live model. These results neither establish a maximum accuracy nor measure a forecast that could be deployed.

An 80% commitment would need evidence on future service dates. At forecast time, known group bookings, preordered dish quantities and planned menu availability could distinguish otherwise similar days. Their effects have not been measured here. [All rule scores, including MAE](hit-rates.csv) · [Reproduction script](../../study_india_hit_rate.py)

```sh
.data/forecast-env/bin/python forecast/study_india_hit_rate.py \
  --root .data/rebuild --jalgaon forecast/daily.csv \
  --output forecast/reports/2026-12-12-india-errors/hit-rates.csv
```
