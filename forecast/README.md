# Reproduce the prep replay

The signed-in app opens the shop’s last published forecast, or the Jalgaon example in `server/prep-replay.json` if none exists. Refresh prediction and the operator command both start the CPU publisher. Each needs Python 3.11, the packages below, and the frozen Amazon Chronos-2 checkpoint, which is downloaded on first use. For the local dashboard set `PANKTI_FORECAST_PYTHON` to the interpreter created below and restart the Node server. The importer retrieves the public sales sheet and creates a local daily export. [Dataset notes](DATA-SOURCE.md) · [Model card](https://huggingface.co/amazon/chronos-2)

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
