"""The board of the dashboard «Rental»: what is to be done today (customer's decision of
26.12.2026; ТЗ § 21.8.3)."""

from collections.abc import Iterator
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest import mock

import pytest
from django.db.backends.postgresql.psycopg_any import DateTimeTZRange
from django.test import Client
from django.utils import timezone

from c4rsys.fleet.models import VehicleCard
from c4rsys.rentals.models import Rental
from c4rsys.reports import rental_now
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import BKK, Scenario, add_location, add_vehicle, issue

pytestmark = pytest.mark.django_db

# The bookings are made by the real clock, for tomorrow; the board is read at noon of that day.
NOON = (timezone.now().astimezone(BKK) + timedelta(days=1)).replace(
    hour=12, minute=0, second=0, microsecond=0
)


@pytest.fixture(autouse=True)
def board_clock() -> Iterator[None]:
    with mock.patch.object(rental_now, "timezone", SimpleNamespace(now=lambda: NOON)):
        yield


def _at(hours: float) -> datetime:
    return NOON + timedelta(hours=hours)


def _book(user: Client, s: Scenario, vehicle: str, start: float, **data: Any) -> dict[str, Any]:
    body = {
        "vehicle_card_id": vehicle,
        "planned_start": _at(start).isoformat(),
        "planned_end": _at(start + 72).isoformat(),
        "issue_location_id": s.location,
        **data,
    }
    response = post(user, f"/api/c/{s.cmp}/bookings", body, key())
    assert response.status_code == 201, response.content
    rental: dict[str, Any] = response.json()["rental"]
    return rental


def _issue(user: Client, s: Scenario, vehicle: str, end: float) -> dict[str, Any]:
    response = issue(
        user,
        s,
        vehicle_card_id=vehicle,
        actual_start=(timezone.now() - timedelta(days=2)).isoformat(),
        planned_end=_at(end).isoformat(),
    )
    assert response.status_code == 201, response.content
    rental: dict[str, Any] = response.json()["rental"]
    return rental


def _board(user: Client, s: Scenario) -> dict[str, Any]:
    response = user.get(f"/api/c/{s.cmp}/reports/rental/now")
    assert response.status_code == 200, response.content
    found: dict[str, Any] = response.json()
    return found


def _names(column: dict[str, Any]) -> list[str]:
    return [x["vehicle_name"] for x in column["items"]]


def test_what_is_to_be_done_today(owner: Client, s: Scenario) -> None:
    def car(name: str) -> str:
        return add_vehicle(owner, s, s.location, name)

    today, missed, tomorrow = car("Today"), car("Missed"), car("Tomorrow")
    due, late, night = car("Due"), car("Late"), car("Night")
    _book(owner, s, today, 2, client_id=s.client)
    _book(owner, s, missed, -3, contact="Somchai, +66 81")
    _book(owner, s, tomorrow, 24)
    _issue(owner, s, due, 3)
    _issue(owner, s, late, -20)
    _book(owner, s, late, 4)
    _issue(owner, s, night, 13)  # one in the morning of the next day
    board = _board(owner, s)

    # The one not issued in time stays on the board; the late vehicle is not back for its booking.
    assert _names(board["issue"]) == ["Missed", "Today", "Late"]
    first, second, third = board["issue"]["items"]
    assert (first["late"], first["client"], first["booking"]) == (True, "Somchai, +66 81", True)
    assert (second["late"], second["client"]) == (False, "Ivan Petrov")
    assert (second["location"], second["zone"]) == ("Phuket", "Asia/Bangkok")
    assert (second["vehicle_state"], third["vehicle_state"]) == (None, "rented")
    assert _names(board["back"]) == ["Due"]
    assert _names(board["late"]) == ["Late"]
    [overdue] = board["late"]["items"]
    assert datetime.fromisoformat(overdue["next_booking"]) == _at(4)
    # The vehicle of the scenario and the one booked for tomorrow stand free.
    assert board["free"]["count"] == 2
    assert set(_names(board["free"])) == {"Toyota Yaris", "Tomorrow"}
    [booked] = [x for x in board["free"]["items"] if x["vehicle_name"] == "Tomorrow"]
    assert datetime.fromisoformat(booked["next_booking"]) == _at(24)


def test_the_longest_idle_stand_first(owner: Client, s: Scenario) -> None:
    returned = add_vehicle(owner, s, s.location, "Returned")
    fresh = add_vehicle(owner, s, s.location, "Fresh")
    lent = _issue(owner, s, returned, 3)
    start = Rental.objects.get(pk=lent["id"]).actual_start
    Rental.objects.filter(pk=lent["id"]).update(
        state="returned",
        actual_end=_at(-24),
        actual_period=DateTimeTZRange(start, _at(-24)),
        return_location_id=s.location,
        return_place_kind="location",
    )
    cards = VehicleCard.objects.filter(company__public_id=s.cmp)
    cards.exclude(pk=fresh).update(created_at=_at(-240))
    cards.filter(pk=fresh).update(created_at=_at(-2))
    free = _board(owner, s)["free"]
    assert [(x["vehicle_name"], datetime.fromisoformat(x["since"])) for x in free["items"]] == [
        ("Toyota Yaris", _at(-240)),
        ("Returned", _at(-24)),
        ("Fresh", _at(-2)),
    ]
    # The column shows the first of them and counts all.
    with mock.patch.object(rental_now, "FREE_SHOWN", 1):
        free = _board(owner, s)["free"]
    assert (free["count"], len(free["items"])) == (3, 1)


def test_client_vehicles_are_not_free(owner: Client, s: Scenario) -> None:
    VehicleCard.objects.filter(pk=s.vehicle).update(relation="client", accounting_location=None)
    assert _board(owner, s)["free"] == {"count": 0, "items": []}


def test_board_follows_the_rights(owner: Client, s: Scenario) -> None:
    add_location(owner, s.cmp, "Kata")
    _book(owner, s, s.vehicle, 2, client_id=s.client)
    reports = {"type": "grant", "permission": "reports.view"}
    rentals = {"type": "grant", "permission": "rental.view"}
    viewer, _ = hire(owner, s.cmp, "v@example.com", [reports, rentals])
    board = _board(viewer, s)
    [row] = board["issue"]["items"]
    # Without the list of the clients — no name; without the vehicles — no column of the free.
    assert row["client"] is None and board["free"] is None
    for email, rights in (("r@example.com", [reports]), ("w@example.com", [rentals])):
        user, _ = hire(owner, s.cmp, email, rights)
        assert user.get(f"/api/c/{s.cmp}/reports/rental/now").status_code == 403
