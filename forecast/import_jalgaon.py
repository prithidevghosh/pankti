"""Fetch the case study's public sales sheet and build a local daily replay input."""

import csv
from collections import Counter
from datetime import datetime
import hashlib
import io
from pathlib import Path
from urllib.request import urlopen

URL = (
    "https://docs.google.com/spreadsheets/d/"
    "166d5hXjMUtkxZ4l7YrVyD1bl8Q2hPJRx1ObYTAcoEGE/"
    "gviz/tq?tqx=out:csv&sheet=Sales%20Data"
)
SOURCE_SHA256 = "0b5858d261c6ac71942f23768ab088929247f29e07f3ff0377aa3611d8fe1c0c"


def group_dine_in(rows):
    portions = Counter()
    order_ids = set()
    count = 0
    for row in rows:
        if row["Order Method"].strip() != "Dine_In":
            continue
        day = datetime.strptime(row["Date"], "%m/%d/%Y").date().isoformat()
        dish = row["Menu"].strip()
        quantity = int(row["Quantity"])
        if not dish or quantity <= 0:
            raise ValueError(f"Invalid sales line on order {row['OrderID']}")
        portions[day, dish] += quantity
        order_ids.add(row["OrderID"])
        count += 1
    return portions, order_ids, count


def main():
    with urlopen(URL, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise ValueError("Sales sheet differs from the verified case study snapshot.")
    rows = list(csv.DictReader(io.StringIO(data.decode("utf-8-sig"))))
    portions, order_ids, count = group_dine_in(rows)
    destination = Path(__file__).with_name("daily.csv")
    with destination.open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(["date", "dish", "quantity"])
        for (day, dish), quantity in sorted(portions.items()):
            writer.writerow([day, dish, quantity])
    print(f"{count} dine-in lines from {len(rows)} source lines; {len(order_ids)} distinct order IDs; "
          f"{len(portions)} observed dish-days; {sum(portions.values())} portions.")


if __name__ == "__main__":
    main()
