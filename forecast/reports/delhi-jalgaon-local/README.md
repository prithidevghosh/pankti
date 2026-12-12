# Delhi and Jalgaon local forecast backtest

The local forecast command now accepts `--trial-dish-forecast`. The active backtest ran that command with its default settings and again with the trial enabled. Both runs read sales histories, calculated forecasts and wrote next-service JSON. For each date we read the dish IDs and point estimates back from that JSON and compared them with the following service's actual sales. This exercise covers the local forecasting service from its input files through its published output format. Billing, the web interface and hosted execution are outside this run.

| Dataset | Current dish forecast within 85–105% | Local Chronos trial within 85–105% | Average absolute error in portions per dish-day, current → trial |
|---|---:|---:|---:|
| Delhi NCR, ten delivery outlets | 157/985 (15.9%) | 503/985 (51.1%) | 0.32 → 0.72 |
| Jalgaon, reconstructed dine-in quantities | 9/44 (20.5%) | 12/44 (27.3%) | 0.85 → 1.48 |

Each outlet contributed seven service dates, giving 77 next-day comparisons and 154 serialized forecasts. Each percentage counts only dishes with positive recorded sales. The average error includes eligible zero-sale days. The backtest checked that the dish populations matched and that all three kitchen prep quantities per dish were identical with either setting. The experimental switch changes tomorrow's typical dish forecast. The dashboard uses the current forecast by default.

The earlier research harness gave the current Jalgaon model eight hits. All seven dates matched the local command except April 1, 2024, when the command got two dish quantities inside the band and the harness got one. March 31 was missing from the export. The harness supplied an explicit missing calendar row at the end of the dish history. The default local kitchen estimator received history ending on the last recorded date. Restoring that missing row in a diagnostic reproduced the earlier April 1 count. Both runs of the trial gave 12 hits overall.

Run locally with the pinned Python environment, cached Chronos-2 weights and the two sales files:

```sh
HF_HUB_OFFLINE=1 PANKTI_FORECAST_DEVICE=mps .data/forecast-env/bin/python \
  forecast/all_datasets.py --root .data/rebuild --jalgaon forecast/daily.csv
```

[Scores by dataset](scores.csv) · [Scores by outlet and date](days.csv) · [Backtest runner](../../all_datasets.py)
