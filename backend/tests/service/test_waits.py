"""What the service of a vehicle waits for (customer's decision of 26.12.2026): marks of the
operation that an employee puts and takes off; they change no state and end with the operation."""

from typing import Any
from uuid import uuid4

import pytest
from django.db import IntegrityError, transaction
from django.test import Client

from c4rsys.companies.models import Company
from c4rsys.platform.models import AuditEvent
from c4rsys.service.models import ServiceOperation, ServiceOperationWait
from tests.companies.helpers import create_company, hire, named_user
from tests.rentals.scenario import Scenario
from tests.service.test_board import _board
from tests.service.test_fits import grant
from tests.service.test_service import _at, _code, _do, _done, _job, _ok, _op, _work

pytestmark = pytest.mark.django_db

BELT = {"kind": "parts", "comment": "belt, on the 29th"}


def _set(client: Client, s: Scenario, op: dict[str, Any], *waits: dict[str, Any]) -> Any:
    return _do(client, s, op, "waits", waits=list(waits))


def _said(op: dict[str, Any]) -> list[tuple[str, str]]:
    return [(w["kind"], w["comment"]) for w in op["waits"]]


def _here(owner: Client, s: Scenario) -> dict[str, Any]:
    op = _op(owner, s, [_work(owner, s)["id"]])
    return _ok(_do(owner, s, op, "accept", accepted_at=_at(-3)))


def test_marks_are_put_changed_and_taken_off(owner: Client, s: Scenario) -> None:
    op = _here(owner, s)
    assert op["waits"] == []
    # In the order of the kinds, whatever the order they came in.
    op = _ok(_set(owner, s, op, {"kind": "contractor"}, BELT))
    assert _said(op) == [("parts", BELT["comment"]), ("contractor", "")]
    # Neither the state nor the works are touched.
    assert (op["state"], op["jobs"][0]["state"]) == ("accepted", "planned")
    since = op["waits"][0]["since"]

    # A new comment does not begin the waiting anew; the one left out is over.
    op = _ok(_set(owner, s, op, {"kind": "parts", "comment": "on the 30th"}, {"kind": "client"}))
    assert _said(op) == [("parts", "on the 30th"), ("client", "")]
    assert op["waits"][0]["since"] == since
    over = ServiceOperationWait.objects.get(operation_id=op["id"], kind="contractor")
    assert over.ended_at is not None
    assert over.ended_by_user_id is not None
    event = AuditEvent.objects.filter(action="service_operation.waits_changed").latest("id")
    assert event.after == {"waits": {"parts": "on the 30th", "client": ""}}

    assert _said(_board(owner, s)[op["number"]]) == _said(op)
    same = _set(owner, s, op, {"kind": "client"}, {"kind": "parts", "comment": "on the 30th"})
    assert _code(same) == "NOTHING_CHANGED"
    op = _ok(_set(owner, s, op))
    assert op["waits"] == []
    # Put again, it is a new waiting.
    op = _ok(_set(owner, s, op, BELT))
    assert op["waits"][0]["since"] > since
    assert ServiceOperationWait.objects.filter(operation_id=op["id"], kind="parts").count() == 2


def test_marks_do_not_hold_the_works(owner: Client, s: Scenario) -> None:
    op = _ok(_set(owner, s, _here(owner, s), BELT))
    op = _done(owner, s, op)
    assert _said(op) == [("parts", BELT["comment"])]
    # The end of the service ends the waiting; opened again, it waits for nothing.
    op = _ok(_do(owner, s, op, "finish"))
    assert op["waits"] == []
    assert not ServiceOperationWait.objects.filter(ended_at__isnull=True).exists()
    assert _code(_set(owner, s, op, BELT)) == "SERVICE_OPERATION_FINISHED"
    op = _ok(_do(owner, s, op, "reopen", reason="one more work"))
    assert op["waits"] == []


@pytest.mark.parametrize("started", [False, True])
def test_marks_end_with_a_cancelled_service(owner: Client, s: Scenario, started: bool) -> None:
    op = _here(owner, s)
    if started:
        _ok(_job(owner, s, op["jobs"][0], "start"))
        op = owner.get(f"/api/c/{s.cmp}/service/operations/{op['id']}").json()["operation"]
    op = _ok(_set(owner, s, op, BELT, {"kind": "client"}))
    op = _ok(_do(owner, s, op, "terminate" if started else "cancel", reason="not needed"))
    assert op["waits"] == []
    assert not ServiceOperationWait.objects.filter(ended_at__isnull=True).exists()


def test_what_is_sent_is_checked(owner: Client, s: Scenario) -> None:
    op = _here(owner, s)
    assert _set(owner, s, op, {"kind": "weather"}).status_code == 400
    assert _set(owner, s, op, BELT, {"kind": "parts"}).status_code == 400
    assert _set(owner, s, op, {"kind": "parts", "comment": "x" * 301}).status_code == 400
    assert _do(owner, s, op, "waits", waits="parts").status_code == 400
    assert _do(owner, s, op, "waits").status_code == 400
    assert not ServiceOperationWait.objects.exists()
    # Two employees at once: the second one sees the marks of the first one before changing them.
    _ok(_set(owner, s, op, BELT))
    assert _set(owner, s, op, {"kind": "client"}).status_code == 409


def test_who_puts_and_who_sees(owner: Client, s: Scenario) -> None:
    op = _here(owner, s)
    rights = grant("service.view", "service.work")
    mechanic, _ = hire(owner, s.cmp, "mechanic@example.com", rights)
    assert _set(mechanic, s, op, BELT).status_code == 403
    op = _ok(_set(owner, s, op, BELT))
    seen = mechanic.get(f"/api/c/{s.cmp}/service/my-works").json()["free"]
    assert _said(seen[0]) == [("parts", BELT["comment"])]
    # Not at all for those who do not see the service.
    keeper, _ = hire(owner, s.cmp, "keeper@example.com", grant("vehicle.view"))
    assert _set(keeper, s, op).status_code == 404


def test_the_base_guards_the_marks(owner: Client, s: Scenario) -> None:
    op = ServiceOperation.objects.get(pk=_ok(_set(owner, s, _here(owner, s), BELT))["id"])
    stranger = Client()
    named_user(stranger, "other@example.com")
    foreign = Company.objects.get(public_id=create_company(stranger).json()["company"]["public_id"])
    data: dict[str, Any] = {"operation_id": op.id, "created_by_user_id": uuid4()}
    # One standing mark of a kind.
    with pytest.raises(IntegrityError, match="standing_uniq"), transaction.atomic():
        ServiceOperationWait.objects.create(company_id=op.company_id, kind="parts", **data)
    # Of the company of the operation.
    with pytest.raises(IntegrityError, match="same_company"), transaction.atomic():
        ServiceOperationWait.objects.create(company_id=foreign.id, kind="client", **data)
