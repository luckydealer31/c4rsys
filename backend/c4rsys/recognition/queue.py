"""The queue of documents to be read (ТЗ § 25.9.4, stage 3): an employee puts one or several
documents to a card that exists already, a worker apart from the site reads them, and the employee
checks what was read beside the photo and writes it.

A module registers a `Task`: which document is read, for what, who may, how the reading is shown
against the card and how the checked values are written — by the same functions of the module that
write what is entered by hand, so the rights, the conflicts and the journal stay the same.

The queue lives in PostgreSQL: `manage.py read_documents` takes the jobs with SKIP LOCKED, so
several workers never read the same one. PROPOSAL (агент, не подтверждено): a job is seen by the
employee who made it; an overloaded service is asked up to three times."""

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Count, IntegerField, OuterRef, Q, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.files import services as files
from c4rsys.files.models import StoredFile
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.recognition import services
from c4rsys.recognition.models import Job
from c4rsys.recognition.services import Asker, Kind

logger = logging.getLogger(__name__)

State = Job.State
OPEN = Job.OPEN
MAX_ATTEMPTS = 3
PAUSE = timedelta(seconds=30)


# --- What the employee checks --------------------------------------------------------------------


@dataclass(frozen=True)
class FieldRead:
    """`status` tells how far the value may be trusted: `proved` — a check digit agrees or the card
    says the same; `check` — to be compared with the document; `error` — something contradicts it;
    `unread`. No percent of confidence is shown: a model only guesses its own."""

    name: str
    value: str
    current: str = ""
    status: str = "check"
    # Why: a code for the interface.
    code: str = ""

    def payload(self) -> dict[str, str]:
        return dict(self.__dict__)


def field_read(
    name: str, value: str, current: str = "", *, proved: bool = False, error: str = ""
) -> FieldRead:
    if not value:
        return FieldRead(name, value, current, "unread")
    if error:
        return FieldRead(name, value, current, "error", error)
    same = value.casefold() == current.casefold()
    return FieldRead(name, value, current, "proved" if proved or same else "check")


@dataclass(frozen=True)
class Group:
    """Fields written together. `whole` — all of them or none: the data of one document are never
    mixed with those of another."""

    name: str
    fields: list[FieldRead]
    whole: bool = False
    # Offered as chosen: for a whole group only.
    chosen: bool = True
    # What of the document it is, when a document has several of the kind: «Oil change».
    title: str = ""


@dataclass(frozen=True)
class Review:
    groups: list[Group]
    # What the employee must see before writing: codes with a value for the text.
    warnings: list[tuple[str, str]] = field(default_factory=list)
    # The version of the card the values were compared with.
    version: int = 0
    # Whether the photo may be kept with the card.
    keepable: bool = False
    # The values a field is chosen from, by the name of the field: (code, name).
    options: dict[str, list[tuple[str, str]]] = field(default_factory=dict)
    # What the document says that is not written anywhere: codes with a value for the text.
    notes: list[tuple[str, str]] = field(default_factory=list)
    # Whom the document names, when it names several: (code, text). The employee chooses one
    # (customer's decision of 29.12.2026); an empty `variant` — not chosen yet.
    variants: list[tuple[str, str]] = field(default_factory=list)
    variant: str = ""

    def payload(self) -> dict[str, Any]:
        return {
            "groups": [
                {**g.__dict__, "fields": [f.payload() for f in g.fields]} for g in self.groups
            ],
            "warnings": [{"code": code, "value": value} for code, value in self.warnings],
            "version": self.version,
            "keepable": self.keepable,
            "options": {
                name: [{"code": code, "name": text} for code, text in values]
                for name, values in self.options.items()
            },
            "notes": [{"code": code, "value": value} for code, value in self.notes],
            "variants": [{"code": code, "name": name} for code, name in self.variants],
            "variant": self.variant,
        }


@dataclass(frozen=True)
class Checked:
    """What the employee has chosen and corrected: the values of the groups as texts."""

    groups: dict[str, dict[str, str]]
    expected_version: int
    keep_file: bool


@dataclass(frozen=True)
class Task:
    code: str
    kind: Kind[Any]
    purpose: str
    targets: tuple[str, ...]
    # Raises when the employee may not write to the target.
    allow: Callable[[Actor, UUID, str, UUID], None]
    # The parsed reading as JSON to be kept in the job.
    dump: Callable[[Any], dict[str, Any]]
    # For the employee who checks it: what they may not write is not offered.
    review: Callable[[Job, Actor], Review]
    # Writes the checked values within the command.
    apply: Callable[[CommandContext, Company, Job, Checked], None]


_tasks: dict[str, Task] = {}


def register(task: Task) -> None:
    _tasks[task.code] = task


def task_of(code: Any, target_type: Any) -> Task:
    task = _tasks.get(code) if isinstance(code, str) else None
    if task is None or target_type not in task.targets:
        raise errors.validation_error("task", code="VALUE_UNKNOWN")
    return task


# --- Commands of the employee --------------------------------------------------------------------


def _audit(ctx: CommandContext, job: Job, action: str, **after: Any) -> None:
    ctx.audit(
        action,
        # As the other commands of the card name it in the journal.
        object_type="client_card" if job.target_type == "client" else job.target_type,
        object_id=job.target_id,
        after={"recognition": str(job.id), "document": job.task, **after},
    )


def put(
    ctx: CommandContext,
    company_id: UUID,
    task: Task,
    target_type: str,
    target_id: UUID,
    file_id: UUID,
    file_name: str,
) -> Job:
    if not services.configured():
        raise errors.business_rule("RECOGNITION_NOT_CONFIGURED")
    files.usable(file_id, purpose=task.purpose, user_id=ctx.actor.user_id, company_id=company_id)
    job = Job.objects.create(
        company_id=company_id,
        user_id=ctx.actor.user_id,
        task=task.code,
        target_type=target_type,
        target_id=target_id,
        file_id=file_id,
        file_name=file_name,
    )
    _audit(ctx, job, "recognition.queued")
    return job


def open_jobs(company_id: UUID, user_id: UUID, target_type: str, target_id: UUID) -> list[Job]:
    return list(
        Job.objects.filter(
            company_id=company_id,
            user_id=user_id,
            target_type=target_type,
            target_id=target_id,
            state__in=OPEN,
        ).order_by("created_at", "id")
    )


def get(company_id: UUID, user_id: UUID, job_id: UUID, *, lock: bool = False) -> Job:
    jobs = Job.objects.select_for_update() if lock else Job.objects.all()
    job = jobs.filter(pk=job_id, company_id=company_id, user_id=user_id).first()
    if job is None:
        raise errors.not_found()
    return job


def _need(job: Job, *states: str) -> None:
    if job.state not in states:
        raise errors.business_rule("RECOGNITION_STATE", state=job.state)


def retry(ctx: CommandContext, job: Job) -> None:
    _need(job, State.FAILED)
    job.state, job.error, job.attempts = State.QUEUED, "", 0
    job.not_before = timezone.now()
    job.save()
    _audit(ctx, job, "recognition.retried")


def cancel(ctx: CommandContext, job: Job) -> None:
    _need(job, *OPEN)
    job.state, job.result = State.CANCELLED, None
    job.finished_at = timezone.now()
    job.save()
    services.discard(job.company_id, job.user_id, job.file_id)
    _audit(ctx, job, "recognition.cancelled")


def choose(ctx: CommandContext, actor: Actor, job: Job, variant: str) -> None:
    """The one of the document whose data are taken. Nothing of the card changes."""
    _need(job, State.READY)
    if variant not in [code for code, _ in _tasks[job.task].review(job, actor).variants]:
        raise errors.validation_error("variant", code="VALUE_UNKNOWN")
    job.result = {**(job.result or {}), "chosen": variant}
    job.save(update_fields=["result"])
    _audit(ctx, job, "recognition.chosen")


def apply(ctx: CommandContext, company: Company, job: Job, checked: Checked) -> None:
    """The checked values are written and the job is closed in one transaction: a repeated
    confirmation finds it closed and writes nothing twice."""
    _need(job, State.READY)
    _tasks[job.task].apply(ctx, company, job, checked)
    job.state, job.result = State.APPLIED, None
    job.finished_at = timezone.now()
    job.save()
    if not checked.keep_file:
        services.discard(job.company_id, job.user_id, job.file_id)
    _audit(
        ctx, job, "recognition.applied", fields={k: sorted(v) for k, v in checked.groups.items()}
    )


def payload(job: Job, actor: Actor) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": str(job.id),
        "task": job.task,
        "target_type": job.target_type,
        "target_id": str(job.target_id),
        "file_id": str(job.file_id),
        "file_name": job.file_name,
        "state": job.state,
        "error": job.error,
        "created_at": job.created_at.isoformat(),
        "review": None,
    }
    if job.state == State.READY:
        # Compared with the card as it is now, not as it was when the document was read.
        data["review"] = _tasks[job.task].review(job, actor).payload()
    return data


# --- The worker ----------------------------------------------------------------------------------


def claim() -> Job | None:
    """The next job for this worker. The company with fewer documents being read goes first, so a
    pile of one company does not hold the others. A job whose worker has died is taken again."""
    now = timezone.now()
    busy = (
        Job.objects.filter(
            company_id=OuterRef("company_id"),
            state=State.READING,
            started_at__gte=now - services.STALE,
        )
        .values("company_id")
        .annotate(n=Count("id"))
        .values("n")
    )
    with transaction.atomic():
        job = (
            Job.objects.select_for_update(skip_locked=True, of=("self",))
            .filter(
                Q(state=State.QUEUED, not_before__lte=now)
                | Q(state=State.READING, started_at__lt=now - services.STALE)
            )
            .annotate(busy=Coalesce(Subquery(busy, output_field=IntegerField()), 0))
            .order_by("busy", "created_at", "id")
            .first()
        )
        if job is None:
            return None
        if job.attempts >= MAX_ATTEMPTS:
            # It has taken its worker down every time.
            _finish(job.id, job.attempts, State.FAILED, error="RECOGNITION_FAILED")
            logger.error("Recognition job %s was cut %s times", job.id, job.attempts)
            return job
        job.state, job.started_at, job.attempts = State.READING, now, job.attempts + 1
        job.save(update_fields=["state", "started_at", "attempts"])
    return job


def _finish(job_id: UUID, attempt: int, state: str, **values: Any) -> None:
    """Only the job this worker still holds: one given up or taken by another worker stays."""
    Job.objects.filter(pk=job_id, state=State.READING, attempts=attempt).update(
        state=state, finished_at=timezone.now(), **values
    )


def work(job: Job) -> None:
    task = _tasks.get(job.task)
    item = StoredFile.objects.filter(pk=job.file_id).first()
    try:
        if task is None or item is None:
            raise errors.business_rule("RECOGNITION_FAILED")
        asker = Asker(company_id=job.company_id, user_id=job.user_id)
        found = services.read(task.kind, files.content(item), item.content_type, asker)
        result = task.dump(found)
    except errors.ApiError as exc:
        if exc.code == services.CODES[services.Outcome.BUSY] and job.attempts < MAX_ATTEMPTS:
            Job.objects.filter(pk=job.id, state=State.READING, attempts=job.attempts).update(
                state=State.QUEUED, not_before=timezone.now() + PAUSE * job.attempts
            )
            return
        _finish(job.id, job.attempts, State.FAILED, error=exc.code)
    except Exception as exc:
        # The message may hold a part of the document, so only the type is written.
        logger.error("Recognition job %s failed: %s", job.id, type(exc).__name__)
        _finish(job.id, job.attempts, State.FAILED, error="RECOGNITION_FAILED")
    else:
        _finish(job.id, job.attempts, State.READY, result=result, error="")
        # Given up while it was being read: the answer is not kept without its file.
        if StoredFile.objects.filter(pk=item.id, removed_at__isnull=False).exists():
            services.forget(job.company_id, item.sha256)


def run_one() -> bool:
    """Whether there was something to do."""
    job = claim()
    if job is None:
        return False
    if job.state == State.READING and job.attempts <= MAX_ATTEMPTS:
        work(job)
    return True
