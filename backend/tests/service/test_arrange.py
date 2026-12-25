"""«Arrange service» in the list «Maintenance required» (customer's decision of 25.12.2026)."""

from collections.abc import Iterator
from typing import Any

import pytest
from django.test import Client

from c4rsys.orders.models import Order
from c4rsys.service.models import ServiceOperation
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import Scenario, add_location, add_vehicle
from tests.service.test_maintenance import _add_rule, _status, today
from tests.service.test_service import _at, _code, _do, _done, _job, _ok, _op, _work

pytestmark = pytest.mark.django_db
__all__ = ["today"]


@pytest.fixture
def rules(owner: Client, s: Scenario) -> Iterator[dict[str, str]]:
    """The oil is required, the brake fluid is soon, the chain has only a name."""
    _add_rule(owner, s, last_done_on="2026-01-10")
    _add_rule(
        owner,
        s,
        name="Brake fluid",
        system_work="brake_fluid",
        interval_days=365,
        remind_days=30,
        last_done_on="2025-11-20",
    )
    body = _add_rule(owner, s, name="Chain", system_work="", next_due_on="2026-11-01").json()
    yield {r["name"]: r["id"] for r in body["rules"]}


def _due(client: Client, s: Scenario) -> dict[str, dict[str, Any]]:
    body = client.get(f"/api/c/{s.cmp}/service/maintenance-due").json()
    return {d["name"]: d for d in body["due"]}


def _arrange(client: Client, s: Scenario, items: list[tuple[str, str | None]], **body: Any) -> Any:
    data = {
        "vehicle_card_id": s.vehicle,
        "items": [{"rule_id": rule, "work_id": work} for rule, work in items],
        "reason": "Scheduled maintenance",
        **({} if "operation_id" in body else {"location_id": s.location}),
        **body,
    }
    return post(client, f"/api/c/{s.cmp}/service/maintenance-due/arrange", data, key())


def test_new_operation_by_the_rules(owner: Client, s: Scenario, rules: dict[str, str]) -> None:
    oil = _work(owner, s, system_work="engine_oil")
    _work(owner, s, name="Wash", price="100")
    due = _due(owner, s)
    # The required ones first; the rule offers the works that restart its count.
    assert list(due) == ["Chain", "Oil", "Brake fluid"]
    assert [w["id"] for w in due["Oil"]["works"]] == [oil["id"]]
    assert due["Brake fluid"]["works"] == due["Chain"]["works"] == []
    assert not due["Oil"]["arranged"] and due["Oil"]["operations"] == []

    response = _arrange(
        owner,
        s,
        [(rules["Oil"], oil["id"]), (rules["Chain"], None)],
        planned_start=_at(24),
        planned_end=_at(26),
    )
    assert response.status_code == 201, response.content
    op = response.json()["operation"]
    assert op["state"] == "planned" and op["is_internal"] and op["client_id"] is None
    assert [j["name"] for j in op["jobs"]] == ["Oil change"]
    assert op["planned_start"] is not None

    due = _due(owner, s)
    assert due["Oil"]["arranged"]
    [known] = due["Oil"]["operations"]
    assert known["number"] == op["number"] and known["arranged"] and known["takes_more"]
    # A rule without a work is in no job: the operation remembers it.
    assert due["Chain"]["arranged"] and due["Chain"]["operations"][0]["arranged"]
    assert not due["Brake fluid"]["arranged"] and len(due["Brake fluid"]["operations"]) == 1
    assert _code(_arrange(owner, s, [(rules["Chain"], None)])) == "MAINTENANCE_ARRANGED"

    # The done work restarts the count, and the row leaves the list (§ 9.1.14).
    _done(owner, s, _ok(_do(owner, s, op, "accept", accepted_at=_at(-3))))
    assert "Oil" not in _due(owner, s)
    # The rule without a work stays until its done work is recorded by hand (§ 9.1.14), and
    # after the end of the service it may be arranged again.
    op = owner.get(f"/api/c/{s.cmp}/service/operations/{op['id']}").json()["operation"]
    _ok(_do(owner, s, op, "finish"))
    assert not _due(owner, s)["Chain"]["arranged"]


def test_not_arranged_twice(owner: Client, s: Scenario, rules: dict[str, str]) -> None:
    oil = _work(owner, s, system_work="engine_oil")
    first = _arrange(owner, s, [(rules["Oil"], oil["id"])])
    assert first.status_code == 201, first.content
    counts = ServiceOperation.objects.count(), Order.objects.count()
    second = _arrange(owner, s, [(rules["Oil"], oil["id"])])
    assert _code(second) == "MAINTENANCE_ARRANGED"
    assert second.json()["error"]["params"]["name"] == "Oil"
    assert (ServiceOperation.objects.count(), Order.objects.count()) == counts
    # A cancelled work frees its rule, though the operation goes on; so does a cancelled service.
    [job] = first.json()["operation"]["jobs"]
    op = _ok(_job(owner, s, job, "cancel", reason="Not this time"))
    assert not _due(owner, s)["Oil"]["arranged"]
    _ok(_do(owner, s, op, "cancel", reason="Not now"))
    assert not _due(owner, s)["Oil"]["arranged"]
    assert _arrange(owner, s, [(rules["Oil"], oil["id"])]).status_code == 201


def test_added_to_the_operation_of_the_vehicle(
    owner: Client, s: Scenario, rules: dict[str, str]
) -> None:
    oil = _work(owner, s, system_work="engine_oil")
    brakes = _work(owner, s, name="Brake fluid change", system_work="brake_fluid")
    items: list[tuple[str, str | None]] = [
        (rules["Oil"], oil["id"]),
        (rules["Brake fluid"], brakes["id"]),
    ]
    # The maintenance of the company's vehicle is not put on the bill of a client.
    of_client = _op(owner, s, [])
    assert not _due(owner, s)["Oil"]["operations"][0]["takes_more"]
    refused = _arrange(
        owner, s, items, operation_id=of_client["id"], expected_version=of_client["version"]
    )
    assert _code(refused) == "MAINTENANCE_OPERATION_UNFIT"

    own = _op(owner, s, [], client_id=None, internal=True)
    to = {"operation_id": own["id"], "expected_version": own["version"]}
    assert _code(_arrange(owner, s, [(rules["Chain"], None)], **to)) == "FIELD_REQUIRED"
    op = _ok(_arrange(owner, s, items, **to))
    assert [j["name"] for j in op["jobs"]] == ["Oil change", "Brake fluid change"]
    assert _code(_arrange(owner, s, items, **to)) == "MAINTENANCE_ARRANGED"


def test_only_the_works_and_rules_of_the_vehicle(
    owner: Client, s: Scenario, rules: dict[str, str]
) -> None:
    wash = _work(owner, s, name="Wash", price="100")
    assert _code(_arrange(owner, s, [(rules["Oil"], wash["id"])])) == "SERVICE_WORK_UNKNOWN"
    assert _code(_arrange(owner, s, [(rules["Chain"], wash["id"])])) == "SERVICE_WORK_UNKNOWN"
    assert _code(_arrange(owner, s, [])) == "FIELD_REQUIRED"
    other = add_vehicle(owner, s, s.location, name="Honda Click")
    foreign = _arrange(owner, s, [(rules["Oil"], None)], vehicle_card_id=other)
    assert _code(foreign) == "MAINTENANCE_RULE_UNKNOWN"
    # A rule linked to the company's own work offers that very work.
    linked = _add_rule(
        owner, s, vehicle=other, name="Wash", system_work="", work_id=wash["id"], interval_days=7,
        next_due_on="2026-11-01",
    )  # fmt: skip
    assert _status(linked)["state"] == "required"
    row = next(d for d in _due(owner, s).values() if d["vehicle_card_id"] == other)
    assert [w["name"] for w in row["works"]] == ["Wash"]


def test_rights_of_the_list_and_of_the_command(
    owner: Client, s: Scenario, rules: dict[str, str]
) -> None:
    def grant(*codes: str) -> list[dict[str, str]]:
        return [{"type": "grant", "permission": code} for code in codes]

    oil = _work(owner, s, system_work="engine_oil")
    viewer, _ = hire(owner, s.cmp, "view@example.com", grant("vehicle.view"))
    # § 9.1.13: the reminder without the inner data of the service.
    assert {"works", "arranged", "operations"}.isdisjoint(_due(viewer, s)["Oil"])
    items: list[tuple[str, str | None]] = [(rules["Oil"], oil["id"])]
    assert _arrange(viewer, s, items).status_code == 403

    # One who makes services but does not see them: arranged, and not where.
    maker, _ = hire(owner, s.cmp, "make@example.com", grant("vehicle.view", "service.create"))
    assert _arrange(maker, s, items).status_code == 201
    row = _due(maker, s)["Oil"]
    assert row["arranged"] and row["operations"] == []

    # A service at a counterparty needs its own right (§ 23.6.4).
    away = _arrange(maker, s, [(rules["Chain"], None)], location_id=None)
    assert away.status_code == 403


def test_another_location_of_the_service(owner: Client, s: Scenario, rules: dict[str, str]) -> None:
    other = add_location(owner, s.cmp, "Patong")
    refused = _arrange(owner, s, [(rules["Oil"], None)], location_id=other)
    # The service is not connected in it (§ 16.2.2).
    assert _code(refused) == "LOCATION_WITHOUT_SERVICE"
    assert ServiceOperation.objects.count() == 0
