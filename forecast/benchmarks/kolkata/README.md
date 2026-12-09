# Pankti’s dine-in dish ranking benchmark

**The Royale Place, Bhawanipur, Kolkata.** For the seven dishes shown by Tomorrow’s Prep, Chronos‑2 with both weather and festival inputs selected a bestselling dish on 3 of 23 scored March 2025 dates (13.0%). It selected one of the tied slowest dishes on 22 of 23 (95.7%). All 23 had at least two dishes tied for last. A weekday average picked the bestseller more often. [Primary study](https://github.com/Vaibhav0221/Business-Data-Management/blob/main/BDM_23f2004675_Mid-Term.pdf) · [Source workbook](https://docs.google.com/spreadsheets/d/1NFNU2Vi740YkzKoOMb9HQ4NrpTRPGCvc5c0AQTYkGB8/edit)

## What we tested

The author identifies a vegetarian restaurant and documents its Petpooja POS export. The master and item sheets join on invoice ID. After matching dates, order type and status, 1,221 successful dine-in invoices had 2,599 lines across all 90 days from January 1 to March 31. The prepared-food analysis retained 1,366 lines on 479 invoices, 162 normalized dishes and 2,184.5 units. It excluded soft beverages, mocktails, hookah, ambiguous open items, and tea, coffee and hot milk catalogued as breakfast. Four dates recorded dine-in bills but no retained food. Missing menu availability and stockout records limit the interpretation to recorded sales.

January and February supplied the initial history. We held out March and rolled forward one day at a time, reusing actual earlier dates as they became available. For each target date we selected the seven highest-volume dishes over the prior 28 days that had sold in the prior 14 days, and used up to 84 past calendar days. All seven qualified for Chronos on every March date. We fed the frozen model each history up to the previous day, kept the candidate menus and evaluation dates identical, and used the unrounded median to rank. The control averaged up to four previous occurrences of the same weekday per dish.

| Forecast | Most sold among seven | Least sold among seven | Mean absolute error in portions |
|---|---:|---:|---:|
| Weekday average | 6/23 (26.1%) | 10/23 (43.5%) | 1.730 |
| Chronos‑2, sales and weekday | 2/23 (8.7%) | 19/23 (82.6%) | 0.948 |
| Chronos‑2, plus weather | 2/23 (8.7%) | 21/23 (91.3%) | 0.935 |
| Chronos‑2, plus festival calendar | 3/23 (13.0%) | 19/23 (82.6%) | 0.937 |
| Chronos‑2, plus both | 3/23 (13.0%) | 22/23 (95.7%) | 0.938 |

Eight March dates had zero sales of every shortlisted dish. We excluded those from ranking and included them in portion error (217 dish-days). A predicted dish earns credit if it ties for the actual extreme. Predicted ties resolve alphabetically. Twenty of the 23 days had a unique bestseller, and the combined model picked it on two. No day had a unique slowest seller. A uniform random pick would average 17.4% for most and 64.0% for least given those ties. A strong score for low sellers can coexist with a weak bestseller forecast because zero sales are common.

**Whole-menu check.** At least one retained food sold on 29 March dates. The combined model's pick from the seven matched the whole prepared-food menu's bestseller once (3.4%). The weekday average matched four times. In a separate experiment we forecast every dish sold in the previous 14 days (49–73 candidates per forecast), with Pankti's normal weekday fallback for sparse items. The combined model got the whole-menu winner on 0/29, and the least seller among those active candidates on 28/29. About 86% of that active menu, on average, tied for last. Forecasting more items alone did not solve bestseller ranking. Stockout and off-menu status could not be reconstructed.

## Weather and festivals

The weather inputs are archived NOAA GFS forecasts accessed via Open-Meteo Previous Runs for Bhawanipur (22.53°N, 88.34°E). We selected the previous-day-two product for each valid hour to ensure the prediction existed before local midnight, including for late-evening weather. We used a full Indian local date because confirmed kitchen service hours were unavailable. Temperature uses a time-weighted average with interpolation at the half-hour UTC boundary. Precipitation totals use overlapping forecast hours. Rain probability was unavailable. These historical forecasts come from a different provider than the live app. Only two March dates had any forecast precipitation, at 0.3 and 0.4 mm. This test cannot establish performance in heavy rain. [Archive documentation](https://open-meteo.com/en/docs/previous-runs-api) · [Weather data attribution and terms](https://open-meteo.com/en/terms)

We used named public, state, sectional and explicitly listed Sunday observances in the state’s annual notification, including the February 11 amendment for Shab-e-Barat. Both documents were issued before the affected forecast dates. The input supplies a date flag and a categorical event name. March had four marked dates: Doljatra/Holi, the following day, Harichand Thakur’s birthday and Eid-ul-Fitr. A listed observance does not imply that the restaurant closed. March's small sample and absence of heavy rain limit conclusions about either input’s benefit. [West Bengal notification 4712-F(P2)](https://finance.wb.gov.in/writereaddata/4712-F%28P2%29.pdf) · [February amendment](https://wbbse.wb.gov.in/ReadWriteData/Notification/133838397478619849.pdf)

## Two other checks

| Dataset and holding period | Chronos most / least | Weekday average most / least | Interpretation |
|---|---|---|---|
| Anonymized bistro and lounge, last 60 days of 2024 | 21/60 (35.0%) / 19/60 (31.7%) | 27/60 (45.0%) / 19/60 (31.7%) | 24,812 successful dine-in invoice-days in a 731-day source. We verified the channel and seating area, then selected seven regular prepared foods per day with the same lookback. No documented city for weather or festivals. |
| Jalgaon, seven recorded dates in the original test | Weekday-only 5/7 top and 6/7 bottom. Weather-only and festival-only also 5/7 and 6/7. Both inputs 6/7 and 6/7. | 4/7 and 4/7 | The author reconstructed item-level quantities from observations, survey and owner figures. The reported collection month conflicts with the workbook. These figures illustrate the replay only. |

The bistro’s filtered prepared-food history has 123,210 units across 691 normalized names. Its seven-dish shortlist contained a whole-menu bestseller on 52 of 60 dates. Chronos picked a whole-menu bestseller on 19 dates, and the weekday control on 24. Chronos beat the control on mean portion error (3.87 vs 4.41). The source’s two-year length offers a stronger sales-only comparison than the short Kolkata test, but its lack of a verified location rules out a paired local-weather analysis. [Bistro source](https://github.com/22f3000098-bit/Restaurant_Data_Management/tree/11ad23addee353b3869f543e36ed235ff16f31c3) · [Jalgaon report, page 5](https://github.com/dnyaneshwarimahajan/BDM-project/blob/main/21f3001176_bdm_midterm%20%281%29.pdf)

## Reproduction and records

Download the source workbook locally as XLSX. Use Pankti’s pinned forecast environment with the additional Excel reader `openpyxl`. From this directory run:

```sh
python evaluate.py /path/to/royale.xlsx context.json seven-results.json
python evaluate.py /path/to/royale.xlsx context.json active-results.json --all-active
python bistro.py /path/to/Restaurant_Data_Management/data/order_data bistro-results.json
```

The model revision is pinned in Pankti's replay module. The checked-in context contains only daily forecast and calendar features. The original workbooks include unrelated customer and billing fields, and no separate redistribution licence for the Kolkata workbook was established. The benchmark ships derived metrics and ranking outcomes. [Machine-readable scores](scores.json) · [Daily predicted and actual ranks](march-predictions.csv) · [Dataset screening catalogue](dataset-search.md)
