"""The dashboard «Tyre fitting» (customer's decision of 26.12.2026; ТЗ § 21.8): the board of today
in all the locations and the figures of a period."""

import io
from collections.abc import Iterator
from datetime import datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest import mock

import pytest
from django.test import Client
from openpyxl import load_workbook

from c4rsys.reports import scope
from c4rsys.reports import tyres as report
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.tyres.helpers import (
    Clock,
    Shop,
    at,
    came,
    done,
    location,
    make,
    me,
    ok,
    taken,
)

pytestmark = pytest.mark.django_db

DAY = 24 * 60
# The charges are written by the real clock: the period holds both it and the clock of the tests.
WIDE = "start=2026-11-01&end=2036-01-01"


@pytest.fixture(autouse=True)
def report_clock(clock: Clock) -> Iterator[None]:
    def now() -> datetime:
        return clock.now

    fake = SimpleNamespace(now=now)
    with mock.patch.object(report, "timezone", fake), mock.patch.object(scope, "timezone", fake):
        yield


def _now(user: Client, s: Shop) -> dict[str, Any]:
    return ok(user.get(f"/api/c/{s.cmp}/tyres/now"))


def _blocks(user: Client, s: Shop, query: str = WIDE) -> dict[str, dict[str, Any]]:
    found = ok(user.get(f"/api/c/{s.cmp}/reports/tyres?{query}"))
    return {b["code"]: b for b in found["blocks"]}


def _numbers(rows: list[dict[str, Any]]) -> list[int]:
    return [row["number"] for row in rows]


def _served(
    user: Client, s: Shop, clock: Clock, index: int, *people: str, wait: int, work: int, **body: Any
) -> dict[str, Any]:
    visit = came(user, s, index, **body)
    clock.later(wait)
    visit = done(user, s, visit, "start", post_id=s.posts["one"])
    clock.later(work)
    return done(user, s, visit, "finish", executor_ids=list(people))


def test_board_of_all_the_locations(owner: Client, s: Shop, clock: Clock) -> None:
    other = location(owner, s.cmp, "Patong")
    later_today = came(owner, s, 1, planned_start=at(120), planned_end=at(150))
    missed = came(owner, s, 2, planned_start=at(30), planned_end=at(60))
    tomorrow = came(owner, s, 3, planned_start=at(DAY), planned_end=at(DAY + 30))
    clock.later(40)
    first = came(owner, s, 4)
    second = came(owner, s, 5)
    there = came(owner, s, 6, location_id=other)
    working = done(owner, s, came(owner, s, 7), "start", post_id=s.posts["one"])
    board = _now(owner, s)
    assert _numbers(board["planned"]) == [missed["number"], later_today["number"]]
    assert [v["late"] for v in board["planned"]] == [True, False]
    assert tomorrow["number"] not in _numbers(board["planned"])
    # The queue is one, but each location calls its own next vehicle.
    assert [(v["number"], v["next"]) for v in board["queue"]] == [
        (first["number"], True),
        (second["number"], False),
        (there["number"], True),
    ]
    assert _numbers(board["working"]) == [working["number"]]
    assert (board["done"], board["done_count"]) == ([], 0)

    finished = done(owner, s, working, "finish", executor_ids=[me(owner, s)])
    board = _now(owner, s)
    assert [(v["number"], v["unpaid"]) for v in board["done"]] == [(finished["number"], True)]
    assert board["done_count"] == 1
    # The next day the done ones are gone, the appointment that nobody came to is still there.
    clock.later(DAY)
    board = _now(owner, s)
    assert board["done_count"] == 0
    assert _numbers(board["planned"])[0] == missed["number"]


def test_board_only_of_what_the_employee_sees(owner: Client, s: Shop) -> None:
    done_one = done(owner, s, came(owner, s, 1), "start", post_id=s.posts["one"])
    done(owner, s, done_one, "finish", executor_ids=[me(owner, s)])
    fitter, _ = hire(owner, s.cmp, "fit@example.com", [{"type": "set", "set": "tyre_fitter"}])
    [seen] = _now(fitter, s)["done"]
    # No client, no prices, and whether the order is paid is not told.
    assert (seen["client"], seen["totals"], seen["unpaid"]) == (None, {}, False)
    stranger, _ = hire(owner, s.cmp, "drv@example.com", [{"type": "set", "set": "driver"}])
    assert stranger.get(f"/api/c/{s.cmp}/tyres/now").status_code == 403


def test_figures_of_a_period(owner: Client, s: Shop, clock: Clock) -> None:
    mine = me(owner, s)
    _, second = hire(owner, s.cmp, "fit@example.com", [{"type": "set", "set": "tyre_fitter"}])
    # 1 000 done by two, 1 200 by one of them; ten and thirty minutes of waiting.
    _served(owner, s, clock, 1, mine, second, wait=10, work=20)
    _served(owner, s, clock, 2, second, wait=30, work=40, radius="17")
    timed = came(owner, s, 3, planned_start=at(300), planned_end=at(330))
    clock.now = clock.now.replace(hour=15, minute=0)
    timed = done(owner, s, timed, "arrive")
    timed = done(owner, s, timed, "start", post_id=s.posts["two"])
    clock.later(30)
    done(owner, s, timed, "finish", executor_ids=[mine])
    came(owner, s, 4)  # only waits: not served
    blocks = _blocks(owner, s)
    served = blocks["tyres.served"]
    assert served["value"] == 3
    assert {r["part"]: r["count"] for r in served["rows"]} == {
        "by_appointment": 1,
        "from_queue": 2,
    }
    assert blocks["tyres.charges"]["rows"] == [{"currency": "THB", "amount": "3200.00"}]
    assert blocks["tyres.payments"]["value"] == 0
    assert blocks["tyres.debt"]["rows"] == [{"currency": "THB", "amount": "3200.00"}]
    assert blocks["tyres.average_check"]["rows"] == [{"currency": "THB", "amount": "1066.67"}]
    assert blocks["tyres.wait_avg"]["value"] == 13  # (10 + 30 + 0) / 3
    assert blocks["tyres.post_avg"]["value"] == 30  # (20 + 40 + 30) / 3
    assert blocks["tyres.by_work"]["rows"] == [
        {"work": "Seasonal change", "times": 3, "amount": "3200.00", "currency": "THB"}
    ]
    people = blocks["tyres.by_executor"]["rows"]
    # The work of two is divided: the amounts add up to what was charged.
    assert sorted((r["vehicles"], r["amount"]) for r in people) == [
        (2, "1500.00"),
        (2, "1700.00"),
    ]
    assert sum(Decimal(r["amount"]) for r in people) == 3200
    assert blocks["tyres.posts"]["rows"] == [
        {"post": "Phuket · Post 1", "vehicles": 2, "occupied_hours": "1.0"},
        {"post": "Phuket · Post 2", "vehicles": 1, "occupied_hours": "0.5"},
    ]


def test_empty_period_says_so(owner: Client, s: Shop) -> None:
    blocks = _blocks(owner, s, "start=2026-10-01&end=2026-10-02")
    assert blocks["tyres.served"]["value"] == 0
    assert blocks["tyres.charges"]["value"] == 0
    # Nothing to divide by: «no data», not a zero (§ 21.2.6).
    assert blocks["tyres.average_check"]["value"] is None
    assert blocks["tyres.wait_avg"]["value"] is None


def test_figures_by_location_and_without_the_prices(owner: Client, s: Shop, clock: Clock) -> None:
    _served(owner, s, clock, 1, me(owner, s), wait=5, work=5)
    other = location(owner, s.cmp, "Patong")
    make(owner, s, "posts", name="Post 1", location_id=other)
    there = _blocks(owner, s, f"{WIDE}&location={other}")
    assert there["tyres.served"]["value"] == 0
    assert [r["post"] for r in there["tyres.posts"]["rows"]] == ["Patong · Post 1"]
    viewer, _ = hire(
        owner,
        s.cmp,
        "see@example.com",
        [
            {"type": "grant", "permission": "reports.view"},
            {"type": "grant", "permission": "tyres.view"},
        ],
    )
    blocks = _blocks(viewer, s)
    assert blocks["tyres.served"]["value"] == 1
    assert not {"tyres.charges", "tyres.debt", "tyres.average_check"} & blocks.keys()
    assert blocks["tyres.by_work"]["rows"] == [{"work": "Seasonal change", "times": 1}]
    nobody, _ = hire(
        owner, s.cmp, "rep@example.com", [{"type": "grant", "permission": "reports.view"}]
    )
    assert _blocks(nobody, s) == {}


def test_charge_of_an_internal_order_is_not_invented(owner: Client, s: Shop, clock: Clock) -> None:
    visit = taken(owner, s, internal=True)
    visit = done(owner, s, visit, "start", post_id=s.posts["one"])
    done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    blocks = _blocks(owner, s)
    assert blocks["tyres.served"]["value"] == 1
    assert blocks["tyres.charges"]["value"] == 0
    assert blocks["tyres.average_check"]["value"] is None
    [row] = blocks["tyres.by_work"]["rows"]
    assert (row["times"], row["amount"]) == (1, None)


def test_file_and_personal_dashboard(owner: Client, s: Shop, clock: Clock) -> None:
    _served(owner, s, clock, 1, me(owner, s), wait=15, work=5)
    response = owner.post(
        f"/api/c/{s.cmp}/reports/tyres/xlsx?{WIDE}",
        data={"labels": {"tyres.served": "Served", "part_from_queue": "from the queue"}},
        content_type="application/json",
    )
    assert response.status_code == 200, response.content
    sheet = load_workbook(io.BytesIO(response.content)).active
    assert sheet is not None
    rows = [tuple(c for c in row if c is not None) for row in sheet.iter_rows(values_only=True)]
    assert ("Served", 1, "whole_company") in rows
    assert ("from the queue", 1) in rows
    assert ("tyres.wait_avg", 15, "whole_company") in rows
    mine = ok(
        post(
            owner,
            f"/api/c/{s.cmp}/reports/personal",
            {"name": "Mine", "metrics": ["tyres:tyres.served"]},
            key(),
        ),
        201,
    )["dashboard"]
    found = ok(owner.get(f"/api/c/{s.cmp}/reports/p-{mine['id']}?{WIDE}"))["blocks"]
    assert [(b["code"], b["value"]) for b in found] == [("tyres.served", 1)]
