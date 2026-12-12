# Forecast accuracy, trained models and daily prep

The updated kitchen plan served 6,055 of 7,725 recorded portions (78.4%) with 11,600 extras. Across the same services it served 159 more portions and made 159 fewer extras than the previous release. The buffered seven-day rule served 5,919 portions with 11,430 extras.

The typical dish estimate missed by 0.363 portions per dish-day. Its total absolute error divided by recorded sales on scored dishes was 80.1%. The separate estimate of total menu demand had 30.1% error, compared with 39.4% for the seven-day average. The updated menu total landed within 10% of recorded demand on 35 of 133 services. The 90% accuracy target, interpreted as at most 10% volume-weighted absolute error, remains unmet.

## Matched comparison

Each row uses the same 16,949 dish-days across 19 outlets, seven daily sources and 133 outlet-days. For the previous release, daily volume is the sum of the point estimates it published. The updated release, LSTMs and boosted trees produce separate estimates for a typical dish and for expected volume. The tree and LSTM simulations share the simple rule’s prospective portion budget. The updated production policy uses the previous kitchen plan as its ceiling.

| Method | Average dish miss | Dish error | Daily outlet error | Days within 10% of outlet total | Portions filled | Extras |
|---|---:|---:|---:|---:|---:|---:|
| seven-day | 0.444 | 97.9% | 39.4% | 21 / 133 | 76.6% | 11,430 |
| Previous production | 0.373 | 82.3% | 52.9% | 15 / 133 | 76.3% | 11,759 |
| Updated production | 0.363 | 80.1% | 30.1% | 35 / 133 | 78.4% | 11,600 |
| LSTM | 0.374 | 82.3% | 42.1% | 13 / 133 | 78.1% | 11,312 |
| Larger LSTM | 0.372 | 82.0% | 37.4% | 20 / 133 | 78.4% | 11,295 |
| boosted trees | 0.373 | 82.2% | 33.6% | 16 / 133 | 78.7% | 11,269 |

Dish error adds the absolute misses for each dish and divides by the portions recorded for the scored dishes. Daily outlet error first sums portions within a service, takes the absolute daily miss, then divides the sum of misses by total menu demand. Fill counts how many portions of the right dish were ready. Portions ordered for dishes without an estimate also enter the fill denominator. Extras are simulated quantities above recorded sales. Actual discarded food and unobserved lost sales were unavailable.

## Each daily source

| Source | Typical dish error | Daily outlet error | Updated fill | Previous fill | Simple fill | Updated extras | Previous extras | Simple extras |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Delhi | 84.7% | 40.5% | 82.3% | 81.1% | 75.7% | 4,882 | 4,905 | 3,705 |
| London | 66.6% | 21.5% | 82.6% | 78.6% | 79.3% | 1,792 | 1,858 | 2,564 |
| Indonesia | 82.6% | 11.1% | 93.2% | 93.1% | 92.8% | 2,776 | 2,777 | 2,729 |
| Balaji | 102.5% | 51.3% | 61.3% | 61.3% | 70.0% | 392 | 392 | 450 |
| Kolkata | 100.0% | 74.1% | 51.4% | 47.2% | 38.2% | 363 | 369 | 219 |
| Bistro | 81.3% | 35.0% | 63.8% | 61.0% | 67.2% | 1,032 | 1,095 | 1,566 |
| Jalgaon | 85.7% | 51.8% | 95.0% | 95.0% | 79.0% | 363 | 363 | 197 |

| Type of dish | Previous average miss | Updated average miss | Dish-days |
|---|---:|---:|---:|
| Frequent sellers | 2.69 | 2.52 | 371 |
| Rare sellers on days they sold | 1.48 | 1.44 | 2,090 |

Frequent dishes sold on at least 80% of known past service days. Rare dishes sold on fewer than half. The sale-day diagnostic isolates positive sales. Measured fill improved at 10 outlets, tied at 5 and fell at 4. The [paired intervals](paired-intervals.csv) resample the 19 outlets together across policies 10,000 times. They describe uncertainty in this historical outlet mix.

## What the research suggested

Posch and colleagues tested daily menu-item forecasts on two foodservice datasets spanning 20 months, including regularized negative-binomial demand models. They distinguish a dish that was unavailable from an offered dish with zero sales. Their WAPE for one restaurant category and the negative-binomial model was about 63%. Those restaurants, date ranges and scoring procedures differ from Pankti’s. [Restaurant and canteen study, sections 2.1 and 5.4](https://arxiv.org/html/2005.12647)

The Chronos-2 implementation returns a median for the output also called “mean.” A median of zero is common for an intermittent dish. Summing typical dish forecasts can therefore understate the total kitchen workload. Amazon evaluates its model with comparative benchmark scores. [Official inference implementation](https://github.com/amazon-science/chronos-forecasting/blob/main/src/chronos/chronos2/pipeline.py) · [Amazon’s Chronos-2 evaluation](https://www.amazon.science/blog/introducing-chronos-2-from-univariate-to-universal-forecasting)

Forecasting studies that evaluate inventory decisions find that lower point error can coexist with worse inventory performance. The M5 retail competition also found strong results for global boosted trees. DeepAR trains recurrent networks across related demand series. These findings motivated separate tests of dish error, outlet volume, prep, a pooled tree model and recurrent models. [Inventory optimization study](https://www.sciencedirect.com/science/article/pii/S0925527319304323) · [M5 results](https://www.sciencedirect.com/science/article/abs/pii/S0169207021001874) · [DeepAR](https://arxiv.org/abs/1704.04110)

## The Chronos configuration test

We ran native Chronos-2 forecasts afresh at every release origin. The one-year variant could use up to 365 historical calendar days when available. All variants scored the same issued dishes. At 7–13 observations the service used its short-history average. A numerical quantile average uses trapezoids over the predicted quantiles, holding the two tails constant. It is an approximation.

| Configuration | Point summary | Average dish miss | Dish error |
|---|---|---:|---:|
| independent, release window | median | 0.375 | 82.6% |
| independent, release window | quantile average | 0.436 | 96.0% |
| independent, up to one year | median | 0.369 | 81.2% |
| independent, up to one year | quantile average | 0.418 | 92.2% |
| joint, release window | median | 0.376 | 82.8% |
| joint, release window | quantile average | 0.430 | 94.8% |

## Which changes reached the kitchen

The dashboard previously labelled the median “Expected sales.” The current sheet shows typical sales for a dish, estimated average portions in the dish details, and a menu-level volume estimate when all displayed dishes have one. A pinned Chronos-2 forecast of recent outlet volume supplies the menu estimate. Recent dish shares, recency, matching weekdays and historical services with similar volume distribute that estimate. The typical whole-portion forecast uses the observed distribution for those similar services. Explicit calendar or weather dish methods and owner analogues keep their typical point forecasts. The auxiliary volume forecast uses sales history. The calibrated ranges and ingredient residuals use their original paired methods.

After 42 recorded services, the kitchen takes the existing plan as a portion budget. It ranks additional whole portions by the expected recorded sales they would cover, based on recent dish histories and matching weekdays. It can leave some of the budget unused. Explicit quantiles, cost settings, cold starts and owner prep policies retain their configured handling. Weather and calendar data continue through the original outlet pipeline. No archived weather, reconstructed weather or later forecast was supplied to the historical experiments. Their results do not measure weather lift.

## Other model and prep experiments

| Candidate | Recent dish error | Recent fill | Recent extras | Earlier fill | Separate audit fill |
|---|---:|---:|---:|---:|---:|
| seven-day | 97.9% | 76.6% | 11,430 | 79.0% | 78.7% |
| Chronos traffic-matched, median | 80.1% | 79.4% | 11,213 | 82.0% | 81.0% |
| negative-binomial median | 79.0% | 79.4% | 11,213 | 82.0% | 81.0% |
| traffic-scaled budget | 90.7% | 80.5% | 10,936 | 80.4% | 81.0% |
| 90% modeled fill | 95.8% | 84.9% | 15,361 | 88.6% | 86.5% |
| Chronos traffic-matched, 90% modeled fill | 90.7% | 83.0% | 12,828 | 85.9% | 83.6% |

The negative-binomial challenger estimated dispersion from past dish counts with shrinkage. Its row uses the same traffic-matched prep allocation as the empirical median, so its point errors can change independently of prep. The traffic-scaled budget grows or shrinks the simple plan with predicted traffic. It improved pooled results, with substantial regressions on some sources. The 90% operating scenarios aim for 90% of the fitted demand distribution. Actual fill is measured afterward. Increasing the target incurred additional prep.

The trained challengers used a shared LSTM or histogram-boosted trees. Both learned sale occurrence and positive sale size from up to 28 calendar lags, known/missing masks, recency summaries, weekday and past outlet traffic. The LSTMs used a hurdle distribution with a shifted negative-binomial positive count. The tree classifier learned sale probability and its Poisson regressor learned positive excess size. Future weather, future traffic, future dish availability and customer identifiers were excluded. The compact LSTM used 24 recurrent units and eight epochs. The larger used 48 and 16 on the same sampled observations and seed. These configurations test whether a switch is justified here. They do not exhaust the possible training setups.

## Scope and reproduction

The release comparison held out the last seven observed service dates at every outlet. Each replay started with up to 56 prior calendar days and gained only previously completed days. The earlier challenger window used 14 services at 16 outlets. A separate 14-service audit at 15 outlets with longer histories ran after the production candidate was fixed. It used the 84th through 71st most recent service dates. The earlier and audit comparisons cover the research candidates reported above. The matched full production replay covers the release dates. London includes takeaway, Jalgaon is reconstructed, and several public sources omit availability and stockouts. These are retrospective benchmark results.

Each trained fold used only information older than the earliest evaluated service in its calendar year. Each source’s training targets stopped before its own earliest evaluated block. For reproducibility we limited training to 160 candidate services per outlet, sampled up to 40 eligible dishes per target day, and used at most 40,000 examples per fold. Earlier outcomes could enter the forecast input only after their service ended. Public source histories have been examined in prior studies. Prospective Pankti outlet evidence is still needed.

The existing weekly Genpact comparison and the Dhaka schema check were reproduced byte for byte. Genpact has weekly totals across 77 centres. Dhaka has 15 aggregate product rows and lacks dated portions. [Weekly results and source limitations](../2026-12-12-release/weekly)

Run in the pinned forecast Python environment with the research data paths below. The trained-model studies additionally use scikit-learn 1.7.2. Source data are described in the forecast README. The paired production replay and native Chronos configurations used local Apple acceleration. The separate [hosted check](hosted-check.json) used the pinned production CPU worker with a held-out Jalgaon service.

```sh
python forecast/study_chronos_config.py --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/study_menu_demand.py --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/study_menu_demand.py --audit --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/study_trained_models.py --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/study_trained_models.py --larger-lstm --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/study_release_allocation.py --root .data/rebuild --jalgaon forecast/daily.csv
python forecast/summarize_menu_study.py
```
