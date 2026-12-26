"""What the service of a vehicle waits for: the parts, the client's answer, a contractor
(customer's decision of 26.12.2026).

A mark says why the vehicle stands and whom to hurry. It is not a state of a work or of the
operation (§ 16.4.7 stays as it is): nothing is forbidden, started or moved by it. An employee
puts it and takes it off; the system does it only when the operation is over — there is nothing
to wait for any more. PROPOSAL (agent): several marks may stand at once, each with a comment; a
mark taken off is kept with its dates."""

from collections.abc import Iterable
from uuid import UUID

from django.utils import timezone

from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service.models import OPEN_STATES, ServiceOperation, ServiceOperationWait

Kind = ServiceOperationWait.Kind
COMMENT_MAX = 300


def of_operations(operation_ids: Iterable[UUID]) -> dict[UUID, list[ServiceOperationWait]]:
    """The marks that stand now, always in the order of the kinds."""
    found: dict[UUID, list[ServiceOperationWait]] = {}
    for wait in ServiceOperationWait.objects.filter(
        operation_id__in=list(operation_ids), ended_at__isnull=True
    ):
        found.setdefault(wait.operation_id, []).append(wait)
    order = list(Kind)
    for waits in found.values():
        waits.sort(key=lambda w: order.index(Kind(w.kind)))
    return found


def _said(waits: Iterable[ServiceOperationWait]) -> dict[str, str]:
    return {w.kind: w.comment for w in waits}


def change(ctx: CommandContext, op: ServiceOperation, wanted: dict[str, str]) -> None:
    """The marks of the locked operation become `wanted`: a kind with its comment. A mark that
    stays keeps the day it was put, whatever becomes of its comment."""
    if op.state not in OPEN_STATES:
        raise errors.business_rule("SERVICE_OPERATION_FINISHED", state=op.state)
    standing = {w.kind: w for w in of_operations([op.id]).get(op.id, [])}
    before = _said(standing.values())
    if before == wanted:
        raise errors.business_rule("NOTHING_CHANGED")
    for kind, wait in standing.items():
        if kind not in wanted:
            wait.ended_at = timezone.now()
            wait.ended_by_user_id = ctx.actor.user_id
            wait.save(update_fields=["ended_at", "ended_by_user_id"])
        elif wait.comment != wanted[kind]:
            wait.comment = wanted[kind]
            wait.save(update_fields=["comment"])
    for kind, comment in wanted.items():
        if kind not in standing:
            ServiceOperationWait.objects.create(
                company_id=op.company_id,
                operation=op,
                kind=kind,
                comment=comment,
                created_by_user_id=ctx.actor.user_id,
            )
    op.version += 1
    op.save(update_fields=["version", "updated_at"])
    ctx.audit(
        "service_operation.waits_changed",
        object_type="service_operation",
        object_id=op.id,
        before={"waits": before},
        after={"waits": wanted},
    )


def end_all(ctx: CommandContext, op: ServiceOperation) -> None:
    """The operation is over; opened again (§ 16.8.2), it begins without marks."""
    ServiceOperationWait.objects.filter(operation=op, ended_at__isnull=True).update(
        ended_at=timezone.now(), ended_by_user_id=ctx.actor.user_id
    )
