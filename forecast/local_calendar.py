"""As-issued calendar extensions, available to both validation and live forecasts."""

from dataclasses import dataclass
from functools import lru_cache
import json
import numpy as np
import pandas as pd


@dataclass(frozen=True)
class CalendarSettings:
    country: str = "IN"
    state: str | None = None
    events_json: str = "[]"
    weather_json: str = "[]"
    dashboard_json: str = "[]"
    cutoff: int = 4
    timezone: str = "Asia/Kolkata"

    @classmethod
    def from_settings(cls, settings):
        return cls(
            settings.get("country", "IN"),
            settings.get("state"),
            json.dumps(settings.get("events", []), sort_keys=True),
            json.dumps(settings.get("weather", []), sort_keys=True),
            json.dumps(settings.get("dashboard_days", []), sort_keys=True),
            settings.get("cutoff", 4),
            settings.get("timezone", "Asia/Kolkata"),
        )


@lru_cache(maxsize=64)
def official(country, state, year):
    import holidays

    base = holidays.country_holidays(country, years=[year - 1, year, year + 1])
    if state and state in base.subdivisions:
        return holidays.country_holidays(
            country, subdiv=state, years=[year - 1, year, year + 1]
        )
    return base


def features(dates, origin, settings):
    holidays = official(settings.country, settings.state, dates[-1].year)
    previous = dates - pd.Timedelta(days=1)
    following = dates + pd.Timedelta(days=1)
    flags = {
        "state_holiday": [d.date() in holidays for d in dates],
        "bridge": [
            d.weekday() < 5
            and d.date() not in holidays
            and (
                (p.weekday() >= 5 and f.date() in holidays)
                or (f.weekday() >= 5 and p.date() in holidays)
            )
            for d, p, f in zip(dates, previous, following)
        ],
    }
    cutoff = decision_instant(origin, settings)
    # Published dashboard dates take priority over the generic holiday library.
    dashboard = {
        row["date"]: row["names"]
        for row in json.loads(settings.dashboard_json)
        if pd.Timestamp(row["known_at"]).tz_convert("UTC") < cutoff
    }
    if dashboard:
        holidays_today = []
        official_names = []
        for d in dates:
            names = dashboard.get(d.date().isoformat())
            if names is None:
                names = [holidays[d.date()]] if d.date() in holidays else []
            holidays_today.append(bool(names))
            official_names.append(" ".join(names).casefold())
        flags["state_holiday"] = holidays_today
        flags["listed_festival"] = [
            any(
                term in name
                for term in (
                    "holi",
                    "diwali",
                    "puja",
                    "pujo",
                    "eid",
                    "id-ul",
                    "idul",
                    "dussehra",
                    "christmas",
                    "jatra",
                    "sankranti",
                    "shivratri",
                )
            )
            for name in official_names
        ]
    # Record when an owner or official source first knew an event. Unknown future
    # events must not even introduce a new feature name at an earlier origin.
    for event in json.loads(settings.events_json):
        key = event["kind"]
        if key not in {
            "festival",
            "fasting",
            "campus_break",
            "exam",
            "local_event",
            "planned_closure",
        }:
            raise ValueError("Unrecognized calendar feature")
        if (
            pd.Timestamp(event["known_on"]).normalize()
            > pd.Timestamp(origin).normalize()
        ):
            continue
        start, end = pd.Timestamp(event["start"]), pd.Timestamp(event["end"])
        if end < start:
            raise ValueError("Invalid event dates")
        column = (
            key + "_" + event["name"]
            if key in {"festival", "fasting", "local_event"}
            else key
        )
        flags[column] = np.asarray(
            flags.get(column, np.zeros(len(dates), dtype=bool))
        ) | ((dates >= start) & (dates <= end))
    return {k: np.asarray(v, dtype="float32") for k, v in flags.items()}


def decision_instant(origin, settings):
    return (
        (pd.Timestamp(origin) + pd.Timedelta(days=1, hours=settings.cutoff))
        .tz_localize(settings.timezone)
        .tz_convert("UTC")
    )


def issued_weather(dates, origin, settings):
    """Select the latest archived forecast available at the historical decision time."""
    records = pd.DataFrame(json.loads(settings.weather_json))
    if records.empty:
        return {}
    fields = [
        k
        for k in (
            "rain_mm",
            "temperature_c",
            "rain_probability",
            "temp_min",
            "temp_max",
            "humidity",
        )
        if k in records
    ]
    if not fields or not {"valid_date", "issued_at"}.issubset(records):
        raise ValueError(
            "Expected archived weather issue times, dates and weather fields"
        )
    records["valid_date"] = pd.to_datetime(records.valid_date)
    records["issued_at"] = pd.to_datetime(records.issued_at, utc=True, format="mixed")
    cutoff = decision_instant(origin, settings)
    # Historical context must also use a vintage from before its target service.
    service_start = (
        (records.valid_date + pd.Timedelta(hours=settings.cutoff))
        .dt.tz_localize(settings.timezone)
        .dt.tz_convert("UTC")
    )
    eligible = records[
        (records.issued_at < cutoff) & (records.issued_at < service_start)
    ]
    frame = (
        eligible.sort_values("issued_at")
        .drop_duplicates("valid_date", keep="last")
        .set_index("valid_date")
        .reindex(dates)
    )
    return {
        key: pd.to_numeric(frame[key], errors="raise").to_numpy(dtype="float32")
        for key in fields
        if frame[key].notna().any()
    }
