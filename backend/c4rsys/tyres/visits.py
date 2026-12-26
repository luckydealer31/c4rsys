"""Visits of the tyre fitting (customer's decision of 26.12.2026; ТЗ § 25.8).

* A visit is made by an appointment or when the vehicle comes; the client and the vehicle are the
  common cards of the company, and an unknown one is entered in the same command. It gets an order
  of its own or stands in an open order of the client, where the works of the other applications
  may be too (§ 25.8.1).
* The states: an appointment — waits for a post — in work — done, or cancelled. A location without
  posts works without them; where there are posts, the work begins on one of them.
* What is done is set as a whole: the type of the vehicle, the radii, the special tyres and the
  works with the number of wheels. The prices come from the table of the location; a line keeps its
  price while nothing it depends on is changed.
* A work may have several executors (§ 25.8.8). «Done» needs them named: the works are not written
  on somebody silently. PROPOSAL (agent).
* The works are charged into the order when the visit is done; a work without a price does not let
  the order close, as in the service (§ 16.1.4).
* A visit holds the vehicle neither for a rental nor for a move, and a rented vehicle is taken in
  too. PROPOSAL (agent): it lasts an hour, not days.
"""

from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import QuerySet
from django.utils import timezone

from c4rsys.companies.models import Company, Employment
from c4rsys.finance import charges
from c4rsys.finance.models import ChargeEntry
from c4rsys.fleet import owners
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard, VehicleOwnerClaim
from c4rsys.orders import services as orders
from c4rsys.parties import owner_cards
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.platform.counters import next_number
from c4rsys.platform.models import Currency
from c4rsys.tyres import catalog, pricing
from c4rsys.tyres.catalog import number_text
from c4rsys.tyres.models import (
    State,
    TyreJob,
    TyreJobExecutor,
    TyrePost,
    TyreSurcharge,
    TyreVehicleType,
    TyreVisit,
    TyreWork,
)

Visit = TyreVisit.State
Job = TyreJob.State
SOURCE = ChargeEntry.SourceType.TYRE_JOB
FINAL = (Visit.DONE, Visit.CANCELLED)
HERE = (Visit.WAITING, Visit.IN_PROGRESS)
QUANTITY_MAX = 100


# --- Reading -------------------------------------------------------------------------------------


def visits_of(company_id: UUID) -> QuerySet[TyreVisit]:
    return TyreVisit.objects.filter(company_id=company_id)


def get_visit(company_id: UUID, visit_id: UUID) -> TyreVisit:
    visit = visits_of(company_id).select_related("order").filter(pk=visit_id).first()
    if visit is None:
        raise errors.not_found()
    return visit


def jobs_of(visit_ids: Iterable[UUID]) -> dict[UUID, list[TyreJob]]:
    """The works of the visits with their executors, the cancelled ones left out."""
    found: dict[UUID, list[TyreJob]] = {}
    for job in (
        TyreJob.objects.filter(visit_id__in=list(visit_ids))
        .exclude(state=Job.CANCELLED)
        .prefetch_related("executors")
        .order_by("sort", "created_at", "id")
    ):
        found.setdefault(job.visit_id, []).append(job)
    return found


def locked(company_id: UUID, visit_id: UUID, expected_version: int | None = None) -> TyreVisit:
    """Vehicle → visit → order, as everywhere the vehicle takes part."""
    card_id = (
        visits_of(company_id).filter(pk=visit_id).values_list("vehicle_card_id", flat=True).first()
    )
    if card_id is None:
        raise errors.not_found()
    fleet.lock_card(company_id, card_id)
    visit = TyreVisit.objects.select_for_update().get(pk=visit_id)
    if expected_version is not None and visit.version != expected_version:
        raise errors.version_conflict()
    return visit


def _here(card_id: UUID, exclude: UUID | None = None) -> TyreVisit | None:
    query = TyreVisit.objects.filter(vehicle_card_id=card_id, state__in=HERE)
    return (query.exclude(pk=exclude) if exclude else query).first()


def _not_here_yet(card_id: UUID, exclude: UUID | None = None) -> None:
    """Two employees may stand at the gate, or it is in a location this one does not see."""
    other = _here(card_id, exclude)
    if other is not None:
        raise errors.business_rule(
            "TYRE_VEHICLE_HERE", field="vehicle_card_id", number=other.number
        )


def _save(visit: TyreVisit) -> None:
    """The database keeps one vehicle on a post and a vehicle in one visit (tyres.models)."""
    visit.planned_period = (
        (visit.planned_start, visit.planned_end) if visit.planned_start is not None else None
    )
    try:
        with transaction.atomic():
            visit.save()
    except IntegrityError as exc:
        if "tyre_visit_vehicle_here_uniq" in str(exc):
            raise errors.business_rule("TYRE_VEHICLE_HERE", field="vehicle_card_id") from exc
        if "tyre_visit_post_taken_uniq" in str(exc):
            raise errors.business_rule("POST_OCCUPIED", field="post_id") from exc
        raise errors.business_rule("POST_NOT_AVAILABLE", field="post_id") from exc


def _audit(
    ctx: CommandContext, visit: TyreVisit, event: str, before: Any, after: Any, reason: str = ""
) -> None:
    ctx.audit(
        f"tyre_visit.{event}",
        object_type="tyre_visit",
        object_id=visit.id,
        before=before,
        after=after,
        reason=reason,
    )


# --- What is done and for how much (§ 25.8.2, § 25.8.7) ------------------------------------------


@dataclass(frozen=True)
class Line:
    work_id: UUID
    # Of a work counted by the wheel; a complex takes the radius of the vehicle.
    radius: Decimal | None
    quantity: int


@dataclass(frozen=True)
class Composition:
    vehicle_type_id: UUID | None = None
    radius: Decimal | None = None
    rear_radius: Decimal | None = None
    surcharge_ids: tuple[UUID, ...] = ()
    lines: tuple[Line, ...] = ()


def _surcharges(visit: TyreVisit, ids: tuple[UUID, ...]) -> list[dict[str, str]]:
    """The marks chosen, as they are now; one chosen before keeps its percent."""
    kept = {item["id"]: item for item in visit.surcharges}
    fresh = {
        str(row.id): row
        for row in TyreSurcharge.objects.filter(
            company_id=visit.company_id, pk__in=ids, state=State.ACTIVE
        )
    }
    result: list[dict[str, str]] = []
    for key in dict.fromkeys(str(i) for i in ids):
        if key in kept:
            result.append(kept[key])
        elif key in fresh:
            row = fresh[key]
            result.append({"id": key, "name": row.name, "percent": number_text(row.percent) or "0"})
        else:
            raise errors.validation_error("surcharge_ids", code="TYRE_SURCHARGE_UNKNOWN")
    return result


def _vehicle_type(visit: TyreVisit, type_id: UUID | None) -> TyreVehicleType | None:
    if type_id is None:
        return None
    found = TyreVehicleType.objects.filter(company_id=visit.company_id, pk=type_id).first()
    if found is None or (found.state != State.ACTIVE and found.id != visit.vehicle_type_id):
        raise errors.validation_error("vehicle_type_id", code="TYRE_TYPE_UNKNOWN")
    return found


def _priced(
    job: TyreJob,
    work: TyreWork,
    vehicle_type: TyreVehicleType,
    percent: Decimal,
    prices: catalog.Prices,
    main: Currency,
) -> None:
    """The price of the line by the table as it is now."""
    applied = percent if work.surcharged else Decimal(0)
    found = prices.of(work, vehicle_type.id, job.radius)
    currency = main
    unit = None
    if found is not None:
        if found.currency != main.code:
            currency = Currency.objects.get(pk=found.currency)
        unit = pricing.unit_price(found.price, [applied], currency.minor_units)
    job.currency = currency
    job.price = None if unit is None else unit * job.quantity
    job.manual_price = False
    job.snapshot = {
        "name": work.name,
        "kind": work.kind,
        "vehicle_type": vehicle_type.name,
        "vehicle_type_id": str(vehicle_type.id),
        "base": number_text(found.price) if found else None,
        "percent": number_text(applied),
        "unit_price": number_text(unit),
    }


def _name(job: TyreJob) -> str:
    size = f" R{number_text(job.radius)}" if job.radius is not None else ""
    return f"{job.snapshot.get('name', '')}{size}"


def _line_text(job: TyreJob) -> str:
    count = f" × {job.quantity}" if job.snapshot.get("kind") == TyreWork.Kind.WHEEL else ""
    price = "—" if job.price is None else f"{number_text(job.price)} {job.currency_id}"
    return f"{_name(job)}{count}: {price}"


def _summary(visit: TyreVisit, jobs: list[TyreJob]) -> dict[str, Any]:
    return {
        "vehicle_type": visit.vehicle_type.name if visit.vehicle_type else None,
        "radius": number_text(visit.radius),
        "rear_radius": number_text(visit.rear_radius),
        "surcharges": [f"{s['name']} +{s['percent']}%" for s in visit.surcharges],
        "works": [_line_text(job) for job in jobs],
    }


def _compose(company: Company, visit: TyreVisit, data: Composition) -> list[TyreJob]:
    """Puts the composition into the visit and its works; the visit itself is saved by the
    caller."""
    vehicle_type = _vehicle_type(visit, data.vehicle_type_id)
    if data.lines and vehicle_type is None:
        raise errors.validation_error("vehicle_type_id", code="FIELD_REQUIRED")
    if data.rear_radius is not None and data.radius is None:
        raise errors.validation_error("radius", code="FIELD_REQUIRED")
    surcharges = _surcharges(visit, data.surcharge_ids)
    percent = sum((Decimal(s["percent"]) for s in surcharges), Decimal(0))
    current = {
        (job.work_id, job.radius): job
        for job in TyreJob.objects.select_for_update()
        .filter(visit=visit)
        .exclude(state=Job.CANCELLED)
    }
    works = {
        w.id: w
        for w in TyreWork.objects.filter(
            company=company, pk__in=[line.work_id for line in data.lines]
        )
    }
    rear = data.rear_radius if data.rear_radius != data.radius else None
    wanted: dict[tuple[UUID, Decimal | None], int] = {}
    for line in data.lines:
        work = works.get(line.work_id)
        if work is None:
            raise errors.validation_error("works", code="TYRE_WORK_UNKNOWN")
        radius = None
        if work.by_radius:
            radius = (
                pricing.complex_radius(data.radius, rear)
                if work.kind == TyreWork.Kind.COMPLEX
                else line.radius or data.radius
            )
            if radius is None:
                raise errors.validation_error("radius", code="FIELD_REQUIRED")
        quantity = 1 if work.kind == TyreWork.Kind.COMPLEX else line.quantity
        if not 0 < quantity <= QUANTITY_MAX:
            raise errors.validation_error("works", code="TYRE_QUANTITY_INVALID")
        if (work.id, radius) in wanted:
            raise errors.validation_error("works", code="TYRE_WORK_TWICE")
        if (work.id, radius) not in current and work.state != State.ACTIVE:
            raise errors.validation_error("works", code="TYRE_WORK_UNKNOWN")
        wanted[(work.id, radius)] = quantity

    visit.vehicle_type = vehicle_type
    visit.radius = data.radius
    visit.rear_radius = rear
    visit.surcharges = surcharges
    if visit._state.adding:
        _save(visit)
    for key, job in current.items():
        if key not in wanted:
            job.state = Job.CANCELLED
            job.save()
    if not wanted or vehicle_type is None:
        return []
    prices = catalog.Prices(company.id, visit.location_id)
    main = catalog.currency_of(company)
    result = []
    for sort, (key, quantity) in enumerate(wanted.items()):
        work = works[key[0]]
        found = current.get(key)
        job = found or TyreJob(
            company=company, visit=visit, order_id=visit.order_id, work=work, radius=key[1]
        )
        applied = number_text(percent if work.surcharged else Decimal(0))
        same = (
            found is not None
            and job.price is not None
            and job.quantity == quantity
            and job.snapshot.get("vehicle_type_id") == str(vehicle_type.id)
            and job.snapshot.get("percent") == applied
        )
        job.quantity = quantity
        job.sort = sort
        if not same:
            _priced(job, work, vehicle_type, percent, prices, main)
        job.save()
        result.append(job)
    return result


def _require_open(visit: TyreVisit) -> None:
    if visit.state in FINAL:
        raise errors.business_rule("TYRE_VISIT_FINISHED", state=visit.state)


def change_composition(
    ctx: CommandContext, company: Company, visit: TyreVisit, data: Composition
) -> TyreVisit:
    """What is done is agreed with the client up to «Done»: a puncture is found on the post."""
    _require_open(visit)
    orders.ensure_editable(visit.company_id, visit.order_id)
    before = _summary(visit, jobs_of([visit.id]).get(visit.id, []))
    executors = _executors_of(visit)
    known = {job.id for job in jobs_of([visit.id]).get(visit.id, [])}
    jobs = _compose(company, visit, data)
    # A work added on the post is done by those who do the others.
    if visit.state == Visit.IN_PROGRESS:
        for job in jobs:
            if job.id not in known:
                _put_executors(job, executors)
    after = _summary(visit, jobs)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    visit.version += 1
    _save(visit)
    _audit(
        ctx,
        visit,
        "composition_changed",
        {k: v for k, v in before.items() if v != after[k]},
        {k: v for k, v in after.items() if v != before[k]},
    )
    return visit


def set_price(
    ctx: CommandContext, company: Company, visit: TyreVisit, job_id: UUID, price: Decimal | None
) -> TyreVisit:
    """A price put by hand for this visit; empty — the price of the table again. A done work is
    charged anew while the order is open."""
    if visit.state == Visit.CANCELLED:
        raise errors.business_rule("TYRE_VISIT_FINISHED", state=visit.state)
    orders.ensure_editable(visit.company_id, visit.order_id)
    job = (
        TyreJob.objects.select_for_update()
        .filter(visit=visit, pk=job_id)
        .exclude(state=Job.CANCELLED)
        .first()
    )
    if job is None:
        raise errors.not_found()
    before = _line_text(job)
    if price is None:
        vehicle_type = visit.vehicle_type
        if vehicle_type is None:
            raise errors.validation_error("vehicle_type_id", code="FIELD_REQUIRED")
        percent = sum((Decimal(s["percent"]) for s in visit.surcharges), Decimal(0))
        prices = catalog.Prices(company.id, visit.location_id)
        _priced(job, job.work, vehicle_type, percent, prices, catalog.currency_of(company))
    else:
        job.price = price
        job.manual_price = True
    after = _line_text(job)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    job.save()
    visit.version += 1
    _save(visit)
    _audit(ctx, visit, "price_changed", {"work": before}, {"work": after})
    _charge(ctx, job, "tyre_price_changed")
    return visit


# --- Charges -------------------------------------------------------------------------------------


def _charge(ctx: CommandContext, job: TyreJob, reason: str) -> None:
    client_id = orders.chargeable_client(job.order_id)
    if client_id is None:
        return
    if job.state == Job.DONE and job.price is None:
        return
    charges.set_charge(
        ctx,
        company_id=job.company_id,
        order_id=job.order_id,
        client_id=client_id,
        source_type=SOURCE,
        source_id=job.id,
        amount=job.price if job.state == Job.DONE and job.price is not None else Decimal(0),
        currency=job.currency_id,
        reason=reason,
        calculation={
            **job.snapshot,
            "radius": number_text(job.radius),
            "quantity": job.quantity,
            "price": number_text(job.price),
        },
    )


# --- A new visit: an appointment or a vehicle that has come (§ 25.8.3) ---------------------------


@dataclass(frozen=True)
class Plan:
    start: datetime
    end: datetime

    def validate(self) -> None:
        if self.end <= self.start:
            raise errors.validation_error("planned_end", code="PERIOD_INVALID")
        if self.end <= timezone.now():
            raise errors.validation_error("planned_start", code="TYRE_TIME_PASSED")


@dataclass(frozen=True)
class NewVisit:
    location_id: UUID
    composition: Composition
    note: str = ""
    plan: Plan | None = None  # empty — the vehicle is here
    post_id: UUID | None = None
    vehicle_card_id: UUID | None = None
    new_vehicle: fleet.NewVehicle | None = None
    client_id: UUID | None = None
    new_client: owner_cards.NewCard | None = None
    order_id: UUID | None = None
    internal: bool = False


def _post(visit: TyreVisit, post_id: UUID | None) -> TyrePost | None:
    if post_id is None:
        return None
    post = TyrePost.objects.filter(
        company_id=visit.company_id, location_id=visit.location_id, pk=post_id
    ).first()
    if post is None:
        raise errors.validation_error("post_id", code="POST_UNKNOWN")
    if post.state != State.ACTIVE:
        raise errors.business_rule("POST_ARCHIVED", field="post_id")
    return post


def _card(ctx: CommandContext, company: Company, data: NewVisit, client_id: UUID | None) -> UUID:
    if data.new_vehicle is None:
        if data.vehicle_card_id is None:
            raise errors.validation_error("vehicle_card_id", code="FIELD_REQUIRED")
        return data.vehicle_card_id
    # § 8.1.2: the client who brings it is named as its owner; the card lets it be changed.
    owner = owners.Owner(kind=VehicleOwnerClaim.Kind.NONE)
    if client_id is not None:
        owner = owners.Owner(kind=VehicleOwnerClaim.Kind.CLIENT, client_id=client_id)
    return fleet.create_vehicle(ctx, company, replace(data.new_vehicle, owner=owner)).id


def _order(ctx: CommandContext, company: Company, data: NewVisit, client_id: UUID | None) -> UUID:
    if data.order_id is not None:
        order = orders.lock_open_order(company.id, data.order_id, preliminary_ok=True)
        orders.require_client_of(order)  # § 6.7.1: a new operation of the client
        return order.id
    who = ctx.actor.employment_id
    if data.internal:
        return orders.create_internal_order(
            ctx, company_id=company.id, responsible_employment_id=who
        ).id
    if client_id is None:
        raise errors.business_rule("CLIENT_REQUIRED", field="client_id")
    return orders.create_order(
        ctx, company_id=company.id, client_id=client_id, responsible_employment_id=who
    ).id


def create(ctx: CommandContext, company: Company, data: NewVisit) -> TyreVisit:
    """The client, the vehicle, the order and the visit by one command, or nothing."""
    if data.plan is not None:
        data.plan.validate()
    catalog.require_location(company.id, data.location_id)
    client_id = data.client_id
    if data.new_client is not None:
        client_id = owner_cards.create(ctx, company, owner_cards.CLIENT, data.new_client).id
    card = fleet.lock_card(company.id, _card(ctx, company, data, client_id))
    fleet.require_open_for_new(card)
    if card.state != VehicleCard.State.ACTIVE:
        raise errors.business_rule("VEHICLE_ARCHIVED", field="vehicle_card_id")
    if card.storage_context_id is not None:
        raise errors.business_rule("VEHICLE_IN_WAREHOUSE", field="vehicle_card_id")
    now = timezone.now()
    if data.plan is None:
        _not_here_yet(card.id)
    visit = TyreVisit(
        company=company,
        order_id=_order(ctx, company, data, client_id),
        vehicle_card=card,
        location_id=data.location_id,
        note=data.note,
        planned_start=data.plan.start if data.plan else None,
        planned_end=data.plan.end if data.plan else None,
        arrived_at=None if data.plan else now,
        state=Visit.PLANNED if data.plan else Visit.WAITING,
        created_by_user_id=ctx.actor.user_id,
        created_at=now,
    )
    if data.plan is not None:
        visit.post = _post(visit, data.post_id)
    visit.number = next_number(company.id, "tyre_visit")
    jobs = _compose(company, visit, data.composition)
    _audit(
        ctx,
        visit,
        "created",
        None,
        {
            "number": visit.number,
            "order": str(visit.order_id),
            "vehicle": str(card.id),
            "location": str(visit.location_id),
            "state": visit.state,
            "planned_start": visit.planned_start,
            "planned_end": visit.planned_end,
            "post": str(visit.post_id) if visit.post_id else None,
            "note": visit.note,
            **_summary(visit, jobs),
        },
    )
    if data.plan is None and data.post_id is not None:
        start(ctx, visit, data.post_id)
    return visit


# --- The course of a visit -----------------------------------------------------------------------


def change_plan(
    ctx: CommandContext, visit: TyreVisit, plan: Plan, post_id: UUID | None, note: str | None
) -> TyreVisit:
    """The time of an appointment, until the vehicle comes."""
    if visit.state != Visit.PLANNED:
        raise errors.business_rule("TYRE_VISIT_CAME", state=visit.state)
    orders.ensure_editable(visit.company_id, visit.order_id)

    def shown() -> dict[str, Any]:
        return {
            "planned_start": visit.planned_start,
            "planned_end": visit.planned_end,
            "post": str(visit.post_id) if visit.post_id else None,
            "note": visit.note,
        }

    before = shown()
    if (plan.start, plan.end) != (visit.planned_start, visit.planned_end):
        plan.validate()
    visit.planned_start, visit.planned_end = plan.start, plan.end
    if post_id != visit.post_id:
        visit.post = _post(visit, post_id)
    if note is not None:
        visit.note = note
    after = shown()
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    visit.version += 1
    _save(visit)
    _audit(
        ctx,
        visit,
        "plan_changed",
        {k: v for k, v in before.items() if v != after[k]},
        {k: v for k, v in after.items() if v != before[k]},
    )
    return visit


def _arrived(visit: TyreVisit) -> None:
    _not_here_yet(visit.vehicle_card_id, exclude=visit.id)
    fleet.require_open_for_new(visit.vehicle_card)
    visit.arrived_at = timezone.now()


def arrive(ctx: CommandContext, visit: TyreVisit) -> TyreVisit:
    """The vehicle came by its appointment and waits for a post."""
    if visit.state != Visit.PLANNED:
        raise errors.business_rule("TYRE_VISIT_CAME", state=visit.state)
    orders.ensure_open(visit.company_id, visit.order_id)
    _arrived(visit)
    visit.state = Visit.WAITING
    visit.version += 1
    _save(visit)
    _audit(
        ctx,
        visit,
        "arrived",
        {"state": Visit.PLANNED},
        {"state": visit.state, "arrived_at": visit.arrived_at},
    )
    return visit


def _taken_by(post_id: UUID, exclude: UUID) -> TyreVisit | None:
    return (
        TyreVisit.objects.filter(post_id=post_id, state=Visit.IN_PROGRESS)
        .exclude(pk=exclude)
        .first()
    )


def start(ctx: CommandContext, visit: TyreVisit, post_id: UUID | None) -> TyreVisit:
    """The vehicle is called onto a post, or moved to another one while it is in work. Without a
    post — only where the location has none."""
    _require_open(visit)
    orders.ensure_open(visit.company_id, visit.order_id)
    before = {"state": visit.state, "post": str(visit.post_id) if visit.post_id else None}
    post = _post(visit, post_id)
    if (
        post is None
        and TyrePost.objects.filter(location_id=visit.location_id, state=State.ACTIVE).exists()
    ):
        raise errors.validation_error("post_id", code="FIELD_REQUIRED")
    if visit.state == Visit.IN_PROGRESS and visit.post_id == post_id:
        raise errors.business_rule("NOTHING_CHANGED")
    if post is not None:
        taken = _taken_by(post.id, visit.id)
        if taken is not None:
            raise errors.business_rule("POST_OCCUPIED", field="post_id", operation=taken.number)
    if visit.state == Visit.PLANNED:
        _arrived(visit)
    visit.state = Visit.IN_PROGRESS
    visit.started_at = visit.started_at or timezone.now()
    visit.post = post
    visit.version += 1
    _save(visit)
    _audit(
        ctx,
        visit,
        "started" if before["state"] != Visit.IN_PROGRESS else "moved",
        before,
        {"state": visit.state, "post": str(post.id) if post else None},
    )
    return visit


def to_queue(ctx: CommandContext, visit: TyreVisit) -> TyreVisit:
    """The vehicle gives up the post before the work is done: it was called by mistake, or waits
    for tyres to be brought."""
    if visit.state != Visit.IN_PROGRESS:
        raise errors.business_rule("TYRE_VISIT_NOT_STARTED", state=visit.state)
    orders.ensure_open(visit.company_id, visit.order_id)
    before = {"state": visit.state, "post": str(visit.post_id) if visit.post_id else None}
    visit.state = Visit.WAITING
    visit.post = None
    visit.version += 1
    _save(visit)
    _audit(ctx, visit, "returned_to_queue", before, {"state": visit.state, "post": None})
    return visit


# --- The executors (§ 25.8.8) --------------------------------------------------------------------


def _employees(company_id: UUID, ids: Iterable[UUID]) -> list[UUID]:
    wanted = list(dict.fromkeys(ids))
    known = set(
        Employment.objects.filter(
            company_id=company_id, pk__in=wanted, state=Employment.State.ACTIVE
        ).values_list("id", flat=True)
    )
    if known != set(wanted):
        raise errors.validation_error("executor_ids", code="EMPLOYEE_NOT_ACTIVE")
    return wanted


def _executors_of(visit: TyreVisit) -> list[UUID]:
    return list(
        dict.fromkeys(
            TyreJobExecutor.objects.filter(job__visit=visit)
            .exclude(job__state=Job.CANCELLED)
            .order_by("id")
            .values_list("employment_id", flat=True)
        )
    )


def _put_executors(job: TyreJob, ids: Iterable[UUID]) -> None:
    TyreJobExecutor.objects.filter(job=job).delete()
    TyreJobExecutor.objects.bulk_create(
        TyreJobExecutor(company_id=job.company_id, job=job, employment_id=i) for i in ids
    )


def _who(jobs: Iterable[TyreJob]) -> dict[str, list[str]]:
    result = {}
    for job in jobs:
        ids = TyreJobExecutor.objects.filter(job=job).order_by("id")
        result[_name(job)] = [str(i) for i in ids.values_list("employment_id", flat=True)]
    return result


def set_executors(
    ctx: CommandContext, visit: TyreVisit, job_id: UUID | None, executor_ids: Iterable[UUID]
) -> TyreVisit:
    """Who does one work, or all the works of the visit."""
    _require_open(visit)
    ids = _employees(visit.company_id, executor_ids)
    jobs = [j for j in jobs_of([visit.id]).get(visit.id, []) if job_id in (None, j.id)]
    if not jobs:
        if job_id is not None:
            raise errors.not_found()
        raise errors.business_rule("TYRE_WITHOUT_WORKS")
    before = _who(jobs)
    for job in jobs:
        _put_executors(job, ids)
    after = _who(jobs)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    visit.version += 1
    _save(visit)
    _audit(ctx, visit, "executors_changed", {"executors": before}, {"executors": after})
    return visit


# --- The end of a visit --------------------------------------------------------------------------


def finish(
    ctx: CommandContext, company: Company, visit: TyreVisit, executor_ids: Iterable[UUID]
) -> TyreVisit:
    """All the works are done; `executor_ids` — who did those that have nobody named."""
    if visit.state != Visit.IN_PROGRESS:
        raise errors.business_rule("TYRE_VISIT_NOT_STARTED", state=visit.state)
    orders.ensure_open(visit.company_id, visit.order_id)
    jobs = jobs_of([visit.id]).get(visit.id, [])
    if not jobs:
        raise errors.business_rule("TYRE_WITHOUT_WORKS")
    ids = _employees(visit.company_id, executor_ids)
    unnamed = [job for job in jobs if not job.executors.all()]
    if unnamed and not ids:
        raise errors.business_rule("TYRE_EXECUTOR_REQUIRED", field="executor_ids")
    for job in unnamed:
        _put_executors(job, ids)
    now = timezone.now()
    percent = sum((Decimal(s["percent"]) for s in visit.surcharges), Decimal(0))
    prices = catalog.Prices(company.id, visit.location_id)
    for job in jobs:
        if job.price is None and visit.vehicle_type is not None:
            # The price was put into the table while the vehicle was on the post.
            _priced(
                job, job.work, visit.vehicle_type, percent, prices, catalog.currency_of(company)
            )
        job.state = Job.DONE
        job.done_at = now
        job.save()
        _charge(ctx, job, "tyre_visit_done")
    visit.state = Visit.DONE
    visit.finished_at = now
    visit.version += 1
    _save(visit)
    _audit(
        ctx,
        visit,
        "done",
        {"state": Visit.IN_PROGRESS},
        {"state": visit.state, "executors": _who(jobs), "works": [_line_text(j) for j in jobs]},
    )
    return visit


def _cancel(ctx: CommandContext, visit: TyreVisit, reason: str) -> None:
    before = visit.state
    for job in TyreJob.objects.select_for_update().filter(visit=visit, state=Job.PLANNED):
        job.state = Job.CANCELLED
        job.save()
    visit.state = Visit.CANCELLED
    visit.end_reason = reason
    visit.finished_at = timezone.now()
    visit.version += 1
    _save(visit)
    _audit(ctx, visit, "cancelled", {"state": before}, {"state": visit.state}, reason)


def cancel(ctx: CommandContext, visit: TyreVisit, reason: str) -> TyreVisit:
    """Nothing is charged. An order left with nothing in it is cancelled too, as with a booking
    (customer's decision of 16.11.2026)."""
    reason = reason.strip()
    if not reason:
        raise errors.validation_error("reason", code="FIELD_REQUIRED")
    _require_open(visit)
    orders.ensure_editable(visit.company_id, visit.order_id)
    _cancel(ctx, visit, reason)
    orders.cancel_if_emptied(ctx, visit.company_id, visit.order_id, reason, {visit.id})
    return visit


def reopen(ctx: CommandContext, visit: TyreVisit, reason: str) -> TyreVisit:
    """«Done» was pressed by mistake or the works were others: the visit is in work again, without
    a post; its charges are taken back until it is done anew."""
    reason = reason.strip()
    if not reason:
        raise errors.validation_error("reason", code="FIELD_REQUIRED")
    if visit.state != Visit.DONE:
        raise errors.business_rule("TYRE_VISIT_NOT_DONE", state=visit.state)
    orders.ensure_open(visit.company_id, visit.order_id)
    _not_here_yet(visit.vehicle_card_id, exclude=visit.id)
    for job in TyreJob.objects.select_for_update().filter(visit=visit, state=Job.DONE):
        job.state = Job.PLANNED
        job.done_at = None
        job.save()
        _charge(ctx, job, "tyre_visit_reopened")
    visit.state = Visit.IN_PROGRESS
    visit.post = None
    visit.finished_at = None
    visit.version += 1
    _save(visit)
    _audit(ctx, visit, "reopened", {"state": Visit.DONE}, {"state": visit.state}, reason)
    return visit


def on_order_cancel(ctx: CommandContext, company_id: UUID, order_id: UUID, reason: str) -> None:
    """The cancelled order takes its visits not started; a started or a done one refuses."""
    for visit in TyreVisit.objects.select_for_update().filter(
        company_id=company_id, order_id=order_id
    ):
        if visit.state == Visit.CANCELLED:
            continue
        if visit.state in (Visit.IN_PROGRESS, Visit.DONE):
            raise errors.business_rule("ORDER_HAS_STARTED_OPERATIONS")
        _cancel(ctx, visit, reason)


def on_client_assigned(ctx: CommandContext, company_id: UUID, order_id: UUID) -> None:
    """The order got its client: what was estimated is charged (decision Р25)."""
    for job in TyreJob.objects.select_for_update().filter(
        company_id=company_id, order_id=order_id, state=Job.DONE
    ):
        _charge(ctx, job, "client_assigned")
