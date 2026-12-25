"""The intake of a vehicle by its plate (customer's decision of 25.12.2026): the search with the
client and the earlier visits, one command for a new client, vehicle and operation with the
acceptance, an appointment accepted by its own operation."""

import importlib
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest import mock

import pytest
from django.apps import apps
from django.test import Client

from c4rsys.companies.models import PermissionAssignment
from c4rsys.fleet.models import Vehicle, VehicleCard
from c4rsys.orders.models import Order
from c4rsys.parties.models import ClientCard
from c4rsys.service import intake as intake_module
from c4rsys.service.models import ServiceOperation
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import NOW, Scenario, add_location
from tests.service.test_service import _at, _code, _do, _done, _ok, _op, _work

pytestmark = pytest.mark.django_db

CAR = {"make_other": "Toyota", "model_other": "Vios", "plate": "กข 1234", "odometer_unit": "km"}
SOMCHAI = {
    "kind": "person",
    "first_name": "Somchai",
    "last_name": "Dee",
    "contacts": [{"kind": "phone", "value": "+66811112222"}],
}


def _search(client: Client, s: Scenario, text: str) -> Any:
    return post(client, f"/api/c/{s.cmp}/service/intake/search", {"text": text})


def _found(client: Client, s: Scenario, text: str) -> list[dict[str, Any]]:
    response = _search(client, s, text)
    assert response.status_code == 200, response.content
    vehicles: list[dict[str, Any]] = response.json()["vehicles"]
    return vehicles


def _intake(user: Client, s: Scenario, **body: Any) -> Any:
    data = {"location_id": s.location, "reason": "Knock on the right", **body}
    return post(user, f"/api/c/{s.cmp}/service/intake", data, key())


def _taken(user: Client, s: Scenario, **body: Any) -> dict[str, Any]:
    response = _intake(user, s, **body)
    assert response.status_code == 201, response.content
    op: dict[str, Any] = response.json()["operation"]
    return op


def _set_codes(owner: Client, s: Scenario) -> list[str]:
    sets = owner.get(f"/api/c/{s.cmp}/permission-sets").json()
    [found] = [x for x in sets.get("sets", []) if x["code"] == "service_manager"]
    codes: list[str] = found["permissions"]
    return codes


def _post(owner: Client, s: Scenario, name: str) -> str:
    response = post(
        owner, f"/api/c/{s.cmp}/service/posts", {"location_id": s.location, "name": name}, key()
    )
    found: str = response.json()["post"]["id"]
    return found


def _counts() -> list[int]:
    return [m.objects.count() for m in (ClientCard, Vehicle, VehicleCard, Order, ServiceOperation)]


def test_new_vehicle_and_client_are_taken_in_at_once(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    lift = _post(owner, s, "Lift 1")
    assert _found(owner, s, "กข1234") == []
    came = NOW - timedelta(hours=3)
    with mock.patch.object(intake_module, "timezone", SimpleNamespace(now=lambda: came)):
        op = _taken(owner, s, vehicle=CAR, client=SOMCHAI, work_ids=[oil["id"]], post_id=lift)
    assert (op["state"], op["post_id"], op["vehicle_name"]) == (
        "accepted",
        lift,
        "Toyota Vios กข 1234",
    )
    assert datetime.fromisoformat(op["accepted_at"]) == came
    assert [j["state"] for j in op["jobs"]] == ["planned"]  # § 16.2.8: no work is started
    card = VehicleCard.objects.get(pk=op["vehicle_card_id"])
    assert (card.relation, card.accounting_location_id) == ("client", None)

    # In the service already: shown so by any way of writing the plate, by its digits alone, and
    # with the client named as its owner.
    for text in ("กข 1234", "กข-1234", "1234", "vios"):
        [found] = _found(owner, s, text)
        assert found["id"] == op["vehicle_card_id"], text
    assert [c["state"] for c in found["current"]] == ["accepted"]
    assert (found["client"]["name"], found["client"]["phone"]) == ("Somchai Dee", "+66811112222")
    assert found["visits"] == [] and found["visits_count"] == 0

    # The works are done: now it is an earlier visit, with what was done.
    op = _done(owner, s, op)
    finished = _ok(_do(owner, s, op, "finish", finished_at=_at(0)))
    [found] = _found(owner, s, "1234")
    assert found["current"] == [] and found["visits_count"] == 1
    assert found["visits"][0]["works"] == ["Oil change"]
    assert found["visits"][0]["reason"] == "Knock on the right"

    # Opened again for a correction it is an earlier visit still: the vehicle has left (§ 16.8.2).
    again_open = _ok(_do(owner, s, finished, "reopen", reason="Wrong odometer"))
    assert again_open["state"] == "in_progress"
    [found] = _found(owner, s, "1234")
    assert found["current"] == [] and found["visits_count"] == 1

    # The next time only the reason is asked: the same card and the same client.
    before = _counts()
    again = _taken(owner, s, vehicle_card_id=found["id"], client_id=found["client"]["id"])
    assert again["vehicle_card_id"] == op["vehicle_card_id"]
    assert again["client_id"] == op["client_id"]
    assert [a - b for a, b in zip(_counts(), before, strict=True)] == [0, 0, 0, 1, 1]


def test_whole_plate_goes_before_a_part_of_it(owner: Client, s: Scenario) -> None:
    _taken(owner, s, vehicle={**CAR, "plate": "AB 1234"}, client_id=s.client)
    _taken(owner, s, vehicle={**CAR, "plate": "123"}, client_id=s.client)
    found = _found(owner, s, "123")
    assert [(v["plate"], v["exact"]) for v in found] == [("123", True), ("AB 1234", False)]
    # Two characters are not a part of a plate; an empty text finds nothing.
    _taken(owner, s, vehicle={**CAR, "plate": "ZQ 77", "name": "Red one"}, client_id=s.client)
    assert _found(owner, s, "ZQ") == []
    assert [v["name"] for v in _found(owner, s, "q77")] == ["Red one"]
    assert _found(owner, s, " ") == []


def test_refused_intake_leaves_nothing(owner: Client, s: Scenario) -> None:
    lift = _post(owner, s, "Lift 1")
    first = _taken(owner, s, vehicle=CAR, client_id=s.client, post_id=lift)
    before = _counts()
    other = {**CAR, "plate": "XX 9"}
    refused = _intake(owner, s, vehicle=other, client=SOMCHAI, post_id=lift)
    assert _code(refused) == "POST_OCCUPIED"
    # The same plate is not made a second card: the earlier one is named.
    twice = _intake(owner, s, vehicle=CAR, client=SOMCHAI)
    assert _code(twice) == "VEHICLE_ALREADY_HERE"
    assert twice.json()["error"]["params"]["card_id"] == first["vehicle_card_id"]
    # Nobody to work for, no reason, no vehicle, no name of the vehicle.
    assert _code(_intake(owner, s, vehicle=other)) == "CLIENT_REQUIRED"
    assert _intake(owner, s, vehicle=other, client_id=s.client, reason=" ").status_code == 400
    assert _intake(owner, s, client_id=s.client).status_code == 400
    assert _intake(owner, s, vehicle={"odometer_unit": "km"}, client=SOMCHAI).status_code == 400
    assert _counts() == before


def test_vehicle_with_an_appointment_is_accepted_by_it(owner: Client, s: Scenario) -> None:
    oil = _work(owner, s)
    lift, pit = _post(owner, s, "Lift 1"), _post(owner, s, "Pit")
    op = _op(owner, s, [oil["id"]], post_id=lift, planned_start=_at(1), planned_end=_at(2))
    [found] = _found(owner, s, "yaris")
    [record] = found["current"]
    assert (record["id"], record["state"], record["post_id"]) == (op["id"], "planned", lift)
    body = {"operation_id": record["id"], "expected_version": record["version"], "post_id": pit}
    path = f"/api/c/{s.cmp}/service/intake"
    stale = post(owner, path, {**body, "expected_version": 99}, key())
    assert _code(stale) == "VERSION_CONFLICT"
    taken = _ok(post(owner, path, body, key()))
    assert (taken["id"], taken["state"], taken["post_id"]) == (op["id"], "accepted", pit)
    # Its plan stays as it was, and there is one operation only.
    assert datetime.fromisoformat(taken["planned_start"]) == NOW + timedelta(hours=1)
    assert ServiceOperation.objects.count() == 1


def test_vehicle_in_the_service_is_not_accepted_twice(owner: Client, s: Scenario) -> None:
    first = _taken(owner, s, vehicle=CAR, client_id=s.client)
    card = first["vehicle_card_id"]
    # It is planned for the next week too, and somebody presses «Accept» a moment later.
    planned = _op(owner, s, [], vehicle_card_id=card, planned_start=_at(100), planned_end=_at(101))
    before = _counts()
    again = _intake(owner, s, vehicle_card_id=card, client_id=s.client)
    assert _code(again) == "VEHICLE_BUSY"
    body = {"operation_id": planned["id"], "expected_version": planned["version"]}
    by_record = post(owner, f"/api/c/{s.cmp}/service/intake", body, key())
    assert _code(by_record) == "VEHICLE_BUSY"
    assert _counts() == before


def test_own_vehicle_is_taken_in_for_the_company_itself(owner: Client, s: Scenario) -> None:
    # § 16.2.1: from another location it is moved first; no empty operation is left.
    far = add_location(owner, s.cmp, "Far")
    post(owner, f"/api/c/{s.cmp}/locations/{far}/contexts", {"type": "service"}, key())
    before = _counts()
    refused = _intake(owner, s, vehicle_card_id=s.vehicle, internal=True, location_id=far)
    assert _code(refused) == "VEHICLE_LOCATION_MISMATCH"
    assert _counts() == before
    [found] = _found(owner, s, "yaris")
    assert (found["relation"], found["location_id"]) == ("own", s.location)
    op = _taken(owner, s, vehicle_card_id=s.vehicle, internal=True)
    assert op["is_internal"] and op["client_id"] is None


def test_rights_of_the_intake(owner: Client, s: Scenario) -> None:
    known = _taken(owner, s, vehicle=CAR, client_id=s.client)
    grants = [
        {"type": "grant", "permission": p}
        for p in ("vehicle.view", "service.view", "service.create", "service.accept")
    ]
    taker, _ = hire(owner, s.cmp, "taker@example.com", grants)
    [found] = _found(taker, s, "1234")
    # Without the list of the clients the client is not named, the vehicle and its visits are.
    assert found["client"] is None and len(found["current"]) == 1
    # A known vehicle is taken in; a new one needs a right of its own.
    other = {**CAR, "plate": "XX 9"}
    refused = _intake(taker, s, vehicle=other, client_id=s.client)
    assert refused.status_code == 403
    assert refused.json()["error"]["params"]["permission"] == "service.client_vehicle"
    assert _intake(taker, s, vehicle_card_id=s.vehicle, client=SOMCHAI).status_code == 403
    assert _taken(taker, s, vehicle_card_id=s.vehicle, client_id=s.client)["state"] == "accepted"
    # Who only sees the service does not take vehicles in.
    seer, _ = hire(owner, s.cmp, "seer@example.com", grants[:2])
    assert _search(seer, s, "1234").status_code == 403
    assert _intake(seer, s, vehicle_card_id=s.vehicle, client_id=s.client).status_code == 403
    assert known["state"] == "accepted"


def test_service_manager_enters_only_client_vehicles(owner: Client, s: Scenario) -> None:
    """Customer's decision of 25.12.2026: a separate right in the starting set."""
    ref = {"type": "set", "set": "service_manager"}
    manager, _ = hire(owner, s.cmp, "manager@example.com", [ref])
    op = _taken(manager, s, vehicle=CAR, client=SOMCHAI)
    assert VehicleCard.objects.get(pk=op["vehicle_card_id"]).relation == "client"
    # Whatever is sent, the vehicle is a client one; the garage stays closed.
    sly = {**CAR, "plate": "XX 9", "relation": "own", "location_id": s.location}
    op = _taken(manager, s, vehicle=sly, client_id=s.client)
    card = VehicleCard.objects.get(pk=op["vehicle_card_id"])
    assert (card.relation, card.accounting_location_id) == ("client", None)
    for relation in ("own", "client"):
        body = {"name": "Mine", "location_id": s.location, "odometer_unit": "km"}
        refused = post(manager, f"/api/c/{s.cmp}/vehicles", {**body, "relation": relation}, key())
        assert refused.status_code == 403, relation

    # The right works in the locations it is given for.
    far = add_location(owner, s.cmp, "Far")
    post(owner, f"/api/c/{s.cmp}/locations/{far}/contexts", {"type": "service"}, key())
    near = [
        {"type": "grant", "permission": p}
        for p in ("vehicle.view", "service.view", "service.create", "service.accept")
    ] + [{"type": "grant", "permission": "service.client_vehicle", "locations": [far]}]
    taker, _ = hire(owner, s.cmp, "taker@example.com", near)
    other = {**CAR, "plate": "YY 8"}
    assert _intake(taker, s, vehicle=other, client_id=s.client).status_code == 403
    assert _taken(taker, s, vehicle=other, client_id=s.client, location_id=far)


def test_new_right_reaches_present_managers_only_when_the_set_is_applied(
    owner: Client, s: Scenario
) -> None:
    """§ 23.1.3: the migration changes the set, not the employees who hold it."""
    ref = {"type": "set", "set": "service_manager"}
    manager, employment = hire(owner, s.cmp, "manager@example.com", [ref])
    held = PermissionAssignment.objects.get(employment_id=employment, kind="set")
    held.permissions = [p for p in held.permissions if p != "service.client_vehicle"]
    held.save(update_fields=["permissions"])
    migration = importlib.import_module(
        "c4rsys.companies.migrations.0045_client_vehicle_at_intake_permission"
    )
    migration.backward(apps, None)
    assert "service.client_vehicle" not in _set_codes(owner, s)
    migration.forward(apps, None)
    migration.forward(apps, None)
    assert "service.client_vehicle" in _set_codes(owner, s)
    assert _intake(manager, s, vehicle=CAR, client=SOMCHAI).status_code == 403
