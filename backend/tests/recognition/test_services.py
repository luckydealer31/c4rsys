"""The common door of the reading: what it costs, the limits, the repeated file, the reasons of a
failure."""

import logging
from collections.abc import Iterator
from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from django.utils import timezone

from c4rsys.platform import errors
from c4rsys.recognition import services, usage
from c4rsys.recognition.models import KeptAnswer, Reading
from c4rsys.recognition.services import Asker, Kind, Outcome, ServiceError
from tests.recognition.helpers import SPENT, service

pytestmark = pytest.mark.django_db


def _parse(answer: Any) -> str:
    if not isinstance(answer, dict):
        raise errors.business_rule("RECOGNITION_FAILED")
    return str(answer["text"]).upper()


KIND = Kind("note", "Read the note.", {"type": "object"}, _parse)
US = Asker(company_id=uuid4(), user_id=uuid4())


@pytest.fixture
def box(settings: Any) -> Iterator[dict[str, Any]]:
    box: dict[str, Any] = {"answer": {"text": "hello"}, "asked": 0}

    def answer(content: bytes, content_type: str) -> Any:
        box["asked"] += 1
        if isinstance(box["answer"], Exception):
            raise box["answer"]
        return box["answer"]

    with service(settings, answer):
        yield box


def _read(content: bytes = b"one", asker: Asker = US, kind: Kind[str] = KIND) -> str:
    return services.read(kind, content, "image/png", asker)


def _refused(content: bytes = b"one", asker: Asker = US) -> errors.ApiError:
    with pytest.raises(errors.ApiError) as refusal:
        _read(content, asker)
    return refusal.value


def test_a_reading_is_recorded_with_its_cost(box: dict[str, Any]) -> None:
    assert _read() == "HELLO"
    made = Reading.objects.get()
    assert (made.company_id, made.user_id, made.kind) == (US.company_id, US.user_id, "note")
    assert (made.outcome, made.model) == (Outcome.READ, "test-model")
    assert (made.input_tokens, made.output_tokens, made.cost_usd) == (1000, 100, SPENT.cost_usd)


def test_the_same_file_of_a_company_is_paid_for_once(box: dict[str, Any]) -> None:
    other = Asker(company_id=uuid4(), user_id=uuid4())
    assert [_read(), _read()] == ["HELLO", "HELLO"]
    assert box["asked"] == 1
    assert Reading.objects.get(outcome=Outcome.KEPT).cost_usd == 0
    # Another company does not get what this one has read; a changed question is asked anew.
    _read(asker=other)
    assert box["asked"] == 2
    _read(kind=Kind("note", "Read it well.", {"type": "object"}, _parse))
    assert box["asked"] == 3


def test_what_was_not_read_is_not_kept(box: dict[str, Any]) -> None:
    box["answer"] = ["not", "an", "object"]
    assert _refused().code == "RECOGNITION_FAILED"
    # The service has answered, so it is paid.
    failed = Reading.objects.get()
    assert (failed.outcome, failed.cost_usd) == (Outcome.UNREADABLE, SPENT.cost_usd)
    assert not KeptAnswer.objects.exists()
    box["answer"] = {"text": "hello"}
    assert _read() == "HELLO"


@pytest.mark.parametrize(
    ("outcome", "alarm", "code", "level"),
    [
        (Outcome.UNREADABLE, False, "RECOGNITION_FAILED", logging.WARNING),
        (Outcome.FILE, False, "RECOGNITION_FILE_UNSUITABLE", logging.WARNING),
        (Outcome.BUSY, False, "RECOGNITION_BUSY", logging.WARNING),
        (Outcome.UNAVAILABLE, True, "RECOGNITION_UNAVAILABLE", logging.ERROR),
    ],
)
def test_the_reason_is_told_and_the_team_hears_of_its_part(
    box: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    outcome: Outcome,
    alarm: bool,
    code: str,
    level: int,
) -> None:
    box["answer"] = ServiceError(outcome, "401", alarm=alarm)
    assert _refused().code == code
    assert Reading.objects.get().outcome == outcome
    assert [r.levelno for r in caplog.records if r.name == services.__name__] == [level]


def test_an_unforeseen_failure_does_not_put_the_document_into_the_log(
    box: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    box["answer"] = RuntimeError("PASSPORT 1234567")
    assert _refused().code == "RECOGNITION_FAILED"
    assert "RuntimeError" in caplog.text
    assert "1234567" not in caplog.text


def test_the_limit_of_a_company(box: dict[str, Any], settings: Any) -> None:
    settings.C4R_RECOGNITION_COMPANY_LIMIT = 2
    # A failure of the service takes no place in the limit.
    box["answer"] = ServiceError(Outcome.BUSY, "529")
    _refused(b"zero")
    box["answer"] = {"text": "hello"}
    _read(b"one")
    _read(b"two")
    refusal = _refused(b"three")
    assert (refusal.code, refusal.params) == ("RECOGNITION_LIMIT_REACHED", {"limit": 2})
    # What was read before is still given; another company has its own limit.
    assert _read(b"one") == "HELLO"
    assert _read(b"three", Asker(company_id=uuid4(), user_id=uuid4())) == "HELLO"
    # A new month begins anew.
    Reading.objects.update(created_at=services.month_start() - timedelta(minutes=1))
    assert _read(b"three") == "HELLO"


def test_a_request_under_way_takes_a_place_and_a_lost_one_does_not(
    box: dict[str, Any], settings: Any
) -> None:
    settings.C4R_RECOGNITION_COMPANY_LIMIT = 1
    # Within the month whatever the moment of the test.
    now = timezone.now()
    under_way = Reading.objects.create(
        company_id=US.company_id, user_id=US.user_id, kind="note", created_at=now
    )
    assert _refused().code == "RECOGNITION_LIMIT_REACHED"
    under_way.created_at = now - services.STALE - timedelta(seconds=1)
    under_way.save()
    assert _read() == "HELLO"


def test_the_budget_of_the_platform(
    box: dict[str, Any], settings: Any, caplog: pytest.LogCaptureFixture
) -> None:
    settings.C4R_RECOGNITION_BUDGET_USD = Decimal("0.003")
    _read(b"one")
    # It is common to all the companies, and the team is told.
    assert _refused(b"two", Asker(uuid4(), uuid4())).code == "RECOGNITION_UNAVAILABLE"
    assert box["asked"] == 1
    assert "budget" in caplog.text


def test_the_report_by_companies(box: dict[str, Any]) -> None:
    other = Asker(company_id=UUID(int=1), user_id=uuid4())
    for content in (b"one", b"one", b"two"):
        _read(content)
    box["answer"] = ServiceError(Outcome.BUSY, "529")
    _refused(b"three", other)
    start = services.month_start()
    ours, theirs = usage.by_company(start, services.month_start(start + timedelta(days=32)))
    assert ours == {
        "company_id": US.company_id,
        "read": 2,
        "kept": 1,
        "failed": 0,
        "unpriced": 0,
        "cost": Decimal("0.006"),
    }
    assert (theirs["company_id"], theirs["failed"], theirs["cost"]) == (UUID(int=1), 1, 0)
