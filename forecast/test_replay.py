import unittest

import pandas as pd
from pandas.testing import assert_frame_equal
from import_jalgaon import group_dine_in
from replay import calendar, forecast_day, model_frame, next_report, read_context, score, weekday_baseline


class ForecastInputs(unittest.TestCase):
    def test_filter_service_channel_before_aggregating(self):
        rows = [{"Order Method": method, "Date": "3/1/2024", "Menu": "Dal ", "Quantity": str(amount),
                 "OrderID": str(index)} for index, (method, amount) in enumerate([
                     ("Dine_In", 2), ("Dine_In", 5), ("Parcel", 20), ("Zomato", 90), ("", 7)])]
        counts, orders, lines = group_dine_in(rows)
        self.assertEqual(counts, {("2024-03-01", "Dal"): 7})
        self.assertEqual((len(orders), lines), (2, 2))

    def test_missing_dates_and_menu_entry(self):
        log = pd.DataFrame({"date": pd.to_datetime(["2026-01-01", "2026-01-03", "2026-01-04"]),
                            "dish": ["dal", "idli", "idli"], "quantity": [2.5, 8, 1]})
        grid = calendar(log)
        self.assertEqual(grid.loc["2026-01-01", "dal"], 2.5)
        self.assertEqual(grid.loc["2026-01-03", "dal"], 0)
        self.assertTrue(pd.isna(grid.loc["2026-01-02", "dal"]))
        self.assertTrue(pd.isna(grid.loc["2026-01-01", "idli"]))

    def test_weekday_mean_and_cutoff_isolation(self):
        dates = pd.date_range("2022-10-01", periods=27)
        grid = pd.DataFrame({"dal": range(1, 28)}, index=dates)
        target = dates[21]
        self.assertEqual(weekday_baseline(grid.dal[:21], target), (1 + 8 + 15) / 3)

        class Recorder:
            def predict_df(self, history, future_df, **kwargs):
                self.inputs = history, future_df
                self.assertions = kwargs
                return future_df.assign(**{"0.1": 0., "0.25": 2.25, "0.5": 5., "0.75": 6.5, "0.9": 10.})

        model = Recorder()
        original = forecast_day(model, grid, target, context=21)
        self.assertEqual(original[0]["plans"], {"lean": 2, "balanced": 5, "buffered": 7})
        self.assertNotIn("actual", original[0])
        before, future = model.inputs
        self.assertTrue((before.timestamp < target).all())
        self.assertNotIn("target", future)
        self.assertEqual(future.timestamp.tolist(), [target])
        grid.loc[target:, "dal"] = 9000
        self.assertEqual(original, forecast_day(model, grid, target, context=21))
        assert_frame_equal(before, model.inputs[0])
        self.assertEqual(forecast_day(model, grid, dates[12], context=21), [])


    def test_forecast_uses_only_whitelisted_as_of_context_and_preserves_unknowns(self):
        history_days = pd.date_range("2024-03-01", periods=2)
        series = pd.Series([1, 5], index=history_days)
        past = {"asOf": "2024-03-01T18:00:00Z", "date": "2024-03-02",
                "features": {"holiday": 0, "temperature_c": 25}}
        future = {"asOf": "2024-03-02T18:00:00Z", "date": "2024-03-03",
                  "features": {"holiday": 1, "festival": "Village fair", "temperature_c": 26,
                               "rain_mm": None, "fake_weather": 300, "sales": 9000}}
        bundle = {"history": [past], "future": future}
        history, tomorrow = model_frame(series, "dal", pd.Timestamp(future["date"]), read_context(bundle))
        self.assertEqual(tomorrow["temperature_c"], 26)
        self.assertEqual(tomorrow["holiday"], 1)
        self.assertEqual(tomorrow["festival"], "Village fair")
        self.assertEqual(history.iloc[-1].temperature_c, 25)
        self.assertTrue(pd.isna(history.iloc[0].temperature_c))
        self.assertFalse({"fake_weather", "sales", "rain_mm"}.intersection(tomorrow))
        with self.assertRaisesRegex(ValueError, "after its forecast cutoff"):
            read_context({"history": [], "future": {**future, "asOf": "2024-03-02T20:00:00Z"}})

    def test_next_only_uses_operator_cutoff_and_hides_future_dish(self):
        log = pd.DataFrame({"date": pd.date_range("2024-03-01", periods=18), "dish": ["dal"] * 17 + ["future"],
                            "quantity": [2] * 17 + [999]})
        # March 16 has no records. No actual or later dish may enter the result.
        log = log.drop(index=15)

        class Inspect:
            def predict_df(model, history, future_df, **_):
                self.assertTrue(pd.isna(history.target.iloc[-1]))
                return future_df.assign(**{"0.1": 0., "0.25": 1., "0.5": 2., "0.75": 3., "0.9": 4.})

        result = next_report(Inspect(), log, "Test ledger", pd.Timestamp("2024-03-16"))
        service = result["nextService"]
        self.assertEqual((service["asOf"], service["date"]), ("2024-03-16", "2024-03-17"))
        self.assertEqual([dish["name"] for dish in service["dishes"]], ["dal"])
        self.assertNotIn("actual", service["dishes"][0])
        self.assertIsNone(result["scorecard"])
        with self.assertRaisesRegex(ValueError, "14 recorded dates"):
            next_report(Inspect(), log, "Test ledger", pd.Timestamp("2024-03-12"))
        with self.assertRaisesRegex(ValueError, "last 3 days"):
            next_report(Inspect(), log, "Test ledger", pd.Timestamp("2024-03-22"))

    def test_policy_evaluation_excludes_missing_sales(self):
        dish = {"name": "dal", "baseline": 3, "median": 4, "low": 1, "high": 8,
                "plans": {"lean": 2, "balanced": 4, "buffered": 6}}
        days = [{"dishes": [{**dish, "actual": actual}]} for actual in [3, 5, None]]
        policies = score(days)["prepPolicies"]
        self.assertEqual(policies["lean"]["shortfall"], 4)
        self.assertEqual(policies["buffered"]["excess"], 4)
        self.assertEqual(policies["balanced"], {"quantile": 0.5, "excess": 1,
                                               "shortfall": 1, "observations": 2, "mae": 1})
        self.assertIsNone(score([])["prepPolicies"]["lean"]["mae"])


if __name__ == "__main__":
    unittest.main()
