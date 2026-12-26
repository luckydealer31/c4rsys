"""The board of the dashboard «Rental»: what is to be done today (customer's decision of
26.12.2026, ТЗ § 21.8.3): what to issue, what returns, what is late, what stands free.

The bookings and the rentals — by the right to view them in the location of the issue, as in
their lists; the free vehicles — by the right to view the vehicles. «Today» is the day of the
location the vehicle is issued or returned in.

PROPOSAL (agent): a booking whose time has passed without the issue stays in «Issue today» with a
mark until it is issued or cancelled; a vehicle to be issued today is not shown among the free
ones; a vehicle stands idle since its last return or the end of its service, a new one — since
its card was made.
"""

from collections.abc import Callable, Iterable
from datetime import datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Max
from django.utils import timezone

from c4rsys.companies import access, locations
from c4rsys.companies.models import Company
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform.commands import Actor
from c4rsys.reports.overview import unavailable_cards

# A column shows so many cards; the rest are counted and open in the section. The free ones are
# many in a quiet season, so fewer of them. PROPOSAL (agent).
SHOWN = 30
FREE_SHOWN = 10
# No zone of the world is further from another one: what may be «today» somewhere.
MARGIN = timedelta(hours=26)


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


class _Zones:
    def __init__(self, company: Company) -> None:
        self.own = company.timezone or "UTC"
        self.places = {x.id: x for x in locations.locations_of(company.id)}

    def of(self, location_id: UUID | None) -> str:
        place = self.places.get(location_id) if location_id else None
        return (place.timezone if place else "") or self.own

    def name(self, location_id: UUID | None) -> str:
        place = self.places.get(location_id) if location_id else None
        return place.name if place else ""

    def day_end(self, location_id: UUID | None, now: datetime) -> datetime:
        zone = ZoneInfo(self.of(location_id))
        tomorrow = now.astimezone(zone).date() + timedelta(days=1)
        return datetime.combine(tomorrow, time.min, tzinfo=zone)


def _seen(actor: Actor, permission: str) -> Callable[[UUID | None], bool]:
    resolver = access.RightsResolver()
    known: dict[UUID | None, bool] = {}

    def check(location_id: UUID | None) -> bool:
        if location_id not in known:
            known[location_id] = resolver.has_permission(actor, permission, location_id=location_id)
        return known[location_id]

    return check


def _column(rows: list[dict[str, Any]], shown: int = SHOWN) -> dict[str, Any]:
    return {"count": len(rows), "items": rows[:shown]}


def board(actor: Actor, company: Company) -> dict[str, Any]:
    from c4rsys.fleet import services as fleet
    from c4rsys.parties import services as clients
    from c4rsys.rentals.models import Rental
    from c4rsys.service.models import ServiceOperation

    now = timezone.now()
    zones = _Zones(company)
    may_rental = _seen(actor, "rental.view")
    may_vehicle = _seen(actor, "vehicle.view")
    every = Rental.objects.filter(company=company)
    booked = [
        r
        for r in every.filter(state=Rental.State.BOOKED, planned_start__lt=now + MARGIN).order_by(
            "planned_start", "number"
        )
        if may_rental(r.issue_location_id)
        and r.planned_start
        and r.planned_start < zones.day_end(r.issue_location_id, now)
    ]
    active = [
        r
        for r in every.filter(state=Rental.State.ACTIVE, planned_end__lt=now + MARGIN).order_by(
            "planned_end", "number"
        )
        if may_rental(r.issue_location_id)
    ]
    late = [r for r in active if r.planned_end and r.planned_end < now]
    due = [
        r
        for r in active
        if r.planned_end and now <= r.planned_end < zones.day_end(_back_to(r), now)
    ]

    # Where the vehicles are now: with a client, in the service, not to be issued.
    cards = {c.id: c for c in fleet.cards_of(company.id).prefetch_related("vehicle__plates")}
    rented = set(every.filter(state=Rental.State.ACTIVE).values_list("vehicle_card_id", flat=True))
    serviced = set(
        ServiceOperation.objects.filter(
            company=company, state__in=("accepted", "in_progress")
        ).values_list("vehicle_card_id", flat=True)
    )
    unavailable = unavailable_cards(set(cards), now)

    def held(card_id: UUID) -> str | None:
        if card_id in rented:
            return "rented"
        if card_id in serviced:
            return "service"
        return "limited" if card_id in unavailable else None

    nearest: dict[UUID, datetime] = {}
    for card_id, start, place in (
        every.filter(state=Rental.State.BOOKED, planned_start__isnull=False)
        .order_by("planned_start")
        .values_list("vehicle_card_id", "planned_start", "issue_location_id")
    ):
        if start is not None and may_rental(place):
            nearest.setdefault(card_id, start)

    names: dict[UUID, str] = {}
    if access.RightsResolver().has_permission(actor, "client.list"):
        ids = {r.client_id for r in (*booked, *active) if r.client_id is not None}
        names = {
            card.id: clients.display_name(card)
            for card in clients.clients_of(company.id).filter(pk__in=ids)
        }

    def vehicle(card: VehicleCard) -> dict[str, Any]:
        return {
            "vehicle_card_id": str(card.id),
            "vehicle_name": card.name,
            "plate": next((p.number for p in card.vehicle.plates.all() if not p.valid_to), ""),
        }

    def row(r: Rental, place: UUID | None, at: datetime | None) -> dict[str, Any]:
        waiting = r.state == Rental.State.BOOKED
        return {
            "id": str(r.id),
            "number": r.number or r.booking_number,
            # A rental made ahead of its issue is called a rental (decision of 15.11.2026).
            "booking": waiting and not r.direct,
            **vehicle(cards.get(r.vehicle_card_id) or r.vehicle_card),
            "client": names.get(r.client_id) if r.client_id else r.booking_contact or None,
            "location": zones.name(place),
            "zone": zones.of(place),
            "at": _iso(at),
            "start": _iso(r.planned_start if waiting else r.actual_start),
            "end": _iso(r.planned_end),
            # Out of the location: the vehicle is to be taken to the client (§ 14.2.1).
            "delivery": waiting and r.issue_place_kind == Rental.PlaceKind.OTHER,
            "late": at is not None and at < now,
            "vehicle_state": held(r.vehicle_card_id) if waiting else None,
            "next_booking": None if waiting else _iso(nearest.get(r.vehicle_card_id)),
        }

    return {
        "now": _iso(now),
        "issue": _column([row(r, r.issue_location_id, r.planned_start) for r in booked]),
        "back": _column([row(r, _back_to(r), r.planned_end) for r in due]),
        "late": _column([row(r, _back_to(r), r.planned_end) for r in late]),
        "free": _free(
            company,
            (c for c in cards.values() if may_vehicle(c.accounting_location_id)),
            rented | serviced | unavailable | {r.vehicle_card_id for r in booked},
            lambda card, since: {
                **vehicle(card),
                "location": zones.name(card.accounting_location_id),
                "zone": zones.of(card.accounting_location_id),
                "since": _iso(since),
                "next_booking": _iso(nearest.get(card.id)),
            },
        )
        if access.RightsResolver().has_permission(actor, "vehicle.view")
        else None,
    }


def _back_to(rental: Any) -> UUID | None:
    found: UUID | None = rental.planned_return_location_id or rental.issue_location_id
    return found


def _free(
    company: Company,
    cards: Iterable[VehicleCard],
    busy: set[UUID],
    show: Callable[[VehicleCard, datetime], dict[str, Any]],
) -> dict[str, Any]:
    """The vehicles that may be given into a rental now, the longest idle first."""
    from c4rsys.fleet import services as fleet
    from c4rsys.rentals.models import Rental
    from c4rsys.service.models import ServiceOperation

    left = [c for c in cards if c.id not in busy]
    enabled = locations.enabled_context_types_of(
        company.id, {c.accounting_location_id for c in left if c.accounting_location_id}
    )
    free = [
        c
        for c in left
        if fleet.rental_readiness(
            c, enabled.get(c.accounting_location_id, set()) if c.accounting_location_id else None
        )["ready"]
    ]
    ids = [c.id for c in free]
    since = {c.id: c.created_at for c in free}
    for model, moment in ((Rental, "actual_end"), (ServiceOperation, "finished_at")):
        for card_id, last in (
            model.objects.filter(vehicle_card_id__in=ids, **{f"{moment}__isnull": False})
            .values_list("vehicle_card_id")
            .annotate(last=Max(moment))
        ):
            since[card_id] = max(since[card_id], last)
    free.sort(key=lambda c: (since[c.id], c.name))
    return {
        "count": len(free),
        "items": [show(card, since[card.id]) for card in free[:FREE_SHOWN]],
    }
