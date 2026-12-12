# Per-dish accuracy after removing the Chronos sale-size trial

The ordinary forecast command ran on the final seven services per outlet. It read prior sales, generated next-service JSON, and scored each eligible dish against its recorded sales. A hit means the forecast was within 85–105% of a positive sale. Average absolute error also counts dishes that sold zero.

| Dataset | Retired trial hits | Restored forecast hits | Portions predicted on zero-sale days, trial → restored | Restored average absolute error |
|---|---:|---:|---:|---:|
| Delhi NCR, ten delivery outlets | 503/985 (51.1%) | 157/985 (15.9%) | 2,774 → 234 | 0.32 portions |
| Jalgaon, reconstructed dine-in sales | 12/44 (27.3%) | 9/44 (20.5%) | 114 → 28 | 0.85 portions |

All 77 outlet-days matched the saved pre-trial baseline in the number of hits, total absolute error, scored sales, filled portions, surplus, and portions predicted on zero-sale days. These are forecast comparisons against recorded sales.

[Fresh per-date results](days.csv) · [Fresh dataset totals](scores.csv) · [Earlier trial and pre-trial baseline](../delhi-jalgaon-local/days.csv)
