"""Notifications of the service (ТЗ § 20.3.5, § 19.1.9; decisions З-7, З-8, З-9).

* Maintenance soon or required by a rule of the vehicle: a warning while it lasts; with the
  company's rule — also an automatic task (off by default).
* Works done of a service operation: information to the responsible of its order, else to those
  who see the service in the location.
"""

from datetime import datetime
from typing import Any

from django.db import transaction

from c4rsys.notifications import rules
from c4rsys.notifications import services as notifications
from c4rsys.notifications.models import Notification
from c4rsys.platform.models import AuditEvent
from c4rsys.service import maintenance
from c4rsys.service.models import MaintenanceRule, ServiceFinding, ServiceOperation

EVENT = "service.maintenance_due"


def run(now: datetime) -> int:
    from c4rsys.tasks import services as tasks

    changed = 0
    due: set[str] = set()
    with transaction.atomic():
        companies = set(
            MaintenanceRule.objects.filter(state=MaintenanceRule.State.ACTIVE).values_list(
                "company_id", flat=True
            )
        )
        for company_id in companies:
            auto = rules.rule(company_id, EVENT).auto_task
            for card, rule, status in maintenance.due(company_id):
                condition = f"{EVENT}:{rule.id}"
                due.add(condition)
                params: dict[str, Any] = {
                    "vehicle": card.name,
                    "rule": rule.name,
                    "state": status.state,
                    "due_on": status.due_on.isoformat() if status.due_on else None,
                    "due_odometer": str(status.due_odometer) if status.due_odometer else None,
                }
                current = notifications.active(company_id, condition)
                if current is not None and current.params.get("state") != status.state:
                    # «Soon» became «required»: a new step of the same warning.
                    notifications.resolve(company_id, condition, "maintenance_state_changed", now)
                changed += rules.raise_event(
                    company_id,
                    EVENT,
                    condition=condition,
                    location_id=card.accounting_location_id,
                    object_type="vehicle",
                    object_id=card.id,
                    params=params,
                    now=now,
                )
                if auto and tasks.ensure_system(
                    company_id,
                    event=EVENT,
                    condition=condition,
                    location_id=card.accounting_location_id,
                    object_type="vehicle",
                    object_id=card.id,
                    params=params,
                    priority="normal",
                ):
                    changed += 1
        for n in Notification.objects.filter(event=EVENT, state=Notification.State.ACTIVE):
            if n.condition not in due:
                notifications.resolve(n.company_id, n.condition, "maintenance_done", now)
                tasks.close_system(n.company_id, n.condition, done=True, result="maintenance_done")
                changed += 1
    return changed


def on_works_done(entry: AuditEvent) -> int:
    from c4rsys.orders import services as orders

    op = ServiceOperation.objects.select_related("vehicle_card").filter(pk=entry.object_id).first()
    if op is None:
        return 0
    order = orders.get_order(op.company_id, op.order_id) if op.order_id else None
    return int(
        rules.raise_event(
            op.company_id,
            "service.works_done",
            condition=f"service.works_done:{op.id}",
            location_id=op.location_id,
            object_type="service_operation",
            object_id=op.id,
            params={
                "number": op.number,
                "vehicle": op.vehicle_card.name if op.vehicle_card_id else None,
            },
            responsible=[order.responsible_employment_id] if order else [],
            done=True,
        )
    )


FINDING = "service.finding_recorded"
FINDING_TEXT = 200


def on_finding(entry: AuditEvent) -> int:
    """To the others: whoever recorded it knows it already."""
    from c4rsys.orders import services as orders

    finding = (
        ServiceFinding.objects.select_related("vehicle_card", "operation")
        .filter(pk=entry.object_id)
        .first()
    )
    if finding is None:
        return 0
    op, card = finding.operation, finding.vehicle_card
    location_id = op.location_id if op is not None else card.accounting_location_id
    people = rules.recipients_for(
        finding.company_id,
        FINDING,
        location_id=location_id,
        responsible=[orders.responsible_of(op.order_id)] if op is not None else [],
        context_id=rules.context_of(finding.company_id, FINDING, location_id)
        if location_id is not None
        else None,
    )
    return int(
        rules.raise_event(
            finding.company_id,
            FINDING,
            condition=f"{FINDING}:{finding.id}",
            location_id=location_id,
            object_type="service_operation" if op is not None else "vehicle",
            object_id=op.id if op is not None else card.id,
            params={
                "vehicle": card.name,
                "finding": finding.description[:FINDING_TEXT],
                "urgency": finding.urgency,
            },
            recipients=[p for p in people if p != finding.recorded_by_id],
            done=True,
        )
    )


OVERDUE = "service.work_overdue"


def overdue(now: datetime) -> int:
    """§ 20.3.5, § 19.1.9 (block 16 B): an unfinished service operation past its planned end (as
    the dashboard «Service» counts it). A warning while it lasts; with the company's rule — also
    an automatic task. Both end when the operation is finished, cancelled or gets a new plan."""
    from c4rsys.orders import services as orders
    from c4rsys.service.models import OPEN_STATES
    from c4rsys.tasks import services as tasks

    changed = 0
    late: set[str] = set()
    with transaction.atomic():
        for op in ServiceOperation.objects.select_related("vehicle_card").filter(
            state__in=OPEN_STATES, planned_end__lt=now
        ):
            condition = f"{OVERDUE}:{op.id}"
            late.add(condition)
            params: dict[str, Any] = {
                "number": op.number,
                "vehicle": op.vehicle_card.name if op.vehicle_card_id else None,
                "planned_end": op.planned_end.isoformat() if op.planned_end else None,
            }
            responsible = [orders.responsible_of(op.order_id)] if op.order_id else []
            changed += rules.raise_event(
                op.company_id,
                OVERDUE,
                condition=condition,
                location_id=op.location_id,
                object_type="service_operation",
                object_id=op.id,
                params=params,
                responsible=responsible,
                now=now,
            )
            if rules.rule(op.company_id, OVERDUE).auto_task and tasks.ensure_system(
                op.company_id,
                event=OVERDUE,
                condition=condition,
                location_id=op.location_id,
                object_type="service_operation",
                object_id=op.id,
                params=params,
                priority="normal",
            ):
                changed += 1
        for n in Notification.objects.filter(event=OVERDUE, state=Notification.State.ACTIVE):
            if n.condition not in late:
                notifications.resolve(n.company_id, n.condition, "service_not_overdue", now)
                changed += 1
        changed += tasks.close_stale_system(OVERDUE, late, done=True, result="service_not_overdue")
    return changed
