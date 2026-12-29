"""Reading documents by an outer service: one door for every module (ТЗ § 25.9; the customer
approved a common module on 28.12.2026).

A module describes its document with a `Kind` — what the service is asked for, the schema of the
answer and `parse`, which checks the answer, so no service can put an unchecked value into the
system — and calls `read`. The service is a function registered under a name with `register`; the
one named by `C4R_INVOICE_RECOGNITION` is used, empty — the feature is off.

Here are kept: the repeated file, which is not paid for twice; the limits; the record of what every
request cost; and the reasons of a failure, told to the employee and, when only the team can help,
written to the log as an error (and so to Sentry). The text of a document never gets to the log."""

import hashlib
import json
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from functools import cached_property
from typing import Any
from uuid import UUID

from django.conf import settings
from django.db import connection, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from c4rsys.files import services as files
from c4rsys.files.models import StoredFile
from c4rsys.platform import errors
from c4rsys.recognition.models import Job, KeptAnswer, Reading

logger = logging.getLogger(__name__)

Outcome = Reading.Outcome
# A request that has not ended by then was cut with its worker and takes no place in the limit.
STALE = timedelta(minutes=5)
CODES = {
    Outcome.UNREADABLE: "RECOGNITION_FAILED",
    Outcome.FILE: "RECOGNITION_FILE_UNSUITABLE",
    Outcome.BUSY: "RECOGNITION_BUSY",
    Outcome.UNAVAILABLE: "RECOGNITION_UNAVAILABLE",
}


@dataclass(frozen=True)
class Kind[T]:
    """A kind of a document. `parse` raises `RECOGNITION_FAILED` for an answer of a wrong form."""

    code: str
    instruction: str
    schema: dict[str, Any]
    parse: Callable[[Any], T]

    @cached_property
    def version(self) -> str:
        asked = json.dumps([self.instruction, self.schema], sort_keys=True)
        return hashlib.sha256(asked.encode()).hexdigest()[:16]


@dataclass(frozen=True)
class Asker:
    """For whom a document is read: the company is the one that is counted."""

    company_id: UUID
    user_id: UUID


@dataclass(frozen=True)
class Spent:
    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    # `None` — the price of the model is not known.
    cost_usd: Decimal | None = Decimal(0)


@dataclass(frozen=True)
class Reply:
    answer: Any
    spent: Spent = Spent()


class ServiceError(Exception):
    """A service raises it for a failure it understands. The message goes to the log: it must
    not hold anything of the document. `alarm` — the team has to act."""

    def __init__(
        self, outcome: Outcome, message: str, *, spent: Spent | None = None, alarm: bool = False
    ) -> None:
        super().__init__(message)
        self.outcome = outcome
        self.spent = spent or Spent()
        self.alarm = alarm


Service = Callable[[Kind[Any], bytes, str], Reply]
_services: dict[str, Service] = {}


def register(name: str, service: Service) -> None:
    _services[name] = service


def configured() -> bool:
    return settings.C4R_INVOICE_RECOGNITION in _services


def month_start(now: datetime | None = None) -> datetime:
    """The limits are counted by calendar months in UTC (PROPOSAL, агент, не подтверждено)."""
    return (now or timezone.now()).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _begin(kind: str, asker: Asker) -> Reading:
    """The record of a new request, unless a limit is reached. What is under way is counted too:
    requests sent together do not pass the limit together."""
    now = timezone.now()
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(hashtext('recognition_limit'))")
        month = Reading.objects.filter(created_at__gte=month_start(now))
        limit = settings.C4R_RECOGNITION_COMPANY_LIMIT
        if limit:
            used = month.filter(
                Q(outcome__in=[Outcome.READ, Outcome.UNREADABLE])
                | Q(outcome=Outcome.STARTED, created_at__gte=now - STALE),
                company_id=asker.company_id,
            ).count()
            if used >= limit:
                raise errors.business_rule("RECOGNITION_LIMIT_REACHED", limit=limit)
        budget = settings.C4R_RECOGNITION_BUDGET_USD
        if budget:
            spent = month.aggregate(total=Sum("cost_usd"))["total"] or Decimal(0)
            if spent >= budget:
                logger.error(
                    "Recognition: the budget of the month is spent, documents are not read"
                )
                raise errors.business_rule("RECOGNITION_UNAVAILABLE")
        return Reading.objects.create(
            company_id=asker.company_id, user_id=asker.user_id, kind=kind, created_at=now
        )


def _end(reading: Reading, outcome: Outcome, spent: Spent, started: float) -> None:
    reading.outcome = outcome
    reading.model = spent.model[:60]
    reading.input_tokens = spent.input_tokens
    reading.output_tokens = spent.output_tokens
    reading.cost_usd = spent.cost_usd
    reading.duration_ms = round((time.monotonic() - started) * 1000)
    reading.save()
    if spent.cost_usd is None:
        logger.error("Recognition: the price of the model %s is not known", spent.model)


def read[T](kind: Kind[T], content: bytes, content_type: str, asker: Asker) -> T:
    """What is read from the file, checked by the kind. Call it outside a transaction: the record
    of the request must stay when the reading fails."""
    if not configured():
        raise errors.business_rule("RECOGNITION_NOT_CONFIGURED")
    place = {
        "company_id": asker.company_id,
        "kind": kind.code,
        "sha256": hashlib.sha256(content).hexdigest(),
        "version": kind.version,
    }
    kept = KeptAnswer.objects.filter(**place).first()
    if kept is not None:
        Reading.objects.create(
            company_id=asker.company_id,
            user_id=asker.user_id,
            kind=kind.code,
            outcome=Outcome.KEPT,
            cost_usd=0,
        )
        return kind.parse(kept.answer)

    reading = _begin(kind.code, asker)
    started = time.monotonic()
    spent = Spent()
    try:
        reply = _services[settings.C4R_INVOICE_RECOGNITION](kind, content, content_type)
        spent = reply.spent
        result = kind.parse(reply.answer)
    except ServiceError as exc:
        _end(reading, exc.outcome, exc.spent, started)
        logger.log(
            logging.ERROR if exc.alarm else logging.WARNING,
            "Recognition of %s: %s, %s",
            kind.code,
            exc.outcome.value,
            exc,
        )
        raise errors.business_rule(CODES[exc.outcome]) from exc
    except errors.ApiError:
        _end(reading, Outcome.UNREADABLE, spent, started)
        raise
    except Exception as exc:
        # Not foreseen: a defect here or in the service, so the team is told. Only the type is
        # written: the message may hold a part of the answer.
        _end(reading, Outcome.UNREADABLE, spent, started)
        logger.error("Recognition of %s failed: %s", kind.code, type(exc).__name__)
        raise errors.business_rule("RECOGNITION_FAILED") from exc
    _end(reading, Outcome.READ, spent, started)
    KeptAnswer.objects.bulk_create(
        [KeptAnswer(**place, answer=reply.answer)], ignore_conflicts=True
    )
    return result


# The files put only to be read: what they say is what is needed, the file itself is kept when the
# employee chooses so (customer's decision of 29.12.2026).
ONLY_READ = (StoredFile.Purpose.VEHICLE_PAPER, StoredFile.Purpose.PARTY_PAPER)


def forget(company_id: UUID, sha256: str) -> None:
    KeptAnswer.objects.filter(company_id=company_id, sha256=sha256).delete()


def discard(company_id: UUID, user_id: UUID, file_id: UUID) -> None:
    """The file is not kept: it is removed with the kept answer of the service, which repeats the
    document. A file attached to a record belongs to the company and stays, and so does one that
    still waits in the queue. Call inside a transaction."""
    item = (
        StoredFile.objects.select_for_update()
        .filter(
            pk=file_id,
            uploaded_by=user_id,
            company_id__isnull=True,
            purpose__in=ONLY_READ,
            removed_at__isnull=True,
        )
        .first()
    )
    if item is None or Job.objects.filter(file_id=file_id, state__in=Job.OPEN).exists():
        return
    forget(company_id, item.sha256)
    files.remove(file_id)
