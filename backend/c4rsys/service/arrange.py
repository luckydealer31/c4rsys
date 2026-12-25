"""A service made from the list «Maintenance required» (customer's decision of 25.12.2026; ТЗ
§ 9.1.5, § 9.1.10, § 9.1.14, § 16.6.8).

* The rule gives the work: one of the catalog that restarts its count when it is done. Without
  such a work the operation has only the reason, and the count is not restarted by itself.
* The rules are of the company's own and managed vehicles (§ 9.1.17), so the order is internal
  (§ 16.6.8).
* A work that waits in an open operation of the vehicle is not arranged a second time: two
  employees may read the same list. The card of the vehicle is locked before the check.
* The works may go to an operation the vehicle already has, unless its order is of a client: the
  maintenance of the company's vehicle is not put on the client's bill.

PROPOSAL (agent): all of it but the button itself.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from uuid import UUID

from c4rsys.companies.models import Company
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import intake, maintenance, operations
from c4rsys.service.models import (
    OPEN_STATES,
    MaintenanceRule,
    ServiceJob,
    ServiceOperation,
    ServiceOperationRule,
    ServiceWork,
)

WAITING = (ServiceJob.State.PLANNED, ServiceJob.State.IN_PROGRESS)


@dataclass(frozen=True)
class Item:
    """A rule to be done and the work of the catalog for it; empty — no such work yet."""

    rule_id: UUID
    work_id: UUID | None


@dataclass(frozen=True)
class NewService:
    vehicle_card_id: UUID
    items: tuple[Item, ...]
    reason: str
    location_id: UUID | None
    counterparty_id: UUID | None
    plan: operations.Plan


def open_operations(
    company_id: UUID, card_ids: Iterable[UUID]
) -> dict[UUID, list[ServiceOperation]]:
    """The operations of the vehicles that are not over, with their works."""
    found: dict[UUID, list[ServiceOperation]] = {}
    for op in (
        operations.operations_of(company_id)
        .filter(vehicle_card_id__in=list(card_ids), state__in=OPEN_STATES)
        .select_related("order")
        .prefetch_related("jobs", "arranged_rules")
        .order_by("number")
    ):
        found.setdefault(op.vehicle_card_id, []).append(op)
    return found


def is_arranged(rule: MaintenanceRule, open_ones: list[ServiceOperation]) -> bool:
    """An open operation has the work of the rule, whoever added it. A rule whose operation has no
    such work at all is known by the link: a cancelled work frees the rule."""
    for op in open_ones:
        works = [job for job in op.jobs.all() if maintenance.is_for(rule, job)]
        if any(job.state in WAITING for job in works):
            return True
        if not works and any(link.rule_id == rule.id for link in op.arranged_rules.all()):
            return True
    return False


def takes_more(op: ServiceOperation) -> bool:
    return intake.is_current(op) and op.order.is_internal


def fits(rule: MaintenanceRule, work: ServiceWork) -> bool:
    if rule.system_work_id is not None:
        return work.system_work_id == rule.system_work_id
    return rule.work_id is not None and work.id == rule.work_id


def works_for(rule: MaintenanceRule, works: Iterable[ServiceWork]) -> list[ServiceWork]:
    return [w for w in works if w.state == ServiceWork.State.ACTIVE and fits(rule, w)]


def _works(company_id: UUID, card_id: UUID, items: tuple[Item, ...]) -> tuple[UUID, ...]:
    """The works of the chosen rules, checked on the locked card."""
    maintenance.lock_vehicle(company_id, card_id)
    rules = {r.id: r for r in maintenance.rules_of(company_id, card_id)}
    open_ones = open_operations(company_id, [card_id]).get(card_id, [])
    known = {
        w.id: w
        for w in ServiceWork.objects.filter(
            company_id=company_id, pk__in=[i.work_id for i in items if i.work_id]
        )
    }
    chosen: list[UUID] = []
    for item in items:
        rule = rules.get(item.rule_id)
        if rule is None:
            raise errors.validation_error("items", code="MAINTENANCE_RULE_UNKNOWN")
        if is_arranged(rule, open_ones):
            raise errors.business_rule("MAINTENANCE_ARRANGED", field="items", name=rule.name)
        if item.work_id is None:
            continue
        work = known.get(item.work_id)
        if work is None or not fits(rule, work):
            raise errors.validation_error("items", code="SERVICE_WORK_UNKNOWN")
        if work.id not in chosen:
            chosen.append(work.id)
    return tuple(chosen)


def _link(ctx: CommandContext, op: ServiceOperation, items: tuple[Item, ...]) -> None:
    ids = list(dict.fromkeys(item.rule_id for item in items))
    for rule_id in ids:
        ServiceOperationRule.objects.get_or_create(
            company_id=op.company_id, operation=op, rule_id=rule_id
        )
    ctx.audit(
        "service_operation.arranged",
        object_type="service_operation",
        object_id=op.id,
        after={"rules": [str(rule_id) for rule_id in ids]},
    )


def new_service(ctx: CommandContext, company: Company, data: NewService) -> ServiceOperation:
    works = _works(company.id, data.vehicle_card_id, data.items)
    op = operations.create_operation(
        ctx,
        company,
        operations.NewOperation(
            vehicle_card_id=data.vehicle_card_id,
            location_id=data.location_id,
            counterparty_id=data.counterparty_id,
            reason=data.reason,
            order_id=None,
            client_id=None,
            internal=True,
            plan=data.plan,
            work_ids=works,
        ),
    )
    _link(ctx, op, data.items)
    return op


def add_to(
    ctx: CommandContext,
    company_id: UUID,
    card_id: UUID,
    operation_id: UUID,
    expected_version: int,
    items: tuple[Item, ...],
) -> ServiceOperation:
    """The works of the rules go to an operation the vehicle already has."""
    works = _works(company_id, card_id, items)
    if not works or any(item.work_id is None for item in items):
        raise errors.validation_error("items", code="FIELD_REQUIRED")
    op = operations.locked_operation(company_id, operation_id, expected_version)
    if op.vehicle_card_id != card_id or not takes_more(op):
        raise errors.business_rule("MAINTENANCE_OPERATION_UNFIT", field="operation_id")
    for work_id in works:
        operations.add_job(ctx, op, work_id, None)
    _link(ctx, op, items)
    return op
