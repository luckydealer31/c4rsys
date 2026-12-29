"""The order of an outer service read into its record and into the card of the vehicle (ТЗ
§ 25.9.4, stage 4). The outer service that reads is a function of the test."""

from collections.abc import Iterator
from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.fleet.models import OdometerReading, VehicleCardDocument
from c4rsys.recognition import queue
from c4rsys.recognition.models import Job
from c4rsys.service.models import ContractorMaterial, MaintenanceRule, ServiceJob, ServiceWork
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.files.helpers import upload
from tests.recognition.helpers import service as reading_service
from tests.rentals.scenario import Scenario
from tests.service.test_external import garage  # noqa: F401
from tests.service.test_fits import grant
from tests.service.test_service import _op, _work

pytestmark = pytest.mark.django_db

PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n"
HEAD = (
    "document_name service_name service_tax_number number vin plate recommendations warranty "
    "next_service_name document_date next_service_on odometer next_service_odometer discount tax "
    "total odometer_unit currency"
).split()


def _day(days: int) -> str:
    return (timezone.now() + timedelta(days=days)).date().isoformat()


def _order(**values: Any) -> dict[str, Any]:
    return {
        **dict.fromkeys(HEAD, ""),
        "document_name": "Заказ-наряд",
        "service_name": "Patong Gearbox",
        "number": "ЗН-15",
        "document_date": _day(-1),
        "currency": "THB",
        "total": "4 100",
        "recommendations": "Заменить колодки",
        "works": [
            {"name": "oil change", "quantity": "1", "total": "600"},
            {"name": "Развал-схождение", "quantity": "1", "total": "1500"},
        ],
        "parts": [
            {
                "name": "Масло 5W30",
                "article": "OIL-1",
                "quantity": "4",
                "unit": "л",
                "unit_cost": "500",
                "total": "2000",
            }
        ],
        **values,
    }


@pytest.fixture
def box(settings: Any) -> Iterator[dict[str, Any]]:
    box: dict[str, Any] = {"answer": _order()}
    with reading_service(settings, lambda content, kind: box["answer"]):
        yield box


def _put(client: Client, s: Scenario, target: str, target_id: str, content: bytes = PDF) -> Any:
    file = upload(client, "vehicle_paper", content=content, key=next(iter(key().values())))
    assert file.status_code == 201, file.content
    body = {
        "task": "service_order",
        "target_type": target,
        "target_id": target_id,
        "file_id": file.json()["file"]["id"],
        "file_name": "order.pdf",
    }
    return post(client, f"/api/c/{s.cmp}/recognitions", body, key())


def _read(client: Client, s: Scenario, target: str, target_id: str, n: int = 1) -> dict[str, Any]:
    made = _put(client, s, target, target_id, PDF + bytes([n]))
    assert made.status_code == 201, made.content
    while queue.run_one():
        pass
    url = f"/api/c/{s.cmp}/recognitions/{made.json()['recognition']['id']}"
    job: dict[str, Any] = client.get(url).json()["recognition"]
    assert job["state"] == "ready", job
    return job


def _groups(job: dict[str, Any], *names: str) -> dict[str, dict[str, str]]:
    return {
        g["name"]: {f["name"]: f["value"] for f in g["fields"]}
        for g in job["review"]["groups"]
        if g["name"] in names
    }


def _group(job: dict[str, Any], name: str) -> dict[str, Any]:
    found: dict[str, Any] = next(g for g in job["review"]["groups"] if g["name"] == name)
    return found


def _apply(client: Client, s: Scenario, job: dict[str, Any], groups: Any, **body: Any) -> Any:
    data = {"groups": groups, "expected_version": job["review"]["version"], **body}
    return post(client, f"/api/c/{s.cmp}/recognitions/{job['id']}/apply", data, key())


def _codes(job: dict[str, Any]) -> set[str]:
    return {w["code"] for w in job["review"]["warnings"]}


def _refused(response: Any) -> tuple[str, str]:
    error = response.json()["error"]
    return error["code"], error.get("field") or next(iter(error.get("fields", {"": 0})), "")


def test_works_and_parts_of_a_contractor(
    owner: Client,
    s: Scenario,
    garage: str,  # noqa: F811
    box: dict[str, Any],
) -> None:
    oil = _work(owner, s)  # «Oil change» is planned in the record
    op = _op(owner, s, [oil["id"]], location_id=None, counterparty_id=garage)
    job = _read(owner, s, "service_operation", op["id"])
    # 600 + 1500 + 2000 = 4100: nothing to tell.
    assert _codes(job) == set()
    planned, unknown, part = (_group(job, n) for n in ("work_1", "work_2", "part_1"))
    assert planned["chosen"] and planned["title"] == "oil change"
    assert planned["fields"][0]["value"] == f"job:{op['jobs'][0]['id']}"
    # A work that is not in the catalog is a choice of the employee.
    assert not unknown["chosen"] and unknown["fields"][0]["value"] == ""
    assert {"code": "new", "name": ""} in job["review"]["options"]["work"]
    assert part["chosen"] and part["fields"][-1]["value"] == "line:1"
    notes = {n["code"]: n["value"] for n in job["review"]["notes"]}
    assert notes == {"total": "4100", "recommendations": "Заменить колодки"}

    groups = _groups(job, "work_1", "work_2", "part_1", "order")
    refused = _apply(owner, s, job, groups)
    assert _refused(refused)[0] == "FIELD_REQUIRED" and ServiceJob.objects.count() == 1
    groups["work_2"]["work"] = "new"
    groups["part_1"]["for_work"] = "line:2"
    applied = _apply(owner, s, job, groups, keep_file=True)
    assert applied.status_code == 200, applied.content

    first, second = ServiceJob.objects.order_by("created_at", "id")
    assert (first.contractor_cost, second.contractor_cost) == (Decimal(600), Decimal(1500))
    assert str(second.contractor_id) == garage and second.snapshot["name"] == "Развал-схождение"
    # Its price for a client is not known from the bill; nothing is marked as done.
    assert ServiceWork.objects.get(pk=second.work_id).price is None
    assert {first.state, second.state} == {"planned"}
    material = ContractorMaterial.objects.get()
    assert (material.job_id, material.name) == (second.id, "Масло 5W30 OIL-1")
    assert (material.quantity, material.unit, material.cost) == (Decimal(4), "л", Decimal(2000))
    paper = VehicleCardDocument.objects.get()
    assert (paper.name, paper.number) == ("Заказ-наряд", "ЗН-15") and paper.file_id
    # A second confirmation writes nothing.
    assert _apply(owner, s, job, groups).status_code == 422
    assert ServiceJob.objects.count() == 2

    # The same order once more: it is told that it is known.
    again = _read(owner, s, "service_operation", op["id"], 2)
    assert "document_known" in _codes(again)
    assert not _group(again, "order")["chosen"]


def test_a_part_of_a_work_that_is_not_taken(
    owner: Client,
    s: Scenario,
    garage: str,  # noqa: F811
    box: dict[str, Any],
) -> None:
    op = _op(owner, s, [_work(owner, s)["id"]], location_id=None, counterparty_id=garage)
    job = _read(owner, s, "service_operation", op["id"])
    refused = _apply(owner, s, job, _groups(job, "part_1"))
    assert _refused(refused)[0] == "SERVICE_READ_WORK_NOT_TAKEN"
    # The record was changed meanwhile.
    stale = post(
        owner,
        f"/api/c/{s.cmp}/recognitions/{job['id']}/apply",
        {"groups": _groups(job, "work_1"), "expected_version": 99},
        key(),
    )
    assert stale.status_code == 409
    assert ContractorMaterial.objects.count() == 0


def test_an_unknown_contractor_and_wrong_sums(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    box["answer"] = _order(total="5000", currency="USD", service_name="Somebody")
    op = _op(owner, s, [_work(owner, s)["id"]])  # the company's own service
    job = _read(owner, s, "service_operation", op["id"])
    assert {"contractor_unknown", "total_differs", "currency_other"} <= _codes(job)
    assert not any(g["name"].startswith(("work", "part")) for g in job["review"]["groups"])
    differs = next(w for w in job["review"]["warnings"] if w["code"] == "total_differs")
    assert differs["value"] == "900"
    forged = {"work_1": {"work": "new", "name": "X"}}
    assert _refused(_apply(owner, s, job, forged))[0] == "SERVICE_NOT_EXTERNAL"


def test_mileage_and_maintenance_of_a_vehicle(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    rules = f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/maintenance"
    rule = {"name": "Oil change", "interval_distance": 10000, "interval_days": 365}
    made = post(owner, rules, rule, key())
    assert made.status_code == 201, made.content
    before = OdometerReading.objects.filter(vehicle_card_id=UUID(s.vehicle)).count()
    box["answer"] = _order(
        odometer="52 300",
        odometer_unit="km",
        next_service_name="ТО-60",
        next_service_on=_day(364),
        next_service_odometer="60000",
    )
    job = _read(owner, s, "vehicle_card", s.vehicle)
    # Works and parts belong to a record of the service.
    assert {g["name"] for g in job["review"]["groups"]} == {"mileage", "done_1", "next", "order"}
    assert _group(job, "mileage")["chosen"] and _group(job, "done_1")["chosen"]
    # The vehicle has rules: whether one more is needed the employee decides.
    assert "rules_known" in _codes(job) and not _group(job, "next")["chosen"]
    following = _groups(job, "next")["next"]
    assert (following["interval_days"], following["interval_distance"]) == ("365", "7700")

    applied = _apply(owner, s, job, _groups(job, "mileage", "done_1", "next"))
    assert applied.status_code == 200, applied.content
    assert OdometerReading.objects.filter(vehicle_card_id=UUID(s.vehicle)).count() == before + 1
    old, new = (MaintenanceRule.objects.get(name=n) for n in ("Oil change", "ТО-60"))
    assert old.last_done_on and old.last_done_on.isoformat() == _day(-1)
    assert old.last_done_odometer == Decimal(52300)
    assert (new.interval_distance, new.next_due_odometer) == (7700, Decimal(60000))

    # A smaller mileage of a later day contradicts the one just written.
    box["answer"] = _order(odometer="1000", document_date=_day(0))
    job = _read(owner, s, "vehicle_card", s.vehicle, 2)
    assert "odometer_conflict" in _codes(job)
    assert not _group(job, "mileage")["chosen"]
    refused = _apply(owner, s, job, _groups(job, "mileage"))
    assert _refused(refused)[0] == "ODOMETER_SEQUENCE_CONFLICT"


def test_the_rights(owner: Client, s: Scenario, garage: str, box: dict[str, Any]) -> None:  # noqa: F811
    op = _op(owner, s, [_work(owner, s)["id"]], location_id=None, counterparty_id=garage)
    viewer, _ = hire(
        owner,
        s.cmp,
        "view@example.com",
        grant("service.view", "vehicle.view"),
    )
    assert _put(viewer, s, "service_operation", op["id"]).status_code == 403
    writer, _ = hire(
        owner,
        s.cmp,
        "write@example.com",
        grant("service.view", "service.create"),
    )
    job = _read(writer, s, "service_operation", op["id"])
    # Neither the cost, a new work of the catalog nor a document of the vehicle is offered.
    assert [f["name"] for f in _group(job, "work_1")["fields"]] == ["work", "name"]
    assert "new" not in {o["code"] for o in job["review"]["options"]["work"]}
    assert not any(g["name"] in ("order", "next") for g in job["review"]["groups"])
    forged = {"work_1": {**_groups(job, "work_1")["work_1"], "contractor_cost": "600"}}
    assert _apply(writer, s, job, forged).status_code == 403
    # The reading of one employee is not seen by another.
    assert owner.get(f"/api/c/{s.cmp}/recognitions/{job['id']}").status_code == 404
    assert Job.objects.get().state == "ready"


def test_the_mileage_of_one_document_is_taken_once(
    owner: Client,
    s: Scenario,
    garage: str,  # noqa: F811
    box: dict[str, Any],
) -> None:
    """The document of the record is read into the card of the vehicle as well."""
    box["answer"] = _order(odometer="30000", odometer_unit="km")
    op = _op(owner, s, [_work(owner, s)["id"]], location_id=None, counterparty_id=garage)
    of_op = _read(owner, s, "service_operation", op["id"])
    assert _group(of_op, "mileage")["chosen"]
    assert _apply(owner, s, of_op, _groups(of_op, "mileage")).status_code == 200
    of_card = _read(owner, s, "vehicle_card", s.vehicle)
    # Written already: it is not chosen by itself once more.
    assert not any(g["chosen"] for g in of_card["review"]["groups"] if g["name"] == "mileage")
    assert OdometerReading.objects.filter(value=30000).count() == 1
