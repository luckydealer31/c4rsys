"""HTTP API of the visits of the tyre fitting (ТЗ § 25.8): the posts with the queue, the intake, the
appointments and the course of a visit. The rights: companies.permissions, `tyres.*`."""

from collections.abc import Callable, Iterable
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.http import HttpRequest, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies import locations, staff
from c4rsys.companies import services as companies
from c4rsys.companies.views import run_and_respond
from c4rsys.fleet import characteristics
from c4rsys.fleet import search as fleet_search
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard
from c4rsys.orders import services as orders
from c4rsys.orders.models import Order
from c4rsys.parties import owner_cards
from c4rsys.parties import services as clients
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.tyres import parsing, queue, visits
from c4rsys.tyres.access import actor_of, can, require, require_any, sees_prices
from c4rsys.tyres.catalog import number_text
from c4rsys.tyres.models import TyreJob, TyrePost, TyreVisit

State = TyreVisit.State
FOUND_VEHICLES = 10
LIST_LIMIT = 300
# The coming appointments are shown for a day ahead. PROPOSAL (agent).
BOARD_AHEAD = timedelta(hours=24)
# On the dashboard: so many of the done ones, the rest are counted. PROPOSAL (agent).
BOARD_DONE = 10
# What may be «today» in some location, whatever its zone.
DAY_MARGIN = timedelta(hours=26)


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


class _Shown:
    """The visits as they are shown to an employee; what many rows need is read once."""

    def __init__(self, actor: Actor, company_id: UUID, found: Iterable[TyreVisit]) -> None:
        self.actor = actor
        self.found = list(found)
        cards = {v.vehicle_card_id for v in self.found}
        self.vehicles = {
            c.id: c
            for c in VehicleCard.objects.filter(
                company_id=company_id, pk__in=cards
            ).prefetch_related("vehicle__plates")
        }
        self.orders = {
            o.id: o for o in Order.objects.filter(pk__in={v.order_id for v in self.found})
        }
        self.jobs = visits.jobs_of(v.id for v in self.found)
        people = {
            e.employment_id for jobs in self.jobs.values() for j in jobs for e in j.executors.all()
        }
        self.people = staff.employee_names(company_id, people) if people else {}
        self.clients: dict[UUID, dict[str, Any]] = {}
        # The client is named to whoever takes the clients in or sees their list.
        if can(actor, "client.list") or can(actor, "tyres.create"):
            ids = {o.client_id for o in self.orders.values() if o.client_id is not None}
            phones = clients.phones_of(company_id, ids)
            self.clients = {
                card.id: {
                    "id": str(card.id),
                    "name": clients.display_name(card),
                    "phone": phones.get(card.id, ""),
                }
                for card in clients.clients_of(company_id).filter(pk__in=ids)
            }
        self.prices: dict[UUID, bool] = {}
        self.names = dict(TyrePost.objects.filter(company_id=company_id).values_list("id", "name"))

    def _job(self, job: TyreJob, prices: bool) -> dict[str, Any]:
        return {
            "id": str(job.id),
            "work_id": str(job.work_id),
            "name": str(job),
            "kind": job.snapshot.get("kind"),
            "radius": number_text(job.radius),
            "quantity": job.quantity,
            "unit_price": job.snapshot.get("unit_price") if prices else None,
            "price": number_text(job.price) if prices else None,
            "manual_price": job.manual_price if prices else False,
            "currency": job.currency_id,
            "state": job.state,
            "executors": [
                {"id": str(e.employment_id), "name": self.people.get(e.employment_id, "")}
                for e in sorted(job.executors.all(), key=lambda e: e.pk)
            ],
        }

    def payload(self, visit: TyreVisit) -> dict[str, Any]:
        if visit.location_id not in self.prices:
            self.prices[visit.location_id] = sees_prices(self.actor, visit.location_id)
        prices = self.prices[visit.location_id]
        order = self.orders[visit.order_id]
        card = self.vehicles[visit.vehicle_card_id]
        plate = next((p.number for p in card.vehicle.plates.all() if p.valid_to is None), "")
        jobs = self.jobs.get(visit.id, [])
        totals: dict[str, Decimal] = {}
        for job in jobs:
            if job.price is not None:
                totals[job.currency_id] = totals.get(job.currency_id, Decimal(0)) + job.price
        return {
            "id": str(visit.id),
            "version": visit.version,
            "number": visit.number,
            "state": visit.state,
            "order_id": str(order.id),
            "order_number": order.number,
            "order_state": order.state,
            "is_internal": order.is_internal,
            "client": self.clients.get(order.client_id) if order.client_id else None,
            "vehicle_card_id": str(card.id),
            "vehicle_name": card.name,
            "plate": plate,
            "location_id": str(visit.location_id),
            "vehicle_type_id": str(visit.vehicle_type_id) if visit.vehicle_type_id else None,
            "vehicle_type_name": visit.vehicle_type.name if visit.vehicle_type else None,
            "radius": number_text(visit.radius),
            "rear_radius": number_text(visit.rear_radius),
            "surcharges": visit.surcharges,
            "note": visit.note,
            "post_id": str(visit.post_id) if visit.post_id else None,
            "post_name": self.names.get(visit.post_id) if visit.post_id else None,
            "planned_start": _iso(visit.planned_start),
            "planned_end": _iso(visit.planned_end),
            "arrived_at": _iso(visit.arrived_at),
            "started_at": _iso(visit.started_at),
            "finished_at": _iso(visit.finished_at),
            "end_reason": visit.end_reason,
            "created_at": _iso(visit.created_at),
            "jobs": [self._job(job, prices) for job in jobs],
            "totals": {k: number_text(v) for k, v in sorted(totals.items())} if prices else {},
            "price_missing": prices and any(job.price is None for job in jobs),
        }

    def all(self) -> list[dict[str, Any]]:
        return [self.payload(visit) for visit in self.found]


def _one(actor: Actor, visit: TyreVisit) -> dict[str, Any]:
    fresh = TyreVisit.objects.select_related("vehicle_type").get(pk=visit.pk)
    return _Shown(actor, visit.company_id, [fresh]).payload(fresh)


def _visible(actor: Actor) -> Callable[[TyreVisit], bool]:
    allowed: dict[UUID, bool] = {}

    def check(visit: TyreVisit) -> bool:
        if visit.location_id not in allowed:
            allowed[visit.location_id] = can(actor, "tyres.view", visit.location_id)
        return allowed[visit.location_id]

    return check


# --- Reading -------------------------------------------------------------------------------------


@require_GET
def board(request: HttpRequest, cmp: str) -> JsonResponse:
    """A location now: the posts with what stands on them, the queue with whom to call next, the
    appointments of the coming day (§ 25.8.5)."""
    context, actor = actor_of(request, cmp)
    company_id = context.company.id
    location_id = parsing.required_uuid({"l": request.GET.get("location_id")}, "l")
    require(actor, "tyres.view", location_id)
    now = timezone.now()
    here = visits.visits_of(company_id).filter(location_id=location_id)
    open_visits = list(
        here.select_related("vehicle_type").exclude(state__in=visits.FINAL).order_by("number")
    )
    shown = _Shown(actor, company_id, open_visits)
    working = [v for v in open_visits if v.state == State.IN_PROGRESS]
    planned = sorted(
        (
            v
            for v in open_visits
            if v.state == State.PLANNED
            and v.planned_start is not None
            and v.planned_start < now + BOARD_AHEAD
        ),
        key=lambda v: (v.planned_start or now, v.number),
    )
    posts = TyrePost.objects.filter(
        company_id=company_id, location_id=location_id, state="active"
    ).order_by("created_at")
    by_post = {v.post_id: v for v in working if v.post_id is not None}
    waiting = queue.ordered((v for v in open_visits if v.state == State.WAITING), now)

    def kept(post_id: UUID) -> dict[str, Any] | None:
        """The nearest appointment the post is kept for."""
        for visit in planned:
            if visit.post_id == post_id:
                return {
                    "id": str(visit.id),
                    "number": visit.number,
                    "planned_start": _iso(visit.planned_start),
                }
        return None

    return JsonResponse(
        {
            "now": _iso(now),
            "posts": [
                {
                    "id": str(post.id),
                    "name": post.name,
                    "visit": shown.payload(by_post[post.id]) if post.id in by_post else None,
                    "next_appointment": kept(post.id),
                }
                for post in posts
            ],
            # In work without a post: the location has none, or the visit was opened again.
            "working": [shown.payload(v) for v in working if v.post_id is None],
            "queue": [
                {**shown.payload(v), "by_appointment": queue.by_appointment(v, now)}
                for v in waiting
            ],
            "planned": [
                {**shown.payload(v), "late": bool(v.planned_start and v.planned_start < now)}
                for v in planned
            ],
        }
    )


@require_GET
def everywhere(request: HttpRequest, cmp: str) -> JsonResponse:
    """The tyre fitting of today in all the locations of the employee: the board of the dashboard
    (customer's decision of 26.12.2026, ТЗ § 21.8.2). It only shows; the vehicles are called and
    finished in the section, a location at a time."""
    context, actor = actor_of(request, cmp)
    require(actor, "tyres.view")
    company = context.company
    now = timezone.now()
    zones = {
        x.id: ZoneInfo(x.timezone or company.timezone or "UTC")
        for x in locations.locations_of(company.id)
    }

    def today(moment: datetime | None, visit: TyreVisit) -> int:
        """-1 — an earlier day of the location, 0 — today, 1 — a later one."""
        if moment is None:
            return 1
        zone = zones[visit.location_id]
        day, current = moment.astimezone(zone).date(), now.astimezone(zone).date()
        return (day > current) - (day < current)

    visible = _visible(actor)
    found = [
        v
        for v in visits.visits_of(company.id)
        .select_related("vehicle_type")
        .filter(~Q(state__in=visits.FINAL) | Q(state=State.DONE, finished_at__gt=now - DAY_MARGIN))
        if visible(v)
    ]
    planned = sorted(
        (v for v in found if v.state == State.PLANNED and today(v.planned_start, v) <= 0),
        key=lambda v: (v.planned_start or now, v.number),
    )
    waiting = queue.ordered((v for v in found if v.state == State.WAITING), now)
    working = sorted(
        (v for v in found if v.state == State.IN_PROGRESS),
        key=lambda v: (v.started_at or now, v.number),
    )
    done = sorted(
        (v for v in found if v.state == State.DONE and today(v.finished_at, v) == 0),
        key=lambda v: (v.finished_at or now, v.number),
        reverse=True,
    )
    last = done[:BOARD_DONE]
    shown = _Shown(actor, company.id, [*planned, *waiting, *working, *last])
    unpaid = _unpaid(actor, company.id, last)
    first: dict[UUID, UUID] = {}
    for visit in waiting:
        first.setdefault(visit.location_id, visit.id)
    return JsonResponse(
        {
            "now": _iso(now),
            "planned": [
                {**shown.payload(v), "late": bool(v.planned_start and v.planned_start < now)}
                for v in planned
            ],
            # Each location calls its own next one.
            "queue": [{**shown.payload(v), "next": first[v.location_id] == v.id} for v in waiting],
            "working": [shown.payload(v) for v in working],
            "done": [{**shown.payload(v), "unpaid": v.order_id in unpaid} for v in last],
            "done_count": len(done),
        }
    )


def _unpaid(actor: Actor, company_id: UUID, found: list[TyreVisit]) -> set[UUID]:
    """The orders with something left to pay, for whoever may see the orders."""
    seen = {v.order_id for v in found if can(actor, "order.view", v.location_id)}
    return {
        order_id
        for order_id, amounts in orders.amounts_of_orders(company_id, list(seen)).items()
        if any(money.balance > 0 for money in amounts.values())
    }


SHOWN = {
    "current": (State.WAITING, State.IN_PROGRESS),
    "planned": (State.PLANNED,),
    "finished": visits.FINAL,
}


@require_http_methods(["GET", "POST"])
def visit_list(request: HttpRequest, cmp: str) -> JsonResponse:
    if request.method == "POST":
        return _create(request, cmp)
    context, actor = actor_of(request, cmp)
    asked = {k: request.GET.get(k) for k in ("location_id", "vehicle_card_id", "order_id")}
    query = visits.visits_of(context.company.id).select_related("vehicle_type")
    for key in asked:
        value = parsing.uuid(asked, key)
        if value is not None:
            query = query.filter(**{key: value})
    show = request.GET.get("show")
    if show in SHOWN:
        query = query.filter(state__in=SHOWN[show])
    query = query.order_by("planned_start" if show == "planned" else "-number")
    visible = _visible(actor)
    found = [v for v in query[:LIST_LIMIT] if visible(v)]
    return JsonResponse({"visits": _Shown(actor, context.company.id, found).all()})


def _visit_for(context: companies.CompanyContext, actor: Actor, visit_id: UUID) -> TyreVisit:
    visit = visits.get_visit(context.company.id, visit_id)
    if not can(actor, "tyres.view", visit.location_id):
        raise errors.not_found()
    return visit


@require_GET
def visit_detail(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    return JsonResponse({"visit": _one(actor, _visit_for(context, actor, visit_id))})


@require_GET
def executors(request: HttpRequest, cmp: str) -> JsonResponse:
    """The employees who may be named as the executors of a work."""
    context, actor = actor_of(request, cmp)
    require_any(actor, "tyres.work", "tyres.create")
    names = staff.employee_names(context.company.id)
    return JsonResponse(
        {
            "me": str(actor.employment_id) if actor.employment_id else None,
            "employees": sorted(
                ({"id": str(k), "name": v} for k, v in names.items()), key=lambda e: e["name"]
            ),
        }
    )


# --- The intake by the plate and the appointments ------------------------------------------------


@require_POST
def intake_search(request: HttpRequest, cmp: str) -> JsonResponse:
    """The vehicles for the text typed, with the client, the open visits and the size of the last
    one. A read: POST keeps the plate out of the address."""
    context, actor = actor_of(request, cmp)
    require(actor, "tyres.create")
    company_id = context.company.id
    text = get_str(parse_json(request), "text", max_length=100, required=False)
    found = fleet_search.at_intake(actor, company_id, text, FOUND_VEHICLES)
    visible = _visible(actor)
    earlier: dict[UUID, list[TyreVisit]] = {}
    for visit in (
        visits.visits_of(company_id)
        .filter(vehicle_card_id__in=[card.id for card, _ in found])
        .exclude(state=State.CANCELLED)
        .select_related("order", "vehicle_type")
        .order_by("-number")
    ):
        if visible(visit):
            earlier.setdefault(visit.vehicle_card_id, []).append(visit)
    offered: dict[UUID, UUID] = {}
    if can(actor, "client.list"):
        for card, _ in found:
            client_id = _client_of(card, earlier.get(card.id, []))
            if client_id is not None:
                offered[card.id] = client_id
    phones = clients.phones_of(company_id, set(offered.values()))
    open_orders = _open_orders(actor, company_id, set(offered.values()))
    lasts = {
        i: next((v for v in all_ if v.state == State.DONE), None) for i, all_ in earlier.items()
    }
    works = visits.jobs_of(v.id for v in lasts.values() if v is not None)

    def client(card_id: UUID) -> dict[str, Any] | None:
        client_id = offered.get(card_id)
        if client_id is None:
            return None
        return {
            "id": str(client_id),
            "name": clients.display_name(clients.get_client(company_id, client_id)),
            "phone": phones.get(client_id, ""),
            "open_orders": open_orders.get(client_id, []),
        }

    def last(card_id: UUID) -> dict[str, Any] | None:
        visit = lasts.get(card_id)
        if visit is None:
            return None
        return {
            "id": str(visit.id),
            "number": visit.number,
            "at": _iso(visit.finished_at),
            "vehicle_type_id": str(visit.vehicle_type_id) if visit.vehicle_type_id else None,
            "radius": number_text(visit.radius),
            "rear_radius": number_text(visit.rear_radius),
            "surcharge_ids": [s["id"] for s in visit.surcharges],
            "works": [str(job) for job in works.get(visit.id, [])],
        }

    def payload(card: VehicleCard, whole: bool) -> dict[str, Any]:
        plate = card.vehicle.plates.filter(valid_to__isnull=True).first()
        return {
            "id": str(card.id),
            "name": card.name,
            "plate": plate.number if plate else "",
            "relation": card.relation,
            "state": card.state,
            "in_warehouse": card.storage_context_id is not None,
            "exact": whole,
            "client": client(card.id),
            "current": [
                {
                    "id": str(v.id),
                    "version": v.version,
                    "number": v.number,
                    "state": v.state,
                    "location_id": str(v.location_id),
                    "planned_start": _iso(v.planned_start),
                }
                for v in earlier.get(card.id, [])
                if v.state not in visits.FINAL
            ],
            "last": last(card.id),
        }

    return JsonResponse({"vehicles": [payload(card, whole) for card, whole in found]})


def _client_of(card: VehicleCard, earlier: list[TyreVisit]) -> UUID | None:
    """The client of the last visit, or the one named as the owner in the card, as at the intake
    into the service; the employee sees the name and may choose another."""
    for visit in earlier:
        if visit.order.client_id is not None:
            return clients.main_card_id(card.company_id, visit.order.client_id)
    claim = card.owner_claims.order_by("-created_at").first()
    if claim is None or claim.client_id is None:
        return None
    return clients.main_card_id(card.company_id, claim.client_id)


def _open_orders(
    actor: Actor, company_id: UUID, client_ids: set[UUID]
) -> dict[UUID, list[dict[str, Any]]]:
    """The orders the works may be put into, together with those of the other applications."""
    result: dict[UUID, list[dict[str, Any]]] = {}
    for order in orders.orders_of(company_id).filter(
        client_id__in=client_ids, state=Order.State.OPEN
    ):
        if order.client_id is not None and orders.has_right(actor, order, "order.edit"):
            result.setdefault(order.client_id, []).append(
                {"id": str(order.id), "number": order.number}
            )
    return result


def _new_vehicle(data: dict[str, Any]) -> fleet.NewVehicle:
    raw = data["vehicle"]
    if not isinstance(raw, dict):
        raise errors.validation_error("vehicle")
    unit = get_str(raw, "odometer_unit", max_length=2, required=False) or "km"
    if unit not in VehicleCard.OdometerUnit.values:
        raise errors.validation_error("odometer_unit")
    return fleet.NewVehicle(
        name=get_str(raw, "name", max_length=200, required=False),
        location_id=None,
        odometer_unit=unit,
        details=characteristics.parse(raw, timezone.localdate().year),
        relation=VehicleCard.Relation.CLIENT,
    )


def _create(request: HttpRequest, cmp: str) -> JsonResponse:
    """An appointment with `planned_start` and `planned_end`, or a vehicle that is here now — into
    the queue or, with `post_id`, onto the post at once."""
    context, actor = actor_of(request, cmp)
    company_id = context.company.id
    data = parse_json(request)
    location_id = parsing.required_uuid(data, "location_id")
    require(actor, "tyres.create", location_id)
    plan = parsing.plan(data)
    post_id = parsing.uuid(data, "post_id")
    if plan is None and post_id is not None:
        require(actor, "tyres.work", location_id)
    vehicle_card_id = parsing.uuid(data, "vehicle_card_id")
    new_vehicle = None
    if vehicle_card_id is not None:
        fleet.get_card(company_id, vehicle_card_id)
    else:
        if not data.get("vehicle"):
            raise errors.validation_error("vehicle_card_id", code="FIELD_REQUIRED")
        if not can(actor, "vehicle.create"):
            require(actor, "tyres.client_vehicle", location_id)
        new_vehicle = _new_vehicle(data)
    order_id = parsing.uuid(data, "order_id")
    internal = order_id is None and data.get("internal") is True
    client_id, new_client = None, None
    if order_id is not None:
        order = orders.get_order(company_id, order_id)
        if not orders.has_right(actor, order, "order.edit"):
            raise errors.permission_denied("order.edit")
        client_id = order.client_id
    elif not internal:
        client_id = parsing.uuid(data, "client_id")
        if client_id is not None:
            clients.get_client(company_id, client_id)
        elif data.get("client"):
            require(actor, "client.create")
            new_client = owner_cards.parse_new(data["client"])
    new = visits.NewVisit(
        location_id=location_id,
        composition=parsing.composition(data),
        note=parsing.text(data, "note"),
        plan=plan,
        post_id=post_id,
        vehicle_card_id=vehicle_card_id,
        new_vehicle=new_vehicle,
        client_id=client_id,
        new_client=new_client,
        order_id=order_id,
        internal=internal,
    )

    def handler(ctx: CommandContext) -> CommandResult:
        visit = visits.create(ctx, context.company, new)
        return CommandResult(201, {"visit": _one(actor, visit)})

    return run_and_respond(request, "tyre_visit.create", actor, dict(data), handler)


# --- The course of a visit -----------------------------------------------------------------------

Step = Callable[[CommandContext, TyreVisit], TyreVisit]


def _run(
    request: HttpRequest,
    cmp: str,
    visit_id: UUID,
    name: str,
    rights: tuple[str, ...],
    read: Callable[[companies.CompanyContext, Actor, TyreVisit, dict[str, Any]], Step],
) -> JsonResponse:
    """One command over a visit: `read` checks the body and gives what is done with the visit
    locked in the version the employee saw."""
    context, actor = actor_of(request, cmp)
    visit = _visit_for(context, actor, visit_id)
    require_any(actor, *rights, location_id=visit.location_id)
    data = parse_json(request)
    version = get_int(data, "expected_version")
    step = read(context, actor, visit, data)

    def handler(ctx: CommandContext) -> CommandResult:
        found = step(ctx, visits.locked(context.company.id, visit_id, version))
        return CommandResult(200, {"visit": _one(actor, found)})

    payload = {"visit_id": str(visit_id), **data}
    return run_and_respond(request, f"tyre_visit.{name}", actor, payload, handler)


@require_POST
def visit_plan(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        plan = parsing.plan(data)
        if plan is None:
            raise errors.validation_error("planned_start", code="FIELD_REQUIRED")
        post_id = parsing.uuid(data, "post_id")
        note = parsing.text(data, "note") if "note" in data else None
        return lambda ctx, found: visits.change_plan(ctx, found, plan, post_id, note)

    return _run(request, cmp, visit_id, "plan", ("tyres.create",), read)


@require_POST
def visit_composition(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        new = parsing.composition(data)
        return lambda ctx, found: visits.change_composition(ctx, context.company, found, new)

    rights = ("tyres.create", "tyres.work")
    return _run(request, cmp, visit_id, "composition", rights, read)


@require_POST
def visit_arrive(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        return visits.arrive

    return _run(request, cmp, visit_id, "arrive", ("tyres.create", "tyres.work"), read)


@require_POST
def visit_start(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    """Calls the vehicle onto a post, or moves it to another one."""

    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        post_id = parsing.uuid(data, "post_id")
        return lambda ctx, found: visits.start(ctx, found, post_id)

    return _run(request, cmp, visit_id, "start", ("tyres.work",), read)


@require_POST
def visit_queue(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        return visits.to_queue

    return _run(request, cmp, visit_id, "queue", ("tyres.work",), read)


@require_POST
def visit_executors(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    """`{job_id | null, executor_ids}`: of one work, or of all of them."""

    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        job_id = parsing.uuid(data, "job_id")
        ids = parsing.uuids(data, "executor_ids")
        return lambda ctx, found: visits.set_executors(ctx, found, job_id, ids)

    return _run(request, cmp, visit_id, "executors", ("tyres.work",), read)


@require_POST
def visit_price(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        job_id = parsing.required_uuid(data, "job_id")
        price = parsing.amount(data.get("price"), "price")
        return lambda ctx, found: visits.set_price(ctx, context.company, found, job_id, price)

    return _run(request, cmp, visit_id, "price", ("tyres.price",), read)


@require_POST
def visit_finish(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        ids = parsing.uuids(data, "executor_ids")
        return lambda ctx, found: visits.finish(ctx, context.company, found, ids)

    return _run(request, cmp, visit_id, "finish", ("tyres.work",), read)


@require_POST
def visit_cancel(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        reason = parsing.text(data, "reason")
        return lambda ctx, found: visits.cancel(ctx, found, reason)

    return _run(request, cmp, visit_id, "cancel", ("tyres.create",), read)


@require_POST
def visit_reopen(request: HttpRequest, cmp: str, visit_id: UUID) -> JsonResponse:
    def read(context: Any, actor: Actor, visit: TyreVisit, data: dict[str, Any]) -> Step:
        reason = parsing.text(data, "reason")
        return lambda ctx, found: visits.reopen(ctx, found, reason)

    return _run(request, cmp, visit_id, "reopen", ("tyres.reopen",), read)
