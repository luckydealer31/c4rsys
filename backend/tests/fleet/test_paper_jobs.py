"""A paper read into a vehicle that is in the garage already (ТЗ § 25.9.4, stage 3)."""

from typing import Any
from uuid import UUID, uuid4

import pytest
from django.core.management import call_command
from django.test import Client

from c4rsys.fleet import card_documents
from c4rsys.fleet.models import VehicleModel
from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.files.helpers import upload
from tests.fleet.test_recognition import ANSWER
from tests.recognition.helpers import service as reading_service
from tests.rentals.scenario import Scenario, build

pytestmark = pytest.mark.django_db

# A VIN whose check digit agrees.
VIN = "1M8GDM9AXKP042788"


@pytest.fixture
def s(owner: Client) -> Scenario:
    return build(owner)


def _read(owner: Client, s: Scenario, settings: Any, answer: dict[str, Any]) -> dict[str, Any]:
    paper = upload(owner, "vehicle_paper", b"%PDF-1.4\n" + uuid4().bytes, str(uuid4()))
    body = {
        "task": "vehicle_paper",
        "target_type": "vehicle_card",
        "target_id": s.vehicle,
        "file_id": paper.json()["file"]["id"],
    }
    with reading_service(settings, lambda content, kind: answer):
        made = post(owner, f"/api/c/{s.cmp}/recognitions", body, key())
        assert made.status_code == 201, made.content
        call_command("read_documents", "--once")
    url = f"/api/c/{s.cmp}/recognitions/{made.json()['recognition']['id']}"
    job: dict[str, Any] = owner.get(url).json()["recognition"]
    assert job["state"] == "ready", job
    return job


def _apply(owner: Client, s: Scenario, job: dict[str, Any], groups: dict[str, Any]) -> Any:
    return post(
        owner,
        f"/api/c/{s.cmp}/recognitions/{job['id']}/apply",
        {"groups": groups, "keep_file": True, "expected_version": job["review"]["version"]},
        key(),
    )


def _fields(job: dict[str, Any], group: str) -> dict[str, dict[str, str]]:
    [found] = [g for g in job["review"]["groups"] if g["name"] == group]
    return {f["name"]: f for f in found["fields"]}


def _vehicle(owner: Client, s: Scenario) -> dict[str, Any]:
    body: dict[str, Any] = owner.get(f"/api/c/{s.cmp}/vehicles/{s.vehicle}").json()["vehicle"]
    return body


def test_only_the_chosen_values_change_the_card(owner: Client, s: Scenario, settings: Any) -> None:
    before = _vehicle(owner, s)["characteristics"]
    model = VehicleModel.objects.select_related("make").order_by("-name").first()
    assert model is not None
    answer = {
        **ANSWER,
        "vin": VIN,
        "vehicle_type": model.make.vehicle_type,
        "body_type": "",
        "make": model.make.name,
        "model": model.name,
        "power_kw": "66.0",
        "paper_name": "Blue book",
        "paper_number": "BB 1",
        "paper_issued_on": "2024-02-03",
        "passport_number": "77 XX 123",
    }
    job = _read(owner, s, settings, answer)
    fields = _fields(job, "card")
    assert fields["vin"]["status"] == "proved"
    assert fields["color"]["status"] == "check"
    assert fields["fuel_type"]["status"] == "unread"
    assert _fields(job, "paper")["valid_from"]["value"] == "2024-02-03"

    chosen = {k: fields[k]["value"] for k in ("vin", "make", "model", "vehicle_type", "year")}
    done = _apply(
        owner,
        s,
        job,
        {
            "card": {**chosen, "power_kw": "66"},
            "paper": {k: f["value"] for k, f in _fields(job, "paper").items()},
        },
    )
    assert done.status_code == 200, done.content
    after = _vehicle(owner, s)["characteristics"]
    assert (after["vin"], after["year"]) == (VIN, 2022)
    assert (after["make_name"], after["model_name"]) == (model.make.name, model.name)
    # Not chosen — not touched.
    assert after["color"] == before["color"]
    assert after["engine_number"] == before["engine_number"]
    [document] = card_documents.active_of(UUID(s.vehicle))
    assert (document.name, document.number) == ("Blue book", "BB 1")
    assert document.file_id is not None

    # Read once more: the card says the same now, and the document is there.
    again = _read(owner, s, settings, answer)
    assert _fields(again, "card")["year"]["status"] == "proved"
    assert _fields(again, "card")["make"]["status"] == "proved"
    assert _fields(again, "card")["power_kw"]["status"] == "proved"
    assert {"code": "document_known", "value": "BB 1"} in again["review"]["warnings"]


def test_a_wrong_vin_and_another_vehicle(owner: Client, s: Scenario, settings: Any) -> None:
    job = _read(owner, s, settings, {**ANSWER, "vin": VIN})
    assert _apply(owner, s, job, {"card": {"vin": VIN}}).status_code == 200
    other = VIN[:-1] + "9"
    job = _read(owner, s, settings, {**ANSWER, "vin": other})
    assert _fields(job, "card")["vin"]["status"] == "error"
    assert {"code": "vin_other", "value": other} in job["review"]["warnings"]


def test_a_card_changed_meanwhile_is_not_overwritten(
    owner: Client, s: Scenario, settings: Any
) -> None:
    first = _read(owner, s, settings, ANSWER)
    second = _read(owner, s, settings, ANSWER)
    assert _apply(owner, s, first, {"card": {"color": "White"}}).status_code == 200
    refused = _apply(owner, s, second, {"card": {"color": "Red"}})
    assert refused.status_code == 409
    assert _vehicle(owner, s)["characteristics"]["color"] == "White"
    for wrong in ({"year": "abc"}, {"unknown": "1"}, {"year": "1200"}):
        assert _apply(owner, s, second, {"card": wrong}).status_code == 400, wrong
