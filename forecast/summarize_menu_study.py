"""Summarize matched outlet-days and paired outlet bootstrap intervals."""

import numpy as np
import pandas as pd
from study_menu_demand import OUT


def combine(directory=OUT):
    production = pd.concat(
        pd.read_csv(f) for f in sorted((directory / "production").glob("*.csv"))
    )
    production = production.rename(
        columns={
            "policy": "method",
            "demand": "menu_actual",
            "volume_error": "outlet_absolute",
        }
    )
    production["window"] = "release"
    production["method"] = production.method.map(
        {"released": "Previous production", "updated": "Updated production"}
    )
    studies = pd.read_csv(directory / "service-days.csv")
    audit = pd.read_csv(directory / "audit-days.csv")
    trained = pd.read_csv(directory / "trained-models.csv").rename(
        columns={"model": "method"}
    )
    larger = (
        pd.read_csv(directory / "larger-lstm.csv")
        .query("model=='LSTM'")
        .rename(columns={"model": "method"})
    )
    larger["method"] = "Larger LSTM"
    data = pd.concat([production, studies, audit, trained, larger], ignore_index=True)
    keys = ["dataset", "outlet", "date"]
    assert not data.duplicated(keys + ["method", "window"]).any()
    reference = data.query("method=='seven-day'").set_index(keys + ["window"])
    aligned = data.join(
        reference[["n", "actual", "menu_actual"]],
        on=keys + ["window"],
        rsuffix="_control",
    )
    for field in ["n", "actual", "menu_actual"]:
        np.testing.assert_allclose(aligned[field], aligned[field + "_control"])
    for name in [
        "seven-day",
        "LSTM",
        "Larger LSTM",
        "boosted trees",
        "Previous production",
        "Updated production",
    ]:
        subset = data[(data.method == name) & (data.window == "release")]
        assert (
            len(subset) == 133
            and subset.outlet.nunique() == 19
            and subset.n.sum() == 16949
        ), name
    data["within_ten"] = data.outlet_absolute.le(0.10 * data.menu_actual)
    data["days"] = 1
    metrics = [
        "n",
        "days",
        "actual",
        "absolute",
        "within_ten",
        "menu_actual",
        "outlet_absolute",
        "filled",
        "surplus",
    ]
    both = pd.concat([data, data.assign(dataset="All")])
    g = both.groupby(["window", "dataset", "method"])[metrics].sum()
    g["dish_mae"] = g.absolute / g.n
    g["dish_wape"] = g.absolute / g.actual
    g["daily_volume_wape"] = g.outlet_absolute / g.menu_actual
    g["fill"] = g.filled / g.menu_actual
    g.to_csv(directory / "summary.csv")
    return data, g


def paired_intervals(data):
    rng = np.random.default_rng(419)
    recent = data[data.window == "release"]
    metrics = [
        "actual",
        "absolute",
        "menu_actual",
        "filled",
        "surplus",
        "outlet_absolute",
    ]
    sums = recent.groupby(["method", "outlet"])[metrics].sum()
    index = rng.integers(0, 19, size=(10000, 19))
    rows = []
    for name in ["Previous production", "seven-day"]:
        new = sums.loc["Updated production"].sort_index()
        old = sums.loc[name].reindex(new.index)
        a, b = new.to_numpy()[index].sum(axis=1), old.to_numpy()[index].sum(axis=1)
        for metric, delta in {
            "dish WAPE": a[:, 1] / a[:, 0] - b[:, 1] / b[:, 0],
            "daily volume WAPE": a[:, 5] / a[:, 2] - b[:, 5] / b[:, 2],
            "fill rate": a[:, 3] / a[:, 2] - b[:, 3] / b[:, 2],
            "extra portions per recorded portion": a[:, 4] / a[:, 2]
            - b[:, 4] / b[:, 2],
        }.items():
            lo, hi = np.quantile(delta, [0.025, 0.975])
            rows.append(
                {"comparison": name, "metric": metric, "lower": lo, "upper": hi}
            )
    pd.DataFrame(rows).to_csv(OUT / "paired-intervals.csv", index=False)


if __name__ == "__main__":
    data, _ = combine()
    paired_intervals(data)
