"""Service and CLI used by the kitchen ledger. Forecasts are separate from owner decisions."""

import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
import pandas as pd
from engine import LEVELS, REVISION, data_panel, forecast as candidate_forecast, tier
from intake import availability_history
from menu_demand import kitchen_forecast, trial_dish_estimates
from evaluate_service import origin_predictions
from policy import select, apply_policy
from count_policy import (
    COLUMNS,
    RANKS,
    apply_group,
    attach_counts,
    distribution,
    fit_group,
    fit_prep,
    issue_prep,
)
from replay import read_sales
from rare_demand import validation_features, fit_rare, apply_service

DAY = pd.Timedelta(days=1)
QCOLS = [f"q{int(q * 100)}" for q in LEVELS]


def policy_fingerprint(restaurant, history, orders, country, cutoff):
    from dataclasses import replace
    from local_calendar import CalendarSettings, decision_instant

    if isinstance(country, CalendarSettings):
        instant = decision_instant(cutoff, country)
        end = (pd.Timestamp(cutoff) + 7 * DAY).date().isoformat()
        country = replace(
            country,
            weather_json=json.dumps(
                [
                    r
                    for r in json.loads(country.weather_json)
                    if r["valid_date"] <= end and pd.Timestamp(r["issued_at"]) < instant
                ],
                sort_keys=True,
            ),
            dashboard_json=json.dumps(
                [
                    r
                    for r in json.loads(country.dashboard_json)
                    if r["date"] <= end and pd.Timestamp(r["known_at"]) < instant
                ],
                sort_keys=True,
            ),
        )
    digest = hashlib.sha256(
        f"dish-counts-v4|{REVISION}|{restaurant}|{country!r}|{cutoff}".encode()
    )
    for data in [history, orders]:
        data = data.loc[:cutoff]
        if isinstance(data, pd.DataFrame):
            data = data.dropna(axis=1, how="all").sort_index(axis=1)
            digest.update(json.dumps(list(data.columns), default=str).encode())
        digest.update(pd.util.hash_pandas_object(data, index=True).values.tobytes())
    return digest.hexdigest()


def forecast(
    restaurant_id,
    as_of_date,
    horizon_days=7,
    *,
    panel,
    orders=None,
    country="IN",
    frozen=None,
    collect_errors=False,
    rare_prep="previous",
    compare_previous=False,
):
    if rare_prep not in {"target", "weekly guard", "previous", "legacy"}:
        raise ValueError("Unknown rare-dish prep policy")
    origin = pd.Timestamp(as_of_date)
    history = panel.loc[:origin].dropna(axis=1, how="all")
    if history.empty:
        raise ValueError("No completed business days")
    history = history.reindex(pd.date_range(history.index.min(), origin))
    orders = (
        pd.Series(index=history.index, dtype=float)
        if orders is None
        else orders.loc[:origin]
    )
    modes = ["M1", "M2", "M4"] + (["M5"] if orders.notna().to_numpy().any() else [])
    if getattr(country, "weather_json", "[]") != "[]":
        modes.insert(2, "M3")
    raw = candidate_forecast(history, origin, horizon_days, country=country)
    sparse = (history == 0).sum() / history.count() > 0.5
    raw["intermittent"] = raw.item_id.map(sparse)
    candidates = {"M1": raw.copy()}
    indices = history.dropna(how="all").index
    raw["calibrated"] = False
    raw["point_estimate"] = raw.q50
    raw["allocation_method"] = "quantile"
    raw["prep_rank"] = np.nan
    raw["fill_target_portions"] = np.nan
    raw["quantile_method"] = raw.method_used
    evidence = frozen or {}
    trained = pd.to_datetime(evidence.get("trained_through"))
    reuse = (
        trained is not None
        and (rare_prep == "legacy" or evidence.get("rare_version") == 1)
        and (not collect_errors or "residual_samples" in evidence)
        and trained <= origin
        and (origin - trained).days < 28
        and evidence.get("fingerprint")
        == policy_fingerprint(restaurant_id, history, orders, country, trained)
    )
    if not reuse:
        evidence = {}
    if not reuse and len(indices) >= 42:
        first_validation = indices[-min(35, len(indices) - 28)]
        samples_by_origin = []
        for d in pd.date_range(first_validation - DAY, origin - DAY):
            hist = history.loc[:d]
            rows = attach_counts(
                origin_predictions(hist, orders, history, d, country, modes), hist, d
            )
            if rare_prep != "legacy":
                rows = validation_features(rows, hist, d)
            samples_by_origin.append(rows)
        validation = pd.concat(samples_by_origin, ignore_index=True)
        rare_specs = {}
        selections = []
        errors = []
        if not validation.empty:
            # Different winning methods return float32 model output or float64 sales rules.
            validation["old_q85"] = np.nan
            for (h, group), valid in validation.groupby(["h", "intermittent"]):
                if group and rare_prep != "legacy":
                    rare_specs[str(h)] = fit_rare(valid)
                base, method, offsets = select(valid, modes, h)
                column = f"{method}_0.85" if method in modes else method
                valid = valid.assign(
                    raw_q85=valid[column],
                    old_q85=(valid[column] + offsets[4]).clip(lower=0),
                )
                validation.loc[valid.index, "old_q85"] = valid.old_q85
                observed = valid.dropna(subset=[COLUMNS[0]]).assign(
                    point=lambda v: v[method]
                )
                counts = fit_group(observed) if len(observed) else None
                error_point = valid[method].astype(float).copy()
                if counts:
                    error_point.loc[observed.index] = apply_group(
                        observed, counts, observed.point
                    )[0]
                if collect_errors:
                    errors.append(
                        valid[["origin", "item", "h"]].assign(
                            residual=valid.actual - error_point
                        )
                    )
                selections.append(
                    dict(
                        h=int(h),
                        intermittent=bool(group),
                        baseline=base,
                        method=method,
                        offsets=offsets,
                        counts=counts,
                    )
                )
        evidence = dict(
            trained_through=str(origin.date()),
            fingerprint=policy_fingerprint(
                restaurant_id, history, orders, country, origin
            ),
            selections=selections,
            rare_specs=rare_specs,
            rare_version=1 if rare_prep != "legacy" else 0,
            prep_decision=fit_prep(
                validation.loc[validation.h.eq(1)].dropna(subset=[COLUMNS[0]])
            )
            if not validation.empty
            else None,
        )
        if collect_errors:
            samples = []
            if errors:
                for day, g in pd.concat(errors).groupby("origin"):
                    pivot = (
                        g.pivot(index="h", columns="item", values="residual")
                        .reindex(range(1, 8))
                        .dropna(axis=1)
                    )
                    if not pivot.empty:
                        samples.append(
                            dict(
                                end=str((day + 7 * DAY).date()),
                                errors=pivot.to_dict(orient="list"),
                            )
                        )
            evidence["residual_samples"] = samples
    counts_by_row = None
    if evidence.get("selections"):
        dates = pd.date_range(origin + DAY, periods=horizon_days)
        counts_by_row = (
            raw[["item_id", "target_date"]]
            .rename(columns={"item_id": "item", "target_date": "date"})
            .merge(
                distribution(history, dates),
                on=["item", "date"],
                how="left",
                validate="one_to_one",
            )
        )
    for spec in evidence.get("selections", []):
        g = raw.loc[
            raw.confidence_flag.eq("normal")
            & raw.horizon.eq(spec["h"])
            & raw.intermittent.eq(spec["intermittent"])
        ]
        if not g.empty:
            method, offsets = spec["method"], spec["offsets"]
            if method not in candidates:
                candidates[method] = candidate_forecast(
                    history,
                    origin,
                    horizon_days,
                    method,
                    country,
                    orders.reindex(history.index),
                )
            raw.loc[g.index, "point_estimate"] = candidates[method].loc[g.index, "q50"]
            raw.loc[g.index, QCOLS] = apply_policy(
                candidates[method].loc[g.index, QCOLS].to_numpy(), offsets
            )
            raw.loc[g.index, "method_used"] = method
            raw.loc[g.index, "calibrated"] = True
            raw.loc[g.index, "quantile_method"] = method
            if spec.get("counts"):
                counts = counts_by_row.loc[g.index].dropna(subset=[COLUMNS[0]])
                idx = counts.index
                counts = counts.assign(old_q85=raw.loc[idx, "q85"])
                point, quantiles = apply_group(
                    counts, spec["counts"], raw.loc[idx, "point_estimate"]
                )
                raw.loc[idx, "point_estimate"] = point
                raw.loc[idx, QCOLS] = quantiles
                raw.loc[idx, "quantile_method"] = (
                    "dish history with validation-selected q85"
                )
                if spec["counts"]["use_median"]:
                    raw.loc[idx, "method_used"] = "dish history median"
                decision = evidence.get("prep_decision")
                if spec["h"] == 1 and decision:
                    rank = decision["rank"]
                    raw.loc[idx, "prep_rank"] = (
                        RANKS[rank] if rank is not None else 0.85
                    )
                    raw.loc[idx, "fill_target_portions"] = issue_prep(counts, decision)
                    raw.loc[idx, "allocation_method"] = decision["mode"]
    if compare_previous:
        raw["previous_default_portions"] = raw.fill_target_portions.fillna(
            np.ceil(raw.q85)
        )
    raw["sale_probability"] = np.nan
    raw["validation_zero_share"] = np.nan
    if rare_prep != "legacy":
        apply_service(raw, history, origin, evidence, rare_prep)
    # Use completed history at the start of the target month for operational tiers.
    # A launch during that month remains review-only until the next classification.
    for month, group in raw.groupby(raw.target_date.dt.to_period("M")):
        cutoff = min(origin, month.start_time - DAY)
        sample = history.loc[:cutoff].dropna(axis=1, how="all")
        established = sample.loc[:, sample.count() >= 14]
        mapped = (
            {}
            if established.empty
            else dict(
                zip(established.columns, tier(established.to_numpy(dtype=float).T))
            )
        )
        monthly = group.item_id.map(mapped)
        raw.loc[group.index, "consistency_tier"] = monthly.astype("string").fillna(
            "Unclassified"
        )
        raw.loc[group.index, "auto_order_allowed"] = monthly.isin(
            ["Excellent", "Good"]
        ) & group.confidence_flag.eq("normal")
    raw["auto_order_allowed"] &= raw.calibrated
    raw["restaurant_id"] = restaurant_id
    raw["as_of_date"] = origin
    raw.attrs["policy"] = evidence
    return raw


def tier_changes(history, as_of):
    changes = []
    previous = {}
    last = pd.Timestamp(as_of) + DAY
    for month in pd.date_range(history.index[0].normalize(), last, freq="MS"):
        past = history.loc[: month - DAY]
        eligible = past.loc[:, past.count() >= 14]
        if eligible.empty:
            continue
        ratings = tier(eligible.to_numpy(dtype=float).T)
        for item, current in zip(eligible.columns, ratings):
            if previous.get(item) != current:
                changes.append(
                    dict(
                        item_id=item,
                        effective=month.date().isoformat(),
                        previous=previous.get(item),
                        current=current,
                    )
                )
                previous[item] = current
    return changes


def recommend_portions(restaurant_id, as_of_date, *, predictions, settings=None):
    """Portion recommendations when ingredient conversion records are unavailable."""
    settings = settings or {}
    out = predictions.copy()
    if (
        not out.restaurant_id.eq(restaurant_id).all()
        or (out.target_date <= pd.Timestamp(as_of_date)).any()
        or not out.as_of_date.eq(pd.Timestamp(as_of_date)).all()
    ):
        raise ValueError("Restaurant or forecast origin mismatch")
    out["quantile_used"] = settings.get("quantile", 0.85)
    for item, spec in settings.get("items", {}).items():
        q = spec.get("quantile", 0.9 if spec.get("highly_perishable") else 0.85)
        if "shortage_cost" in spec and "surplus_cost" in spec:
            a, b = spec["shortage_cost"], spec["surplus_cost"]
            if min(a, b) < 0 or a + b == 0:
                raise ValueError("Invalid shortage or surplus costs")
            q = a / (a + b)
        out.loc[out.item_id == item, "quantile_used"] = q
    if not out.quantile_used.between(0, 1).all():
        raise ValueError("Invalid ordering quantile")
    out["quantile_requested"] = out.quantile_used
    out["quantile_used"] = out.quantile_used.clip(LEVELS[0], LEVELS[-1])
    out["recommended_portions"] = [
        np.ceil(np.interp(q, LEVELS, v))
        for q, v in zip(out.quantile_used, out[QCOLS].to_numpy())
    ]
    out["prep_policy"] = "configured quantile"
    if "quantile" not in settings and "fill_target_portions" in out:
        explicit = {
            item
            for item, spec in settings.get("items", {}).items()
            if "quantile" in spec
            or spec.get("highly_perishable")
            or {"shortage_cost", "surplus_cost"} <= spec.keys()
        }
        chosen = out.fill_target_portions.notna() & ~out.item_id.isin(explicit)
        out.loc[chosen, "recommended_portions"] = out.loc[
            chosen, "fill_target_portions"
        ]
        out.loc[chosen, "quantile_used"] = out.loc[chosen, "prep_rank"]
        out.loc[chosen, "quantile_requested"] = np.nan
        out.loc[chosen, "prep_policy"] = "validation fill target"
    return out


def recommend_order(restaurant_id, as_of_date, *, predictions, settings=None):
    """Return ingredient decisions for supplied recipes/ratios, otherwise portion plans."""
    portions = recommend_portions(
        restaurant_id, as_of_date, predictions=predictions, settings=settings
    )
    if settings and settings.get("ingredients"):
        from ingredients import recommendation_from_settings

        return pd.DataFrame(
            recommendation_from_settings(as_of_date, portions, settings)
        )
    return portions


def snapshot(args):
    if args.raw_lines:
        from intake import prepare

        history, inferred_orders, _ = prepare(
            pd.read_csv(args.input), args.restaurant, args.as_of, cutoff=args.cutoff
        )
    else:
        history = data_panel(read_sales(args.input))
        inferred_orders = None
    orders = (
        pd.read_csv(args.orders, parse_dates=["date"]).set_index("date").orders
        if args.orders
        else inferred_orders
    )
    settings = json.loads(args.settings.read_text()) if args.settings else {}
    country = settings.get("country", "IN")
    if (
        settings.get("state")
        or settings.get("events")
        or settings.get("weather")
        or settings.get("dashboard_days")
    ):
        from local_calendar import CalendarSettings

        country = CalendarSettings.from_settings(settings)
    if orders is not None and settings.get("categories"):
        related = {"orders": orders}
        for category in sorted(set(settings["categories"].values())):
            ids = [i for i in history if settings["categories"].get(i) == category]
            if ids:
                related["category_" + category] = history[ids].sum(axis=1, min_count=1)
        orders = pd.DataFrame(related, index=history.index)
    recorded_sales = history
    history = availability_history(recorded_sales, settings.get("availability"), args.as_of)
    if history is not recorded_sales:
        # Include explicit offered zeros before first sale while retaining every receipt.
        recorded_sales = recorded_sales.reindex_like(history).combine_first(history)
    if history.dropna(how="all").empty:
        raise ValueError("No unconstrained dish history")
    out = forecast(
        args.restaurant,
        args.as_of,
        args.horizon,
        panel=history,
        orders=orders,
        country=country,
        frozen=settings.get("frozen_policy"),
        rare_prep=settings.get("rare_prep", "previous"),
        collect_errors=bool(settings.get("ingredients")),
    )
    policy = out.attrs.get("policy", {})
    settings.setdefault("residual_samples", policy.get("residual_samples", []))
    # Preserve status rows for catalogued items which have yet to appear on a bill.
    missing = set(settings.get("labels", {})) - set(out.item_id)
    if missing:
        blank = out.loc[out.item_id.eq(out.item_id.iloc[0])].copy()
        blank[
            QCOLS
            + [
                "point_estimate",
                "fill_target_portions",
                "prep_rank",
                "sale_probability",
                "validation_zero_share",
            ]
        ] = np.nan
        blank["quantile_method"] = "insufficient history"
        blank["method_used"] = "insufficient history"
        blank["confidence_flag"] = "low"
        blank["auto_order_allowed"] = blank["calibrated"] = False
        blank["consistency_tier"] = "Unclassified"
        out = pd.concat(
            [out] + [blank.assign(item_id=i) for i in sorted(missing)],
            ignore_index=True,
        )
    # A named analogue is an explicit owner decision for a newly launched dish.
    categories = settings.get("categories", {})
    for item, reference in settings.get("analogues", {}).items():
        young = (
            history.loc[: args.as_of, item].count() < 14 if item in history else True
        )
        ids = [
            key
            for key in history
            if categories.get(key) and categories.get(key) == categories.get(item)
        ]
        if not young or reference not in ids or not out.item_id.eq(item).any():
            continue
        relevant = history.loc[: args.as_of, ids]
        totals = relevant.sum(axis=1, min_count=1)
        window = relevant.tail(28)
        denominator = window.sum().sum()
        if denominator <= 0:
            continue
        share = window[reference].sum() / denominator
        category = candidate_forecast(
            totals.to_frame("category"), args.as_of, args.horizon
        )
        if category.empty or category.q50.isna().any():
            continue
        mask = out.item_id.eq(item)
        out.loc[mask, QCOLS] = category[QCOLS].to_numpy() * share
        out.loc[mask, "point_estimate"] = category.q50.to_numpy() * share
        out.loc[mask, ["method_used", "quantile_method"]] = (
            "owner analogue, category share"
        )
        out.loc[
            mask,
            [
                "fill_target_portions",
                "prep_rank",
                "sale_probability",
                "validation_zero_share",
            ],
        ] = np.nan
        out.loc[mask, "calibrated"] = out.loc[mask, "auto_order_allowed"] = False
    out = recommend_portions(
        args.restaurant, args.as_of, predictions=out, settings=settings
    )
    out = kitchen_forecast(out, history, args.as_of, settings, recorded_sales=recorded_sales)
    if getattr(args, "trial_dish_forecast", False):
        trial = trial_dish_estimates(history, args.as_of)
        selected = (out.horizon.eq(1) & out.typical_portions.notna()
                    & out.item_id.isin(trial.index)
                    & ~out.method_used.eq("owner analogue, category share"))
        out.loc[selected, "typical_portions"] = out.loc[selected, "item_id"].map(trial)
        out.loc[selected, "typical_method"] = "Chronos sale-size trial (p95 gate)"
    date = (pd.Timestamp(args.as_of) + DAY).date().isoformat()
    dishes = []
    for row in out.loc[(out.horizon == 1) & out.q50.notna()].itertuples():
        series = (
            recorded_sales.loc[: args.as_of]
            .reindex(columns=[row.item_id])[row.item_id]
            .tail(14)
        )
        dishes.append(
            dict(
                itemId=row.item_id,
                name=settings.get("labels", {}).get(row.item_id, row.item_id),
                method=row.method_used,
                baseline=row.q50,
                median=row.q50,
                pointEstimate=row.typical_portions,
                typicalMethod=row.typical_method,
                expectedPortions=None if pd.isna(row.expected_portions) else row.expected_portions,
                low=row.q10,
                high=row.q90,
                autoOrderAllowed=row.auto_order_allowed,
                plans=dict(
                    lean=int(min(np.ceil(row.q50), row.recommended_portions)),
                    balanced=int(row.recommended_portions),
                    buffered=int(np.ceil(max(row.q90, row.recommended_portions))),
                ),
                history=[
                    dict(date=d.date().isoformat(), portions=None if pd.isna(v) else v)
                    for d, v in series.items()
                ],
            )
        )
    from ingredients import recommendation_from_settings

    from local_calendar import official

    source_country = settings.get("country", "IN")
    state = settings.get("state") or ("ENG" if source_country == "GB" else None)
    service_day = pd.Timestamp(date)
    holiday = official(source_country, state, service_day.year).get(service_day.date())
    fallback_calendar = dict(
        status="available",
        region=state or source_country,
        source="https://holidays.readthedocs.io/en/latest/",
        provider="Python Holidays",
        events=[dict(name=holiday, type="Public holiday")] if holiday else [],
    )
    return dict(
        ingredientOrders=recommendation_from_settings(args.as_of, out, settings),
        tierChanges=tier_changes(history, args.as_of),
        forecastPolicy=policy,
        model="Pankti daily demand",
        revision=REVISION,
        source=args.source,
        scorecard=None,
        nextService=dict(
            date=date,
            context=dict(calendar=fallback_calendar),
            asOf=args.as_of,
            channel="dine-in",
            dishes=dishes,
            forecasts=json.loads(out.to_json(orient="records", date_format="iso")),
        ),
    )


def main(argv=None):
    p = argparse.ArgumentParser()
    for opt in ["input", "orders", "output", "settings"]:
        p.add_argument("--" + opt, type=Path, required=opt in ("input", "output"))
    for opt in ["source", "restaurant", "as-of"]:
        p.add_argument("--" + opt, required=True)
    p.add_argument("--raw-lines", action="store_true")
    p.add_argument("--cutoff", type=int, default=4)
    p.add_argument("--horizon", type=int, default=7)
    p.add_argument("--trial-dish-forecast", action="store_true",
                   help="Use the experimental Chronos sale-size rule for next-day dish estimates.")
    args = p.parse_args(argv)
    args.output.write_text(json.dumps(snapshot(args), allow_nan=False))


if __name__ == "__main__":
    main()
