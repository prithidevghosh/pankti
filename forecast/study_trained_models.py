"""Train shared LSTM and boosted-tree demand models in strictly chronological folds.

Study dependencies: pinned forecast environment plus scikit-learn 1.7.2.
No fitted weights or private outlet data are transferred to the production service.
"""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from menu_demand import DAY
from release_backtest import HERE, panels
from scipy.stats import nbinom
from sklearn.ensemble import (
    HistGradientBoostingClassifier,
    HistGradientBoostingRegressor,
)
from study_menu_demand import OUT, simple_plan
from threadpoolctl import threadpool_limits
from torch import nn
from torch.nn import functional as F

SEED = 419
LAGS = 28


def features(history, date, ids):
    dates = pd.date_range(date - LAGS * DAY, periods=LAGS)
    sample = history.reindex(index=dates)
    y = sample[ids].to_numpy(dtype=float).T
    known = np.isfinite(y)
    qty = np.nan_to_num(y)
    daily = sample.sum(axis=1, min_count=1).to_numpy()
    log_traffic = np.nan_to_num(np.log1p(daily))
    phase = 2 * np.pi * date.weekday() / 7
    seq = np.stack(
        [
            np.log1p(qty),
            known,
            np.broadcast_to(log_traffic, y.shape),
            np.broadcast_to(np.isfinite(daily), y.shape),
            np.broadcast_to(dates.weekday == date.weekday(), y.shape),
        ],
        axis=-1,
    )
    fixed = [np.full(len(y), val) for val in (np.sin(phase), np.cos(phase))]
    for w in [7, 28]:
        block, valid = qty[:, -w:], known[:, -w:]
        count = np.maximum(1, valid.sum(axis=1))
        sales = (block > 0).sum(axis=1)
        fixed.extend(
            [
                np.log1p(block.sum(axis=1) / count),
                sales / count,
                np.log1p(block.sum(axis=1) / np.maximum(1, sales)),
                np.log1p(block.max(axis=1)),
                np.full(len(y), log_traffic[-w:].mean()),
            ]
        )
    fixed.extend(np.log1p(qty[:, -lag]) for lag in [1, 7, 14, 21, 28])
    return seq.astype("float32"), np.stack(fixed, axis=1).astype("float32")


class HurdleLSTM(nn.Module):
    def __init__(self, fixed_dim, width):
        super().__init__()
        self.rnn = nn.LSTM(5, width, batch_first=True)
        self.head = nn.Sequential(
            nn.Linear(width + fixed_dim, 32), nn.ReLU(), nn.Linear(32, 3)
        )

    def forward(self, seq, fixed):
        _, (state, _) = self.rnn(seq)
        out = self.head(torch.cat([state[-1], fixed], dim=1))
        return out[:, 0], F.softplus(out[:, 1]) + 0.001, F.softplus(out[:, 2]) + 0.05


def train_models(seq, x, y, width, epochs):
    # A two-part model separates sale occurrence and quantity on a sale day.
    tree_p = HistGradientBoostingClassifier(
        max_iter=100, max_leaf_nodes=15, early_stopping=False, random_state=SEED
    )
    tree_p.fit(x, y > 0)
    positive = y > 0
    excess = np.maximum(0, y[positive] - 1)
    tree_size = HistGradientBoostingRegressor(
        loss="poisson",
        max_iter=100,
        max_leaf_nodes=15,
        early_stopping=False,
        random_state=SEED,
    )
    tree_size.fit(x[positive], np.maximum(0.001, excess))
    fit = tree_size.predict(x[positive])
    dispersion = np.clip(
        ((excess - fit) ** 2 - fit).sum() / max(0.001, np.square(fit).sum()), 0.01, 10
    )
    torch.manual_seed(SEED)
    model = HurdleLSTM(x.shape[1], width)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.003)
    features_seq, features_tab, response = map(torch.from_numpy, (seq, x, y))
    generator = torch.Generator().manual_seed(SEED)
    for _ in range(epochs):
        for idx in torch.randperm(len(y), generator=generator).split(256):
            z, mu, shape = model(features_seq[idx], features_tab[idx])
            truth = response[idx]
            sold = truth > 0
            excess = (truth - 1).clamp_min(0)
            dist = torch.distributions.NegativeBinomial(
                total_count=shape, logits=torch.log(mu / shape), validate_args=False
            )
            loss = (
                F.binary_cross_entropy_with_logits(z, sold.float(), reduction="none")
                - sold.float() * dist.log_prob(excess)
            ).mean()
            optimizer.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 5)
            optimizer.step()
    return model.eval(), tree_p, tree_size, 1.0 / dispersion


def issue(models, seq, x, budget):
    lstm, tree_p, tree_size, tree_shape = models
    with torch.no_grad():
        z, mu, shape = lstm(torch.from_numpy(seq), torch.from_numpy(x))
    for name, prob, excess, r in [
        ("LSTM", z.sigmoid().numpy(), mu.numpy(), shape.numpy()),
        (
            "boosted trees",
            tree_p.predict_proba(x)[:, 1],
            tree_size.predict(x),
            tree_shape,
        ),
    ]:
        success = r / (r + excess)
        mean = prob * (1 + excess)
        median = np.where(
            prob > 0.5,
            1
            + nbinom.ppf(
                np.clip(1 - 0.5 / np.maximum(1e-8, prob), 1e-9, 1 - 1e-9), r, success
            ),
            0,
        )
        # Each candidate unit gets its marginal probability of serving one portion.
        cap = min(int(budget), int(np.max(nbinom.ppf(0.99999, r, success))) + 2)
        if cap:
            units = np.arange(1, cap + 1)
            likelihood = prob[:, None] * nbinom.sf(
                units[None, :] - 2, np.asarray(r).reshape(-1, 1), success[:, None]
            )
            rank = np.argsort(-likelihood, axis=None, kind="stable")[: int(budget)]
            prep = np.bincount(rank // cap, minlength=len(mean))
        else:
            prep = np.zeros(len(mean))
        yield name, mean, median, prep


def run(root, jalgaon, larger_lstm=False):
    width, epochs = (48, 16) if larger_lstm else (24, 8)
    torch.set_num_threads(2)
    outlets = {}
    tasks = []
    for ds, name, panel, *_ in panels(root, jalgaon):
        dates = panel.dropna(how="all").index
        blocks = [("release", dates[-7:])]
        if len(dates) >= 77:
            blocks.append(("earlier", dates[-42:-28]))
        outlets[name] = (panel, min(days[0] for _, days in blocks))
        tasks.extend(
            (d.year, ds, name, tag, d, days[0] - 56 * DAY)
            for tag, days in blocks
            for d in days
        )
    results = []
    for year in sorted({row[0] for row in tasks}):
        fold = [row for row in tasks if row[0] == year]
        cutoff = min(row[4] for row in fold)
        pool = []
        rng = np.random.default_rng(SEED)
        for name, (panel, first_test) in outlets.items():
            prior = panel.loc[: min(cutoff, first_test) - DAY].dropna(how="all")
            # Bound training per outlet, preserve actual class frequency by random sampling.
            for date in prior.index[-160:]:
                hist = panel.loc[date - 56 * DAY : date - DAY]
                ids = hist.columns[(hist.count() >= 7) & panel.loc[date].notna()]
                if not len(ids):
                    continue
                ids = ids.take(rng.choice(len(ids), min(40, len(ids)), replace=False))
                seq, tab = features(hist, date, ids)
                pool.append((seq, tab, panel.loc[date, ids].to_numpy(dtype="float32")))
        seq, tab, y = (np.concatenate(part) for part in zip(*pool))
        selected = rng.choice(len(y), min(40000, len(y)), replace=False)
        models = train_models(seq[selected], tab[selected], y[selected], width, epochs)
        print(year, cutoff.date(), len(selected), "training dish-days", flush=True)
        for _, ds, name, tag, date, start in fold:
            panel = outlets[name][0]
            hist = panel.loc[start : date - DAY]
            ids = hist.columns[hist.count() >= 7]
            seq, tab = features(hist, date, ids)
            budget = simple_plan(hist).sum()
            actual = panel.loc[date, ids].to_numpy()
            known = np.isfinite(actual)
            y = actual[known]
            if not len(y):
                continue
            for model, mean, median, prep in issue(models, seq, tab, budget):
                p, q = median[known], prep[known]
                results.append(
                    {
                        "dataset": ds,
                        "outlet": name,
                        "date": str(date.date()),
                        "window": tag,
                        "model": model,
                        "training_cutoff": str(cutoff.date()),
                        "training_rows": len(selected),
                        "n": len(y),
                        "actual": y.sum(),
                        "menu_actual": panel.loc[date].sum(),
                        "expected": mean.sum(),
                        "absolute": abs(p - y).sum(),
                        "mean_absolute": abs(mean[known] - y).sum(),
                        "outlet_absolute": abs(mean.sum() - panel.loc[date].sum()),
                        "filled": np.minimum(q, y).sum(),
                        "surplus": np.maximum(q - y, 0).sum(),
                    }
                )
        pd.DataFrame(results).to_csv(
            OUT / ("larger-lstm.csv" if larger_lstm else "trained-models.csv"),
            index=False,
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=HERE / "daily.csv")
    parser.add_argument(
        "--larger-lstm",
        action="store_true",
        help="Double recurrent width and training epochs on the same rows",
    )
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    with threadpool_limits(2):
        run(args.root, args.jalgaon, args.larger_lstm)
