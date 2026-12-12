"""Ingredient decisions from aligned historical residual paths and dated stock lots."""

from math import ceil, floor
import numpy as np
import pandas as pd


def recommend_ingredients(
    as_of, predictions, residual_paths, recipes, ingredients, stock
):
    """Each residual sample is a whole outlet's aligned H-day item-level error trajectory.

    Caller supplies validation residuals in (sample, day, item) order matching
    the sorted item IDs. Sampling entire paths retains cross-item and temporal dependence.
    """
    median = predictions.pivot(
        index="target_date",
        columns="item_id",
        values="point_estimate" if "point_estimate" in predictions else "q50",
    ).sort_index(axis=1)
    errors = np.asarray(residual_paths, dtype=float)
    if (
        errors.ndim != 3
        or errors.shape[1:] != median.shape
        or not len(errors)
        or not np.isfinite(errors).all()
    ):
        raise ValueError("Require complete aligned historical residual paths")
    if (
        median.index[0] != pd.Timestamp(as_of) + pd.Timedelta(days=1)
        or median.isna().any().any()
    ):
        raise ValueError("Incomplete or misaligned item forecast")
    paths = np.maximum(0, median.to_numpy() + errors)
    result = []
    for spec in ingredients:
        key = spec["ingredient_id"]
        usage = (
            recipes.loc[recipes.ingredient_id == key]
            .set_index("item_id")
            .units_per_portion
        )
        if (
            usage.empty
            or not usage.index.is_unique
            or not usage.index.isin(median.columns).all()
            or (usage <= 0).any()
        ):
            raise ValueError(f"Incomplete recipe or usage ratio for {key}")
        daily = paths @ usage.reindex(median.columns, fill_value=0).to_numpy()
        lead = spec.get("lead_days", 1)
        shelf = spec["shelf_days"]
        length = min(shelf, spec.get("cover_days", 1))
        pack = spec["pack_size"]
        if min(lead, length, pack) <= 0 or lead + length - 1 > len(median):
            raise ValueError("Invalid lead time, shelf life, or pack size")
        q = spec.get("quantile", 0.90 if spec.get("highly_perishable") else 0.85)
        if "surplus_cost" in spec and "shortage_cost" in spec:
            shortage, surplus = spec["shortage_cost"], spec["surplus_cost"]
            if min(shortage, surplus) < 0 or shortage + surplus == 0:
                raise ValueError("Invalid costs")
            q = shortage / (shortage + surplus)
        if not 0 <= q <= 1:
            raise ValueError("Invalid service quantile")
        end = lead + length - 1
        gross = daily[:, lead - 1 : end].sum(axis=1)
        # Consume existing stock FEFO across the lead time as well as the coverage period.
        fresh_end = min(lead + shelf - 1, len(median))
        remaining = daily[:, :fresh_end].copy()
        for lot in sorted(
            (s for s in stock if s["ingredient_id"] == key), key=lambda s: s["expires"]
        ):
            balance = np.full(len(paths), float(lot["units"]))
            if (balance < 0).any():
                raise ValueError("Negative inventory")
            for day, date in enumerate(median.index[:fresh_end]):
                if date > pd.Timestamp(lot["expires"]):
                    break
                take = np.minimum(remaining[:, day], balance)
                balance -= take
                remaining[:, day] -= take
        need = np.quantile(remaining[:, lead - 1 : end].sum(axis=1), q)
        freshness_cap = np.quantile(remaining[:, lead - 1 : fresh_end].sum(axis=1), q)
        packs = min(ceil(need / pack), floor(freshness_cap / pack))
        allowed = predictions.loc[
            predictions.item_id.isin(usage.index), "auto_order_allowed"
        ].all()
        reason = (
            "requires owner review" if not allowed else "forecast and available stock"
        )
        if packs * pack < need:
            allowed = False
            reason = "pack size exceeds freshness allowance"
        result.append(
            dict(
                ingredient_id=key,
                consistency_tier=max(
                    predictions.loc[
                        predictions.item_id.isin(usage.index), "consistency_tier"
                    ],
                    key=[
                        "Excellent",
                        "Good",
                        "Poor",
                        "Very Poor",
                        "Unclassified",
                    ].index,
                )
                if "consistency_tier" in predictions
                else "Unclassified",
                order_qty=packs * pack,
                covers_dates=[str(d.date()) for d in median.index[lead - 1 : end]],
                quantile_used=q,
                stock_on_hand_used=float(np.quantile(gross, q) - need),
                rounding_surplus=max(0, packs * pack - need),
                auto_order_allowed=bool(allowed),
                reason=reason,
            )
        )
    return result


def simulate(orders, usage, cost, shelf_days):
    """Daily arrivals followed by demand, then expiry. Opening inventory is zero."""
    if (
        len(orders) != len(usage)
        or not len(orders)
        or min(orders) < 0
        or min(usage) < 0
        or cost < 0
        or shelf_days < 1
    ):
        raise ValueError("Invalid inventory simulation")
    lots = []
    expired = 0.0
    filled = 0.0
    shortages = 0
    for day, (qty, demand) in enumerate(zip(orders, usage)):
        lots.append([day + shelf_days - 1, qty])
        need = demand
        for lot in lots:
            used = min(lot[1], need)
            lot[1] -= used
            need -= used
        filled += demand - need
        shortages += need > 0
        expired += sum(q for expiry, q in lots if expiry == day)
        lots = [lot for lot in lots if lot[0] > day and lot[1] > 0]
    return dict(
        simulated_spoilage_cost=expired * cost,
        stockout_rate=shortages / len(usage),
        fill_rate=filled / sum(usage) if sum(usage) else None,
        closing_stock=sum(q for _, q in lots),
    )


def usage_ratios(records, as_of, window=28):
    """Use measured ingredient consumption per portion, never selling price as cost.

    Requires usage attributed to a menu item. An aggregate usage log supports a
    single outlet-total sales basis, but cannot identify separate recipe coefficients.
    """
    d = records.copy()
    d["date"] = pd.to_datetime(d.date)
    d = d.loc[d.date <= pd.Timestamp(as_of)]
    if (d[["ingredient_used", "portions_sold"]] < 0).any().any():
        raise ValueError("Invalid usage log")
    keys = ["item_id", "ingredient_id"]

    def ratio(frame):
        totals = frame.groupby(keys)[["ingredient_used", "portions_sold"]].sum()
        return totals.ingredient_used / totals.portions_sold.replace(0, np.nan)

    split = pd.Timestamp(as_of) - pd.Timedelta(days=window)
    current = ratio(d.loc[d.date > split]).rename("units_per_portion")
    previous = ratio(
        d.loc[(d.date <= split) & (d.date > split - pd.Timedelta(days=window))]
    )
    table = current.to_frame()
    table["previous_ratio"] = previous
    table["relative_change"] = (
        table.units_per_portion / table.previous_ratio.replace(0, np.nan) - 1
    )
    return table.dropna(subset=["units_per_portion"]).reset_index()


def recommendation_from_settings(as_of, predictions, settings):
    """Consume supplied pilot records. No ingredient demand is inferred from prices."""
    specs = settings.get("ingredients", [])
    if not specs:
        return []
    recipes = pd.DataFrame(settings.get("recipes", []))
    if recipes.empty:
        records = pd.DataFrame(settings.get("usage_records", []))
        if records.empty:
            raise ValueError(
                "Ingredient recommendations require recipes or measured usage records"
            )
        recipes = usage_ratios(records, as_of)
    evidence = settings.get("residual_samples", [])
    # Each sample is a joint held-out path in calendar order, with item-labelled residuals.
    # An as-of snapshot must exclude a path ending after the forecast origin.
    decisions = []
    for spec in specs:
        key = spec["ingredient_id"]
        subset = recipes.loc[recipes.ingredient_id == key]
        ids = sorted(subset.item_id.unique())
        selected = predictions[predictions.item_id.isin(ids)]
        days = int(selected.horizon.max()) if not selected.empty else 0
        paths = []
        for sample in evidence:
            if pd.Timestamp(sample["end"]) > pd.Timestamp(as_of):
                continue
            if ids and all(
                item in sample["errors"] and len(sample["errors"][item]) >= days
                for item in ids
            ):
                paths.append(
                    np.stack([sample["errors"][item][:days] for item in ids], axis=1)
                )
        if not paths or set(selected.item_id) != set(ids) or selected.q50.isna().any():
            decisions.append(
                dict(
                    ingredient_id=key,
                    order_qty=None,
                    auto_order_allowed=False,
                    reason="Incomplete recipe, forecast or validation history",
                )
            )
            continue
        decisions.extend(
            recommend_ingredients(
                as_of,
                selected,
                np.asarray(paths),
                subset,
                [spec],
                settings.get("stock", []),
            )
        )
    return decisions


def evaluate_inventory(policy_rows, actual_usage, master):
    """Join immutable as-issued policy decisions to measured daily ingredient use."""
    keys = ["ingredient_id", "date"]
    if (
        actual_usage.duplicated(keys).any()
        or policy_rows.duplicated(keys + ["policy"]).any()
    ):
        raise ValueError(
            "Require unique actual usage and one decision per policy/ingredient/date"
        )
    decisions = policy_rows.copy()
    decisions["date"] = pd.to_datetime(decisions.date)
    usage = actual_usage.copy()
    usage["date"] = pd.to_datetime(usage.date)
    if (pd.to_datetime(decisions.as_of) >= decisions.date).any():
        raise ValueError("Order decision must precede the service date")
    records = []
    for ingredient, actual in usage.groupby("ingredient_id"):
        spec = master.set_index("ingredient_id").loc[ingredient]
        if pd.isna(spec.unit_cost):
            continue
        actual = actual.set_index("date").sort_index()
        if not actual.index.equals(
            pd.date_range(actual.index.min(), actual.index.max())
        ):
            raise ValueError("Supply complete calendar days to age stock correctly")
        for policy in decisions.policy.unique():
            qty = (
                decisions.loc[
                    (decisions.ingredient_id == ingredient)
                    & (decisions.policy == policy)
                ]
                .set_index("date")
                .order_qty.reindex(actual.index)
            )
            if qty.isna().any():
                raise ValueError(
                    "Missing daily policy decisions; days cannot differ by policy"
                )
            for label, shelf in [
                ("same_day", 1),
                ("expiry_carryover", int(spec.shelf_days)),
            ]:
                result = simulate(
                    qty.to_numpy(), actual.units_used.to_numpy(), spec.unit_cost, shelf
                )
                records.append(
                    dict(
                        ingredient_id=ingredient,
                        policy=policy,
                        scenario=label,
                        days=len(actual),
                        **result,
                    )
                )
    return pd.DataFrame(records)
