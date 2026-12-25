"""A set of works added to a service operation with its parts (customer's decision of 25.12.2026).

* The works are added as one by one: each with its own terms, executor and result (§ 16.4).
* The parts come from the chosen warehouse, by the lots the system suggests (§ 11.3.1), reserved
  for the work or issued to it at once; not more than there is (§ 11.8.3). Nothing is written about
  what the warehouse lacks — the customer has rejected that: the card only compares the works with
  their set, and the rest is added later by a separate action.
* All or nothing: a part that is short refuses the whole, and the employee sees which one.

PROPOSAL (agent): all of it but the one button for the works and the parts.
"""

from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from c4rsys.companies.models import Company
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import catalog, materials, operations, work_sets
from c4rsys.service.models import ServiceJob, ServiceOperation, ServiceWork
from c4rsys.warehouse import work_issues

WAITING = (ServiceJob.State.PLANNED, ServiceJob.State.IN_PROGRESS)


@dataclass(frozen=True)
class Part:
    """A part for a work: of the set being added (`owner` — the work of the catalog) or already in
    the operation (`owner` — the work of the operation). Zero — said not to be needed."""

    owner: UUID
    item_id: UUID
    quantity: Decimal


@dataclass(frozen=True)
class Parts:
    context_id: UUID
    rows: tuple[Part, ...]
    issue: bool  # at once, or only reserved by the mode of the company (§ 11.7.7)


def _take(
    ctx: CommandContext, company: Company, jobs: dict[UUID, ServiceJob], parts: Parts
) -> None:
    for row in parts.rows:
        if row.quantity == 0:
            continue
        job = jobs.get(row.owner)
        if job is None:
            raise errors.validation_error("parts", code="SERVICE_WORK_UNKNOWN")
        for take in work_issues.pick(
            company.id,
            parts.context_id,
            row.item_id,
            row.quantity,
            materials.planned_assets(company.id),
        ):
            if parts.issue:
                materials.add(ctx, company, job, parts.context_id, take)
            else:
                materials.plan(ctx, company, job, parts.context_id, take)


def add_set(
    ctx: CommandContext,
    company: Company,
    op: ServiceOperation,
    set_id: UUID,
    work_ids: tuple[UUID, ...],
    contractor_id: UUID | None,
    parts: Parts | None,
) -> None:
    """The chosen works of a set, in its order."""
    [work_set] = work_sets.usable(company.id, (set_id,), "set_id")
    in_set = [line.work_id for line in work_sets.lines_of(work_set)]
    if not work_ids or not set(work_ids) <= set(in_set):
        raise errors.validation_error("work_ids", code="SERVICE_WORK_UNKNOWN")
    jobs: dict[UUID, ServiceJob] = {}
    for work_id in in_set:
        if work_id not in work_ids:
            continue
        without = tuple(
            row.item_id
            for row in (parts.rows if parts else ())
            if row.owner == work_id and row.quantity == 0
        )
        jobs[work_id] = operations.add_job(
            ctx, op, work_id, None, contractor_id, work_sets.origin(work_set, without)
        )
    if parts is not None:
        _take(ctx, company, jobs, parts)


def take_parts(ctx: CommandContext, company: Company, op: ServiceOperation, parts: Parts) -> None:
    """The parts of the works already in the operation; the work itself is not changed."""
    if not any(row.quantity > 0 for row in parts.rows):
        raise errors.validation_error("parts", code="FIELD_REQUIRED")
    jobs = {
        job.id: job
        for job in ServiceJob.objects.select_for_update().filter(
            operation=op, pk__in=[row.owner for row in parts.rows]
        )
    }
    for job in jobs.values():
        job.operation = op
    _take(ctx, company, jobs, parts)


def left_of_sets(company_id: UUID, jobs: list[ServiceJob]) -> list[dict[str, Any]]:
    """What the sets of the works not finished yet have and the works were not given: read from
    the catalog as it is now, stored nowhere (§ 11.8.3). A part taken off or returned was given:
    it is not asked for again."""
    waiting = [job for job in jobs if job.state in WAITING and job.snapshot.get("set")]
    if not waiting:
        return []
    lines = {
        (work_set.id, line.work_id): (work_set, line)
        for work_set in work_sets.sets_of(company_id).filter(
            pk__in={UUID(job.snapshot["set"]["id"]) for job in waiting}
        )
        for line in work_sets.lines_of(work_set)
    }
    given = materials.given([job.id for job in waiting])
    rows = []
    for job in waiting:
        source = job.snapshot["set"]
        found = lines.get((UUID(source["id"]), job.work_id))
        if found is None:
            continue
        for part in work_sets.parts_of(found[1]):
            left = part.quantity - given.get((job.id, part.item_id), Decimal(0))
            if left > 0 and str(part.item_id) not in source.get("without", []):
                rows.append((job, part.item_id, left))
    items = work_issues.items(company_id, {item_id for _, item_id, _ in rows})
    return [
        {
            "job_id": str(job.id),
            "item_id": str(item_id),
            "name": items[item_id].name,
            "unit": items[item_id].unit,
            "individual": items[item_id].individual,
            "quantity": catalog.amount_text(left),
        }
        for job, item_id, left in rows
    ]


def works_for_rule_sets(
    company_id: UUID, set_ids: tuple[UUID, ...]
) -> dict[UUID, list[ServiceWork]]:
    """The active works of the sets chosen for the maintenance rules."""
    return {
        work_set.id: [
            line.work
            for line in work_sets.lines_of(work_set)
            if line.work.state == ServiceWork.State.ACTIVE
        ]
        for work_set in work_sets.usable(company_id, set_ids, "items")
    }
