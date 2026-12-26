"""What the other modules know of the visits of the tyre fitting: the order, its history, the
client in the cabinet, the finances, the card of the vehicle, the search and the locations."""

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db.models import Q

from c4rsys.companies import access, locations
from c4rsys.finance.attribution import Place
from c4rsys.finance.charges import charge_ids_for_source
from c4rsys.fleet.merges import CardRecords
from c4rsys.fleet.models import VehicleCard
from c4rsys.orders import services as orders
from c4rsys.orders.models import Order
from c4rsys.orders.services import OperationSummary
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.platform.search import Hit, Query
from c4rsys.tyres.models import TyreJob, TyreVisit
from c4rsys.tyres.visits import FINAL, SOURCE, jobs_of, visits_of

KIND = "tyre_visit"
Job = TyreJob.State


# --- The order (§ 12.1.9) ------------------------------------------------------------------------


def operations_for_order(company_id: UUID, order_id: UUID) -> list[OperationSummary]:
    return operations_for_orders(company_id, [order_id])[order_id]


def operations_for_orders(
    company_id: UUID, order_ids: list[UUID]
) -> dict[UUID, list[OperationSummary]]:
    result: dict[UUID, list[OperationSummary]] = {order_id: [] for order_id in order_ids}
    found = list(visits_of(company_id).filter(order_id__in=order_ids).order_by("number"))
    if not found:
        return result
    internal = dict(
        Order.objects.filter(pk__in={v.order_id for v in found}).values_list("id", "is_internal")
    )
    unpriced = set(
        TyreJob.objects.filter(
            visit_id__in=[v.id for v in found], state=Job.DONE, price__isnull=True
        ).values_list("visit_id", flat=True)
    )
    for visit in found:
        # A done work of a client needs a price or an explicit zero, as in the service (§ 16.1.4).
        missing = visit.id in unpriced and not internal.get(visit.order_id)
        result[visit.order_id].append(
            OperationSummary(
                type=KIND,
                id=visit.id,
                state=visit.state,
                location_id=visit.location_id,
                finished=visit.state in FINAL,
                blockers=("tyre_price_missing",) if missing else (),
            )
        )
    return result


def estimated_for_order(company_id: UUID, order_id: UUID) -> dict[str, Decimal]:
    return estimated_for_orders(company_id, [order_id])[order_id]


def estimated_for_orders(company_id: UUID, order_ids: list[UUID]) -> dict[UUID, dict[str, Decimal]]:
    """The works of the orders without a client and of the preliminary ones: not charged."""
    result: dict[UUID, dict[str, Decimal]] = {order_id: {} for order_id in order_ids}
    clients = orders.chargeable_clients(order_ids)
    for job in _estimated(company_id, [i for i in order_ids if clients.get(i) is None]):
        sums = result[job.order_id]
        sums[job.currency_id] = sums.get(job.currency_id, Decimal(0)) + (job.price or Decimal(0))
    return result


def _estimated(company_id: UUID, order_ids: list[UUID]) -> list[TyreJob]:
    if not order_ids:
        return []
    return list(
        TyreJob.objects.filter(company_id=company_id, order_id__in=order_ids, price__isnull=False)
        .exclude(state=Job.CANCELLED)
        .order_by("created_at", "sort", "id")
    )


def estimate_lines(company_id: UUID, order_id: UUID) -> list[tuple[str, UUID, str, Decimal]]:
    """The same estimate by work (§ 12.1.6)."""
    if orders.chargeable_client(order_id) is not None:
        return []
    return [
        (str(SOURCE), job.id, job.currency_id, job.price or Decimal(0))
        for job in _estimated(company_id, [order_id])
    ]


def history_for_order(company_id: UUID, order_id: UUID) -> list[tuple[str, str]]:
    objects: list[tuple[str, str]] = []
    for visit in visits_of(company_id).filter(order_id=order_id):
        objects.append((KIND, str(visit.id)))
        for job_id in TyreJob.objects.filter(visit=visit).values_list("id", flat=True):
            objects += [("charge_entry", str(c)) for c in charge_ids_for_source(SOURCE, job_id)]
    return objects


def client_view_for_order(company_id: UUID, order_id: UUID) -> list[dict[str, Any]]:
    """For the client: the vehicle, the works and their dates (decision Б-1); no executors, posts
    or internal notes."""
    found = list(
        visits_of(company_id)
        .select_related("vehicle_card")
        .filter(order_id=order_id)
        .order_by("number")
    )
    jobs = jobs_of(v.id for v in found)
    result: list[dict[str, Any]] = []
    for visit in found:
        start = visit.arrived_at or visit.planned_start
        works = jobs.get(visit.id, [])
        result.append(
            {
                "type": "tyres",
                "id": str(visit.id),
                "number": visit.number,
                "state": visit.state,
                "vehicle": visit.vehicle_card.name,
                "start": start.isoformat() if start else None,
                "end": visit.finished_at.isoformat() if visit.finished_at else None,
                "works": [
                    {"name": str(j), "state": j.state, "quantity": j.quantity} for j in works
                ],
                "names": {str(j.id): str(j) for j in works},
            }
        )
    return result


# --- The finances and the cards ------------------------------------------------------------------


def places(company_id: UUID, ids: list[UUID]) -> dict[UUID, Place]:
    """A charge belongs to the location of the tyre fitting and to the vehicle (§ 17.3.1)."""
    return {
        job.id: Place(job.visit.location_id, job.visit.vehicle_card_id)
        for job in TyreJob.objects.filter(company_id=company_id, pk__in=ids).select_related("visit")
    }


def order_vehicles(company_id: UUID, order_ids: list[UUID]) -> list[tuple[UUID, UUID, str]]:
    return [
        (order_id, card_id, "tyres")
        for order_id, card_id in visits_of(company_id)
        .filter(order_id__in=order_ids)
        .values_list("order_id", "vehicle_card_id")
    ]


def _since(company_id: UUID, card_id: UUID, moment: datetime) -> list[dict[str, Any]]:
    return [
        {
            "kind": "tyres",
            "id": str(visit.id),
            "label": f"№ {visit.number}",
            "at": visit.created_at.isoformat(),
        }
        for visit in visits_of(company_id)
        .filter(vehicle_card_id=card_id, created_at__gte=moment)
        .order_by("created_at")
    ]


def _reassign(
    ctx: CommandContext, company_id: UUID, ids: list[UUID], source: VehicleCard, target: VehicleCard
) -> list[UUID]:
    for visit in TyreVisit.objects.select_for_update().filter(
        company_id=company_id, vehicle_card=source, pk__in=ids
    ):
        visit.vehicle_card = target
        visit.save(update_fields=["vehicle_card"])
        ctx.audit(
            "tyre_visit.vehicle_card_assigned",
            object_type=KIND,
            object_id=visit.id,
            before={"vehicle_card": str(source.id)},
            after={"vehicle_card": str(target.id)},
            reason="vehicle split",
        )
    return []


CARD_RECORDS = CardRecords("tyres", _since, _reassign)


# --- The locations (§ 4.4.1–4.4.2) and the search (§ 2.8.2) --------------------------------------


def location_blockers(company_id: UUID, location_id: UUID, context_type: str | None) -> list[str]:
    """Visits not finished keep the location and its context of the tyre fitting."""
    if context_type not in (None, "tyres"):
        return []
    unfinished = visits_of(company_id).filter(location_id=location_id).exclude(state__in=FINAL)
    return ["tyre_visits_not_finished"] if unfinished.exists() else []


def company_blockers(company_id: UUID) -> list[str]:
    unfinished = visits_of(company_id).exclude(state__in=FINAL)
    return ["tyre_visits_not_finished"] if unfinished.exists() else []


def search(actor: Actor, company_id: UUID, query: Query, limit: int) -> list[Hit]:
    condition = Q(pk__in=[])
    if query.number is not None:
        condition |= Q(number=query.number)
    if query.uuid is not None:
        condition |= Q(pk=query.uuid)
    resolver = access.RightsResolver()
    hits = []
    for visit in (
        visits_of(company_id).filter(condition).select_related("vehicle_card")[: limit * 2]
    ):
        context_id = locations.enabled_context_id(company_id, visit.location_id, "tyres")
        if resolver.has_permission(
            actor, "tyres.view", location_id=visit.location_id, context_id=context_id
        ):
            hits.append(Hit(KIND, str(visit.id), str(visit.number), visit.vehicle_card.name, True))
    return hits[:limit]
