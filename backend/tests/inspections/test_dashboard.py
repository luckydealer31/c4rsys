"""The mileage from a photo of the dashboard (ТЗ § 25.9.4, stage 3)."""

from typing import Any
from uuid import uuid4

import pytest
from django.core.management import call_command
from django.test import Client

from c4rsys.inspections import dashboard
from c4rsys.inspections.models import Inspection
from c4rsys.platform import errors
from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.files.helpers import PNG, upload
from tests.inspections.helpers import at, created, saved_with_damage
from tests.recognition.helpers import service as reading_service
from tests.rentals.scenario import Scenario

pytestmark = pytest.mark.django_db


def test_the_trip_counter_is_not_the_mileage() -> None:
    read = dashboard.parse({"odometer": "045 230", "trip": "312,4", "unit": "KM"})
    assert read == {"odometer": "45230", "trip": "312.4", "unit": "km"}
    assert dashboard.parse({"odometer": "4523O", "trip": None, "unit": "miles"}) == {
        "odometer": "",
        "trip": "",
        "unit": "",
    }
    assert dashboard.parse({"odometer": "100"})["odometer"] == "100"
    with pytest.raises(errors.ApiError):
        dashboard.parse("45230")


def _read(owner: Client, s: Scenario, item: dict[str, Any], settings: Any, answer: Any) -> Any:
    taken = upload(owner, "inspection_photo", PNG + uuid4().bytes, str(uuid4()))
    body = {
        "task": "dashboard",
        "target_type": "inspection",
        "target_id": item["id"],
        "file_id": taken.json()["file"]["id"],
    }
    with reading_service(settings, lambda content, kind: answer):
        made = post(owner, f"/api/c/{s.cmp}/recognitions", body, key())
        assert made.status_code == 201, made.content
        call_command("read_documents", "--once")
    url = f"/api/c/{s.cmp}/recognitions/{made.json()['recognition']['id']}"
    job = owner.get(url).json()["recognition"]
    assert job["state"] == "ready", job
    return job


def _apply(owner: Client, s: Scenario, job: Any) -> Any:
    return post(
        owner,
        f"/api/c/{s.cmp}/recognitions/{job['id']}/apply",
        {"groups": {"dashboard": {"odometer": "99000"}}, "expected_version": 1},
        key(),
    )


def test_the_value_waits_for_the_employee(owner: Client, s: Scenario, settings: Any) -> None:
    item = created(owner, s)
    job = _read(owner, s, item, settings, {"odometer": "99000", "trip": "120.5", "unit": "km"})
    [group] = job["review"]["groups"]
    assert [(f["name"], f["value"], f["status"]) for f in group["fields"]] == [
        ("odometer", "99000", "check"),
        ("trip", "120.5", "check"),
    ]
    assert job["review"]["warnings"] == []
    assert _apply(owner, s, job).status_code == 200
    # The form saves it with the inspection.
    assert Inspection.objects.get(pk=item["id"]).odometer_value is None


def test_only_a_trip_another_unit_and_a_conflict(owner: Client, s: Scenario, settings: Any) -> None:
    saved_with_damage(owner, s, odometer="10000", performed_at=at(-2))
    item = created(owner, s)
    trip = _read(owner, s, item, settings, {"odometer": "", "trip": "120.5", "unit": ""})
    assert trip["review"]["warnings"] == [{"code": "trip_only", "value": "120.5"}]
    assert trip["review"]["groups"][0]["chosen"] is False
    less = _read(owner, s, item, settings, {"odometer": "1", "trip": "", "unit": "mi"})
    codes = [w["code"] for w in less["review"]["warnings"]]
    assert codes == ["unit_other", "odometer_conflict"]
    assert less["review"]["groups"][0]["fields"][0]["status"] == "error"


def test_a_closed_inspection_takes_nothing(owner: Client, s: Scenario, settings: Any) -> None:
    item = created(owner, s)
    job = _read(owner, s, item, settings, {"odometer": "99000", "trip": "", "unit": ""})
    Inspection.objects.filter(pk=item["id"]).update(
        state=Inspection.State.CANCELLED, end_reason="x"
    )
    assert _apply(owner, s, job).json()["error"]["code"] == "INSPECTION_NOT_EDITABLE"
