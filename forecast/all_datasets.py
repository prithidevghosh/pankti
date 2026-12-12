"""Run the entire Pankti food-source acceptance matrix from the repository root."""

import argparse
from pathlib import Path

from import_jalgaon import main as import_jalgaon
from rare_backtest import run as run_matched
from rare_other_sources import run as run_other
from rare_report import write, check_target
from rare_serving_replay import run as run_service
from revision_backtest import ROOT, DATASETS
from run_study import acquire


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--kolkata", type=Path, default=ROOT / "earlier" / "kolkata.xlsx"
    )
    parser.add_argument(
        "--bistro", type=Path, default=ROOT / "earlier" / "bistro-orders"
    )
    parser.add_argument("--check-target", action="store_true")
    args = parser.parse_args()
    if not args.kolkata.is_file() or not list(args.bistro.glob("*.xlsx")):
        parser.error(
            "Supply --kolkata WORKBOOK and --bistro ORDER_FOLDER. The sources are linked in forecast/benchmarks/kolkata/README.md."
        )
    acquire(ROOT)
    if not Path("forecast/daily.csv").is_file():
        import_jalgaon()
    run_matched([*DATASETS, "delhi-december"])
    run_other(args.kolkata, args.bistro)
    run_service()
    write()
    if args.check_target:
        check_target()


if __name__ == "__main__":
    main()
