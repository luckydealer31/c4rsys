"""The board of the service (customer's decision of 23.12.2026): which operations it takes and
the mark of a work that waits for the client's answer."""

from typing import Any

import pytest
from django.test import Client

from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.rentals.scenario import Scenario, add_vehicle
from tests.service.test_approvals import _approvals, _in_work, _policy
from tests.service.test_service import _at, _do, _done, _ok, _op, _order, _work

pytestmark = pytest.mark.django_db


def _board(owner: Client, s: Scenario) -> dict[int, dict[str, Any]]:
    response = owner.get(f"/api/c/{s.cmp}/service/operations?board=1")
    assert response.status_code == 200, response.content
    return {op["number"]: op for op in response.json()["operations"]}


def _listed(owner: Client, s: Scenario, which: str) -> set[int]:
    response = owner.get(f"/api/c/{s.cmp}/service/operations?{which}=1")
    assert response.status_code == 200, response.content
    return {op["number"] for op in response.json()["operations"]}


def test_board_keeps_done_works_until_the_order_is_closed(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    op = _op(owner, s, [oil["id"]])
    second = add_vehicle(owner, s, s.location, name="Honda Click")
    other = _op(owner, s, [oil["id"]], vehicle_card_id=second)
    assert {n: o["state"] for n, o in _board(owner, s).items()} == {
        op["number"]: "planned",
        other["number"]: "planned",
    }
    assert _listed(owner, s, "active") == {op["number"], other["number"]}
    assert _listed(owner, s, "finished") == set()

    # A cancelled operation leaves the board at once.
    _ok(_do(owner, s, other, "cancel", reason="by mistake"))
    assert set(_board(owner, s)) == {op["number"]}

    op = _ok(_do(owner, s, op, "accept", accepted_at=_at(-3)))
    op = _done(owner, s, op)
    op = _ok(_do(owner, s, op, "finish"))
    assert _board(owner, s)[op["number"]]["state"] == "works_done"
    # The list has the operations in hand and the finished ones apart (decision of 26.12.2026).
    assert _listed(owner, s, "active") == set()
    assert _listed(owner, s, "finished") == {op["number"], other["number"]}

    order = _order(owner, s, op["order_id"])
    closed = post(
        owner,
        f"/api/c/{s.cmp}/orders/{order['id']}/close",
        {"expected_version": order["version"]},
        key(),
    )
    assert closed.status_code == 200, closed.content
    assert _board(owner, s) == {}


def test_mark_of_a_work_waiting_for_the_client(owner: Client, s: Scenario) -> None:
    _policy(owner, s, True)
    op = _in_work(owner, s)
    assert _board(owner, s)[op["number"]]["awaiting_client"] is False
    brakes = _work(owner, s, name="Brakes")
    op = _ok(_do(owner, s, op, "jobs", work_id=brakes["id"]))
    assert op["awaiting_client"] is True
    # The card of the operation says which work it is.
    assert [j["name"] for j in op["jobs"] if j["awaiting_client"]] == ["Brakes"]
    assert _board(owner, s)[op["number"]]["awaiting_client"] is True

    # § 12.3.2: «Do without the client's confirmation» — nothing is waited for any more.
    approval = _approvals(owner, s, op["order_id"])[0]
    done = post(
        owner,
        f"/api/c/{s.cmp}/orders/{op['order_id']}/approvals/{approval['id']}/proceed",
        {},
        key(),
    )
    assert done.status_code == 200, done.content
    assert _board(owner, s)[op["number"]]["awaiting_client"] is False
