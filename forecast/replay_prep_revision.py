"""Check the dashboard's daily prep decision at the Delhi control and changed outlets, including cold starts."""

import numpy as np
import pandas as pd
from datasets import load
from service import forecast, recommend_portions
from revision_backtest import ROOT, REPORT


def score(name, panel, orders):
    saved = None
    rows = []
    for target in panel.dropna(how="all").index[-28:]:
        origin = target - pd.Timedelta(days=1)
        args = dict(
            panel=panel.loc[:origin], orders=orders.loc[:origin], rare_prep="legacy"
        )
        new = forecast(name, origin, 1, frozen=saved, **args)
        saved = new.attrs["policy"]
        old_policy = dict(
            saved,
            prep_decision=None,
            selections=[dict(s, counts=None) for s in saved["selections"]],
        )
        old = forecast(name, origin, 1, frozen=old_policy, **args)
        for label, predictions in [("original", old), ("revised", new)]:
            plan = recommend_portions(name, origin, predictions=predictions)
            actual = plan.item_id.map(panel.loc[target])
            ok = actual.notna() & plan.recommended_portions.notna()
            prep = plan.loc[ok, "recommended_portions"]
            y = actual[ok]
            rows.append(
                dict(
                    outlet=name,
                    date=target,
                    policy=label,
                    n=ok.sum(),
                    insufficient=(actual.notna() & ~ok).sum(),
                    actual=y.sum(),
                    filled=np.minimum(y, prep).sum(),
                    surplus=(prep - y).clip(lower=0).sum(),
                    shortages=(prep < y).sum(),
                    absolute_error=(plan.loc[ok, "point_estimate"] - y).abs().sum(),
                )
            )
    return pd.DataFrame(rows)


SITES = [
    "Aura Pizzas - DLF Phase 1",
    "Aura Pizzas - Sector 4",
    "Aura Pizzas - Vasant Kunj",
]


def run(sites=SITES):
    for name, panel, orders in load(ROOT, "delhi"):
        if name in sites:
            frame = score(name, panel, orders)
            frame.to_csv(REPORT / ("serving-" + name + ".csv"), index=False)
            print("Served", name, flush=True)
    files = [REPORT / ("serving-" + name + ".csv") for name in SITES]
    if all(f.exists() for f in files):
        pd.concat([pd.read_csv(f) for f in files]).to_csv(
            REPORT / "serving.csv", index=False
        )


if __name__ == "__main__":
    run()
