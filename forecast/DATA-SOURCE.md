# Bhole Bharit and Nashta Center, Jalgaon, Maharashtra

Dnyaneshwari Mahajan’s IIT Madras Business Data Management capstone identifies the restaurant in Jalgaon and describes collecting primary sales data from its owner’s handwritten records and observations. Page 4 of the midterm report links the venue map. Page 6 links the sales spreadsheet. Together they connect the named India-based business, the collection method and the itemized records used by this replay. [Author’s case study](https://github.com/dnyaneshwarimahajan/BDM-project) · [Original midterm report](https://github.com/dnyaneshwarimahajan/BDM-project/blob/main/21f3001176_bdm_midterm%20%281%29.pdf) · [Source workbook](https://docs.google.com/spreadsheets/d/166d5hXjMUtkxZ4l7YrVyD1bl8Q2hPJRx1ObYTAcoEGE/edit)

## Reproduce the input

Run `python3 forecast/import_jalgaon.py` from the repository root. The importer reads the public Sales Data tab directly from the publisher, verifies the CSV bytes against SHA-256 `0b5858d261c6ac71942f23768ab088929247f29e07f3ff0377aa3611d8fe1c0c`, and filters original order lines to the exact `Dine_In` order method before aggregating quantities by menu item and business date. It trims surrounding whitespace and preserves the source’s distinct menu names. The output has columns date, dish, quantity. Its SHA-256 is `43b6fe7a96e520609f1a37bc9a1cb21b1b98ddabd3cc987af254dda61c68e9f9`.

The source has **845 sales lines, 529 distinct order IDs, 17 dishes and 1,552 portions**. The dine-in subset contains **300 lines, 122 distinct orders, 817 portions, 17 dishes and 204 observed dish-date pairs** across 31 recorded dates from 1 March through 1 April 2024. The source uses month/day/year: it includes unambiguous dates such as 3/18/2024. The channels are dine-in, parcel and Zomato. The source has no entry on 31 March. Its observed date span is 32 calendar days. It supports short-history testing and cannot supply an 84-day evaluation period.

On a date with other recorded dine-in orders, a dish with no line has zero recorded sales. On a wholly missing date all item quantities remain unknown. The source has no confirmation of capture completeness, stockout intervals, original prep quantities or discarded food. Its sales tab contains transaction prices; those prices cannot substitute for ingredient costs. Use saved owner inputs for hypothetical prep comparisons and identify replayed dates on screen.

## Reuse

The case-study repository publishes its reports under MIT. The separately hosted source workbook is publicly linked for inspection and has no separately stated redistribution license. The importer fetches the published sales sheet on demand for local analysis. Neither the workbook nor the reconstructed daily sales archive is bundled with Pankti. Attribute the source and publish derived forecasts, a limited replay example and aggregate evaluation figures. [Case-study license](https://github.com/dnyaneshwarimahajan/BDM-project/blob/main/LICENSE)
