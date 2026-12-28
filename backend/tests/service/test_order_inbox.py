"""The order of an outer service and a document of a supplier uploaded without a place (ТЗ
§ 25.9.4, stage 5): several actions of one document, each done once."""

from collections.abc import Iterator
from decimal import Decimal
from typing import Any
from uuid import uuid4

import pytest
from django.test import Client

from c4rsys.fleet.models import OdometerReading, Vehicle, VehicleCard, VehicleCardDocument
from c4rsys.recognition import inbox, queue, services
from c4rsys.recognition.models import Job
from c4rsys.recognition.services import Kind, Reply, Spent
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.files.helpers import upload
from tests.rentals.scenario import Scenario
from tests.service.test_external import garage  # noqa: F401
from tests.service.test_fits import grant
from tests.service.test_order_reading import _day, _groups, _order
from tests.service.test_service import _op, _work

pytestmark = pytest.mark.django_db

VIN = "JTDBR32E720012345"


@pytest.fixture
def box(settings: Any) -> Iterator[dict[str, Any]]:
    box: dict[str, Any] = {
        "any": {**dict.fromkeys(inbox.KEYS, ""), "kind": "service_order", "vin": VIN},
        "service_order": _order(vin=VIN, odometer="30000", odometer_unit="km"),
    }

    def read(kind: Kind[Any], content: bytes, content_type: str) -> Reply:
        return Reply(box[kind.code], Spent("test-model", 1000, 100, Decimal("0.003")))

    services.register("test", read)
    settings.C4R_INVOICE_RECOGNITION = "test"
    yield box
    services._services.pop("test", None)


def _document(client: Client, s: Scenario) -> dict[str, Any]:
    while queue.run_one():
        pass
    [document] = client.get(f"/api/c/{s.cmp}/inbox").json()["documents"]
    return dict(document)


def _upload(client: Client, s: Scenario) -> dict[str, Any]:
    content = b"%PDF-1.4\n" + str(uuid4()).encode()
    file = upload(client, "inbox", content, str(uuid4())).json()["file"]["id"]
    made = post(client, f"/api/c/{s.cmp}/inbox", {"file_id": file, "file_name": "a.pdf"}, key())
    assert made.status_code == 201, made.content
    return _document(client, s)


def _begin(client: Client, s: Scenario, document: dict[str, Any], offer: dict[str, Any]) -> Any:
    target = offer["target"] or {"type": "", "id": None}
    body = {"action": offer["action"], "target_type": target["type"], "target_id": target["id"]}
    return post(client, f"/api/c/{s.cmp}/inbox/{document['id']}/act", body, key())


def _apply(client: Client, s: Scenario, job: dict[str, Any], *groups: str) -> Any:
    body = {
        "groups": _groups(job, *groups),
        "keep_file": "order" in groups,
        "expected_version": job["review"]["version"],
    }
    return post(client, f"/api/c/{s.cmp}/recognitions/{job['id']}/apply", body, key())


def test_one_order_gives_several_actions(
    owner: Client,
    s: Scenario,
    garage: str,  # noqa: F811
    box: dict[str, Any],
) -> None:
    Vehicle.objects.filter(pk=VehicleCard.objects.get(pk=s.vehicle).vehicle_id).update(vin=VIN)
    # Without a record of the service: a new one is offered, and the card of the vehicle.
    document = _upload(owner, s)
    assert [(o["action"], o["way"]) for o in document["offers"]] == [
        ("new_operation", "go"),
        ("service_order", "read"),
    ]

    op = _op(owner, s, [_work(owner, s)["id"]], location_id=None, counterparty_id=garage)
    document = _document(owner, s)
    into_op, into_card = document["offers"]
    assert [o["target"]["type"] for o in (into_op, into_card)] == [
        "service_operation",
        "vehicle_card",
    ]
    assert into_op["target"]["id"] == op["id"]
    for offer in (into_op, into_card):
        assert _begin(owner, s, document, offer).status_code == 200
    document = _document(owner, s)
    of_op, of_card = (o["step"]["reading"] for o in document["offers"])
    # The mileage is offered by both until one of them writes it.
    mileage = [g for g in of_card["review"]["groups"] if g["name"] == "mileage"]
    assert mileage and mileage[0]["chosen"]
    written = _apply(owner, s, of_op, "work_1", "mileage")
    assert written.status_code == 200, written.content
    assert OdometerReading.objects.filter(value=30000).count() == 1

    document = _document(owner, s)
    assert [o["step"]["state"] for o in document["offers"]] == ["done", "ready"]
    of_card = document["offers"][1]["step"]["reading"]
    # Written already: it is not chosen by itself once more.
    assert not any(g["chosen"] for g in of_card["review"]["groups"] if g["name"] == "mileage")
    # The second action is given up — the first one stays.
    closed = post(owner, f"/api/c/{s.cmp}/inbox/{document['id']}/close", {}, key())
    assert closed.status_code == 200, closed.content
    states = dict(Job.objects.values_list("target_type", "state"))
    assert states == {
        "company": "applied",
        "service_operation": "applied",
        "vehicle_card": "cancelled",
    }
    assert OdometerReading.objects.filter(value=30000).count() == 1
    assert not VehicleCardDocument.objects.exists()


def test_the_warehouse_is_offered_where_it_is(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    box["any"] = {**box["any"], "kind": "invoice", "vin": "", "document_date": _day(-1)}
    document = _upload(owner, s)
    assert [o["action"] for o in document["offers"]] == ["expense_draft"]
    url = f"/api/c/{s.cmp}/locations/{s.location}/contexts"
    assert post(owner, url, {"type": "warehouse"}, key()).status_code == 201
    document = _document(owner, s)
    assert [(o["action"], o["blocked"]) for o in document["offers"]] == [
        ("new_receipt", ""),
        ("expense_draft", ""),
    ]
    # The file is the one the form of the receipt takes.
    begun = _begin(owner, s, document, document["offers"][0]).json()
    assert begun["file_id"]
    assert begun["document"]["offers"][0]["step"]["state"] == "started"

    clerk, _ = hire(owner, s.cmp, "clerk@example.com", grant("warehouse.view"))
    offer = _upload(clerk, s)["offers"][0]
    assert (offer["action"], offer["blocked"]) == ("new_receipt", "no_right")
