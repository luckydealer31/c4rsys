"""The schedule of the posts (customer's decision of 25.12.2026): what takes a post and when, the
conflict of a late work with the next record (§ 16.2.4), the post freed by the last work (§ 16.3.5)
taking new records."""

from datetime import timedelta
from typing import Any
from urllib.parse import quote

import pytest
from django.test import Client

from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import NOW, Scenario, add_vehicle
from tests.service.test_service import _at, _code, _do, _done, _ok, _op, _operation, _work

pytestmark = pytest.mark.django_db


def _post(owner: Client, s: Scenario, name: str) -> str:
    response = post(
        owner, f"/api/c/{s.cmp}/service/posts", {"location_id": s.location, "name": name}, key()
    )
    assert response.status_code == 201, response.content
    found: str = response.json()["post"]["id"]
    return found


def _get(client: Client, s: Scenario, days: int = 7) -> Any:
    start = quote((NOW - timedelta(days=1)).isoformat())
    end = quote((NOW + timedelta(days=days)).isoformat())
    return client.get(f"/api/c/{s.cmp}/service/schedule?from={start}&to={end}")


def _schedule(client: Client, s: Scenario) -> dict[int, dict[str, Any]]:
    response = _get(client, s)
    assert response.status_code == 200, response.content
    return {r["number"]: r for r in response.json()["records"]}


def _hours(record: dict[str, Any]) -> tuple[float, float]:
    from datetime import datetime

    begin, end = (
        (datetime.fromisoformat(record[k]) - NOW).total_seconds() / 3600 for k in ("start", "end")
    )
    return begin, end


def test_late_work_meets_the_next_record(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    lift = _post(owner, s, "Lift 1")
    first = _op(owner, s, [oil["id"]], post_id=lift, planned_start=_at(-4), planned_end=_at(-1))
    second = _op(
        owner,
        s,
        [oil["id"]],
        vehicle_card_id=add_vehicle(owner, s, s.location, "Honda Click"),
        post_id=lift,
        planned_start=_at(-0.5),
        planned_end=_at(2),
    )
    third = _op(
        owner,
        s,
        [oil["id"]],
        vehicle_card_id=add_vehicle(owner, s, s.location, "Honda Wave"),
        post_id=lift,
        planned_start=_at(3),
        planned_end=_at(4),
    )
    # Nobody has come yet: every record stands at its plan, and there is nothing to conflict with.
    found = _schedule(owner, s)
    assert _hours(found[first["number"]]) == (-4, -1)
    assert [r["held_by"] for r in found.values()] == [None, None, None]

    # The first vehicle came an hour late and is still on the post: it takes it until now, and
    # the next record meets it. The one after that does not.
    first = _ok(_do(owner, s, first, "accept", accepted_at=_at(-3), post_id=lift))
    found = _schedule(owner, s)
    assert _hours(found[first["number"]]) == (-3, 0)
    assert [r["until_now"] for r in found.values()] == [True, False, False]
    held = {"id": first["id"], "number": first["number"]}
    assert found[second["number"]]["held_by"] == held
    assert found[second["number"]]["planned_start"] is not None
    assert found[third["number"]]["held_by"] is None

    # The next record is not cancelled by itself; the employee moves it, and the conflict is gone.
    moved = _ok(
        _do(owner, s, second, "plan", planned_start=_at(5), planned_end=_at(6), post_id=lift)
    )
    assert _schedule(owner, s)[moved["number"]]["held_by"] is None


def test_post_freed_by_the_last_work_takes_a_new_record(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    lift = _post(owner, s, "Lift 1")
    first = _op(owner, s, [oil["id"]], post_id=lift, planned_start=_at(-4), planned_end=_at(6))
    first = _ok(_do(owner, s, first, "accept", accepted_at=_at(-4), post_id=lift))
    record = _schedule(owner, s)[first["number"]]
    assert _hours(record) == (-4, 6) and record["until_now"] is False
    second = add_vehicle(owner, s, s.location, "Honda Click")
    plan = {"post_id": lift, "planned_start": _at(2), "planned_end": _at(3)}
    taken = _operation(owner, s, [oil["id"]], vehicle_card_id=second, **plan)
    assert _code(taken) == "POST_NOT_AVAILABLE"

    # The only work is done an hour ago: the post is free from then on (§ 16.3.5), though the
    # operation itself is not finished yet and was planned for longer.
    first = _done(owner, s, first)
    assert first["state"] == "in_progress" and first["post_released_at"] is not None
    assert _hours(_schedule(owner, s)[first["number"]]) == (-4, -1)
    new = _op(owner, s, [oil["id"]], vehicle_card_id=second, **plan)
    assert _hours(_schedule(owner, s)[new["number"]]) == (2, 3)

    # The first vehicle does not come back onto the post over the record made meanwhile.
    back = _do(owner, s, first, "place", post_id=lift)
    assert _code(back) == "POST_NOT_AVAILABLE"


def test_general_zone_and_operations_without_a_time(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    waiting = _op(owner, s, [oil["id"]])
    zone = _op(
        owner,
        s,
        [oil["id"]],
        vehicle_card_id=add_vehicle(owner, s, s.location, "Honda Click"),
        planned_start=_at(24),
        planned_end=_at(26),
    )
    found = _get(owner, s).json()
    assert [(r["number"], r["post_id"]) for r in found["records"]] == [(zone["number"], None)]
    assert [r["number"] for r in found["without_time"]] == [waiting["number"]]

    # Accepted without a plan, it stands in the zone from then on and until now.
    waiting = _ok(_do(owner, s, waiting, "accept", accepted_at=_at(-2)))
    found = _get(owner, s).json()
    assert found["without_time"] == []
    assert _hours(found["records"][0]) == (-2, 0)

    # A cancelled record takes nothing.
    _ok(_do(owner, s, zone, "cancel", reason="not needed"))
    assert set(_schedule(owner, s)) == {waiting["number"]}


def test_schedule_is_shown_by_the_right_to_the_service(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    op = _op(owner, s, [oil["id"]], planned_start=_at(1), planned_end=_at(2))
    seen, _ = hire(
        owner, s.cmp, "mech@example.com", [{"type": "grant", "permission": "service.view"}]
    )
    assert set(_schedule(seen, s)) == {op["number"]}
    other, _ = hire(
        owner, s.cmp, "other@example.com", [{"type": "grant", "permission": "vehicle.view"}]
    )
    assert _get(other, s).json() == {"records": [], "without_time": []}
    # A period is needed, and not an endless one.
    assert owner.get(f"/api/c/{s.cmp}/service/schedule").status_code == 400
    assert _code(_get(owner, s, days=100)) == "PERIOD_INVALID"
