"""Refresh the reviewed-year state calendar snapshot from the National Portal of India."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

PORTAL = "https://www.india.gov.in/calendar"
HERE = Path(__file__).resolve().parent


def read(url, body=None):
    request = Request(url, data=json.dumps(body).encode() if body else None,
                      headers={"Content-Type": "application/json", "User-Agent": "Pankti-calendar/1"})
    with urlopen(request, timeout=30) as response:
        return response.read().decode()


def jurisdictions():
    html = read(PORTAL + "/west-bengal")
    chunks = [json.loads(item) for item in re.findall(
        r'<script>self\.__next_f\.push\((\[.*?\])\)</script>', html)]
    page_data = "".join(item[1] for item in chunks if len(item) > 1 and isinstance(item[1], str))
    pattern = (r'\{"title":"[^"]+","is_union_territory":(?:true|false),'
               r'"holidayUrl":"[^"]*","alias":"[^"]+","lgd_code":\d+\}')
    records = {row["alias"]: row for row in map(json.loads, re.findall(pattern, page_data))}
    if len(records) != 36:
        raise ValueError("Official jurisdiction directory changed; inspect before publishing.")
    return list(records.values())


def import_year(year):
    def lookup(region):
        params = {"year": year, "lgdCode": region["lgd_code"], "pageSize": 100}
        payload = {"dataval": {"querytype": "getStateHolidays", "variables": params}}
        items = json.loads(read(PORTAL + "/api", payload))["resultdata"]["data"]["getStateHolidays"]["data"]
        if len(items) >= 100:
            raise ValueError("Calendar page may be truncated: " + region["title"])
        events = []
        for row in items:
            fields = row["attributes"]
            day = date.fromisoformat(fields["date"])
            name = fields["title"].strip()
            if day.year != year or not name:
                raise ValueError("Invalid state calendar event in " + region["title"])
            events.append({"date": day.isoformat(), "name": name, "type": fields["holiday_type"]})
        return {"region": region["title"], "slug": region["alias"], "source": PORTAL + "/" + region["alias"],
                "lgd": region["lgd_code"], "coverage": "published-list" if events else "unavailable",
                "events": sorted(events, key=lambda e: (e["date"], e["name"]))}

    with ThreadPoolExecutor(max_workers=4) as workers:
        records = sorted(workers.map(lookup, jurisdictions()), key=lambda r: r["region"])
    output = HERE / f"india-{year}.json"
    checked = datetime.now(timezone.utc).isoformat(timespec="seconds")
    snapshot = {"year": year, "retrievedAt": checked, "regions": records}
    tmp = output.with_suffix(".tmp")
    tmp.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(output)
    print(f"{year}: {len(records)} jurisdictions, {sum(len(r['events']) for r in records)} records.")
    print("Missing:", [r["region"] for r in records if not r["events"]])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("year", type=int)
    import_year(parser.parse_args().year)
