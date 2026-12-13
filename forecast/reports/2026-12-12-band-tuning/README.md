# Tuning the next-service total for the 85–105% band

This study asks how far the outlet-level daily total can be moved toward the 85–105% target using only information available before service. It changes no production code. A hit means the forecast for one outlet on one service date was between 85% and 105% of the portions sold, inclusive. Days with zero sales are not scored.

This is the 12 December research snapshot. “Production” refers to the predictions saved for that study. Kolkata appears in the original results only. The active evaluation covers Delhi and Jalgaon.

## Result

| Dataset | Dates | Production | Tuned | Days gained / lost | Paired p |
|---|---|---:|---:|---:|---:|
| Delhi NCR, ten delivery outlets | Earlier weeks (used for tuning) | 83 / 483 (17.2%) | 110 / 483 (22.8%) | 43 / 16 | 0.001 |
| Delhi NCR, ten delivery outlets | Final week (held out) | 13 / 70 (18.6%) | 23 / 70 (32.9%) | 12 / 2 | 0.013 |
| Kolkata, one dine-in restaurant | Earlier weeks (used for tuning) | 2 / 45 (4.4%) | 4 / 45 (8.9%) | 2 / 0 | 0.50 |
| Kolkata, one dine-in restaurant | Final week (held out) | 1 / 7 (14.3%) | 0 / 7 (0.0%) | 0 / 1 | 1.00 |
| Jalgaon, reconstructed dine-in sales | Earlier week (used for tuning) | 0 / 7 (0.0%) | 0 / 7 (0.0%) | 0 / 0 | 1.00 |
| Jalgaon, reconstructed dine-in sales | Final week (held out) | 1 / 7 (14.3%) | 2 / 7 (28.6%) | 1 / 0 | 1.00 |

Across all scored days the tuned rule hits 133 of 553 in Delhi (24.1%), 4 of 52 in Kolkata (7.7%) and 2 of 14 in Jalgaon (14.3%). The paired p-value is an exact two-sided test on the days where only one of the two forecasts hit.

Only the Delhi improvement is statistically supported. Kolkata and Jalgaon have too few scored days to tell a real change from chance. Mean percentage error did not get worse in Delhi (58% to 57% on earlier weeks, 46% to 38% in the final week).

## How to read the final-week figure

The Delhi final week was an easy week for this kind of rule. All 72 settings tried scored between 21.4% and 34.3% on it, with a median of 31.4%, against 18.2% to 22.8% on the earlier weeks. Expect roughly 21–24% on new Delhi dates, not 33%.

These dates have been examined in earlier studies. An independent check needs new service dates.

## The rule

For each outlet and date, the rule picks the total that would most often have landed inside the band on recent services, then lets the issued production forecast vote as one more observation.

- Recent services are the positive-sales days in the previous 56 days.
- Each service's weight halves every 14 days and is multiplied by four when it falls on the same weekday as the target.
- The production forecast carries a weight equal to a quarter of all recent services combined.
- Ties go to the candidate closest to the production forecast.

The four settings (half-life, weekday boost, production weight, window) were chosen from 72 combinations by pooled hit rate on dates before each outlet's final seven services. Ties went to the lower mean percentage error. The final seven services were scored once with the chosen settings.

The tuned total sits lower than the production forecast: its median ratio to actual sales is 0.93 on earlier Delhi weeks, against 0.97 for production. That follows from the band, which accepts 15% under and only 5% over. A kitchen that cooks to this number will run short more often. Use it as an accuracy figure for the band, and keep the existing prep plan for cooking quantities.

## Why 50% is out of reach on these sources

The scored outlets sell a median of 16 to 19 portions a day. At that volume, chance alone moves sales by about ±20% from one day to the next. A forecaster that knew the true expected demand every day, facing only that chance variation, would land in the band on 41–44% of days. Recorded sales vary 4 to 25 times more than chance alone. Choosing the best single number per outlet per week after seeing the outcomes scores 40% in Delhi, 31% in Kolkata and 36% in Jalgaon.

Summing the same production forecasts across all ten Delhi outlets (about 280 portions a day) raises the hit rate from 17.4% to 41.4%. The band is easier to hit at higher volume.

## Dish level

The matched dish-day replay in [the dish research](../india-dish-research/README.md) already contains the strongest honest dish rule found. Sharing out the tuned total across dishes did not beat it.

| Final seven services | Typical forecast at study time | Fill-first allocation, budget = last seven services' mean |
|---|---:|---:|
| Delhi NCR | 157 / 985 (15.9%) | 298 / 985 (30.3%) |
| Kolkata | 0 / 69 (0.0%) | 11 / 69 (15.9%) |
| Jalgaon | 8 / 44 (18.2%) | 14 / 44 (31.8%) |

On earlier dates the same rule scores 29.1%, 17.3% and 27.6%, so the gain is stable across periods. It comes with a cost: total absolute error rises (1,601 to 1,922 portions in Delhi, 138 to 192 in Kolkata, 102 to 108 in Jalgaon) and so do extra portions (281 to 969, 0 to 81, 36 to 58).

## Reproduce

From the Pankti root, in the forecasting environment:

```sh
.data/forecast-env/bin/python forecast/study_india_band_tuning.py \
  --root .data/rebuild --jalgaon forecast/daily.csv \
  --output /tmp/pankti-band-tuning
```

The script reads the saved production forecasts in `reports/2026-12-12-india-errors/days.csv` and does not call the model. `scores.csv` holds the table above and `days.csv` holds every scored outlet-day with the production and tuned totals.

On 13 December 2026 the replay ran in the project forecasting environment on the two active datasets. It selected the same four settings and reproduced all 567 Delhi and Jalgaon outlet-day rows and all four summary rows to the six decimal places stored in the CSVs. The two checked-in CSVs retain the original three-dataset snapshot.
