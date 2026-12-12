import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd
import torch

from chronos_prep import dish_week


class ChronosPrepTests(unittest.TestCase):
    def test_model_receives_each_eligible_series_and_only_issued_inputs(self):
        dates = pd.date_range("2026-12-01", periods=12)
        history = pd.DataFrame({"rice": 4., "tea": 0., "new": np.nan}, index=dates)
        history.loc[dates[:5], "tea"] = np.nan
        history.loc[dates[:6], "new"] = 3
        def infer(inputs, prediction_length, quantile_levels):
            self.assertEqual(len(inputs), 3)  # rice, tea, and the bill-count series
            self.assertEqual(prediction_length, 7)
            for row in inputs:
                self.assertTrue(np.isnan(row["target"][-1]))  # unclosed service day
                future = row["future_covariates"]
                self.assertEqual(future["listed_holiday"][0], 1)
                self.assertTrue(np.isnan(future["listed_holiday"][1]))
                self.assertEqual(future["rain_mm"][0], 4)
                self.assertTrue(np.isnan(future["rain_mm"][1:]).all())
            return [torch.full((1, 7, len(quantile_levels)), i+.25) for i in range(3)], None
        settings = {"dashboard_days": [
            {"date":"2026-12-14","known_at":"2026-12-01T10:00Z","names":["Event"]},
            {"date":"2026-12-15","known_at":"2026-12-16T10:00Z","names":[]},
        ], "weather":[{"valid_date":"2026-12-14","issued_at":"2026-12-12T10:00Z","rain_mm":4}]}
        with patch("chronos_prep.pipeline") as model:
            model.return_value.predict_quantiles.side_effect = infer
            frame, tickets = dish_week(history, history.rice, dates[-1], "2026-12-14", 7, settings)
            model.return_value.predict_quantiles.assert_called_once()
        self.assertEqual(frame.groupby("item_id").size().to_dict(), {"rice":7,"tea":7})
        self.assertTrue((frame.method_used == "Chronos-2").all())
        self.assertTrue((frame.loc[frame.item_id=="tea","point_estimate"] == 1.25).all())
        self.assertEqual(tickets["2026-12-20"], 2.25)
        with self.assertRaises(ValueError):
            dish_week(history, None, dates[-1], "2026-12-14", 8, {})
