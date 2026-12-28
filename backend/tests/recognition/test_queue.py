"""The queue of documents (ТЗ § 25.9.4, stage 3): putting, reading, checking, writing."""

from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from django.core.management import call_command
from django.test import Client
from django.utils import timezone

from c4rsys.fleet import card_documents
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform.models import AuditEvent
from c4rsys.recognition import queue, services
from c4rsys.recognition.models import Job, Reading
from c4rsys.recognition.services import Outcome, ServiceError
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key
from tests.files.helpers import upload
from tests.recognition.helpers import service as reading_service
from tests.rentals.scenario import Scenario, build

pytestmark = pytest.mark.django_db

PDF = b"%PDF-1.4\n"
POLICY = {
    "name": "OSAGO",
    "number": "XXX 0123456789",
    "issued_by": "Insurer",
    "valid_from": "2026-05-01",
    "valid_until": "2099-04-30",
    "vin": "",
    "plate": "",
}


@pytest.fixture
def s(owner: Client) -> Scenario:
    return build(owner)


@pytest.fixture
def box(settings: Any) -> Any:
    box: dict[str, Any] = {"answer": POLICY, "asked": 0}

    def answer(content: bytes, content_type: str) -> Any:
        box["asked"] += 1
        if isinstance(box["answer"], Exception):
            raise box["answer"]
        return box["answer"]

    with reading_service(settings, answer):
        yield box


def _file(client: Client, n: int = 0, purpose: str = "vehicle_paper") -> str:
    made = upload(client, purpose, PDF + str(n).encode() * 50, str(uuid4()))
    return str(made.json()["file"]["id"])


def _put(client: Client, s: Scenario, n: int = 0, **body: Any) -> Any:
    data = {
        "task": "insurance",
        "target_type": "vehicle_card",
        "target_id": s.vehicle,
        "file_name": f"policy-{n}.pdf",
        **body,
    }
    data.setdefault("file_id", _file(client, n))
    return post(client, f"/api/c/{s.cmp}/recognitions", data, key())


def _job(client: Client, s: Scenario, job_id: str) -> dict[str, Any]:
    found: dict[str, Any] = client.get(f"/api/c/{s.cmp}/recognitions/{job_id}").json()
    return dict(found["recognition"])


def _act(client: Client, s: Scenario, job_id: str, action: str, **body: Any) -> Any:
    return post(client, f"/api/c/{s.cmp}/recognitions/{job_id}/{action}", body, key())


def _code(response: Any) -> str:
    return str(response.json()["error"]["code"])


def _values(job: dict[str, Any], group: str) -> dict[str, str]:
    [found] = [g for g in job["review"]["groups"] if g["name"] == group]
    return {f["name"]: f["value"] for f in found["fields"]}


def test_a_policy_goes_through_the_queue_into_the_card(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    made = _put(owner, s)
    assert made.status_code == 201, made.content
    job = made.json()["recognition"]
    assert (job["state"], job["review"]) == ("queued", None)
    # Nothing is asked while the employee waits.
    assert box["asked"] == 0

    call_command("read_documents", "--once")
    read = _job(owner, s, job["id"])
    assert (read["state"], box["asked"]) == ("ready", 1)
    assert _values(read, "policy") == {k: v for k, v in POLICY.items() if k not in ("vin", "plate")}
    # Still nothing in the card.
    assert card_documents.active_of(UUID(s.vehicle)) == []

    values = {**_values(read, "policy"), "name": "ОСАГО"}
    body = {
        "groups": {"policy": values},
        "keep_file": True,
        "expected_version": read["review"]["version"],
    }
    applied = _act(owner, s, job["id"], "apply", **body)
    assert applied.status_code == 200, applied.content
    assert applied.json()["recognition"]["state"] == "applied"
    [document] = card_documents.active_of(UUID(s.vehicle))
    assert (document.name, document.number) == ("ОСАГО", "XXX 0123456789")
    assert (document.issued_by, str(document.valid_until)) == ("Insurer", "2099-04-30")
    assert str(document.file_id) == job["file_id"]
    # What was read is not kept once it is written, and a second press writes nothing.
    assert Job.objects.get().result is None
    assert _code(_act(owner, s, job["id"], "apply", **body)) == "RECOGNITION_STATE"
    assert len(card_documents.active_of(UUID(s.vehicle))) == 1
    assert AuditEvent.objects.filter(action="recognition.applied").count() == 1


def test_a_refused_writing_leaves_the_document_to_be_checked(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    job = _put(owner, s).json()["recognition"]
    call_command("read_documents", "--once")
    values = {**_values(_job(owner, s, job["id"]), "policy"), "valid_until": "2020-01-01"}
    refused = _act(
        owner, s, job["id"], "apply", groups={"policy": values}, keep_file=True, expected_version=1
    )
    assert refused.status_code >= 400
    assert _job(owner, s, job["id"])["state"] == "ready"
    for groups in ({}, {"policy": "x"}, {"other": {"name": "x"}}, {"policy": {"name": 5}}):
        wrong = _act(owner, s, job["id"], "apply", groups=groups, expected_version=1)
        assert wrong.status_code == 400, groups
    assert card_documents.active_of(UUID(s.vehicle)) == []


def test_a_document_of_another_vehicle_and_a_known_one_are_told(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    plate = VehicleCard.objects.get(pk=s.vehicle).vehicle.plates.first()
    if plate is None:
        box["answer"] = {**POLICY, "valid_until": "2020-01-01", "valid_from": ""}
    else:
        box["answer"] = {**POLICY, "plate": "OTHER 999", "valid_until": "2020-01-01"}
    post(
        owner,
        f"/api/c/{s.cmp}/vehicles/{s.vehicle}/card-documents",
        {"name": "Policy", "number": "xxx0123456789"},
        key(),
    )
    job = _put(owner, s).json()["recognition"]
    call_command("read_documents", "--once")
    review = _job(owner, s, job["id"])["review"]
    codes = {w["code"] for w in review["warnings"]}
    assert codes >= {"document_known", "document_expired"}
    assert ("plate_other" in codes) == (plate is not None)
    assert review["groups"][0]["chosen"] is False


def test_retry_and_cancel(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    box["answer"] = ServiceError(Outcome.FILE, "too large")
    job = _put(owner, s).json()["recognition"]
    call_command("read_documents", "--once")
    failed = _job(owner, s, job["id"])
    assert (failed["state"], failed["error"]) == ("failed", services.CODES[Outcome.FILE])
    box["answer"] = POLICY
    assert _act(owner, s, job["id"], "retry").json()["recognition"]["state"] == "queued"
    call_command("read_documents", "--once")
    assert _job(owner, s, job["id"])["state"] == "ready"
    assert _code(_act(owner, s, job["id"], "retry")) == "RECOGNITION_STATE"
    assert _act(owner, s, job["id"], "cancel").json()["recognition"]["state"] == "cancelled"
    assert Job.objects.get().result is None
    url = f"/api/c/{s.cmp}/recognitions?target_type=vehicle_card&target_id={s.vehicle}"
    assert owner.get(url).json() == {"available": True, "recognitions": []}
    assert _act(owner, s, job["id"], "burn").status_code == 404


def test_an_overloaded_service_is_asked_again_later(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    box["answer"] = ServiceError(Outcome.BUSY, "overloaded")
    _put(owner, s)
    for attempt in range(1, queue.MAX_ATTEMPTS + 1):
        assert queue.run_one()
        job = Job.objects.get()
        assert job.attempts == attempt
        if attempt < queue.MAX_ATTEMPTS:
            assert (job.state, job.not_before > timezone.now()) == ("queued", True)
            # Not before its time.
            assert not queue.run_one()
            Job.objects.update(not_before=timezone.now())
    assert (job.state, job.error) == ("failed", services.CODES[Outcome.BUSY])


def test_a_job_of_a_dead_worker_is_taken_again_and_not_for_ever(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    _put(owner, s)
    first = queue.claim()
    assert first is not None
    # Another worker does not touch it while it is being read.
    assert queue.claim() is None
    long_ago = timezone.now() - services.STALE - timedelta(seconds=1)
    Job.objects.update(started_at=long_ago)
    second = queue.claim()
    assert second is not None and second.attempts == 2
    # The first worker comes back late: the job is not its own any more.
    queue.work(first)
    assert Job.objects.get().state == "reading"
    Job.objects.update(started_at=long_ago, attempts=queue.MAX_ATTEMPTS)
    assert queue.run_one()
    assert Job.objects.get().state == "failed"


def test_a_cancelled_job_does_not_come_back(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    job = _put(owner, s).json()["recognition"]
    taken = queue.claim()
    assert taken is not None
    assert _act(owner, s, job["id"], "cancel").status_code == 200
    queue.work(taken)
    left = Job.objects.get()
    assert (left.state, left.result) == ("cancelled", None)


def test_a_pile_of_one_company_does_not_hold_the_others(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    for n in range(3):
        _put(owner, s, n)
    mine = Job.objects.order_by("created_at").first()
    assert mine is not None
    other = Job.objects.create(
        company_id=UUID(int=7),
        user_id=mine.user_id,
        task=mine.task,
        target_type=mine.target_type,
        target_id=mine.target_id,
        file_id=mine.file_id,
    )
    taken = [queue.claim() for _ in range(3)]
    assert [t.id if t else None for t in taken][:2] == [mine.id, other.id]


def test_who_may(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    job = _put(owner, s).json()["recognition"]
    viewer, _ = hire(
        owner,
        s.cmp,
        "viewer@example.com",
        [
            {
                "type": "grant",
                "locations": "all",
                "contexts": "all",
                "cash_accounts": "all",
                "permission": "vehicle.view",
            }
        ],
    )
    assert _code(_put(viewer, s)) == "PERMISSION_DENIED"
    # A job is of the employee who made it, and never of another company.
    assert viewer.get(f"/api/c/{s.cmp}/recognitions/{job['id']}").status_code == 404
    assert _act(viewer, s, job["id"], "cancel").status_code == 404
    second = create_company(owner, key="c-2", name="Second").json()["company"]["public_id"]
    assert owner.get(f"/api/c/{second}/recognitions/{job['id']}").status_code == 404
    foreign = {"task": "insurance", "target_type": "vehicle_card", "target_id": s.vehicle}
    foreign["file_id"] = _file(owner, 5)
    assert post(owner, f"/api/c/{second}/recognitions", foreign, key()).status_code == 404
    # A file of another employee or of another purpose is not taken.
    assert _code(_put(owner, s, file_id=_file(viewer, 6))) == "FILE_NOT_USABLE"
    logo = _file(owner, 7, "party_paper")
    assert _code(_put(owner, s, file_id=logo)) == "FILE_NOT_USABLE"
    assert _put(owner, s, task="unknown").status_code == 400
    assert _put(owner, s, task="dashboard").status_code == 400


def test_without_a_service_nothing_is_queued(owner: Client, s: Scenario) -> None:
    assert _code(_put(owner, s)) == "RECOGNITION_NOT_CONFIGURED"
    url = f"/api/c/{s.cmp}/recognitions?target_type=vehicle_card&target_id={s.vehicle}"
    assert owner.get(url).json() == {"available": False, "recognitions": []}


def test_the_reading_is_counted_to_the_employee(
    owner: Client, s: Scenario, box: dict[str, Any]
) -> None:
    _put(owner, s)
    call_command("read_documents", "--once")
    job = Job.objects.get()
    made = Reading.objects.get()
    assert (made.company_id, made.user_id) == (job.company_id, job.user_id)
