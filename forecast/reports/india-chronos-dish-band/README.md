# Next-day Chronos-2 accuracy for individual dishes

We tested changing how Pankti uses the existing, frozen Chronos-2 model for dish quantities. Each outlet's settings were selected on earlier services. The trial improved the 85–105% hit rate on all three Indian sources. It also increased the average error across all eligible dishes, including those that sold nothing. A simple rule using historical dish quantities achieved similar hit rates.

| Final seven services per outlet | Current typical forecast | Selected Chronos forecast | Selected sales-history rule | Current → Chronos average absolute miss, portions per dish-day |
|---|---:|---:|---:|---:|
| Delhi NCR, ten delivery outlets | 157/985 (15.9%) | 503/985 (51.1%) | 507/985 (51.5%) | 0.32 → 0.72 |
| Kolkata, verified dine-in | 0/69 (0.0%) | 27/69 (39.1%) | 28/69 (40.6%) | 0.13 → 0.56 |
| Jalgaon, reconstructed dine-in | 8/44 (18.2%) | 12/44 (27.3%) | 11/44 (25.0%) | 0.86 → 1.48 |

## What changed in the experiment

Each day we fed the model each eligible dish’s sales up to the previous day. We compared forecasting the dishes individually with forecasting them together as a menu. For each mode we tried five whole-portion estimates from the model distribution (50th, 75th, 85th, 90th and 95th percentiles).

We also tested two questions separately. First, does a sale look plausible tomorrow? We checked whether a chosen percentile of the individual dish’s next-day forecast reached half a portion. Second, how much usually sells on an occasion when it sells? For this question Chronos read only the sequence of positive quantities and returned its median for the next sale occasion. With fewer than three prior positive occasions we used their median, or zero with no such occasion. We rounded half a portion upward. The sale-occasion model uses event order. The daily model retains gaps between sales.

Each outlet selected the two-question method with the 95th-percentile threshold. That threshold makes it easy to predict a sale. Kolkata illustrates the tradeoff. The trial got 27 additional positive dish-days right, and predicted 524 portions on dish-days with zero recorded sales. Counting overestimates on all dishes, it predicted 548 excess portions. These are forecast errors. Kitchen preparation and discarded food were outside this experiment.

## How much of the gain came from Chronos?

The historical comparison used the same opportunity to select its settings from past dates. Its candidates were rounded historical percentiles or the median positive sale size filtered by a historical percentile. It had four more hits in Delhi and one more in Kolkata than Chronos. Chronos had one more in Jalgaon. The simple seven-service mean hit 24.1%, 11.6% and 15.9%, respectively, in Delhi, Kolkata and Jalgaon.

The hit rate scores only days when the particular dish sold. As a diagnostic, predicting one portion for every eligible dish would score 59.7% in Delhi, 62.3% in Kolkata and 45.5% in Jalgaon. In Kolkata that would predict 1,011 portions on dish-days with no sales. Higher positive-day accuracy alone gives insufficient evidence for changing the live dish forecast.

## Validation and reproduction

- We evaluated next-day forecasts over the last seven recorded services per outlet. For each test date we checked the number of eligible dishes, positive dish-days and recorded portions against the current forecast replay. A hit includes both endpoints of the 85–105% range. Average absolute error includes eligible zero-sale dish-days.
- We selected the settings separately per outlet using up to 28 earlier service dates (17 scorable in Jalgaon). Most positive-day hits won, with lower total absolute error breaking ties. The choices were frozen before the first test date. Earlier outcomes in the test week could enter the next day's history. The final-week dates have appeared in previous Pankti studies, so a future service period is needed for independent confirmation.
- The dish panel begins up to 56 calendar days before the start of each validation or test block and grows with each completed day. A dish needs at least seven observed service days. These new candidates use the pinned Chronos-2 weights directly, with no retraining or external weather data. The code lives in a benchmark script. The dashboard continues to use the existing forecast.
- The matched comparison uses the [previously verified live dish scores](../india-dish-research/production.csv). See [every candidate's scores](scores.csv), [each outlet's selected settings](selections.csv) and [the evaluation script](../../study_dish_chronos_band.py).

From the Pankti root with the pinned environment, local sales exports and cached model weights:

```sh
HF_HUB_OFFLINE=1 PANKTI_FORECAST_DEVICE=mps .data/forecast-env/bin/python \
  forecast/study_dish_chronos_band.py --root .data/rebuild --jalgaon forecast/daily.csv \
  --output forecast/reports/india-chronos-dish-band
```
