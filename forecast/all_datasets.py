"""Run the active Delhi and Jalgaon dish forecast evaluation."""
import argparse
from pathlib import Path

from study_dish_chronos_band import run

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".data/rebuild"))
    parser.add_argument("--jalgaon", type=Path, default=Path("forecast/daily.csv"))
    parser.add_argument("--output", type=Path, default=Path(".data/forecast-evaluation"))
    args = parser.parse_args()
    run(args.root, args.jalgaon, args.output)
