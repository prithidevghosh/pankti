"""Source adapters for the evaluation exports; keep identifiable raw orders out of Git."""

import zipfile
import pandas as pd
from engine import data_panel, day_of_service


def load(root, dataset):
    if dataset == "delhi":
        raw = pd.read_csv(root / "delhi.csv")
        if raw["Order ID"].duplicated().any():
            raise ValueError("Duplicate Delhi orders")
        raw = raw.loc[
            raw["Order Status"].eq("Delivered")
            & raw["Restaurant name"].isin(["Aura Pizzas", "Swaad"])
        ].copy()
        raw["outlet"] = raw["Restaurant name"] + " - " + raw.Subzone
        raw["date"] = day_of_service(
            pd.to_datetime(
                raw["Order Placed At"], format="%I:%M %p, %B %d %Y"
            ).dt.tz_localize("Asia/Kolkata")
        )
        raw["entries"] = raw["Items in order"].str.split(r", (?=\d+ x )", regex=True)
        rows = raw.explode("entries")
        rows[["quantity", "dish"]] = rows.entries.str.extract(r"^(\d+) x (.+)$")
        rows = rows.rename(columns={"Order ID": "order"})
        # Boundary calendar days lack a complete 04:00-to-04:00 observation window.
        rows = rows.loc[rows.date.between("2024-09-01", "2025-01-30")].copy()
    elif dataset == "london":
        with zipfile.ZipFile(root / "london.zip") as z:
            rows = pd.concat(
                [
                    pd.read_csv(z.open(f"restaurant-{n}-orders.csv"), encoding="latin1")
                    .rename(columns={"Order ID": "Order Number"})
                    .assign(outlet=f"London {n}")
                    for n in (1, 2)
                ]
            )
        rows = (
            rows.drop_duplicates().copy()
        )  # Exact repeated export rows; no source line ID.
        rows = rows.rename(
            columns={
                "Item Name": "dish",
                "Quantity": "quantity",
                "Order Number": "order",
            }
        )
        # London export records local wall-clock times with no UTC offset.
        stamps = pd.to_datetime(rows["Order Date"], format="%d/%m/%Y %H:%M")
        rows["date"] = (stamps - pd.Timedelta(hours=4)).dt.normalize()
    elif dataset == "balaji":
        with zipfile.ZipFile(root / "balaji.zip") as z:
            rows = pd.read_csv(z.open("Balaji Fast Food Sales.csv")).rename(
                columns={"item_name": "dish", "order_id": "order"}
            )
        rows["outlet"] = "Balaji"
        rows["date"] = pd.to_datetime(
            rows.date.str.replace("-", "/"), format="%m/%d/%Y"
        )
    elif dataset == "indonesia":
        with zipfile.ZipFile(root / "indonesia-all.zip") as z:
            rows = pd.read_csv(
                z.open("Anonymous Transactional Dataset/Transactions.csv")
            )
        if rows.ReceiptNumber.duplicated().any():
            raise ValueError("Duplicate receipt ID")
        rows["dish"] = rows.Items.str.split(", ")
        if not rows.dish.str.len().eq(rows.TotalItem).all():
            raise ValueError("Item count disagrees with receipt total")
        rows["date"] = (
            pd.to_datetime(rows.Date + " " + rows.Time) - pd.Timedelta(hours=4)
        ).dt.normalize()
        rows = (
            rows.explode("dish")
            .assign(quantity=1)
            .rename(columns={"Outlet": "outlet", "ReceiptNumber": "order"})
        )
    else:
        raise ValueError(dataset)
    if rows[["quantity", "dish", "date", "order", "outlet"]].isna().any().any():
        raise ValueError("Missing required fields")
    rows["quantity"] = pd.to_numeric(rows.quantity, errors="raise")
    if (rows.quantity < 0).any() or (rows.date > pd.Timestamp.today()).any():
        raise ValueError("Invalid sale date or quantity")
    rows["dish"] = (
        rows.dish.str.strip().str.lower().str.replace(r"\s+", " ", regex=True)
    )
    for outlet, part in rows.groupby("outlet"):
        panel = data_panel(
            part.groupby(["date", "dish"], as_index=False).quantity.sum()
        )
        yield outlet, panel, part.groupby("date").order.nunique().reindex(panel.index)
