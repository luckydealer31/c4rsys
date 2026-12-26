"""One maintenance schedule of several vehicles (customer's decisions of 26.12.2026)."""

from collections.abc import Iterator
from datetime import datetime
from types import SimpleNamespace
from typing import Any
from unittest import mock
from uuid import UUID

import pytest
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext

from c4rsys.platform.models import AuditEvent
from c4rsys.service import maintenance as maintenance_module
from c4rsys.service.models import MaintenanceRule
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import BKK, NOW, Scenario, add_location, add_vehicle
from tests.service.test_maintenance import _add_rule, _rules, _service_done
from tests.service.test_service import _code, _work

pytestmark = pytest.mark.django_db

OIL = {
    "name": "Oil",
    "system_work": "engine_oil",
    "interval_distance": 3000,
    "remind_distance": 300,
}
BRAKES = {"name": "Brake fluid", "system_work": "brake_fluid", "interval_days": 365}


@pytest.fixture(autouse=True)
def today() -> Iterator[None]:
    def localdate(value: datetime | None = None, timezone: Any = None) -> Any:
        return (value or NOW).astimezone(BKK).date()

    with mock.patch.object(
        maintenance_module, "timezone", SimpleNamespace(now=lambda: NOW, localdate=localdate)
    ):
        yield


def _url(s: Scenario, *parts: str) -> str:
    return "/".join([f"/api/c/{s.cmp}/service/maintenance-groups", *parts])


def _ok(response: Any) -> dict[str, Any]:
    assert response.status_code in (200, 201), response.content
    body: dict[str, Any] = response.json()
    return body


def _group(client: Client, s: Scenario, *vehicles: str, **body: Any) -> dict[str, Any]:
    data = {"name": "Scooters", "unit": "km", "rules": [OIL, BRAKES], **body}
    group: dict[str, Any] = _ok(post(client, _url(s), data, key()))["group"]
    if vehicles:
        group = _ok(_add(client, s, group, *vehicles))["group"]
    return group


def _add(client: Client, s: Scenario, group: dict[str, Any], *vehicles: str, **body: Any) -> Any:
    return post(client, _url(s, group["id"], "add"), {"vehicle_ids": list(vehicles), **body}, key())


def _remove(client: Client, s: Scenario, group: dict[str, Any], *vehicles: str) -> Any:
    return post(client, _url(s, group["id"], "remove"), {"vehicle_ids": list(vehicles)}, key())


def _change(client: Client, s: Scenario, group: dict[str, Any], **body: Any) -> Any:
    data = {
        "name": group["name"],
        "unit": group["unit"],
        "rules": group["rules"],
        "expected_version": group["version"],
        **body,
    }
    return client.patch(
        _url(s, group["id"]), data=data, content_type="application/json", headers=key()
    )


def _edit(client: Client, s: Scenario, rule: dict[str, Any], **body: Any) -> Any:
    names = ("name", "system_work", "work_id", "interval_distance", "interval_days")
    kept = (*names, "remind_distance", "remind_days", "last_done_on", "last_done_odometer")
    return client.patch(
        f"/api/c/{s.cmp}/service/maintenance/{rule['id']}",
        data={**{k: rule[k] for k in kept}, "expected_version": rule["version"], **body},
        content_type="application/json",
        headers=key(),
    )


def _by_name(client: Client, s: Scenario, vehicle: str) -> dict[str, dict[str, Any]]:
    return {r["name"]: r for r in _rules(client, s, vehicle)["rules"]}


@pytest.fixture
def two(owner: Client, s: Scenario) -> tuple[str, str]:
    return s.vehicle, add_vehicle(owner, s, s.location, name="Honda Click")


def test_a_changed_group_changes_its_vehicles(
    owner: Client, s: Scenario, two: tuple[str, str]
) -> None:
    group = _group(owner, s, *two)
    assert sorted(group["vehicle_ids"]) == sorted(two)
    for vehicle in two:
        rules = _by_name(owner, s, vehicle)
        assert rules["Oil"]["interval_distance"] == 3000 and rules["Oil"]["from_group"]
        assert rules["Brake fluid"]["interval_days"] == 365
        # Nothing is known of the last service yet: the rule waits for it (§ 9.1.8).
        assert rules["Oil"]["status"]["state"] == "unknown"
    assert group["counts"] == {"required": 0, "soon": 0, "unknown": 2, "ok": 0}
    assert _rules(owner, s)["group"] == {"id": group["id"], "name": "Scooters"}

    # The interval counts from what the vehicle itself was serviced last.
    _service_done(owner, s, _work(owner, s, system_work="engine_oil"), "10000")
    assert _by_name(owner, s, s.vehicle)["Oil"]["status"]["due_odometer"] == "13000"
    air = {"name": "Air filter", "system_work": "air_filter", "interval_days": 180}
    new = [{**OIL, "interval_distance": 2500, "name": "Engine oil"}, air]
    changed = _ok(_change(owner, s, group, name="Scooters 125", rules=new))["group"]
    assert [r["name"] for r in changed["rules"]] == ["Engine oil", "Air filter"]
    mine = _by_name(owner, s, s.vehicle)
    assert sorted(mine) == ["Air filter", "Engine oil"]
    assert mine["Engine oil"]["status"]["due_odometer"] == "12500"
    assert sorted(_by_name(owner, s, two[1])) == ["Air filter", "Engine oil"]
    # The rule of the same work is changed, not made anew; what is not in the group any more is
    # in the archive.
    card = UUID(s.vehicle)
    oil = MaintenanceRule.objects.filter(vehicle_card_id=card, system_work="engine_oil")
    assert oil.count() == 1
    gone = MaintenanceRule.objects.get(vehicle_card_id=card, system_work="brake_fluid")
    assert gone.state == "archived" and gone.group_rule_id is None

    assert _code(_change(owner, s, changed)) == "NOTHING_CHANGED"
    assert _change(owner, s, group, name="Old").status_code == 409


def test_the_own_rule_is_the_main_one(owner: Client, s: Scenario, two: tuple[str, str]) -> None:
    group = _group(owner, s, *two)
    rule = _by_name(owner, s, s.vehicle)["Oil"]
    own = _ok(_edit(owner, s, rule, interval_distance=1500, last_done_odometer="9000"))
    oil = next(r for r in own["rules"] if r["name"] == "Oil")
    assert not oil["from_group"] and oil["instead_of"]["interval_distance"] == 3000
    # The group changes the others only.
    rules = [{**OIL, "interval_distance": 2000}, BRAKES]
    group = _ok(_change(owner, s, group, rules=rules))["group"]
    oil = _by_name(owner, s, s.vehicle)["Oil"]
    assert oil["interval_distance"] == 1500 and oil["instead_of"]["interval_distance"] == 2000
    assert _by_name(owner, s, two[1])["Oil"]["interval_distance"] == 2000

    # Neither of them is taken away from one vehicle, and the work is changed in the group.
    def archive(rule: dict[str, Any]) -> Any:
        return owner.patch(
            f"/api/c/{s.cmp}/service/maintenance/{rule['id']}",
            data={"archived": True, "expected_version": rule["version"]},
            content_type="application/json",
            headers=key(),
        )

    assert _code(archive(oil)) == "MAINTENANCE_RULE_OF_GROUP"
    assert _code(archive(_by_name(owner, s, two[1])["Oil"])) == "MAINTENANCE_RULE_OF_GROUP"
    moved = _edit(owner, s, oil, name="Air filter", system_work="air_filter")
    assert _code(moved) == "MAINTENANCE_RULE_OF_GROUP"

    # The rule of the group is given back; what it counts from stays.
    url = f"/api/c/{s.cmp}/service/maintenance/{oil['id']}/give-back"
    back = _ok(post(owner, url, {"expected_version": oil["version"]}, key()))
    oil = next(r for r in back["rules"] if r["name"] == "Oil")
    assert oil["from_group"] and oil["interval_distance"] == 2000 and oil["instead_of"] is None
    assert oil["status"]["due_odometer"] == "11000"
    again = post(owner, url, {"expected_version": oil["version"]}, key())
    assert _code(again) == "NOTHING_CHANGED"
    # What is written of the last service does not make the rule an own one.
    kept = _ok(_edit(owner, s, oil, last_done_odometer="9500"))["rules"]
    assert next(r for r in kept if r["name"] == "Oil")["from_group"]


def test_the_own_rule_outlives_the_work_of_the_group(
    owner: Client, s: Scenario, two: tuple[str, str]
) -> None:
    group = _group(owner, s, *two)
    _ok(_edit(owner, s, _by_name(owner, s, s.vehicle)["Oil"], interval_distance=1500))
    _ok(_change(owner, s, group, rules=[BRAKES]))
    oil = _by_name(owner, s, s.vehicle)["Oil"]
    assert oil["interval_distance"] == 1500 and oil["instead_of"] is None
    assert sorted(_by_name(owner, s, two[1])) == ["Brake fluid"]


def test_own_rules_when_a_vehicle_is_added(
    owner: Client, s: Scenario, two: tuple[str, str]
) -> None:
    third = add_vehicle(owner, s, s.location, name="Yamaha")
    _add_rule(owner, s, interval_days=None, interval_distance=5000, last_done_odometer="8000")
    # The same intervals: there is nothing to choose, the group keeps the rule from now on.
    _add_rule(owner, s, vehicle=two[1], interval_days=None, interval_distance=3000)
    same = _rules(owner, s, two[1])["rules"][0]
    _edit(owner, s, same, remind_distance=300)
    _add_rule(owner, s, vehicle=two[1], name="Wash", system_work="", interval_days=7)
    group = _group(owner, s)
    refused = _add(owner, s, group, *two, third)
    assert _code(refused) == "MAINTENANCE_GROUP_OWN_RULES"
    conflicts = refused.json()["error"]["params"]["conflicts"]
    assert conflicts == [{"vehicle_id": s.vehicle, "vehicle": "Toyota Yaris", "rule": "Oil"}]
    assert not _rules(owner, s, third)["rules"]

    _ok(_add(owner, s, group, *two, third, own_rules="keep"))
    oil = _by_name(owner, s, s.vehicle)["Oil"]
    assert oil["interval_distance"] == 5000 and not oil["from_group"]
    other = _by_name(owner, s, two[1])
    assert other["Oil"]["from_group"] and other["Oil"]["id"] == same["id"]
    assert not other["Wash"]["from_group"] and other["Wash"]["instead_of"] is None
    assert len(_rules(owner, s, third)["rules"]) == 2

    # The same vehicle again, now with the rules of the group: the count goes on.
    _ok(_remove(owner, s, group, s.vehicle))
    _ok(_add(owner, s, group, s.vehicle, own_rules="replace"))
    replaced = _by_name(owner, s, s.vehicle)["Oil"]
    assert replaced["id"] == oil["id"] and replaced["from_group"]
    assert replaced["status"]["due_odometer"] == "11000"
    assert _code(_add(owner, s, group, s.vehicle)) == "NOTHING_CHANGED"


def test_a_vehicle_out_of_the_group_keeps_the_rules(
    owner: Client, s: Scenario, two: tuple[str, str]
) -> None:
    group = _group(owner, s, *two)
    body = _ok(_remove(owner, s, group, s.vehicle))
    assert body["group"]["vehicle_ids"] == [two[1]]
    rules = _by_name(owner, s, s.vehicle)
    assert sorted(rules) == ["Brake fluid", "Oil"] and _rules(owner, s)["group"] is None
    assert not any(r["from_group"] for r in rules.values())
    _ok(_change(owner, s, group, rules=[BRAKES]))
    assert sorted(_by_name(owner, s, s.vehicle)) == ["Brake fluid", "Oil"]
    assert sorted(_by_name(owner, s, two[1])) == ["Brake fluid"]
    assert _code(_remove(owner, s, group, s.vehicle)) == "NOTHING_CHANGED"

    # It is in the history of the card.
    journal = owner.get(f"/api/c/{s.cmp}/vehicles/{s.vehicle}/journal").json()["items"]
    told = [(e["action"], e["subject"]) for e in journal if "maintenance_group" in e["action"]]
    assert told == [
        ("vehicle.maintenance_group_left", "Scooters"),
        ("vehicle.maintenance_group_joined", "Scooters"),
    ]


def test_a_vehicle_is_in_one_group_and_is_moved(owner: Client, s: Scenario) -> None:
    first = _group(owner, s, s.vehicle)
    wash = {"name": "Wash", "interval_days": 7}
    second = _group(owner, s, name="Old ones", rules=[{**OIL, "interval_distance": 1000}, wash])
    refused = _add(owner, s, second, s.vehicle)
    assert _code(refused) == "MAINTENANCE_IN_OTHER_GROUP"
    assert refused.json()["error"]["params"]["vehicles"] == [
        {"vehicle": "Toyota Yaris", "group": "Scooters"}
    ]
    body = _ok(_add(owner, s, second, s.vehicle, move=True))
    assert body["group"]["vehicle_ids"] == [s.vehicle]
    assert _ok(owner.get(_url(s, first["id"])))["group"]["vehicle_ids"] == []
    rules = _by_name(owner, s, s.vehicle)
    # The rules of the former group give way to the new ones; the rest stay as own.
    assert rules["Oil"]["interval_distance"] == 1000 and rules["Oil"]["from_group"]
    assert rules["Wash"]["from_group"] and not rules["Brake fluid"]["from_group"]

    # The archived group lets its vehicles out; the restored one is empty.
    url = _url(s, second["id"], "archive")
    archived = _ok(post(owner, url, {"expected_version": second["version"]}, key()))["group"]
    assert archived["state"] == "archived" and archived["vehicle_ids"] == []
    assert len(_rules(owner, s)["rules"]) == 3 and _rules(owner, s)["group"] is None
    assert _code(_add(owner, s, second, s.vehicle)) == "MAINTENANCE_GROUP_ARCHIVED"
    assert _code(_change(owner, s, archived, name="New")) == "MAINTENANCE_GROUP_ARCHIVED"
    url = _url(s, second["id"], "restore")
    restored = _ok(post(owner, url, {"expected_version": archived["version"]}, key()))["group"]
    assert restored["state"] == "active" and len(restored["rules"]) == 2


def test_distances_in_the_unit_of_the_vehicle(owner: Client, s: Scenario) -> None:
    miles = _ok(
        post(
            owner,
            f"/api/c/{s.cmp}/vehicles",
            {"name": "Harley", "location_id": s.location, "odometer_unit": "mi"},
            key(),
        )
    )["vehicle"]["id"]
    group = _group(owner, s, s.vehicle, miles)
    assert _by_name(owner, s, miles)["Oil"]["interval_distance"] == 1864
    assert _by_name(owner, s, miles)["Oil"]["remind_distance"] == 186
    assert _by_name(owner, s, s.vehicle)["Oil"]["interval_distance"] == 3000

    # The unit of a vehicle is corrected without a conversion: the rule of the group follows it.
    version = owner.get(f"/api/c/{s.cmp}/vehicles/{s.vehicle}").json()["vehicle"]["version"]
    body = {"to_unit": "mi", "method": "relabel", "reason": "wrong", "expected_version": version}
    _ok(post(owner, f"/api/c/{s.cmp}/vehicles/{s.vehicle}/odometer-unit", body, key()))
    assert _by_name(owner, s, s.vehicle)["Oil"]["interval_distance"] == 1864
    _ok(_change(owner, s, group, unit="mi"))
    for vehicle in (s.vehicle, miles):
        assert _by_name(owner, s, vehicle)["Oil"]["interval_distance"] == 3000


def test_what_a_group_is_made_of(owner: Client, s: Scenario) -> None:
    def refused(**body: Any) -> str:
        data = {"name": "Scooters", "unit": "km", "rules": [OIL], **body}
        return _code(post(owner, _url(s), data, key()))

    assert refused(rules=[]) == "FIELD_REQUIRED"
    assert refused(rules=[{"name": "Oil"}]) == "MAINTENANCE_INTERVAL_REQUIRED"
    assert refused(rules=[OIL, {"name": " oil ", "interval_days": 5}]) == (
        "MAINTENANCE_GROUP_REPEATED"
    )
    assert refused(unit="") != "" and refused(unit="mm") == "VALIDATION_ERROR"
    _group(owner, s)
    assert refused(name=" SCOOTERS ") == "MAINTENANCE_GROUP_EXISTS"
    # The base of the count is of a vehicle: a group does not take it.
    group = _group(owner, s, s.vehicle, name="B", rules=[{**OIL, "last_done_on": "2026-01-01"}])
    assert "last_done_on" not in group["rules"][0]
    assert _rules(owner, s)["rules"][0]["last_done_on"] is None


def test_last_services_written_at_once(owner: Client, s: Scenario, two: tuple[str, str]) -> None:
    _group(owner, s, *two)
    rules = _by_name(owner, s, s.vehicle)
    url = f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/maintenance/last-done"

    def row(name: str, **body: Any) -> dict[str, Any]:
        rule = rules[name]
        return {"rule_id": rule["id"], "expected_version": rule["version"], **body}

    items = [
        row("Oil", last_done_odometer="9000"),
        row("Brake fluid", last_done_on="2026-01-10"),
    ]
    _ok(post(owner, url, {"items": items}, key()))
    rules = _by_name(owner, s, s.vehicle)
    assert rules["Oil"]["status"]["due_odometer"] == "12000" and rules["Oil"]["from_group"]
    assert rules["Brake fluid"]["status"]["due_on"] == "2027-01-10"
    items = [row("Oil", last_done_odometer="9000")]
    assert _code(post(owner, url, {"items": items}, key())) == "NOTHING_CHANGED"
    other = _by_name(owner, s, two[1])["Oil"]
    strange = [{"rule_id": other["id"], "expected_version": 1, "last_done_on": "2026-01-10"}]
    assert _code(post(owner, url, {"items": strange}, key())) == "NOT_FOUND"
    keeper, _ = hire(
        owner,
        s.cmp,
        "keeper@example.com",
        [{"type": "grant", "permission": "vehicle.maintenance.rules"}],
    )
    assert post(keeper, url, {"items": items}, key()).status_code == 403


def test_the_vehicles_of_the_model_are_offered(owner: Client, s: Scenario) -> None:
    def scooter(name: str, model: str) -> str:
        body = {"name": name, "location_id": s.location, "odometer_unit": "km"}
        more = {"vehicle_type": "motorcycle", "make_other": "Honda", "model_other": model}
        created = _ok(post(owner, f"/api/c/{s.cmp}/vehicles", {**body, **more}, key()))
        vehicle: str = created["vehicle"]["id"]
        return vehicle

    first, second = scooter("Click 1", "Click 125"), scooter("Click 2", "click-125")
    other = scooter("PCX", "PCX 160")
    group = _group(owner, s, first)
    assert group["outside"] == 1
    offered = _ok(owner.get(_url(s, group["id"])))["offered"]
    assert [v["id"] for v in offered] == [second]
    # The rules of a vehicle are taken from what the company has: those of the model come first.
    third = scooter("Another Click", "Click 125")
    _add_rule(owner, s, vehicle=other)

    def ready(client: Client, vehicle: str) -> tuple[list[Any], list[Any]]:
        found = _ok(client.get(f"/api/c/{s.cmp}/service/vehicles/{vehicle}/maintenance/ready"))
        groups = [(g["name"], len(g["rules"]), g["same_model"]) for g in found["groups"]]
        return groups, [(v["name"], v["same_model"]) for v in found["vehicles"]]

    assert ready(owner, third) == ([("Scooters", 2, True)], [("Click 1", True), ("PCX", False)])
    assert ready(owner, other) == ([("Scooters", 2, False)], [("Click 1", False)])
    # A vehicle is in one group: another one is not offered to it.
    assert ready(owner, first) == ([], [("PCX", False)])
    seer, _ = hire(
        owner, s.cmp, "seer@example.com", [{"type": "grant", "permission": "vehicle.view"}]
    )
    url = f"/api/c/{s.cmp}/service/vehicles/{third}/maintenance/ready"
    assert seer.get(url).status_code == 403
    _ok(_add(owner, s, group, second, third))
    assert _ok(owner.get(_url(s)))["groups"][0]["outside"] == 0


def test_rights_are_those_of_the_locations(owner: Client, s: Scenario) -> None:
    far = add_location(owner, s.cmp, "Samui")
    there = add_vehicle(owner, s, far, name="Far one")
    group = _group(owner, s, s.vehicle, there)
    viewer, _ = hire(
        owner, s.cmp, "v@example.com", [{"type": "grant", "permission": "vehicle.view"}]
    )
    assert len(_ok(viewer.get(_url(s)))["groups"]) == 1
    assert post(viewer, _url(s), {}, key()).status_code == 403
    assert _add(viewer, s, group, s.vehicle).status_code == 403

    def here(permission: str) -> dict[str, Any]:
        return {"type": "grant", "permission": permission, "locations": [s.location]}

    local, _ = hire(
        owner, s.cmp, "l@example.com", [here("vehicle.view"), here("vehicle.maintenance.rules")]
    )
    seen = _ok(local.get(_url(s, group["id"])))
    assert [v["id"] for v in seen["vehicles"]] == [s.vehicle]
    assert seen["group"]["hidden"] == 1 and not seen["group"]["changeable"]
    # A change of the group would change the vehicle in the other location too.
    assert _change(local, s, group, name="Mine").status_code == 403
    assert _remove(local, s, group, there).status_code == 403
    assert _remove(local, s, group, s.vehicle).status_code == 200
    assert _change(owner, s, group, name="Ours").status_code == 200


def test_a_copy_of_rules_leaves_the_group_whole(
    owner: Client, s: Scenario, two: tuple[str, str]
) -> None:
    _group(owner, s, s.vehicle)
    _add_rule(owner, s, vehicle=two[1], interval_days=30)
    source = _rules(owner, s, two[1])["rules"][0]["id"]
    url = f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/maintenance/copy"
    body = {"from_vehicle_id": two[1], "choices": {source: "replace"}}
    _ok(post(owner, url, body, key()))
    rules = _by_name(owner, s, s.vehicle)
    assert sorted(rules) == ["Brake fluid", "Oil"]
    assert rules["Oil"]["instead_of"]["interval_distance"] == 3000


def test_the_list_reads_the_fleet_once(owner: Client, s: Scenario) -> None:
    group = _group(owner, s, s.vehicle)

    def queries(path: str) -> int:
        with CaptureQueriesContext(
            connection,
        ) as found:
            _ok(owner.get(path))
        return len(found)

    paths = [_url(s), _url(s, group["id"]), f"/api/c/{s.cmp}/service/maintenance-due"]
    before = [queries(p) for p in paths]
    more = [add_vehicle(owner, s, s.location, name=f"V{i}") for i in range(4)]
    _ok(_add(owner, s, group, *more))
    assert [queries(p) for p in paths] == before
    assert AuditEvent.objects.filter(action="maintenance_group.vehicles_added").count() == 2
