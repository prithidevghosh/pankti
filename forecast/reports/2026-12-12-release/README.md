# Production forecast and fresh seven-service backtest

The released kitchen service made 16,949 scored next-day dish predictions at 19 outlets across seven daily datasets. Its average absolute error was 0.373 portions per dish-day. The last-seven-observations average on the same dishes missed by 0.444. The kitchen plan could serve 5,896 of 7,725 recorded portions across the entire menu (76.32%), with 11,759 simulated extra portions on issued recommendations.

The 83% fill goal was reached in Indonesia and Jalgaon in this seven-service comparison. Across all outlets, the buffered seven-observation rule served 23 more portions with 329 fewer extras. Filling fewer orders while making extra food is possible when the extras are different dishes from the ones that ran short.

### Production check

The protected check on pankti.xyz ran the pinned Chronos-2 CPU service with the reconstructed Jalgaon dataset. It withheld all sales for 1 April 2024. The 17 estimates missed by 1.28 portions per dish. The plan covered 27 of 32 recorded portions, with 34 extra portions. This was a fresh inference on a historical service. It wrote no customer records.

The same hosted worker also trained and selected methods from 56 earlier Balaji service days. For 2023-03-23, it completed 14 horizon/frequency selections across 7 dishes in 37.5 seconds. This check exercised the longer-history calibration path. Larger outlet latency was not benchmarked on the hosted CPU.

### By dataset

| Dataset | Scored dish-days | Pankti error | Simple error | Within one portion | All recorded portions filled | Extra prep |
|---|---:|---:|---:|---:|---:|---:|
| Delhi | 5,068 | 0.32 | 0.41 | 92.9% | 81.1% | 4,905 |
| London | 3,850 | 0.31 | 0.42 | 92.5% | 78.6% | 1,858 |
| Indonesia | 1,974 | 0.64 | 0.73 | 90.9% | 93.1% | 2,777 |
| Balaji | 49 | 3.24 | 5.01 | 75.5% | 61.3% | 392 |
| Kolkata | 1,080 | 0.13 | 0.18 | 97.6% | 47.2% | 369 |
| Bistro | 4,809 | 0.38 | 0.38 | 91.6% | 61.0% | 1,095 |
| Jalgaon | 119 | 0.88 | 1.03 | 77.3% | 95.0% | 363 |
| Combined | 16,949 | 0.37 | 0.44 | 92.3% | 76.3% | 11,759 |

Across issued predictions, 92.3% were within one portion. Adding all absolute misses and dividing by recorded demand on those dishes gives 82.3% (volume-weighted absolute percentage error). Gains and losses cannot cancel in this measure. The point estimates added to 3,902.97 portions against 7,692 recorded, a net difference of -3,789.03.

### Prep compared with a simple rule

We also simulated preparing each dish’s average over its last seven observations, plus a safety buffer. For each forecast date we estimated the buffer from the 85th percentile of signed forecast errors on the preceding 28 service dates, separately for rare and other dishes. Both kitchens saw the same historical window and served the same menus. This explicitly defined rule differs from the validation-selected simple comparator in the separate 28-service study.

| Dataset | Release fill | Simple fill | Release extra portions | Simple extra portions |
|---|---:|---:|---:|---:|
| Delhi | 81.14% | 75.75% | 4,905 | 3,705 |
| London | 78.56% | 79.29% | 1,858 | 2,564 |
| Indonesia | 93.10% | 92.77% | 2,777 | 2,729 |
| Balaji | 61.25% | 70.00% | 392 | 450 |
| Kolkata | 47.22% | 38.19% | 369 | 219 |
| Bistro | 61.01% | 67.18% | 1,095 | 1,566 |
| Jalgaon | 94.96% | 78.99% | 363 | 197 |
| Combined | 76.32% | 76.62% | 11,759 | 11,430 |

### By type of dish

| Type | Dish-days | Actual portions | Predicted portions | Pankti error | Simple error | Within one portion |
|---|---:|---:|---:|---:|---:|---:|
| Frequent sellers | 371 | 1,746 | 1,402.07 | 2.69 | 3.01 | 39.4% |
| Occasional sellers | 2,147 | 2,768 | 2,293.52 | 0.99 | 1.06 | 77.9% |
| Rare items, every scored day | 14,431 | 3,178 | 207.38 | 0.22 | 0.29 | 95.8% |
| Rare items on days they sold | 2,090 | 3,178 | 95.68 | 1.48 | 1.10 | 71.9% |
| Recurring peak quarter | 35 | 8 | 2 | 0.29 | 0.29 | 94.3% |

Frequent sellers sold on at least 80% of known prior days. Occasional sellers sold on 50% to under 80%. Rare items sold on fewer than half. The rare-sale row is a diagnostic within the rare group. For the seasonal row, demand in the target quarter had to exceed the average of the other quarters by 50% in each of the two previous calendar years, with at least 12 portions each year and 28 observations in each quarter. This label uses past sales only. It can overlap the frequency groups. Only London supplied qualifying dishes in this test. The production forecast does not explicitly use this quarterly label.

Frequent dishes missed by 2.69 portions per day. Rare dishes account for 85% of scored dish-days and often have zero recorded sales, which makes the pooled within-one figure look favorable. On days rare dishes actually sold, the simple average had a lower error. To improve the estimate of total demand, test the probability of a sale multiplied by the expected size of that sale against the current central estimate. Keep measuring prep quantities separately. For seasonal specials, collect the dates each dish was actually offered and compare the same festival or season over more years.

### Festival-day check

For Doljatra/Holi in Kolkata on 14 March 2025 we reran the full selector twice using identical earlier sales. The comparison kept weekdays, weekends and month boundaries in both runs. It removed holiday and festival flags in the control.

| Inputs | Dish-days | Average error | Portions filled / recorded | Extra prep | Next-day model choices |
|---|---:|---:|---:|---:|---|
| published holiday calendar | 152 | 0.522 | 34 / 79 | 45 | weekday_mean_4 / ets_or_arima |
| weekday and month only | 152 | 0.522 | 34 / 79 | 45 | weekday_mean_4 / ets_or_arima |

### Inputs available at forecast time

| Input | How it enters the forecast |
|---|---|
| Location, time zone and service hours | Select the outlet calendar, the location for weather and the hours over which rain and temperature are summarized. |
| Weekday and time of month | Weekday, weekend, first five days, last three days and prior matching weekdays. The month-boundary flags are proxies. Payroll dates are not observed. |
| Government holidays and festivals | Country and state holidays, adjacent days, bridge days, and festival indicators including Holi, Diwali, Eid, Dussehra and Christmas. The dated government list is used when available at the forecast cutoff. The country/state holiday library supplies fallback dates. |
| Local information supplied ahead of time | Named festivals, fasting, campus breaks, exams, local events and planned closures. An event needs a known-on date. |
| Real OpenWeather forecasts | Outlet service-window rainfall, maximum interval rain probability and mean temperature. Only Pankti captures received before cutoff qualify. No archive, observed weather or later forecast was used in these historical sales tests. Weather improvement cannot yet be quantified. |
| Other outlet sales signals | Bill counts, sales of related dishes or category totals when provided, zero-sale frequency, recent trends and dish stability. These are internal outlet data. |
| Owner settings | Portion buffers, shortage/surplus costs and owner overrides affect prep. Recipes, stock, packs and lead times can affect ingredient ordering. |

The selector tests eligible model variants and simple rules on earlier services. A known event or a weather card does not automatically change quantities. Actual customer footfall, unseen lost sales, competitor activity, future promotions and future sales are unavailable.

### Scope and reproduction

The production kitchen runs the redesigned service. Its standard prep policy is the default, and the experimental 83% target is an optional portion-allocation setting. The release backtest used the default. For each outlet we held out its final seven recorded service dates, starting each replay with up to 56 prior calendar days. Each prediction used past observations only. The service predicted all seven horizons; scores use tomorrow. The policy could be reused on later days exactly as in the kitchen service. The live ledger can read up to 8,192 calendar days. A dish needs seven recorded observations for a numerical estimate. Dishes with 7–13 observations use a short average, Chronos-2 becomes eligible at 14, and outlet-level method validation starts at 42 recorded service dates. History before the test window was used only for the recurring seasonal label. The tests use the available dish quantities and outlet order counts where supplied. London and other public sources include takeaway or unspecified service channels. The live ledger specifically uses dine-in bills. The production site may have a longer history and additional local inputs. These historical periods have been examined before; this is a fresh execution, not a newly collected blind trial.

In the production readiness check, both hosted outlets lacked a saved location and neither had eligible completed dine-in bills. The hosted test therefore used the public Jalgaon fixture. A dashboard kitchen note is for staff. Only a dated event entered into the forecast settings can be offered to the model.

The simple accuracy comparator is each dish’s average over its last seven observed quantities. Absolute error is measured on issued predictions. Menu fill also counts demand for unforecast dishes. Extra prep is planned portions above recorded sales, not measured spoilage. The pooled scores weight dish-days for error and ordered portions for fill. Seasonal and holiday samples are too small to establish performance across festivals, regions or years.

Genpact was rerun separately at weekly frequency across 77 centres. The weekly experimental plan covered 85.36% of recorded portions, compared with 88.13% for its buffered simple rule. Dhaka supplied 15 aggregate product rows without dated dish quantities, so no daily accuracy score is available.

Run from the repository root with the pinned forecast Python environment. Supply the public source inputs documented in the forecast README.

```sh
python forecast/release_backtest.py --root .data/rebuild --jalgaon forecast/daily.csv --weekly
python forecast/release_simple_prep.py --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/release_festival_check.py .data/rebuild/earlier/kolkata.xlsx
```

[Official 2026 outlet calendars](../../calendars/HOLIDAYS-2026.md) · [Earlier 28-service study](../2026-12-12-rare/README.md) · [Jalgaon source and limits](../../DATA-SOURCE.md)
