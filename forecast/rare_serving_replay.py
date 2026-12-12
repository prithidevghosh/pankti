"""Replay the next-day service with real cold-start decisions, policy refreshes and overrides disabled."""

import argparse
import numpy as np
import pandas as pd
from rare_backtest import OUT
from revision_backtest import outlets
from service import forecast, recommend_portions


def run(resume=False):
    directory = OUT / "serving"
    directory.mkdir(parents=True, exist_ok=True)
    for name, panel, orders in outlets("delhi"):
        output = directory / (name + ".csv")
        if resume and output.exists():
            continue
        saved = None
        records = []
        for date in panel.dropna(how="all").index[-28:]:
            origin = date - pd.Timedelta(days=1)
            forecasts = forecast(
                name,
                origin,
                1,
                panel=panel.loc[:origin],
                orders=orders.loc[:origin],
                frozen=saved,
                compare_previous=True,
                rare_prep="target",
            )
            saved = forecasts.attrs["policy"]
            issued = recommend_portions(name, origin, predictions=forecasts)
            actual = issued.item_id.map(panel.loc[date])
            for label, plan in [
                ("previous", issued.previous_default_portions),
                ("target", issued.recommended_portions),
            ]:
                scored = actual.notna() & plan.notna()
                y, q = actual[scored], plan[scored]
                records.append(
                    dict(
                        outlet=name,
                        date=date,
                        policy=label,
                        n=len(y),
                        demand=y.sum(),
                        filled=np.minimum(y, q).sum(),
                        surplus=(q - y).clip(lower=0).sum(),
                        unforecast_known_demand=actual[~scored].sum(),
                        total_recorded=panel.loc[date].sum(),
                    )
                )
        tmp = output.with_suffix(".tmp")
        pd.DataFrame(records).to_csv(tmp, index=False)
        tmp.replace(output)
        print("Served", name, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--resume", action="store_true")
    run(p.parse_args().resume)
