"""The screen of a mechanic, first of all on a phone (customer's decision of 26.12.2026): their
works by the vehicle, the free ones, what is finished today. See `my_works`."""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET

from c4rsys.companies.models import Employment
from c4rsys.files.models import StoredFile
from c4rsys.fleet import odometer
from c4rsys.fleet.models import VehicleCard
from c4rsys.orders import approvals
from c4rsys.platform.commands import Actor
from c4rsys.service import catalog, findings, materials, my_works, waits, work_photos
from c4rsys.service.models import ServiceJob, ServiceOperation, ServicePost
from c4rsys.service.views import _actor, _can, _iso, _require, _visible, waits_payload


def photo_reader(user_id: UUID, item: StoredFile) -> bool:
    """A photo of a work is read by whoever sees the operation; the client does not."""
    if item.company_id is None:
        return False
    employment = Employment.objects.filter(
        company_id=item.company_id, user_id=user_id, state=Employment.State.ACTIVE
    ).first()
    job = work_photos.job_of(item.company_id, item.id)
    if employment is None or job is None:
        return False
    actor = Actor(user_id=user_id, company_id=item.company_id, employment_id=employment.id)
    return _visible(actor, job.operation)


def _parts(jobs: list[ServiceJob]) -> dict[UUID, list[dict[str, Any]]]:
    """The parts of the works: what to take and how much, without a price."""
    result: dict[UUID, list[dict[str, Any]]] = {}
    for state in materials.states_of(materials.of_jobs([j.id for j in jobs])):
        m = state.material
        result.setdefault(m.job_id, []).append(
            {
                "id": str(m.id),
                "item_name": m.item_name,
                "label": m.label,
                "unit": m.unit,
                "quantity": catalog.amount_text(m.quantity),
                "state": state.state,
            }
        )
    return result


def _vehicle(card: VehicleCard, faults: int) -> dict[str, Any]:
    plate = card.vehicle.plates.filter(valid_to__isnull=True).first()
    reading = odometer.current(card.id)
    return {
        "vehicle_card_id": str(card.id),
        "vehicle_name": card.name,
        "plate": plate.number if plate else "",
        "odometer_unit": card.odometer_unit,
        "odometer": {
            "value": catalog.amount_text(reading.value),
            "measured_at": reading.measured_at.isoformat(),
        }
        if reading
        else None,
        # What is known to be wrong and is not put right yet.
        "findings": faults,
    }


def _operation(op: ServiceOperation, posts: dict[UUID, str]) -> dict[str, Any]:
    return {
        "id": str(op.id),
        "version": op.version,
        "number": op.number,
        "state": op.state,
        "reason": op.reason,
        "location_id": str(op.location_id) if op.location_id else None,
        "post_name": posts.get(op.post_id) if op.post_id and not op.post_released_at else None,
        "accepted_at": _iso(op.accepted_at),
        "planned_start": _iso(op.planned_start),
        "planned_end": _iso(op.planned_end),
    }


@require_GET
def my_work_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require(actor, "service.work")
    company_id = context.company.id
    visible: dict[UUID | None, bool] = {}
    works: dict[UUID | None, bool] = {}

    def seen(job: ServiceJob) -> bool:
        place = job.operation.location_id
        if place not in visible:
            visible[place] = _visible(actor, job.operation)
            works[place] = _can(actor, "service.work", place)
        return visible[place]

    me = actor.employment_id
    mine = [j for j in my_works.mine(company_id, me) if seen(j)] if me else []
    free = [j for j in my_works.free(company_id) if seen(j) and works[j.operation.location_id]]
    done = [j for j in my_works.finished_today(company_id, me) if seen(j)] if me else []

    jobs = [*mine, *free, *done]
    cards = {
        c.id: c
        for c in VehicleCard.objects.select_related("vehicle").filter(
            company_id=company_id, pk__in={j.operation.vehicle_card_id for j in jobs}
        )
    }
    posts = dict(
        ServicePost.objects.filter(
            pk__in={j.operation.post_id for j in jobs if j.operation.post_id}
        ).values_list("id", "name")
    )
    faults = {k: len(v) for k, v in findings.waiting_by_vehicle(company_id, cards).items()}
    vehicles = {card_id: _vehicle(card, faults.get(card_id, 0)) for card_id, card in cards.items()}
    awaiting = approvals.awaiting_items(company_id, "service_job", [j.id for j in jobs])
    marks = waits.of_operations({j.operation_id for j in jobs})
    parts = _parts([*mine, *free])
    photos = work_photos.of_jobs(j.id for j in done)

    def job_payload(job: ServiceJob) -> dict[str, Any]:
        return {
            "id": str(job.id),
            "version": job.version,
            "name": job.snapshot.get("name"),
            "system_work": job.snapshot.get("system_work"),
            "state": job.state,
            "actual_start": _iso(job.actual_start),
            "actual_end": _iso(job.actual_end),
            "comment": job.comment,
            "end_reason": job.end_reason,
            "awaiting_client": job.id in awaiting,
            "parts": parts.get(job.id, []),
            "photos": photos.get(job.id, []),
        }

    def by_vehicle(found: list[ServiceJob]) -> list[dict[str, Any]]:
        groups: dict[UUID, dict[str, Any]] = {}
        for job in found:
            op = job.operation
            group = groups.setdefault(
                op.id,
                {
                    **_operation(op, posts),
                    **vehicles[op.vehicle_card_id],
                    # Appointed in a location where the employee does not work any more.
                    "may_work": works[op.location_id],
                    "waits": waits_payload(marks.get(op.id, [])),
                    "jobs": [],
                },
            )
            group["jobs"].append(job_payload(job))
        return list(groups.values())

    return JsonResponse(
        {"mine": by_vehicle(mine), "free": by_vehicle(free), "finished": by_vehicle(done)}
    )
