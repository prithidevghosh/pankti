# Forecasting tomorrow’s portions for each dish

The decision is how many portions of each dish to cook. We replayed Pankti’s issued forecasts and tested alternatives using the existing Delhi NCR, Kolkata and Jalgaon sales. No new restaurant datasets or archived weather were used. These are retrospective tests of recorded sales. Shortage and extra prep are simulations. The sales files do not measure food discarded or customers turned away.

## What changed in the backtest

We compared the current kitchen recommendation with a trial that estimates how often each possible quantity sold on similar past days. Under the same maximum number of portions as the issued plan, the trial chooses quantities that reward serving a customer and hitting the 85–105% target, and penalize extra prep. A hit counts once per dish on a service when that dish sold. A whole-restaurant daily total answers a different question. The earlier whole-restaurant hit rates were 17.4% for Delhi, 5.8% for Kolkata and 7.1% for Jalgaon. [Daily total benchmark](../2026-12-12-india-errors/README.md)

| Final seven services per outlet | Dish hits, current prep → trial | Whole-menu portions served, current → trial | Extra portions, current → trial |
|---|---:|---:|---:|
| Delhi NCR, ten delivery outlets | 288 → 472 of 985 (29.2% → 47.9%) | 1,572 → 1,427 of 1,909 (82.3% → 74.8%) | 4,882 → 3,461 |
| Kolkata, one dine-in restaurant | 21 → 27 of 69 (30.4% → 39.1%) | 74 → 76 of 144 (51.4% → 52.8%) | 363 → 361 |
| Jalgaon, reconstructed dine-in sales | 6 → 11 of 44 (13.6% → 25.0%) | 113 → 108 of 119 (95.0% → 90.8%) | 363 → 307 |

Kolkata was the only source where all three measures improved together. That amounts to two more portions served and two fewer extra portions at one restaurant in one week. Delhi and Jalgaon gained dish hits while covering fewer sales. These results support comparing the trial alongside the live plan on future services before changing the kitchen recommendation.

The dashboard also shows a typical sales estimate for each dish. On these same dates it hit the target for 157 of 985 positive dish-days in Delhi (15.9%), zero of 69 in Kolkata, and eight of 44 in Jalgaon (18.2%). In Kolkata it estimated zero on all 1,080 scored dish-days. Conversely, preparing one portion of every eligible dish would hit the target on 43 of those 69 sale occasions (62.3%), serve 69 of 144 portions and leave 1,011 extra portions. Both examples show why the kitchen needs to see all three measures.

Giving previous holidays and festivals extra weight on upcoming listed special days reduced final-week hits by one on each source compared with the same batch rule using weekdays and recent sales alone. This simple adjustment provided no case for rollout. Weather effects remain unmeasured here. Use forecasts saved by Pankti’s live API before service for future comparisons.

## What the papers suggest

| Primary study | Finding and relevance to Pankti |
|---|---|
| [Posch et al., International Journal of Forecasting](https://arxiv.org/html/2005.12647) | The authors evaluated daily menu sales over 20 months in a restaurant and a canteen. They distinguish a dish that was unavailable from one that was offered and attracted no orders. Their negative-binomial count model gives a distribution of plausible quantities. For Pankti this supports marking availability and estimating the probabilities of different portion counts. The paper's error statistics do not establish an 80% hit rate on Indian dishes. |
| [Garnett et al., PNAS](https://pmc.ncbi.nlm.nih.gov/articles/PMC6800350/) | In a Cambridge cafeteria experiment, doubling the share of vegetarian options increased the vegetarian share of meals sold by 7.8 percentage points. Which other dishes are offered can change what customers choose. For Pankti, tomorrow’s announced menu and alternatives are plausible predictors. The 7.8 points describe customer choices. A forecast improvement would need a separate test. |
| [Türkmen et al., PLOS ONE](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0259764) | The authors model how long it takes until a purchase and how much sells at that point. This is relevant to a dish that sells on two days per week and sells several portions when it does. Pankti already uses occurrence and positive quantities in its rare-dish models. The recommendation is to evaluate how that information becomes a kitchen decision. |
| [Kim, restaurant menu sales and meteorological data](https://pmc.ncbi.nlm.nih.gov/articles/PMC12528577/) | The study modeled individual menus using date, weather and holiday inputs. It reports mean correlation of 0.7945 across 384 models. Correlation measures whether values tend to move together. It cannot be read as 79.45% of days landing between 85% and 105% of actual portions. Pankti needs a paired test using weather forecasts captured before service to establish local benefit. |

## How the live forecast uses dish availability

In **Menu**, use the dish switch when a dish sells out or comes back. Open the dish editor to **Confirm offered today** or **Mark off menu today**. Pankti saves the dish ID, outlet, status and time with the menu change. The order-taking screen still resets at midnight in India. The forecaster splits recorded intervals at the outlet’s service-day cutoff and reads only changes known by the forecast issue time. [Menu actions](../../../apps/web/src/MenuPages.jsx) · [Status history](../../../server/store.mjs) · [Service-day conversion](../../availability.mjs)

If a dish sold eight portions before selling out, those eight still appear in billed sales. The forecaster omits that day when learning the dish’s usual demand because staff could have sold more. Restoring the dish later that day preserves the interruption. On a recorded service where staff confirmed the dish was offered, zero orders count as zero even before its first recorded sale. Days with no recorded availability follow the previous sales-only rule. Historical bills alone cannot establish when a chef ran out. [Live publisher](../../publish-ledger.mjs) · [Forecast input](../../intake.py)

### Accuracy after connecting availability

The Delhi export has one cancellation for “Items out of stock”. The order contained both Margherita Pizza and Peri Peri Fries and the export identifies neither as the specific unavailable item. The Kolkata workbook contains itemized bills and no dish availability log. Its only recorded dine-in cancellation reason is “void”. The Jalgaon file contains date, dish and reconstructed quantity. Across the three sources there were **zero verified dish-specific availability records** to apply. We kept the original sales and assigned no stockouts from guesses.

The fresh next-day replay covered 84 outlet-services. Every row matched the previous production scores. A hit means the forecast or plan was within 85–105% of actual sales on an eligible day when that dish sold.

| Dataset | Typical dish forecast | Kitchen prep plan |
|---|---:|---:|
| Delhi | 157/985 (15.9%) | 288/985 (29.2%) |
| Kolkata | 0/69 (0.0%) | 21/69 (30.4%) |
| Jalgaon | 8/44 (18.2%) | 6/44 (13.6%) |

In a separate controlled check of the dashboard output, one example dish had five ordinary services selling four portions each, five services with restricted availability, and two offered services with zero sales. Adding the five availability records changed its typical estimate from zero to four. This verifies that a recorded menu restriction can change the prediction. Only future independently recorded services can measure its accuracy benefit at an outlet. [Per-service backtest output](production.csv)

With the current data, compare regular sellers and rare sellers separately on future dates. For a regular dish, check error in portions against its same-weekday history. For a rare dish, first check whether it sells at all, then check how many sell when it does. For a seasonal special, use the announced service dates when available. Keep the live and trial predictions for the same dates, evaluate each outlet on all three kitchen measures, and check whether any gains persist across weeks.

## Evaluation design

- A dish-day hit means the quantity for one dish on one date was between 85% and 105% of its recorded sales, inclusive. The denominator is eligible dish-days with positive sales. One sold portion needs a prediction between 0.85 and 1.05. A whole-portion plan must pick exactly one. A dish that sold zero has no defined ratio but contributes to absolute error and extra prep.
- The operational comparison counts the portions of the correct dishes that could have been served, with total recorded food portions across the menu in the denominator. Extra portions sum the excess for each dish separately. Offsetting errors across dishes cannot reduce this count.
- The replay of production used the final seven observed services per outlet, 84 outlet-days in all. The two production outputs are the typical dish estimate and the standard kitchen recommendation. We checked scored dish counts, actual units, total point error, filled portions and surplus against the saved production reference. Positive-day hit rates for the two outputs answer different questions. [Production replay](production.csv)
- Challenger dates also include 539 earlier outlet-days, giving 623 in all. Date windows and dish eligibility were matched to the [extended India study](../2026-12-12-india-errors/README.md). Each prediction uses only completed services before the target. Zero and low recorded sales are treated consistently with that source. These dates have been examined in earlier work. Independent validation requires new service dates.
- The history-based rules estimate a distribution of quantities per dish using up to 56 observed services within the replay window. Weights halve every 28 days and double for the same weekday. The hit-focused rule proposes the whole quantity most likely to land in band, then prioritizes proposals by their probability of a hit per portion. The fill-first rule prioritizes the next unit most likely to sell. The calendar comparison additionally doubles the weight of previously listed holiday/festival services when tomorrow is also flagged. It groups different events, leaving the individual festival effects unknown.
- The joint rule scores a proposed batch using expected portions served + probability of a positive-day hit − 0.1 × expected excess portions. A dynamic program selects whole batches under the specified ceiling. These illustrative weights value one extra hit like one extra portion served. Restaurant-specific costs may imply different weights. This exploratory rule was added after examining the simpler rules. No actual future sales enter its choices.
- For the across-period challenger comparison, the ceiling is the rounded average total sold on the last seven observed services. For the separate final-week production-budget comparison, the ceiling is the recorded **issued prep quantity**, which was available before service. A rule can leave part of its ceiling unused. The one-portion diagnostic and rounded seven-service mean are uncapped. [Challenger results](challengers.csv)

## How to verify

From the Pankti root, run the following in the pinned forecasting environment with the existing local sales files and model weights.

```sh
HF_HUB_OFFLINE=1 PANKTI_FORECAST_DEVICE=mps .data/forecast-env/bin/python \
  forecast/study_dish_production.py --root .data/rebuild --jalgaon forecast/daily.csv \
  --output forecast/reports/india-dish-research/production.csv
.data/forecast-env/bin/python forecast/study_dish_challengers.py \
  --root .data/rebuild --jalgaon forecast/daily.csv \
  --output forecast/reports/india-dish-research/challengers.csv
```
