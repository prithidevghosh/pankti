"""Rebuild test-origin predictions of the frozen outlet policy for inspection."""

import json
import numpy as np
import pandas as pd
from datasets import load
from evaluate_service import origin_predictions, metrics


def audit(data, out, raw_dir):
    raw_dir.mkdir(parents=True, exist_ok=True)
    for name, panel, orders in load(data, "delhi"):
        folder = out / "delhi" / name / "8192"
        meta = json.loads((folder / "data.json").read_text())
        choices = pd.read_csv(folder / "selection.csv")
        modes = sorted(set(m for m in choices.method if m.startswith("M")))
        start, end = pd.Timestamp(meta["test"]), pd.Timestamp(meta["last"])
        chunks = []
        for origin in pd.date_range(
            start - pd.Timedelta(days=1), end - pd.Timedelta(days=1)
        ):
            rows = origin_predictions(
                panel.loc[:origin], orders, panel, origin, "IN", modes
            )
            if rows.empty:
                continue
            rows = rows[rows.date.between(start, end)].merge(
                choices[["h", "intermittent", "method", "baseline"]],
                on=["h", "intermittent"],
                validate="many_to_one",
            )
            for column, key in [("selected", "method"), ("control", "baseline")]:
                rows[column] = np.nan
                for method, g in rows.groupby(key):
                    rows.loc[g.index, column] = g[method]
            chunks.append(
                rows[
                    [
                        "origin",
                        "date",
                        "h",
                        "item",
                        "actual",
                        "scale",
                        "tier",
                        "volume",
                        "intermittent",
                        "method",
                        "selected",
                        "control",
                    ]
                ]
            )
        predictions = pd.concat(chunks, ignore_index=True)
        predictions.to_csv(
            raw_dir / (name + ".csv.gz"),
            index=False,
            compression={"method": "gzip", "mtime": 0},
        )
        bands = []
        for (h, band, sparse), g in predictions.groupby(
            ["h", "volume", "intermittent"]
        ):
            bands.append(
                dict(h=h, volume=band, intermittent=sparse, **metrics(g, "selected"))
            )
        pd.DataFrame(bands).to_csv(folder / "volume.csv", index=False)
        print(name, len(predictions), flush=True)


def serving_replay(data, out):
    """Run the kitchen service at successive cutoffs, retaining its real policy cache."""
    from service import forecast, recommend_portions

    name, panel, orders = min(load(data, "delhi"), key=lambda entry: entry[0])
    targets = panel.dropna(how="all").index[-28:]
    frozen = None
    records = []
    for target in targets:
        origin = target - pd.Timedelta(days=1)
        prediction = forecast(
            name,
            origin,
            1,
            panel=panel.loc[:origin],
            orders=orders.loc[:origin],
            frozen=frozen,
        )
        frozen = prediction.attrs["policy"]
        sheet = recommend_portions(name, origin, predictions=prediction)
        sheet["actual"] = sheet.item_id.map(panel.loc[target])
        for flag, group in sheet.dropna(subset=["actual"]).groupby("confidence_flag"):
            scored = group.dropna(subset=["recommended_portions"])
            planned = scored.recommended_portions
            actual = scored.actual
            records.append(
                dict(
                    outlet=name,
                    date=target,
                    confidence=flag,
                    issued=len(scored),
                    insufficient_history=len(group) - len(scored),
                    auto_eligible=int(scored.auto_order_allowed.sum()),
                    absolute_point_error=(scored.point_estimate - actual).abs().sum(),
                    actual_portions=actual.sum(),
                    simulated_filled=np.minimum(planned, actual).sum(),
                    simulated_surplus=(planned - actual).clip(lower=0).sum(),
                )
            )
    pd.DataFrame(records).to_csv(out / "serving-replay.csv", index=False)


if __name__ == "__main__":
    from pathlib import Path

    audit(
        Path(".data/rebuild"),
        Path("forecast/reports/2026-12-12"),
        Path(".data/rebuild/audited-predictions"),
    )
