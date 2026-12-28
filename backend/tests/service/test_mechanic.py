"""The screen of a mechanic (customer's decision of 26.12.2026): the works by the vehicle, the start
in one tap, the photos of the result, and no prices without the right to see them."""

import importlib
import re
from datetime import timedelta
from typing import Any

import pytest
from django.apps import apps
from django.test import Client

from c4rsys.companies.models import PermissionAssignment, PermissionSetItem
from c4rsys.platform.models import AuditEvent
from c4rsys.service.models import ServiceJob
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.files.helpers import PNG, upload
from tests.rentals.scenario import NOW, Scenario, add_location, add_vehicle
from tests.service.test_fits import grant
from tests.service.test_materials import _add, _lot
from tests.service.test_materials import stock as stock  # the fixture
from tests.service.test_service import _at, _code, _do, _job, _ok, _op, _order, _work

pytestmark = pytest.mark.django_db
UUIDS = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

SET = [{"type": "set", "set": "mechanic"}]


def _mine(client: Client, s: Scenario) -> dict[str, Any]:
    response = client.get(f"/api/c/{s.cmp}/service/my-works")
    assert response.status_code == 200, response.content
    body: dict[str, Any] = response.json()
    return body


def _names(groups: list[dict[str, Any]]) -> list[tuple[int, list[str]]]:
    return [(g["number"], [j["name"] for j in g["jobs"]]) for g in groups]


def _photo(client: Client, name: str = "a", purpose: str = "work_photo") -> str:
    response = upload(client, purpose, key=f"work-{name}")
    assert response.status_code == 201, response.content
    file_id: str = response.json()["file"]["id"]
    return file_id


def _in_service(owner: Client, s: Scenario, works: list[str], **body: Any) -> dict[str, Any]:
    op = _op(owner, s, works, **body)
    return _ok(_do(owner, s, op, "accept", accepted_at=_at(-3)))


def test_works_stand_by_the_vehicle_and_go_through_the_screen(owner: Client, s: Scenario) -> None:
    oil, brakes = _work(owner, s, name="Oil"), _work(owner, s, name="Brakes")
    mechanic, employment = hire(owner, s.cmp, "mechanic@example.com", SET)
    other, _ = hire(owner, s.cmp, "other@example.com", SET)
    here = _in_service(
        owner, s, [oil["id"], brakes["id"]], planned_start=_at(-2), planned_end=_at(5)
    )
    later = _op(owner, s, [oil["id"]], vehicle_card_id=add_vehicle(owner, s, s.location, "B"))
    _ok(_job(owner, s, later["jobs"][0], "assign", executor_id=employment))

    seen = _mine(mechanic, s)
    # One vehicle once, whatever the number of its works; the one not accepted yet waits.
    assert _names(seen["mine"]) == [(later["number"], ["Oil"])]
    assert seen["mine"][0]["state"] == "planned"
    assert _names(seen["free"]) == [(here["number"], ["Oil", "Brakes"])]
    assert seen["finished"] == []

    job = seen["free"][0]["jobs"][0]
    _ok(_job(mechanic, s, job, "take"))
    seen = _mine(mechanic, s)
    # What may be begun is before what is only planned.
    assert _names(seen["mine"]) == [(here["number"], ["Oil"]), (later["number"], ["Oil"])]
    assert _names(seen["free"]) == [(here["number"], ["Brakes"])]
    assert _names(_mine(other, s)["mine"]) == []

    # «Start» in one tap: the time is that of the server.
    op = _ok(_job(mechanic, s, seen["mine"][0]["jobs"][0], "start"))
    assert ServiceJob.objects.get(pk=job["id"]).actual_start == NOW
    assert op["state"] == "in_progress"
    started = _mine(mechanic, s)["mine"][0]["jobs"][0]
    assert started["state"] == "in_progress" and started["actual_start"]

    done = _job(mechanic, s, started, "complete", actual_end=NOW.isoformat(), odometer="10500")
    _ok(done)
    seen = _mine(mechanic, s)
    assert _names(seen["mine"]) == [(later["number"], ["Oil"])]
    assert _names(seen["finished"]) == [(here["number"], ["Oil"])]
    assert seen["finished"][0]["odometer"]["value"] == "10500"
    assert _mine(other, s)["finished"] == []


def test_finished_today_is_the_day_of_the_location(owner: Client, s: Scenario) -> None:
    mechanic, employment = hire(owner, s.cmp, "mechanic@example.com", SET)
    oil = _work(owner, s)
    op = _op(owner, s, [oil["id"], oil["id"]])
    op = _ok(_do(owner, s, op, "accept", accepted_at=_at(-60)))
    for index, end in enumerate((_at(-1), _at(-30))):
        op = _ok(_job(owner, s, op["jobs"][index], "assign", executor_id=employment))
        op = _ok(_job(owner, s, op["jobs"][index], "start", actual_start=_at(-50)))
        op = _ok(_job(owner, s, op["jobs"][index], "complete", actual_end=end, odometer="10500"))
    finished = _mine(mechanic, s)["finished"]
    assert [j["id"] for g in finished for j in g["jobs"]] == [op["jobs"][0]["id"]]


def test_the_screen_has_no_prices_and_only_the_allowed_places(
    owner: Client, s: Scenario, stock: dict[str, Any]
) -> None:
    oil = _work(owner, s, price="300")
    op = _in_service(owner, s, [oil["id"]])
    body = {"item_id": stock["oil"], "lot_id": _lot(stock["oil"]), "quantity": "4"}
    assert _add(owner, s, op["jobs"][0], stock, **body).status_code == 201
    post(
        owner,
        f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/findings",
        {"description": "Worn chain", "urgency": "soon", "photos": [], "operation_id": op["id"]},
        key(),
    )
    # Even for one who sees the prices elsewhere: it is a screen of works.
    response = owner.get(f"/api/c/{s.cmp}/service/my-works")
    group = response.json()["free"][0]
    assert group["findings"] == 1
    assert "price" not in response.content.decode() and "client_id" not in group
    part = group["jobs"][0]["parts"][0]
    assert (part["quantity"], part["state"]) == ("4", "issued")

    far = add_location(owner, s.cmp, "Far")
    stranger, _ = hire(
        owner, s.cmp, "far@example.com", [{"type": "set", "set": "mechanic", "locations": [far]}]
    )
    assert _mine(stranger, s) == {"mine": [], "free": [], "finished": []}
    seer, _ = hire(owner, s.cmp, "seer@example.com", grant("service.view"))
    assert seer.get(f"/api/c/{s.cmp}/service/my-works").status_code == 403
    assert Client().get(f"/api/c/{s.cmp}/service/my-works").status_code == 401


def test_photos_of_the_work_are_for_the_employees(owner: Client, s: Scenario) -> None:
    mechanic, _ = hire(owner, s.cmp, "mechanic@example.com", SET)
    oil = _work(owner, s)
    op = _in_service(owner, s, [oil["id"], oil["id"]])
    first, second = _photo(mechanic), _photo(mechanic, "b")
    job = _ok(_job(mechanic, s, op["jobs"][0], "start"))["jobs"][0]
    result = {"actual_end": NOW.isoformat(), "odometer": "10500"}

    def refused(photos: list[str]) -> str:
        response = _job(mechanic, s, job, "complete", photos=photos, **result)
        assert response.status_code == 400, response.content
        return str(response.json()["error"]["code"])

    assert refused([first, first]) == "FILE_REPEATED"
    assert refused([first] + ["0" * 8 + f"-0000-4000-8000-{i:012d}" for i in range(10)]) == (
        "TOO_MANY_PHOTOS"
    )
    # Somebody else's file, and one uploaded for another purpose.
    assert refused([_photo(owner, "c")]) == "FILE_NOT_USABLE"
    assert refused([_photo(mechanic, "d", "finding_photo")]) == "FILE_NOT_USABLE"

    op = _ok(_job(mechanic, s, job, "complete", photos=[first, second], **result))
    assert op["jobs"][0]["photos"] == [first, second]
    event = AuditEvent.objects.filter(action="service_job.completed").latest("occurred_at")
    assert (event.after or {})["photos"] == [first, second]
    url = f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/history"
    assert owner.get(url).json()["jobs"][0]["photos"] == [first, second]
    assert _mine(mechanic, s)["finished"][0]["jobs"][0]["photos"] == [first, second]

    # A photo belongs to one work.
    job = _ok(_job(mechanic, s, op["jobs"][1], "start"))["jobs"][1]
    assert refused([first]) == "FILE_NOT_USABLE"

    assert owner.get(f"/api/files/{first}").content == PNG
    far = add_location(owner, s.cmp, "Far")
    stranger, _ = hire(
        owner, s.cmp, "far@example.com", [{"type": "set", "set": "mechanic", "locations": [far]}]
    )
    assert stranger.get(f"/api/files/{first}").status_code == 404
    # The client is told of the work and not of its photos.
    order = _order(owner, s, op["order_id"])
    assert first not in str(order.get("client_view", ""))


def test_prices_are_seen_with_the_right(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    mechanic, employment = hire(owner, s.cmp, "mechanic@example.com", SET)
    seeing, _ = hire(owner, s.cmp, "seeing@example.com", [*SET, *grant("service.price.view")])
    changing, _ = hire(owner, s.cmp, "changing@example.com", grant("service.view", "service.price"))
    rate = {"location_id": None, "rate": "777"}
    owner.put(f"/api/c/{s.cmp}/service/rates", rate, content_type="application/json", headers=key())
    oil = _work(owner, s, price="4321")
    op = _in_service(owner, s, [oil["id"]])
    body = {"item_id": stock["oil"], "lot_id": _lot(stock["oil"]), "quantity": "4"}
    _add(owner, s, op["jobs"][0], stock, **body)
    base = f"/api/c/{s.cmp}/service"
    card = f"{base}/operations/{op['id']}"

    def pages(client: Client) -> dict[str, str]:
        urls = [
            card,
            f"{base}/operations",
            f"{base}/operations?board=1",
            f"{base}/works",
            f"{base}/works/{oil['id']}",
            f"{base}/rates",
            f"{base}/queue",
        ]
        found = {url: client.get(url) for url in urls}
        assert {r.status_code for r in found.values()} == {200}
        # The ids are cut out: their random digits may be those of a price.
        return {url: UUIDS.sub("", r.content.decode()) for url, r in found.items()}

    for url, text in pages(mechanic).items():
        assert "4321" not in text and "777" not in text and '"250"' not in text, url
    shown = pages(seeing)
    assert '"250"' in shown[card] and "777" in shown[f"{base}/rates"]
    assert all("4321" in text for url, text in shown.items() if not url.endswith("rates"))
    # Whoever changes the prices, sees them.
    assert "4321" in changing.get(card).content.decode()
    # An empty price is told apart from a hidden one.
    assert mechanic.get(card).json()["operation"]["prices_shown"] is False
    assert owner.get(card).json()["operation"]["prices_shown"] is True

    # The answers of the actions are without prices too.
    op = _ok(_job(mechanic, s, op["jobs"][0], "take"))
    assert op["jobs"][0]["executor_id"] == employment
    assert op["jobs"][0]["price"] is None and op["materials"][0]["amount"] is None
    op = _ok(_job(mechanic, s, op["jobs"][0], "start"))
    op = _ok(
        _job(mechanic, s, op["jobs"][0], "complete", actual_end=NOW.isoformat(), odometer="10500")
    )
    assert "4321" not in str(op)
    # The money is counted all the same.
    assert _order(owner, s, op["order_id"])["amounts"]["THB"]["charged"] == "5321.00"
    history = f"{base}/vehicles/{s.vehicle}/history"
    row = mechanic.get(history).json()["jobs"][0]
    assert (row["price"], row["prices_shown"]) == (None, False)
    assert seeing.get(history).json()["jobs"][0]["price"] == "4321"


def test_a_work_is_terminated_without_a_price_by_one_who_does_not_see_it(
    owner: Client, s: Scenario
) -> None:
    mechanic, _ = hire(owner, s.cmp, "mechanic@example.com", SET)
    op = _in_service(owner, s, [_work(owner, s, price="300")["id"]])
    op = _ok(_job(mechanic, s, op["jobs"][0], "start"))
    end = {"actual_end": NOW.isoformat(), "reason": "Bolt is broken"}
    refused = _job(mechanic, s, op["jobs"][0], "terminate", price="100", **end)
    assert refused.status_code == 403
    assert refused.json()["error"]["params"]["permission"] == "service.price.view"

    op = _ok(_job(mechanic, s, op["jobs"][0], "terminate", **end))
    assert op["jobs"][0]["state"] == "terminated" and op["blockers"] == []
    # The manager says what it costs: until then the order does not close (§ 16.1.4).
    op = owner.get(f"/api/c/{s.cmp}/service/operations/{op['id']}").json()["operation"]
    assert op["blockers"] == ["service_price_missing"]
    op = _ok(_job(owner, s, op["jobs"][0], "price", price="100"))
    assert op["blockers"] == []


def test_a_start_without_a_time_keeps_its_rules(owner: Client, s: Scenario) -> None:
    mechanic, _ = hire(owner, s.cmp, "mechanic@example.com", SET)
    op = _op(owner, s, [_work(owner, s)["id"]])
    refused = _job(mechanic, s, op["jobs"][0], "start")
    assert _code(refused) == "SERVICE_VEHICLE_NOT_ACCEPTED"
    future = (NOW + timedelta(minutes=5)).isoformat()
    op = _ok(_do(owner, s, op, "accept", accepted_at=_at(-1)))
    late = _job(mechanic, s, op["jobs"][0], "start", actual_start=future)
    assert _code(late) == "FUTURE_TIME_NOT_ALLOWED"


def test_the_present_managers_go_on_seeing_the_prices(owner: Client, s: Scenario) -> None:
    """§ 23.1.3: the migration changes the sets, not the employees who hold them."""
    ref = {"type": "set", "set": "service_manager"}
    manager, employment = hire(owner, s.cmp, "manager@example.com", [ref])
    held = PermissionAssignment.objects.get(employment_id=employment, kind="set")
    held.permissions = [p for p in held.permissions if p != "service.price.view"]
    held.save(update_fields=["permissions"])
    migration = importlib.import_module(
        "c4rsys.companies.migrations.0046_service_price_view_permission"
    )

    def holders() -> set[str]:
        return set(
            PermissionSetItem.objects.filter(
                permission_id="service.price.view", permission_set__is_system=True
            ).values_list("permission_set__code", flat=True)
        )

    migration.backward(apps, None)
    assert holders() == set()
    migration.forward(apps, None)
    migration.forward(apps, None)
    assert holders() == {"company_admin", "service_manager"}
    op = _op(owner, s, [_work(owner, s, price="4321")["id"]])
    url = f"/api/c/{s.cmp}/service/operations/{op['id']}"
    assert manager.get(url).json()["operation"]["jobs"][0]["price"] == "4321"
