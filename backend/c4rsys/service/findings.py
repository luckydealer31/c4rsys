"""What is wrong with a vehicle, noticed by an employee (customer's decisions of 25–26.12.2026):
the words, the photos and the urgency; then it is put right, agreed with the client or deferred.

* A finding is recorded in an operation or in the card of the vehicle. It is not a damage: a
  damage is recorded by an inspection only (§ 10.5.2).
* The client learns of it from the manager: a finding is seen by employees only. The manager adds
  a work of the catalog, and the work goes the usual way of § 12.3; the request shows the client
  the work, the words and the photos of the finding — as they were when the work was added.
* The state follows the work: while it waits or goes on — «in work», done — «fixed», cancelled or
  terminated (the client refused) — «deferred» again. Nothing is lost by a refusal.
* What is not put right is shown in the card of the vehicle, at the next intake and in the next
  operation of the vehicle; an urgent one of the company's vehicle is a warning at the issue into
  a rental. It forbids nothing: the ban is the restriction of § 8.8, set by hand.

PROPOSAL (agent): the names of the three urgencies; who records (§ 23.2.4: those who work in the
service or make inspections) and who decides (those who add works); no new right.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db.models import Count, QuerySet
from django.utils import timezone

from c4rsys.files import services as files
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import operations
from c4rsys.service.models import (
    ServiceFinding,
    ServiceFindingPhoto,
    ServiceJob,
    ServiceOperation,
)

Decision = ServiceFinding.Decision
Urgency = ServiceFinding.Urgency
Job = ServiceJob.State

NEW, IN_WORK, DEFERRED, FIXED, CLOSED = "new", "in_work", "deferred", "fixed", "closed"
# A work is waited for: the manager has to decide, or has decided to do it another time.
UNDECIDED = (NEW, DEFERRED)
WAITING = (Job.PLANNED, Job.IN_PROGRESS)
CLIENT_DECLINED = "client_declined"
# A technical ceiling only.
PHOTOS_MAX = 10


def state_of(finding: ServiceFinding) -> str:
    if finding.decision == Decision.CLOSED:
        return CLOSED
    if finding.job is not None:
        if finding.job.state in WAITING:
            return IN_WORK
        return FIXED if finding.job.state == Job.DONE else DEFERRED
    return DEFERRED if finding.decision == Decision.DEFERRED else NEW


def findings_of(company_id: UUID) -> QuerySet[ServiceFinding]:
    return (
        ServiceFinding.objects.filter(company_id=company_id)
        .select_related("operation", "job__operation", "vehicle_card")
        .prefetch_related("photos")
    )


def not_fixed(company_id: UUID) -> QuerySet[ServiceFinding]:
    """Neither put right nor closed: new, deferred and in work."""
    return findings_of(company_id).exclude(decision=Decision.CLOSED).exclude(job__state=Job.DONE)


_URGENCY = {Urgency.NOW: 0, Urgency.SOON: 1, Urgency.WATCH: 2}


def ordered(found: Iterable[ServiceFinding]) -> list[ServiceFinding]:
    """The urgent ones first, then the latest."""
    latest = sorted(found, key=lambda f: f.created_at, reverse=True)
    return sorted(latest, key=lambda f: _URGENCY[Urgency(f.urgency)])


def of_vehicle(company_id: UUID, card_id: UUID) -> list[ServiceFinding]:
    """With those of the duplicates merged into the card."""
    cards = fleet.with_duplicates(company_id, [card_id])
    return ordered(findings_of(company_id).filter(vehicle_card_id__in=cards))


# A technical ceiling only.
LIST_MAX = 500


def waiting(company_id: UUID) -> list[ServiceFinding]:
    """Over all the vehicles: the faults of the company's own fleet and what the clients have put
    off. Not of the vehicles in the archive."""
    found = not_fixed(company_id).exclude(vehicle_card__state=VehicleCard.State.ARCHIVED)
    # The urgent ones first, so that the ceiling never cuts them: the values stand in the
    # alphabetical order.
    return [
        f
        for f in ordered(found.order_by("urgency", "-created_at")[:LIST_MAX])
        if is_undecided(f) and main_card(f).state == VehicleCard.State.ACTIVE
    ]


def main_card(finding: ServiceFinding) -> VehicleCard:
    """The card the finding is dealt with in: of a merged duplicate — the main one (§ 8.6.6)."""
    card = finding.vehicle_card
    while card.merged_into is not None:
        card = card.merged_into
    return card


def is_undecided(finding: ServiceFinding) -> bool:
    return state_of(finding) in UNDECIDED


def of_operation(op: ServiceOperation) -> list[ServiceFinding]:
    """Noticed here or put right here; while the operation goes on — also what the vehicle came
    with: noticed earlier and not done."""
    final = op.state in operations.FINAL_OPERATION
    return [
        f
        for f in of_vehicle(op.company_id, op.vehicle_card_id)
        if op.id in (f.operation_id, f.job.operation_id if f.job else None)
        or (not final and is_undecided(f))
    ]


def waiting_by_vehicle(
    company_id: UUID, card_ids: Iterable[UUID]
) -> dict[UUID, list[ServiceFinding]]:
    """What was noticed earlier and is not done, for the intake of the vehicles."""
    cards = fleet.with_duplicates(company_id, card_ids)
    found: dict[UUID, list[ServiceFinding]] = {}
    for f in ordered(not_fixed(company_id).filter(vehicle_card_id__in=cards)):
        if is_undecided(f):
            found.setdefault(cards[f.vehicle_card_id], []).append(f)
    return found


def new_by_operation(operation_ids: Iterable[UUID]) -> dict[UUID, int]:
    """How many findings of the operations wait for a decision, for the board."""
    return dict(
        ServiceFinding.objects.filter(
            operation_id__in=list(operation_ids), decision="", job__isnull=True
        )
        .values_list("operation_id")
        .annotate(n=Count("id"))
        .order_by()
    )


def photo_ids(finding: ServiceFinding) -> list[str]:
    return [str(p.file_id) for p in sorted(finding.photos.all(), key=lambda p: p.position)]


# --- For other modules ---------------------------------------------------------------------------


def issue_warnings(company_id: UUID, card_id: UUID) -> list[dict[str, Any]]:
    """At the issue into a rental: the urgent findings that are not put right (customer's decision
    of 26.12.2026: a warning, not a refusal)."""
    cards = fleet.with_duplicates(company_id, [card_id])
    found = ordered(not_fixed(company_id).filter(vehicle_card_id__in=cards, urgency=Urgency.NOW))
    if not found:
        return []
    return [{"code": "URGENT_FINDINGS", "findings": [f.description for f in found]}]


def for_client(company_id: UUID, job_id: UUID) -> dict[str, Any]:
    """What a waiting request to agree a work shows the client besides the work: the words and
    the photos of the findings it is for, as they were when it was added."""
    job = ServiceJob.objects.filter(company_id=company_id, pk=job_id).only("snapshot").first()
    briefs = job.snapshot.get("findings", []) if job is not None else []
    return {"findings": [{"description": b["description"], "photos": b["photos"]} for b in briefs]}


def vehicles_with_any(card_ids: list[UUID]) -> Iterable[UUID]:
    return ServiceFinding.objects.filter(vehicle_card_id__in=card_ids).values_list(
        "vehicle_card_id", flat=True
    )


# --- Commands ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class FindingData:
    description: str
    urgency: str
    photos: tuple[UUID, ...]


def snapshot(finding: ServiceFinding) -> dict[str, Any]:
    return {
        "vehicle_card": str(finding.vehicle_card_id),
        "operation": str(finding.operation_id) if finding.operation_id else None,
        "description": finding.description,
        "urgency": finding.urgency,
        "photos": photo_ids(finding),
    }


def get_finding(company_id: UUID, finding_id: UUID) -> ServiceFinding:
    found = findings_of(company_id).filter(pk=finding_id).first()
    if found is None:
        raise errors.not_found()
    return found


def locked_finding(company_id: UUID, finding_id: UUID, expected_version: int) -> ServiceFinding:
    """The vehicle is locked before (vehicle → operation → work → finding)."""
    card_id = (
        ServiceFinding.objects.filter(company_id=company_id, pk=finding_id)
        .values_list("vehicle_card_id", flat=True)
        .first()
    )
    if card_id is None:
        raise errors.not_found()
    fleet.lock_card(company_id, card_id)
    ServiceFinding.objects.select_for_update().get(pk=finding_id)
    found = get_finding(company_id, finding_id)
    if found.version != expected_version:
        raise errors.version_conflict()
    return found


def _undecided(finding: ServiceFinding) -> None:
    if not is_undecided(finding):
        raise errors.business_rule("SERVICE_FINDING_STATE", state=state_of(finding))


def _set_photos(ctx: CommandContext, finding: ServiceFinding, wanted: tuple[UUID, ...]) -> None:
    if len(set(wanted)) != len(wanted):
        raise errors.validation_error("photos", code="FILE_REPEATED")
    if len(wanted) > PHOTOS_MAX:
        raise errors.validation_error("photos", code="TOO_MANY_PHOTOS", max=PHOTOS_MAX)
    current = {p.file_id: p for p in ServiceFindingPhoto.objects.filter(finding=finding)}
    for file_id, photo in current.items():
        if file_id not in wanted:
            photo.delete()
    for position, file_id in enumerate(wanted):
        known = current.get(file_id)
        if known is not None:
            if known.position != position:
                known.position = position
                known.save(update_fields=["position"])
            continue
        files.usable(
            file_id,
            purpose=files.FINDING_PHOTO,
            user_id=ctx.actor.user_id,
            company_id=finding.company_id,
        )
        if ServiceFindingPhoto.objects.filter(file_id=file_id).exists():
            raise errors.validation_error("photos", code="FILE_NOT_USABLE")
        files.attach_to_company(file_id, finding.company_id)
        ServiceFindingPhoto.objects.create(
            company_id=finding.company_id, finding=finding, file_id=file_id, position=position
        )


def record(
    ctx: CommandContext,
    company_id: UUID,
    card_id: UUID,
    operation_id: UUID | None,
    data: FindingData,
) -> ServiceFinding:
    if operation_id is not None:
        op = operations.locked_operation(company_id, operation_id)
        if op.vehicle_card_id != card_id:
            raise errors.validation_error("operation_id")
        if op.state in operations.FINAL_OPERATION:
            raise errors.business_rule("SERVICE_OPERATION_FINISHED", state=op.state)
    card = fleet.lock_card(company_id, card_id)
    if card.state != VehicleCard.State.ACTIVE:
        fleet.require_open_for_new(card)
        raise errors.business_rule("VEHICLE_ARCHIVED", field="vehicle_card_id")
    finding = ServiceFinding.objects.create(
        company_id=company_id,
        vehicle_card=card,
        operation_id=operation_id,
        description=data.description,
        urgency=data.urgency,
        recorded_by_id=ctx.actor.employment_id,
        created_by_user_id=ctx.actor.user_id,
        created_at=timezone.now(),
    )
    _set_photos(ctx, finding, data.photos)
    finding = get_finding(company_id, finding.id)
    ctx.audit(
        "service_finding.recorded",
        object_type="service_finding",
        object_id=finding.id,
        after=snapshot(finding),
    )
    return finding


def change(ctx: CommandContext, finding: ServiceFinding, data: FindingData) -> ServiceFinding:
    """The words, the urgency and the photos, until a work is added for it: what the client was
    asked about does not change under the request."""
    _undecided(finding)
    before = snapshot(finding)
    finding.description = data.description
    finding.urgency = data.urgency
    finding.version += 1
    finding.save(update_fields=["description", "urgency", "version", "updated_at"])
    _set_photos(ctx, finding, data.photos)
    changed = get_finding(finding.company_id, finding.id)
    after = snapshot(changed)
    if after == before:
        raise errors.business_rule("NOTHING_CHANGED")
    ctx.audit(
        "service_finding.changed",
        object_type="service_finding",
        object_id=finding.id,
        before={k: v for k, v in before.items() if v != after[k]},
        after={k: v for k, v in after.items() if v != before[k]},
    )
    return changed


def _brief(finding: ServiceFinding) -> dict[str, Any]:
    return {
        "id": str(finding.id),
        "description": finding.description,
        "photos": photo_ids(finding),
    }


def _decide(ctx: CommandContext, finding: ServiceFinding, decision: str, comment: str) -> None:
    finding.decision = decision
    finding.comment = comment
    finding.decided_at = timezone.now() if decision else None
    finding.decided_by_user_id = ctx.actor.user_id if decision else None
    finding.version += 1
    finding.save()


def put_right(
    ctx: CommandContext,
    op: ServiceOperation,
    finding: ServiceFinding,
    *,
    work_id: UUID | None,
    job_id: UUID | None,
) -> ServiceFinding:
    """A work for the finding: a new one of the catalog, or one the operation has already."""
    _undecided(finding)
    if finding.vehicle_card_id not in fleet.with_duplicates(op.company_id, [op.vehicle_card_id]):
        raise errors.validation_error("operation_id")
    if work_id is not None:
        job = operations.add_job(ctx, op, work_id, None)
    else:
        waiting = ServiceJob.objects.select_for_update().filter(operation=op)
        found = waiting.filter(pk=job_id).first() if job_id is not None else None
        if found is None or found.state not in WAITING:
            raise errors.validation_error("job_id", code="SERVICE_FINDING_JOB")
        job = found
    job.snapshot = {
        **job.snapshot,
        "findings": [*job.snapshot.get("findings", []), _brief(finding)],
    }
    job.save(update_fields=["snapshot", "updated_at"])
    before = state_of(finding)
    finding.job = job
    _decide(ctx, finding, "", "")
    ctx.audit(
        "service_finding.work_added",
        object_type="service_finding",
        object_id=finding.id,
        before={"state": before},
        after={"operation": str(op.id), "job": str(job.id), "work": job.snapshot.get("name")},
    )
    return finding


def defer(ctx: CommandContext, finding: ServiceFinding, comment: str) -> ServiceFinding:
    """Not now: it stays with the vehicle and comes up at the next intake."""
    state = state_of(finding)
    if state != NEW:
        raise errors.business_rule("SERVICE_FINDING_STATE", state=state)
    _decide(ctx, finding, Decision.DEFERRED, comment)
    ctx.audit(
        "service_finding.deferred",
        object_type="service_finding",
        object_id=finding.id,
        after={"state": DEFERRED},
        reason=comment,
    )
    return finding


def close(ctx: CommandContext, finding: ServiceFinding, reason: str) -> ServiceFinding:
    """Nothing to do any more: not confirmed, or put right without a work here."""
    if not reason:
        raise errors.validation_error("reason", code="FIELD_REQUIRED")
    _undecided(finding)
    before = state_of(finding)
    _decide(ctx, finding, Decision.CLOSED, reason)
    ctx.audit(
        "service_finding.closed",
        object_type="service_finding",
        object_id=finding.id,
        before={"state": before},
        after={"state": CLOSED},
        reason=reason,
    )
    return finding


def reopen(ctx: CommandContext, finding: ServiceFinding) -> ServiceFinding:
    """Closed by mistake: it waits for a decision again."""
    if finding.decision != Decision.CLOSED:
        raise errors.business_rule("SERVICE_FINDING_STATE", state=state_of(finding))
    _decide(ctx, finding, "", "")
    ctx.audit(
        "service_finding.reopened",
        object_type="service_finding",
        object_id=finding.id,
        before={"state": CLOSED},
        after={"state": state_of(finding)},
    )
    return finding


# --- Photos --------------------------------------------------------------------------------------


def of_photo(company_id: UUID, file_id: UUID) -> ServiceFinding | None:
    photo = (
        ServiceFindingPhoto.objects.select_related("finding__operation", "finding__vehicle_card")
        .filter(company_id=company_id, file_id=file_id)
        .first()
    )
    return photo.finding if photo is not None else None
