"""Vehicles in the single search and in the list of vehicles: by the c4rsys vehicle ID, a part of
the name, the VIN and the current registration plate (ТЗ § 2.8.3). A vehicle is found only where
the employee may view it (rights in its accounting location, § 2.8.2)."""

from uuid import UUID

from django.db.models import Case, Q, QuerySet, Value, When

from c4rsys.companies import access
from c4rsys.fleet import characteristics, services
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform.commands import Actor
from c4rsys.platform.search import Hit, Query, exact_text, parse


def _exact(query: Query) -> Q:
    text = query.text.strip()
    plate = characteristics.normalize_plate(text)
    condition = (
        Q(vehicle__public_id__iexact=text)
        | Q(vehicle__vin__iexact=text)
        | Q(vehicle__plates__number_normalized=plate, vehicle__plates__valid_to__isnull=True)
    )
    if query.uuid is not None:
        condition |= Q(pk=query.uuid)
    return condition


def matching(found: QuerySet[VehicleCard], query: Query) -> QuerySet[VehicleCard]:
    return found.filter(_exact(query) | Q(name__icontains=query.text)).distinct()


# Fewer characters would name half of the vehicles.
PLATE_PART_MIN = 3


def at_intake(
    actor: Actor, company_id: UUID, text: str, limit: int
) -> list[tuple[VehicleCard, bool]]:
    """The vehicles for an intake to the service (customer's decision of 25.12.2026): whole
    matches first (§ 2.8.3), then those whose current plate or name has the text in it. A part of
    a plate is searched so that its digits alone are enough — PROPOSAL (agent). The cards in use
    stand before the archived ones."""
    query = parse(text)
    if not query.text:
        return []
    exact = Q(pk__in=services.cards_of(company_id).filter(_exact(query)).values("pk"))
    partial = Q(name__icontains=query.text)
    plate = characteristics.normalize_plate(query.text)
    if len(plate) >= PLATE_PART_MIN:
        partial |= Q(
            vehicle__plates__number_normalized__contains=plate,
            vehicle__plates__valid_to__isnull=True,
        )
    found = (
        services.cards_of(company_id)
        .filter(exact | partial)
        .distinct()
        .annotate(whole=Case(When(exact, then=Value(0)), default=Value(1)))
        .order_by("whole", "state", "name", "id")
    )
    resolver = access.RightsResolver()
    allowed: dict[UUID | None, bool] = {}
    cards: list[tuple[VehicleCard, bool]] = []
    for card in found[: limit * 5]:
        where = card.accounting_location_id
        if where not in allowed:
            allowed[where] = resolver.has_permission(actor, "vehicle.view", location_id=where)
        if allowed[where]:
            cards.append((card, bool(card.whole == 0)))
    return cards[:limit]


def provider(actor: Actor, company_id: UUID, query: Query, limit: int) -> list[Hit]:
    resolver = access.RightsResolver()
    found = matching(services.cards_of(company_id), query)
    exact_ids = set(found.filter(_exact(query)).values_list("id", flat=True))
    hits = []
    for card in found[: limit * 3]:
        if not resolver.has_permission(
            actor, "vehicle.view", location_id=card.accounting_location_id
        ):
            continue
        plate = card.vehicle.plates.filter(valid_to__isnull=True).first()
        detail = " · ".join(
            x
            for x in (card.vehicle.public_id, plate.number if plate else "", card.vehicle.vin)
            if x
        )
        exact = card.id in exact_ids or exact_text(card.name, query)
        hits.append(Hit("vehicle", str(card.id), card.name, detail, exact=exact))
    return hits[: limit * 2]
