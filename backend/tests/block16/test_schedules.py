"""Block 16 B: the hours of the applications of a location and its special days (ТЗ § 4.2.3,
§ 22.1.6; customer's decisions of 01.01.2027)."""

from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.companies.models import WEEKDAYS
from c4rsys.platform.models import AuditEvent
from c4rsys.rentals.models import Rental
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import Scenario, build

pytestmark = pytest.mark.django_db
BKK = ZoneInfo("Asia/Bangkok")


@pytest.fixture
def s(owner: Client) -> Scenario:
    scenario = build(owner)
    post(
        owner,
        f"/api/c/{scenario.cmp}/locations/{scenario.location}/contexts",
        {"type": "service"},
        key(),
    )
    return scenario


def _day() -> date:
    return timezone.now().astimezone(BKK).date() + timedelta(days=3)


def _local(hour: int, day: date | None = None) -> str:
    return datetime.combine(day or _day(), time(hour), tzinfo=BKK).isoformat()


def _week(intervals: list[dict[str, str]]) -> dict[str, list[dict[str, str]]]:
    return {d: list(intervals) for d in WEEKDAYS}


def _location(client: Client, s: Scenario) -> dict[str, Any]:
    found: dict[str, Any] = client.get(f"/api/c/{s.cmp}/locations/{s.location}").json()["location"]
    return found


def _put(client: Client, path: str, body: dict[str, Any]) -> Any:
    return client.put(path, data=body, content_type="application/json", headers=key())


def _context(location: dict[str, Any], kind: str) -> dict[str, Any]:
    found: dict[str, Any] = next(c for c in location["contexts"] if c["type"] == kind)
    return found


def _set(client: Client, s: Scenario, weekly: Any, version: int = 1, kind: str = "rental") -> Any:
    """The week of an application of the location."""
    context = _context(_location(client, s), kind)
    path = f"/api/c/{s.cmp}/locations/{s.location}/contexts/{context['id']}/schedule"
    return _put(client, path, {"weekly": weekly, "expected_version": version})


def _days(client: Client, s: Scenario, exceptions: Any, version: int = 1) -> Any:
    """The special days of the location."""
    body = {"exceptions": list(exceptions), "expected_version": version}
    return _put(client, f"/api/c/{s.cmp}/locations/{s.location}/schedule", body)


def test_the_week_of_an_application_is_changed_with_conflicts_and_journal(
    owner: Client, s: Scenario
) -> None:
    location = _location(owner, s)
    rental_hours = _context(location, "rental")["schedule"]
    assert rental_hours["version"] == 1 and rental_hours["source"] == "own"
    assert rental_hours["own"]["weekly"]["mon"] == [{"from": "00:00", "to": "24:00"}]
    # A booking issued at night and returned in the day.
    booked = post(
        owner,
        f"/api/c/{s.cmp}/bookings",
        {
            "vehicle_card_id": s.vehicle,
            "issue_location_id": s.location,
            "planned_start": _local(3),
            "planned_end": _local(12, _day() + timedelta(days=1)),
        },
        key(),
    )
    assert booked.status_code == 201, booked.content
    rental = booked.json()["rental"]

    response = _set(owner, s, _week([{"from": "09:00", "to": "18:00"}]))
    assert response.status_code == 200, response.content
    body = response.json()
    assert _context(body["location"], "rental")["schedule"]["version"] == 2
    # The other application of the location keeps its week.
    service = _context(body["location"], "service")["schedule"]["own"]
    assert service["weekly"]["mon"] == [{"from": "00:00", "to": "24:00"}]
    conflicts = body["conflicts"]
    assert [(c["object_id"], c["role"]) for c in conflicts] == [(rental["id"], "issue")]
    assert conflicts[0]["context_type"] == "rental"
    # The booking itself is not changed (§ 22.1.6).
    again = Rental.objects.get(pk=rental["id"])
    assert again.planned_start == datetime.fromisoformat(_local(3))
    assert again.version == rental["version"]
    entry = AuditEvent.objects.get(action="location.context_schedule_changed")
    assert entry.before is not None and entry.after is not None
    assert entry.before["weekly"]["mon"] == [{"from": "00:00", "to": "24:00"}]
    assert entry.after["conflicts"] == 1
    # Read again: the same conflict.
    read = owner.get(f"/api/c/{s.cmp}/locations/{s.location}/schedule").json()
    assert len(read["conflicts"]) == 1

    # A stale version is refused; the same week changes nothing.
    stale = _set(owner, s, _week([]), version=1)
    assert stale.status_code == 409, stale.content
    same = _set(owner, s, _week([{"from": "09:00", "to": "18:00"}]), version=2)
    assert same.status_code == 422 and same.json()["error"]["code"] == "NOTHING_CHANGED"
    # A special day of the location opens the night of the issue: no conflict; the day stands
    # in the hours of every application.
    opened = _days(
        owner,
        s,
        [{"date": _day().isoformat(), "intervals": [{"from": "00:00", "to": "24:00"}]}],
    )
    assert opened.status_code == 200, opened.content
    assert opened.json()["conflicts"] == []
    location = opened.json()["location"]
    assert location["schedule"]["version"] == 2
    for kind in ("rental", "service"):
        assert [e["date"] for e in _context(location, kind)["schedule"]["own"]["exceptions"]] == [
            _day().isoformat()
        ]
    assert AuditEvent.objects.filter(action="location.schedule_changed").count() == 1
    # The location has no week of its own, and an application cannot follow it any more.
    path = f"/api/c/{s.cmp}/locations/{s.location}/contexts/{_context(location, 'rental')['id']}"
    gone = owner.delete(
        f"{path}/schedule",
        data={"expected_version": 2},
        content_type="application/json",
        headers=key(),
    )
    assert gone.status_code == 405


def test_a_special_day_closes_every_application(owner: Client, s: Scenario) -> None:
    from tests.service.test_service import _op, _work

    work = _work(owner, s, name="Oil")
    op = _op(owner, s, [work["id"]], planned_start=_local(10), planned_end=_local(12))
    closed = _days(owner, s, [{"date": _day().isoformat(), "intervals": []}])
    assert closed.status_code == 200, closed.content
    assert sorted(c["role"] for c in closed.json()["conflicts"]) == ["end", "start"]
    assert {c["object_id"] for c in closed.json()["conflicts"]} == {op["id"]}


def test_a_new_application_takes_the_week_of_those_in_the_location(
    owner: Client, s: Scenario
) -> None:
    """Customer's decision of 01.01.2027: the week of the applications already in the location
    when they all have the same one; 24/7 when they differ."""
    from c4rsys.companies.models import Company

    company = Company.objects.get(public_id=s.cmp)
    company.modules = sorted({*company.modules, "warehouse", "tyres"})
    company.save(update_fields=["modules"])
    day = [{"from": "09:00", "to": "18:00"}]
    path = f"/api/c/{s.cmp}/locations/{s.location}/contexts"
    # Both have the same week: the third takes it.
    assert _set(owner, s, _week(day)).status_code == 200
    assert _set(owner, s, _week(day), kind="service").status_code == 200
    added = post(owner, path, {"type": "warehouse"}, key())
    assert added.status_code == 201, added.content
    location = _location(owner, s)
    assert _context(location, "warehouse")["schedule"]["own"]["weekly"] == _week(day)
    # They differ: the fourth begins round the clock.
    assert _set(owner, s, _week([]), version=2, kind="service").status_code == 200
    added = post(owner, path, {"type": "tyres"}, key())
    assert added.status_code == 201, added.content
    always = [{"from": "00:00", "to": "24:00"}]
    assert _context(_location(owner, s), "tyres")["schedule"]["own"]["weekly"] == _week(always)


def test_the_former_hours_of_a_location_become_those_of_its_applications(
    owner: Client, s: Scenario
) -> None:
    """The migration of 01.01.2027."""
    from importlib import import_module

    from django.apps import apps

    from c4rsys.companies.models import ActivityContext, ContextSchedule, LocationSchedule

    day = [{"from": "09:00", "to": "18:00"}]
    LocationSchedule.objects.filter(location_id=s.location).update(
        weekly=_week(day), exceptions=[{"date": "2027-01-01", "intervals": []}]
    )
    rental = ActivityContext.objects.get(location_id=s.location, type="rental")
    service = ActivityContext.objects.get(location_id=s.location, type="service")
    ContextSchedule.objects.filter(context=rental).delete()
    ContextSchedule.objects.filter(context=service).update(
        weekly=_week([]),
        exceptions=[
            {"date": "2027-01-01", "intervals": day},
            {"date": "2027-05-01", "intervals": []},
        ],
    )
    import_module("c4rsys.companies.migrations.0055_hours_of_applications").weeks_of_applications(
        apps, None
    )
    # The one that followed the location has its week; the one with its own keeps it.
    assert ContextSchedule.objects.get(context=rental).weekly == _week(day)
    assert ContextSchedule.objects.get(context=service).weekly == _week([])
    assert ContextSchedule.objects.get(context=service).exceptions == []
    # The dates are common: the date of the location stays, the other one joins them.
    assert LocationSchedule.objects.get(location_id=s.location).exceptions == [
        {"date": "2027-01-01", "intervals": []},
        {"date": "2027-05-01", "intervals": []},
    ]


@pytest.mark.parametrize(
    ("weekly", "code"),
    [
        ({"mon": []}, "SCHEDULE_WEEK_INVALID"),
        (_week([{"from": "10:00", "to": "09:00"}]), "SCHEDULE_INTERVAL_EMPTY"),
        (
            _week([{"from": "09:00", "to": "12:00"}, {"from": "11:00", "to": "13:00"}]),
            "SCHEDULE_INTERVALS_OVERLAP",
        ),
        (_week([{"from": "9", "to": "12:00"}]), "SCHEDULE_TIME_INVALID"),
    ],
)
def test_the_week_is_validated(owner: Client, s: Scenario, weekly: Any, code: str) -> None:
    response = _set(owner, s, weekly)
    assert response.status_code == 400, response.content
    assert code in response.content.decode()


@pytest.mark.parametrize(
    ("exceptions", "code"),
    [
        (
            [{"date": "2026-12-01", "intervals": []}, {"date": "2026-12-01", "intervals": []}],
            "SCHEDULE_DATE_REPEATED",
        ),
        ([{"date": "nope", "intervals": []}], "DATE_INVALID"),
    ],
)
def test_the_special_days_are_validated(
    owner: Client, s: Scenario, exceptions: Any, code: str
) -> None:
    response = _days(owner, s, exceptions)
    assert response.status_code == 400, response.content
    assert code in response.content.decode()


def test_schedule_needs_the_right_to_edit_the_location(owner: Client, s: Scenario) -> None:
    rights = [{"type": "grant", "permission": "vehicle.view"}]
    viewer, _ = hire(owner, s.cmp, "viewer@example.com", rights)
    context = _context(_location(owner, s), "rental")
    path = f"/api/c/{s.cmp}/locations/{s.location}/contexts/{context['id']}/schedule"
    response = _put(viewer, path, {"weekly": _week([]), "expected_version": 1})
    assert response.status_code == 403, response.content
    assert _days(viewer, s, []).status_code == 403
    assert viewer.get(f"/api/c/{s.cmp}/locations/{s.location}/schedule").status_code == 403


def test_open_moments_follow_the_local_day_and_exceptions() -> None:
    from c4rsys.companies.schedules import Schedule

    day = date(2026, 12, 7)  # a Monday
    weekly: dict[str, list[dict[str, str]]] = {d: [] for d in WEEKDAYS}
    weekly["mon"] = [{"from": "18:00", "to": "24:00"}]
    schedule = Schedule(weekly, [{"date": "2026-12-14", "intervals": []}])
    at = datetime.combine(day, time(23, 30), tzinfo=BKK)
    assert schedule.is_open(at, "Asia/Bangkok")
    # Midnight after a day open until 24:00 is still inside; the next hour is not.
    assert schedule.is_open(at + timedelta(minutes=30), "Asia/Bangkok")
    assert not schedule.is_open(at + timedelta(hours=1), "Asia/Bangkok")
    # The same moment in UTC is read in the local time of the location.
    assert schedule.is_open(at.astimezone(ZoneInfo("UTC")), "Asia/Bangkok")
    # A closed date overrides the weekday.
    assert not schedule.is_open(at + timedelta(days=7), "Asia/Bangkok")
