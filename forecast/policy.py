"""Select methods and calibrate from completed, earlier forecast errors."""

import numpy as np
from engine import BASES, LEVELS


def select(valid, modes, h):
    from evaluate_service import dm, metrics

    def loss(method):
        value = metrics(valid, method)["mase"]
        return value if np.isfinite(value) else np.inf

    baseline = min(BASES, key=loss)
    winner = baseline
    for candidate in modes:
        delta = (
            (
                (valid[candidate] - valid.actual) ** 2
                - (valid[winner] - valid.actual) ** 2
            )
            .groupby(valid.date)
            .mean()
        )
        if loss(candidate) < loss(winner) and delta.mean() < 0 and dm(delta, h) < 0.05:
            winner = candidate
    adjustment = []
    for level in LEVELS:
        column = f"{winner}_{level}" if winner in modes else winner
        adjustment.append(
            float(
                (valid.actual - valid[column]).quantile(level, interpolation="higher")
            )
        )
    return baseline, winner, adjustment


def apply_policy(raw, offsets):
    adjusted = np.maximum(0, raw + np.asarray(offsets))
    # Keep the independently calibrated default ordering decision exactly fixed.
    # Repair crossings on either side without moving its q85 threshold.
    anchor = LEVELS.tolist().index(0.85)
    lower = np.minimum.accumulate(adjusted[..., : anchor + 1][..., ::-1], axis=-1)[
        ..., ::-1
    ]
    upper = np.maximum.accumulate(adjusted[..., anchor:], axis=-1)
    return np.concatenate([lower[..., :-1], upper], axis=-1)
