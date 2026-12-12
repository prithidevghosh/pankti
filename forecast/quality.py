"""Source-level quality, menu-name mappings and probable sellout diagnostics."""

import pandas as pd
from datasets import load


def describe(data, out):
    info = []
    outliers = []
    for dataset in ["delhi", "london", "indonesia", "balaji"]:
        for outlet, panel, orders in load(data, dataset):
            total = panel.sum(axis=1, min_count=1)
            weekday = total.index.day_of_week
            median = total.groupby(weekday).transform("median")
            mad = (total - median).abs().groupby(weekday).transform("median")
            flags = (total - median).abs() > 5 * 1.4826 * mad
            for d in total.index[flags]:
                outliers.append(
                    dict(
                        dataset=dataset,
                        outlet=outlet,
                        date=d.date(),
                        qty=total.at[d],
                        weekday_median=median.at[d],
                    )
                )
            info.append(
                dict(
                    dataset=dataset,
                    outlet=outlet,
                    orders=int(orders.sum()),
                    open_days=int(orders.count()),
                    unknown_days=int(orders.isna().sum()),
                    observed_item_days=int(panel.count().sum()),
                    zero_item_days=int(panel.eq(0).sum().sum()),
                    under14=int((panel.count() < 14).sum()),
                    flagged_dates=int(flags.sum()),
                )
            )
    raw = pd.read_csv(data / "delhi.csv")
    raw = raw.loc[
        (raw["Order Status"] == "Delivered")
        & raw["Restaurant name"].isin(["Aura Pizzas", "Swaad"])
    ].copy()
    raw["item"] = raw["Items in order"].str.split(r", (?=\d+ x )", regex=True)
    raw = raw.explode("item")
    raw["label"] = raw["item"].str.replace(r"^\d+ x ", "", regex=True)
    raw["outlet"] = raw["Restaurant name"] + " - " + raw.Subzone
    stamps = pd.to_datetime(raw["Order Placed At"], format="%I:%M %p, %B %d %Y")
    raw["minute"] = (stamps.dt.hour * 60 + stamps.dt.minute - 240) % 1440
    raw["date"] = (stamps - pd.Timedelta(hours=4)).dt.normalize()
    raw = raw[raw.date.between("2024-09-01", "2025-01-30")]
    raw["item_id"] = (
        raw.label.str.strip().str.lower().str.replace(r"\s+", " ", regex=True)
    )
    mapping = (
        raw[["outlet", "item_id", "label"]]
        .drop_duplicates()
        .sort_values(["outlet", "item_id", "label"])
    )
    mapping.to_csv(out / "delhi-item-names.csv", index=False)
    diagnostic = []
    for outlet, g in raw.groupby("outlet"):
        last = g.groupby(["date", "item_id"]).minute.max().unstack().asfreq("D")
        historical = last.rolling(28, min_periods=5).median().shift()
        eligible = historical.notna() & last.notna()
        suspicious = (last < historical - 120) & last.lt(last.max(axis=1) - 120, axis=0)
        diagnostic.append(
            dict(
                outlet=outlet,
                eligible_days=int(eligible.sum().sum()),
                probable_item_days=int(suspicious.sum().sum()),
                fraction=float(suspicious.sum().sum() / max(1, eligible.sum().sum())),
            )
        )
    pd.DataFrame(info).to_csv(out / "quality.csv", index=False)
    pd.DataFrame(outliers).to_csv(out / "flagged-volume.csv", index=False)
    pd.DataFrame(diagnostic).to_csv(out / "probable-stockouts.csv", index=False)
