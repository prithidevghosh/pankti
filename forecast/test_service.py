"""Synthetic fixtures are used only for unit tests. Smoke tests run the pinned CPU model."""

import unittest
import numpy as np
import pandas as pd
from engine import LEVELS, calendar_inputs, day_of_service, forecast, strategies
from evaluate_service import metrics
from ingredients import recommend_ingredients, simulate
from intake import availability_history, prepare
from policy import apply_policy
from service import forecast as service_forecast


class ForecastTests(unittest.TestCase):
    def setUp(self):
        self.dates = pd.date_range("2024-01-01", periods=40)
        self.panel = pd.DataFrame(
            {"tea": np.arange(40) % 5, "rice": np.arange(40) % 3}, index=self.dates
        )

    def test_availability_keeps_sales_but_changes_the_dish_forecast(self):
        dates = pd.date_range("2025-01-01", periods=10)
        sales = pd.DataFrame({"paneer": [4] * 7 + [0, 1, 0], "rice": 3}, index=dates)
        logs = [
            dict(date="2025-01-08", item="paneer", status="constrained"),
            dict(date="2025-01-09", item="paneer", status="constrained"),
            dict(date="2025-01-10", item="tea", status="offered"),
            dict(date="2025-01-11", item="rice", status="constrained"),
        ]
        history = availability_history(sales, logs, dates[-1])
        self.assertTrue(history.paneer.iloc[-3:-1].isna().all())
        self.assertEqual(history.paneer.iloc[-1], 0)
        self.assertEqual(history.tea.count(), 1)
        self.assertEqual(history.tea.iloc[-1], 0)
        self.assertEqual(sales.paneer.iloc[-2], 1)
        outputs = []
        for panel in (sales, history):
            out = service_forecast("shop", dates[-1], 1, panel=panel)
            outputs.append(out.set_index("item_id").loc["paneer", "q50"])
        self.assertGreater(outputs[1], outputs[0])

    def test_default_dish_forecast_uses_asof_calendar_and_eligible_items(self):
        from unittest.mock import patch
        from menu_demand import dish_estimates

        history = self.panel.iloc[:9].copy()
        history["new"] = [np.nan] * 8 + [10]
        origin = history.index[-1] + pd.Timedelta(days=2)
        def quantiles(values, dates, future):
            if len(dates) == 11:
                self.assertTrue(np.isnan(values[:, -2:]).all())
            self.assertEqual(future[0], origin + pd.Timedelta(days=1))
            return np.full((len(values), 1, len(LEVELS)), 2.0)

        with patch("engine.chronos", side_effect=quantiles):
            actual = dish_estimates(history, origin)
        self.assertEqual(actual.to_dict(), {"tea": 2, "rice": 2})

    def test_cutoff_panel_and_censoring(self):
        stamps = pd.Series(
            pd.to_datetime(["2024-01-03 01:30"]).tz_localize("Asia/Kolkata")
        )
        self.assertEqual(day_of_service(stamps)[0], pd.Timestamp("2024-01-02"))
        rows = pd.DataFrame(
            [
                ["a", "1", "rice", "2024-01-02T01:30:00+05:30", 2, "paid"],
                ["a", "2", "tea", "2024-01-03T18:00:00+05:30", 1, "paid"],
            ],
            columns=[
                "restaurant_id",
                "order_id",
                "item_id",
                "order_ts",
                "quantity",
                "status",
            ],
        )
        opening = pd.DataFrame(
            {"date": ["2024-01-02", "2024-01-04"], "is_open": [False, True]}
        )
        so = pd.DataFrame({"item_id": ["rice"], "date": ["2024-01-03"]})
        panel, _, report = prepare(
            rows, "a", "2024-01-04", operating=opening, stockouts=so
        )
        self.assertEqual(len(panel), 4)
        self.assertEqual(panel.rice.iloc[0], 2)
        self.assertTrue(panel.iloc[1].isna().all())
        self.assertTrue(pd.isna(panel.tea.iloc[0]))
        self.assertTrue(pd.isna(panel.rice.iloc[2]))
        self.assertEqual(report["censored"], 1)
        self.assertTrue((panel.iloc[-1] == 0).all())

    def test_menu_allocation_and_as_of_date(self):
        from menu_demand import allocate, distribution, kitchen_forecast
        from unittest.mock import patch

        dates = pd.date_range("2025-01-01", periods=50)
        history = pd.DataFrame({"daily": 4, "special": 0, "fixed": 2}, index=dates)
        history.loc[dates[::4], "special"] = 6
        origin = dates[-2]
        frame = pd.DataFrame({
            "item_id": ["daily", "special", "fixed"], "horizon": 1,
            "point_estimate": [4., 0., 2.], "recommended_portions": [1., 3., 5.],
            "method_used": "M1", "quantile_used": .85, "quantile_requested": .85,
            "prep_policy": "configured quantile",
        })
        def quantiles(values, dates, future):
            return np.full((len(values), len(future), len(LEVELS)), 7.5)
        with patch("engine.chronos", side_effect=quantiles):
            result = kitchen_forecast(frame, history, origin, {"items": {"fixed": {"quantile": .95}}})
            altered = history.copy()
            altered.loc[dates[-1]] = 100
            pd.testing.assert_frame_equal(result, kitchen_forecast(frame, altered, origin, {"items": {"fixed": {"quantile": .95}}}))
            actual = result.set_index("item_id")
            self.assertEqual(actual.at["fixed", "recommended_portions"], 5.)
            self.assertLessEqual(actual.recommended_portions.sum(), 9)
            self.assertGreater(actual.at["daily", "recommended_portions"], 1.)
            self.assertGreater(actual.at["special", "expected_portions"], 0.)
            self.assertEqual(actual.at["special", "typical_portions"], 8.)
            self.assertIn("Chronos sale-size", actual.at["special", "typical_method"])
            self.assertAlmostEqual(actual.expected_portions.sum(), 7.5)
            for config in ({"quantile": .9}, {"rare_prep": "target"}):
                self.assertTrue(kitchen_forecast(frame, history, origin, config).recommended_portions.equals(frame.recommended_portions))

        fractional = pd.DataFrame({"half": .25, "full": 1.0}, index=dates)
        means, blocks = distribution(fractional, dates[-1])
        self.assertEqual(allocate(means, blocks, budget=1).to_dict(), {"half": 0., "full": 1.})

    def test_baselines(self):
        a = np.arange(1.0, 29.0)[None, :]
        out = strategies(a, self.dates[:28], self.dates[28:35])
        for k, v in [
            ("naive_last", 28),
            ("seasonal_naive_7", 22),
            ("rolling_mean_3", 27),
            ("rolling_mean_7", 25),
            ("weekday_mean_4", 11.5),
            ("prior_month_mean", 28),
        ]:
            self.assertEqual(out[k][0, 0], v)
        self.assertTrue((out["ets_or_arima"] >= 0).all())

    def test_leakage_and_reproducibility(self):
        origin = self.dates[29]
        result = service_forecast("sample", origin, panel=self.panel)
        altered = self.panel.copy()
        altered.loc[altered.index > origin] = 10000
        pd.testing.assert_frame_equal(
            result, service_forecast("sample", origin, panel=altered)
        )
        qs = result.filter(regex="^q[0-9]+$").to_numpy()
        self.assertEqual(qs.shape, (14, 7))
        self.assertTrue(
            np.isfinite(qs).all() and (qs >= 0).all() and (np.diff(qs) >= 0).all()
        )
        self.assertEqual(len(result.target_date.unique()), 7)

    def test_rare_distribution_preserves_zero_mass_and_cutoff(self):
        from rare_demand import features, quantities

        origin = self.dates[29]
        history = pd.DataFrame(
            {"special": np.tile([0.0, 0.0, 0.0, 3.0], 10)}, index=self.dates
        )
        f = features(history, origin, [1, 7])
        changed = history.copy()
        changed.loc[changed.index > origin] = 999
        pd.testing.assert_frame_equal(f, features(changed, origin, [1, 7]))
        self.assertTrue(f.intermittent.all())
        actual = quantities(f, np.array([0.1, 0.1]), [0.85, 0.90, 0.95])
        np.testing.assert_equal(actual, np.array([[0, 0, 3], [0, 0, 3]]))

    def test_prep_rank_uses_recorded_portions(self):
        from rare_demand import PREP_RANKS, operating_rank

        first = 60
        filled = np.zeros(len(PREP_RANKS))
        filled[first:] = 83
        self.assertEqual(operating_rank([(100, filled)]), PREP_RANKS[first])
        self.assertIsNone(operating_rank([]))
        self.assertIsNone(operating_rank([(0, filled * 0)]))

    def test_count_distribution_keeps_zero_and_excludes_future(self):
        from count_policy import distribution, COLUMNS

        history = pd.DataFrame(
            {"rare": [0.0, 0.0, np.nan, 0.0, 4.0, 9999.0]}, index=self.dates[:6]
        )
        forecast_date = self.dates[5:6]
        q = distribution(history, forecast_date)
        pd.testing.assert_frame_equal(q, distribution(history.iloc[:5], forecast_date))
        self.assertEqual(q["rank_0.5"].item(), 0)
        self.assertEqual(q["rank_1"].item(), 4)
        self.assertTrue(np.all(np.diff(q[COLUMNS], axis=1) >= 0))

    def test_validation_prep_retains_fill_and_owner_override(self):
        from count_policy import COLUMNS, fit_prep, issue_prep
        from service import recommend_portions

        dates = pd.date_range("2024-01-01", periods=28).repeat(2)
        actual = np.tile([0, 3], 28)
        previous = np.tile([1.0, 2.0], 28)
        grid = np.broadcast_to(actual[:, None], (len(actual), len(COLUMNS))).copy()
        val = pd.DataFrame(grid, columns=COLUMNS).assign(
            date=dates, actual=actual, old_q85=previous
        )
        decision = fit_prep(val)
        plan = issue_prep(val, decision)
        self.assertTrue(np.array_equal(plan, actual))
        # Without evidence in three weekly blocks the original plan remains active.
        self.assertEqual(fit_prep(val.iloc[:8])["mode"], "original")
        # An apparent pooled saving that loses fill in a whole week fails the weekly check.
        shift = val.copy()
        shift[COLUMNS] = np.tile([0.0, 1.0], 28)[:, None] * np.ones((1, len(COLUMNS)))
        shift["old_q85"] = np.tile([2.0, 0.0], 28)
        shift["actual"] = np.r_[np.tile([1.0, 0.0], 7), np.tile([0.0, 1.0], 21)]
        self.assertEqual(fit_prep(shift)["mode"], "original")
        origin = self.dates[5]
        predictions = pd.DataFrame(
            {f"q{int(q * 100)}": [0.0, 2.0] for q in LEVELS}
        ).assign(
            item_id=["rare", "regular"],
            restaurant_id="a",
            as_of_date=origin,
            target_date=origin + pd.Timedelta(days=1),
            prep_rank=0.96,
            fill_target_portions=[1.0, 3.0],
        )
        orders = recommend_portions(
            "a",
            origin,
            predictions=predictions,
            settings={"items": {"rare": {"quantile": 0.9}}},
        )
        self.assertEqual(orders.recommended_portions.tolist(), [0.0, 3.0])
        self.assertEqual(orders.quantile_used.tolist(), [0.9, 0.96])
        configured = recommend_portions(
            "a", origin, predictions=predictions, settings={"quantile": 0.85}
        )
        self.assertEqual(configured.recommended_portions.tolist(), [0.0, 2.0])

    def test_issued_weather_vintage(self):
        from local_calendar import CalendarSettings, issued_weather

        records = [
            dict(
                valid_date="2024-02-02",
                issued_at=t,
                rain_mm=rain,
                temp_min=10,
                temp_max=20,
                humidity=60,
            )
            for t, rain in [
                ("2024-01-31T12:00:00+05:30", 3),
                ("2024-02-01T10:00:00+05:30", 99),
            ]
        ]
        cfg = CalendarSettings.from_settings(dict(weather=records))
        result = issued_weather(pd.DatetimeIndex(["2024-02-02"]), "2024-01-31", cfg)
        self.assertEqual(result["rain_mm"].tolist(), [3])

    def test_dashboard_calendar_and_weather_as_issued(self):
        from local_calendar import CalendarSettings, features, issued_weather
        from service import policy_fingerprint

        dates = pd.DatetimeIndex(["2026-10-24", "2026-10-25"])
        row = dict(date="2026-10-25", names=["Lakshmi Puja"], known_at="2025-11-27T18:29:59Z")
        forecast = dict(valid_date="2026-10-25", issued_at="2026-10-24T10:30:00Z",
                        rain_mm=2.5, temperature_c=28.2, rain_probability=0.4)
        def config(snapshots):
            return CalendarSettings.from_settings(dict(state="WB", weather=snapshots, dashboard_days=[row]))
        first = config([forecast])
        later = config([forecast, dict(forecast, issued_at="2026-10-25T10:30:00Z", rain_mm=99)])
        self.assertEqual(features(dates, dates[0], first)["listed_festival"].tolist(), [0, 1])
        self.assertEqual(issued_weather(dates, dates[0], later)["rain_mm"][1], 2.5)
        self.assertEqual(issued_weather(dates, dates[0] - pd.Timedelta(days=1), later), {})
        orders = pd.Series(index=dates, dtype=float)
        history = pd.DataFrame({"tea":[2, 1]}, index=dates)
        self.assertEqual(policy_fingerprint("a", history, orders, first, dates[0]),
                         policy_fingerprint("a", history, orders, later, dates[0]))

    def test_policy_freeze_and_corrected_history(self):
        from unittest.mock import patch

        d = pd.date_range("2024-01-01", periods=75)
        panel = pd.DataFrame(
            {"tea": np.arange(75) % 7, "rice": np.arange(75) % 3}, index=d
        )

        def synthetic(values, dates, future, *args):
            return np.broadcast_to(
                np.nanmean(values, axis=1)[:, None, None],
                (len(values), len(future), len(LEVELS)),
            ).copy()

        with (
            patch("engine.chronos", synthetic),
            patch("evaluate_service.chronos", synthetic),
        ):
            first = service_forecast("shop", d[62], panel=panel)
            self.assertTrue(first.calibrated.all())
            changed_future = panel.copy()
            changed_future.loc[changed_future.index > d[62]] = 10000
            same = service_forecast("shop", d[62], panel=changed_future)
            pd.testing.assert_frame_equal(first, same)
            self.assertEqual(first.attrs["policy"], same.attrs["policy"])
            policy = first.attrs["policy"]
            with patch(
                "service.origin_predictions",
                side_effect=AssertionError("unexpected refit"),
            ):
                later = service_forecast("shop", d[63], panel=panel, frozen=policy)
                self.assertEqual(later.attrs["policy"], policy)
            panel.iloc[15, 0] += 3
            corrected = service_forecast("shop", d[63], panel=panel, frozen=policy)
            self.assertNotEqual(
                corrected.attrs["policy"]["fingerprint"], policy["fingerprint"]
            )

    def test_calibration_supports_different_numeric_types_across_dish_groups(self):
        from unittest.mock import patch

        dates = pd.date_range("2024-01-01", periods=45)
        days = np.arange(len(dates))
        panel = pd.DataFrame({"daily": 1 + days % 5, "rare": (days % 9 == 0).astype(float)}, index=dates)

        def synthetic(values, dates, future, *args):
            return np.broadcast_to(np.nanmean(values,axis=1)[:,None,None],
                                   (len(values),len(future),len(LEVELS))).astype(np.float32)

        def choose(valid, modes, horizon):
            method = "rolling_mean_7" if valid.intermittent.iloc[0] else "M1"
            return "rolling_mean_7", method, [0.] * len(LEVELS)

        with patch("evaluate_service.chronos",synthetic), patch("engine.chronos",synthetic), patch("service.select",choose):
            result = service_forecast("mixed", dates[-1],panel=panel)
            self.assertTrue(result.calibrated.all())
            self.assertTrue(np.isfinite(result.q85).all())

    def test_calendar_vintage(self):
        from local_calendar import CalendarSettings, features

        event = dict(
            kind="local_event",
            name="market",
            start="2024-02-02",
            end="2024-02-04",
            known_on="2024-02-01",
        )
        settings = CalendarSettings.from_settings(dict(state="DL", events=[event]))
        self.assertNotIn(
            "local_event_market", features(self.dates, "2024-01-31", settings)
        )
        self.assertEqual(
            features(self.dates, "2024-02-01", settings)["local_event_market"].sum(), 3
        )

    def test_real_dataframe_api(self):
        from engine import pipeline

        frame = (
            self.panel.rename_axis("timestamp")
            .reset_index()
            .melt(id_vars="timestamp", var_name="item_id", value_name="target")
        )
        output = pipeline().predict_df(
            frame,
            prediction_length=7,
            freq="D",
            quantile_levels=LEVELS.tolist(),
            cross_learning=False,
        )
        self.assertEqual(len(output), 14)
        self.assertTrue(
            {"item_id", "timestamp", *[str(q) for q in LEVELS]} <= set(output.columns)
        )
        self.assertFalse(output.duplicated(["item_id", "timestamp"]).any())

    def test_duplicate_lines(self):
        raw = pd.DataFrame(
            [
                dict(
                    restaurant_id="r",
                    order_id="1",
                    line_id="x",
                    order_ts="2024-01-02T06:00:00+05:30",
                    status="paid",
                    item_id="rice",
                    quantity=1,
                )
            ]
            * 2
        )
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            prepare(raw, "r", "2024-01-03")

    def test_validation_and_reporting_determinism(self):
        from evaluate_service import run
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from unittest.mock import patch

        d = pd.date_range("2024-01-01", periods=100)
        p = pd.DataFrame(
            {
                "tea": np.arange(100) % 4,
                "special": (np.arange(100) % 9 == 0).astype(int),
            },
            index=d,
        )

        def synthetic_model(values, dates, future, mode, country, orders):
            centre = np.nanmean(values, axis=1)
            return np.broadcast_to(
                centre[:, None, None], (len(centre), len(future), len(LEVELS))
            ).copy()

        with (
            TemporaryDirectory() as tmp,
            patch("evaluate_service.chronos", synthetic_model),
        ):
            for folder in ["first", "second"]:
                run(
                    p,
                    p.sum(axis=1),
                    "synthetic test",
                    "IN",
                    Path(tmp) / folder,
                    100,
                    ["M1"],
                )
            for file in (Path(tmp) / "first").iterdir():
                self.assertEqual(
                    file.read_bytes(), (Path(tmp) / "second" / file.name).read_bytes()
                )

    def test_calendar_allowlist(self):
        fields = calendar_inputs(self.dates, "IN")
        self.assertEqual(
            set(fields),
            set(
                "weekday weekend first5 last3 holiday after_holiday before_holiday diwali holi eid christmas dussehra republic".split()
            ),
        )
        self.assertTrue(all(len(v) == len(self.dates) for v in fields.values()))

    def test_age_boundaries(self):
        self.assertEqual(
            forecast(self.panel, self.dates[5]).method_used.unique().tolist(),
            ["insufficient history"],
        )
        self.assertEqual(
            forecast(self.panel, self.dates[10]).method_used.unique().tolist(),
            ["rolling_mean_3"],
        )
        self.assertFalse(forecast(self.panel, self.dates[10]).auto_order_allowed.any())

    def test_scores_quantiles_and_inventory(self):
        g = pd.DataFrame(
            {"actual": [1, 5], "m": [2, 3], "scale": [2, 2], "item": ["a", "a"]}
        )
        self.assertEqual(metrics(g, "m")["mase"], 0.75)
        residual = g.actual - g.m
        self.assertEqual(np.maximum(0.75 * residual, -0.25 * residual).mean(), 0.875)
        q = apply_policy(np.ones((1, 7)), [-2, -2, 1, 0.5, 1.5, 2, 2.5])
        self.assertTrue((np.diff(q) >= 0).all())
        self.assertEqual(simulate([5, 1], [2, 4], 3, 1)["simulated_spoilage_cost"], 9)
        self.assertEqual(simulate([5, 1], [2, 4], 3, 1)["fill_rate"], 0.5)
        self.assertEqual(simulate([5, 1], [2, 4], 3, 2)["fill_rate"], 1)

    def test_ingredient_expiry_and_joint_paths(self):
        preds = pd.DataFrame(
            {
                "target_date": self.dates[:2],
                "item_id": "tea",
                "q50": 3.0,
                "auto_order_allowed": True,
            }
        )
        recipes = pd.DataFrame(
            {"ingredient_id": ["milk"], "item_id": ["tea"], "units_per_portion": [2.0]}
        )
        stock = [{"ingredient_id": "milk", "units": 20, "expires": "2024-01-01"}]
        rec = recommend_ingredients(
            "2023-12-31",
            preds,
            np.zeros((4, 2, 1)),
            recipes,
            [dict(ingredient_id="milk", lead_days=2, shelf_days=1, pack_size=2)],
            stock,
        )[0]
        self.assertEqual(rec["order_qty"], 6)
        self.assertEqual(rec["stock_on_hand_used"], 0)


if __name__ == "__main__":
    unittest.main()
