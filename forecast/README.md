# Pankti demand forecasting

The ledger forecasts menu-item quantities for each of the next seven service days. The checkout keeps stable menu IDs across renames. The shop can save its own final portions, ingredient costs and outcome independently of the model recommendation. The [revised prep comparison](reports/2026-12-12-revision/README.md) evaluates the current rule against the [original study](reports/2026-12-12/README.md).

The dashboard’s **Refresh prediction** and the ledger publisher run the redesigned Python service. Hosted refreshes use the pinned Chronos-2 CPU runtime. The [December release backtest](reports/2026-12-12-release/README.md) reports errors on daily sellers, rare items and seasonal dishes, together with prep fill and surplus.

## Typical sales, daily volume and kitchen prep

The [dish-level research and backtest](reports/india-dish-research/README.md) compares prep plans on the three Indian sources using the 85–105% dish target, portions served and surplus.

The next-service sheet reports typical dish sales and an estimated total for the menu. A Chronos-2 forecast of outlet volume informs each dish’s share using recent services, matching weekdays and similar traffic. With fewer than 14 observed outlet days, the volume estimate uses recent sales. The original forecast continues to supply calibrated intervals, explicit owner analogues, calendar and weather model choices. The [research and matched backtest](reports/2026-12-12-menu-demand/README.md) includes an LSTM trained across outlets, boosted trees, and separate measurements for daily volume and dish-level demand.

When an outlet has 42 recorded services, the standard plan uses the existing total planned portions as a ceiling and assigns the available portions to dishes by their estimated chance of selling each additional unit. Explicit quantile and prep policies retain their configured quantities. Protected dish choices and per-item costs are respected. Ingredient-order simulations use the point forecasts paired with their calibrated residuals.

## Indian restaurant benchmark

Use verified Indian outlets for India release decisions. Score actual dine-in receipts separately from delivery and reconstructed sales. Report the fraction of outlet-days where the forecast was between 90% and 105% of actual portions sold, inclusive. One outlet on one service date counts as one trial.

| Current Indian source | Evidence | Outlet-days inside target, Pankti | Seven-day rule |
|---|---|---:|---:|
| Delhi NCR, 10 outlets | Food delivery orders | 10 / 70 | 6 / 70 |
| Royale Place, Kolkata | Actual dine-in POS | 1 / 7 | 0 / 7 |
| Jalgaon | Reconstructed dine-in quantities | 1 / 7 | 1 / 7 |

These are India-only scores recalculated from the [issued per-outlet forecasts](reports/2026-12-12-menu-demand/production) and the [matched baseline](reports/2026-12-12-menu-demand/service-days.csv) on the final seven recorded services. The 12 / 84 pooled result includes 70 delivery outlet-days. Kolkata alone supplies the current verified dine-in POS test. Balaji and the anonymized bistro can enter the geographic benchmark once their venue countries are verified. For locally trained challengers, apply the same geographic filter before fitting and before scoring. The published cross-country LSTM and tree scores describe the earlier experiment.

The [extended India error comparison](reports/2026-12-12-india-errors/README.md) tests bill-count forecasts and recent dish medians on the three existing sources. It reports outlet MAE, MAPE, dish MAE and the 90–105% band separately.

## Rare dishes and the historical cross-country study

The [rare-dish backtest](reports/2026-12-12-rare/README.md) compares measured sales with simulated prep. Rare means a dish sold zero on more than half its observed service days. The service fits the chance of a sale and the size of a positive sale separately. The standard whole-portion policy provides the starting budget. An explicit `rare_prep: "previous"` setting keeps its per-dish quantities. The proposed `rare_prep: "target"` operating rule aims to cover 83% of recorded **portions**, using only completed services. Set `rare_prep` in the shop’s forecast settings to opt in. Omit an explicit shop quantile when opting in: explicit quantiles and per-dish cost settings override the target rule.

The earlier study covered Delhi NCR, London, Indonesia, Balaji, Kolkata, the anonymized bistro and Jalgaon, alongside a weekly Genpact comparison and a Dhaka schema check.

To reproduce the historical cross-country study, run the following from the repository root. The runner verifies the six guide sources and imports the Jalgaon snapshot when needed. Place local copies of the [Kolkata workbook and bistro order folder](benchmarks/kolkata/README.md) in `.data/rebuild/earlier/kolkata.xlsx` and `.data/rebuild/earlier/bistro-orders/`, or supply `--kolkata` and `--bistro`. Raw workbooks and order lines stay local.

```sh
.data/forecast-env/bin/python forecast/all_datasets.py
```

The optional `--check-target` switch on the report command exits unsuccessfully if any established daily dataset, separate Delhi check, or individual outlet misses 83% on the reported portions. The report is still written. Use `PANKTI_FORECAST_DEVICE=mps` on supported Macs for accelerated inference.

## Outlet weather and holiday dates

The kitchen forecast takes weather from Pankti’s OpenWeather integration for the outlet’s saved location and service hours. The dashboard and daily capture job save the provider reply before service. Entries from uploaded weather files are excluded from dashboard-issued predictions. The evening collector runs on the long-running server when the provider key is configured. Hosted cron runs at 19:00 India time and requires the server-side `CRON_SECRET`. Model selection uses earlier services to decide whether calendar or weather inputs help. To assess live weather, compare predictions issued before the same service against its eventual sales. Historical sales without a matching Pankti forecast cannot establish that accuracy.

[Browse the 2026 state holiday lists](calendars/HOLIDAYS-2026.md).

## Run locally

From the application repository root:

```sh
uv venv --python 3.11 .data/forecast-env
uv pip install --python .data/forecast-env/bin/python -r forecast/requirements.txt
.data/forecast-env/bin/python forecast/test_service.py
.data/forecast-env/bin/python forecast/run_study.py
```

The study downloads and verifies the six public sources in `run_study.py`. Run `python forecast/revision_backtest.py` after the original study to repeat the paired revision and kitchen-service checks. Raw orders stay in the ignored `.data/rebuild` directory. Outlet-level results are CSVs and can be inspected as the run progresses. `--summarize-only` rebuilds the tables from existing completed outlet reports. For a single study, use `evaluate_service.py --dataset delhi` or `--dataset london --contexts 30 60 90 180 --modes M1`.

A shop can supply order lines, or a unique daily dish-quantity export:

```sh
.data/forecast-env/bin/python forecast/service.py --restaurant shop-1 --as-of 2025-01-30 \
  --input orders.csv --raw-lines --source 'Shop ledger' --output prediction.json
```

Raw lines require restaurant_id, order_id, order_ts (with UTC offset), item_id, quantity and status. line_id is supported when available. The kitchen day ends at 04:00 India time by default. Use --cutoff to change it. The Python intake also accepts an operating calendar, launch/removal dates and dated stockouts. Unknown service dates and censored targets remain missing. Probable sellouts are reported separately. Model output includes the point estimate, seven quantiles, method, confidence and automatic-order eligibility per item, date and horizon. The kitchen sheet consumes the first horizon. Uncalibrated forecasts remain review-only. Consistency uses daily open-day CV and is fixed from completed prior-month history, with tier changes returned in the snapshot. If the requested cost quantile is outside the model grid, the output records both the requested and available quantiles.

For a live ledger refresh, set `PANKTI_FORECAST_PYTHON` to the installed interpreter and use the existing Refresh prediction control or `npm run prep:publish -- --restaurant <id> --as-of YYYY-MM-DD --python <interpreter>`. Supply the last completed business date. Chronos weights are fetched at a pinned revision and cached. Docker includes the CPU Python runtime. Vercel forks the private dependency image `pankti-chronos-cpu-v1` for each run. The image holds the pinned CPU packages and model weights. Only the application code and one outlet’s aggregated inputs enter the offline fork. No database or weather credentials are passed. Local and Docker installations continue to use the local Python runner.

To build a replacement image, run `node --env-file=.vercel/.env.development.local forecast/build-hosted-runtime.mjs NEW_VERSIONED_NAME` with a project-scoped Vercel OIDC token. Update the runtime name in `hosted-runtime.mjs` after a successful build. The authenticated production check at `POST /api/jobs/forecast-check` reads the imported Jalgaon daily CSV from the private production variable `PANKTI_FORECAST_CHECK_GZIP` (gzip-compressed and base64-encoded), withholds 1 April 2024, and scores the real hosted Python output. It uses the same bearer secret as the weather job and writes no customer records.

## Prep and ordering

At fewer than seven observed open days the service returns insufficient history. At seven to thirteen it uses a three-open-day average. At fourteen it can run the pretrained CPU model. At twenty-eight days confidence becomes normal. With enough prior service dates, the shop compares seven simple rules with Chronos on earlier, completed services by horizon and intermittency. Calibration uses signed residuals. Quantiles are clipped at zero and kept monotonic. The selector favours a simple rule unless a challenger has lower validation MASE and a significant paired squared-error improvement.

For established dishes, the kitchen compares the previous q85 prep plan with whole portions estimated from each dish’s sales. It changes the next-day prep rule only when earlier weekly results support maintaining fill with less surplus. The prior q85 rule remains available when evidence is insufficient. Explicit owner quantile and cost settings override that choice, including q90 for highly perishable items. Pass `--settings forecast/settings.example.json` to configure the maintained country/state holiday calendar and known-in-advance local events. Each local event has a kind, name, start, end and known_on date. An event enters a validation origin only after its known_on date. A settings JSON can override the quantile by item or set shortage and surplus costs. The forecast records the selected method even if the owner changes tomorrow's quantity. Very variable and cold-start items require review. The system creates no vendor purchases.

`ingredients.recommend_ingredients` accepts recipes or explicit usage ratios, dated stock lots, unit pack sizes, lead times, shelf lives and validation error paths. It adds correlated item/day quantities before taking a multi-day quantile, consumes the oldest lots first, and flags pack sizes that conflict with freshness. The simulator reports monetary spoilage only when actual ingredient costs are supplied. None of the public daily order datasets includes those operational records.

## Historical experiments

The archived Jalgaon blind replay remains accessible for existing practice plans. The following instructions reproduce that older experiment. The live publisher uses service.py, and the demo kitchen sheet uses prep-example.json.

From the repository root:

```sh
python3 forecast/import_jalgaon.py
node forecast/demo-context.mjs > /tmp/pankti-jalgaon-context.json
uv venv --python 3.11 /tmp/pankti-forecast-env
uv pip install --python /tmp/pankti-forecast-env/bin/python -r forecast/requirements.txt
/tmp/pankti-forecast-env/bin/python forecast/test_replay.py
/tmp/pankti-forecast-env/bin/python forecast/replay.py --context /tmp/pankti-jalgaon-context.json --source "Bhole Bharit and Nashta Center · Jalgaon, Maharashtra · dine-in sales"
```

Once weights are cached, set HF_HUB_OFFLINE=1 to regenerate offline. To use a different authorized daily export, supply --input, --source and optionally --output. The input contains one date,dish,quantity row per observed dish per local date. Read the column order from the header. Require nonnegative quantities, dates in YYYY-MM-DD format and unique dish-date keys.

## Next service and prep choices

The forecast following the last ledger date is an additional one-day-ahead run. Its cutoff is 1 April 2024 and its target is 2 April. This target has no recorded outcome. Each replay origin has the same three planning choices, generated from the model before looking at the target date.

| Kitchen priority | Forecast used | Relative cost assumption |
|---|---|---|
| Limit extra prep | 25th percentile | An excess portion costs three times as much as a shortage. |
| Balance excess and shortage | Median | An excess portion and a shortage carry equal costs. |
| Limit shortages | 75th percentile | A shortage costs three times as much as an excess portion. |

These fixed levels follow the one-period inventory rule: select the demand quantile at the unit shortage cost divided by the sum of unit shortage and excess costs. The scenarios assume constant marginal costs within a dish and round the predicted quantities to the nearest whole serving. They are adjustable starting quantities based on the seven-dish sales sample. The 10th–90th percentile interval describes uncertainty in recorded sales. The scorecard reports excess portions, shortfalls and average absolute portion differences for each rounded prep policy over the same eligible held-out dish-days. Cash savings require a separately supplied unit cost. Actual spoilage, substitutions and lost sales are unobserved.

## An owner’s ledger

A separate output can forecast from timestamped dish totals in the same CSV format. Supply the last completed local business date to determine the forecast cutoff.

```sh
/tmp/pankti-forecast-env/bin/python forecast/replay.py --next-only \
  --input /path/to/dine-in-daily.csv --context /path/to/context.json --source "Owner dine-in ledger" \
  --as-of 2024-04-01 --output /tmp/owner-prep-forecast.json
```

This mode keeps the latest 90 calendar days up to the cutoff and requires 14 dates with recorded rows in the latest 21 days, including at least one in the last three. The menu uses the seven highest-volume items in the previous 28 days that had sales in the latest 14 days. Each eligible dish gets a fresh forecast for the day after cutoff. The report carries the actual cutoff, input fingerprint and model revision. Its scorecard is empty until a separate historical evaluation is available. The operator publisher supplies `--context` with a JSON object containing dated `history` records and one `future` record. The forecast accepts available numeric rain, rain chance, temperature and holiday features and a categorical festival label. Fields unknown for the target stay outside that model call. Historical gaps remain missing.

## Evaluation

Use the last 32 consecutive calendar dates. Days 1–14 establish history and determine the demo menu of up to seven dishes with the most recorded portions. Freeze this menu before evaluation. Days 15–24 select the default forecast. Days 25–32 are the chronological test. Display the missing March 31 outcome as unknown. At each daily origin, each available model uses only earlier recorded sales and the known day of week. Calendar and weather features come from snapshots available before the target day in India. The Maharashtra calendar was published before March 2024. OpenWeather forecasts for those historical origins are unavailable. The saved replay carries unknown weather and excludes weather fields for those predictions. Chronos returns the 10th, 25th, 50th, 75th and 90th percentiles. The baseline averages up to four previous matching weekdays, falling back to the mean of the latest 14 observed days.

The target is the number of dine-in portions recorded in this export. Once a dish has appeared, an absent item on an otherwise recorded date contributes zero recorded portions. An entirely absent date has unknown sales for every dish. These rules provide no information about stockouts, lost sales or discarded food. Score both methods on the same eligible records, requiring 14 known days and at least three positive sale dates for Chronos. Simulations capped at 14 and 21 calendar days report their own scored sample counts.

Chronos becomes the point forecast when validation has at least 50 scored records and its portion error is at least 10% below the weekday baseline. Display eligibility for estimated ranges requires 70–90% empirical validation coverage for a nominal 80% interval, also with 50 records. The fixed test uses this preselected configuration. Bestseller accuracy ranks eligible dishes, breaks forecast ties alphabetically and credits any actual tied winner. An additional always-zero forecast shows how sparsity affects mean absolute error. It has no use as a kitchen prep policy. The scorecard also compares hypothetical excess and shortfall if the kitchen prepared each model’s point estimate rounded to the nearest whole portion (halves rounded up). Values are counted across the same scored dish-days as MAE. These scenarios exclude discarded food and observed costs.

Actual quantities are locked behind the comparison endpoint until the owner saves both plans. Model outputs and actuals are stored together in the server-only, versioned replay asset so the demo can run offline. Plans are versioned against that asset.

### Jalgaon dine-in replay results

The [Kolkata and bistro benchmarks](benchmarks/kolkata/README.md) evaluate verified POS transactions. The older Jalgaon test uses reconstructed item quantities. On the seven recorded services in its eight-day test window, 49 regular dish-days had recorded outcomes and both forecasts. With the official Maharashtra holiday and festival inputs, Chronos‑2 missed by 1.65 portions per dish on average. The weekday mean missed by 1.62 and a separate weekday-only Chronos‑2 run missed by 1.55. Calendar data did not improve portion accuracy in this sample. The model selected an actual bestseller on five of seven dates and a lowest seller on six, allowing any tied actual winner. Every scored date had at least two dishes tied for lowest sales. Its top-two shortlist contained a bestseller on six dates. The model's 10th-to-90th percentile band contained 42 of 49 held-out observations. These ranks apply to the seven menu items selected using only the warmup period.

OpenWeather fields were unknown for the historical Jalgaon dates. The test therefore provides no estimate of rain or temperature effects. A future validation with saved, pre-service weather forecasts can measure them on the same eligible dish-days.
