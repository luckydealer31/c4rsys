"""A vehicle that lies on a warehouse, as a unit of the stock (ТЗ § 8.1.5; customer's decisions
of 08.12.2026).

The card of the vehicle is of the garage: where it lies is changed by the commands of the garage.
What the warehouse keeps about it — its storage place, as its selling price — is kept here, in
the tables of the warehouse.
"""

from typing import Any
from uuid import UUID

from c4rsys.companies.models import Company
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.warehouse import places
from c4rsys.warehouse.models import VehicleStoragePlace


def stored(company_id: UUID, card_id: UUID) -> VehicleCard:
    """The vehicle, if it lies on a warehouse."""
    card = fleet.stored_card(company_id, card_id)
    if card is None:
        raise errors.business_rule("VEHICLE_NOT_IN_WAREHOUSE")
    return card


def _forget(ctx: CommandContext, company_id: UUID, card_id: UUID) -> None:
    current = (
        VehicleStoragePlace.objects.select_related("place")
        .filter(company_id=company_id, vehicle_id=card_id)
        .first()
    )
    if current is None:
        return
    before = current.place.name
    current.delete()
    ctx.audit(
        "warehouse.vehicle_place_set",
        object_type="vehicle_card",
        object_id=card_id,
        before={"place": before},
        after={"place": None},
    )


def forget_place(ctx: CommandContext, company_id: UUID, card_id: UUID) -> None:
    """A place is of its warehouse: it goes when the vehicle leaves the warehouse."""
    _forget(ctx, company_id, card_id)


def set_place(ctx: CommandContext, company: Company, card_id: UUID, names: Any) -> str | None:
    """Lays the vehicle in a place of its warehouse, or in none (an empty list)."""
    card = stored(company.id, card_id)
    if card.storage_context_id is None:
        raise errors.business_rule("VEHICLE_NOT_IN_WAREHOUSE")
    place = places.resolve(ctx, company.id, card.storage_context_id, names)
    if place is None:
        _forget(ctx, company.id, card.id)
        return None
    current = (
        VehicleStoragePlace.objects.select_related("place")
        .filter(company_id=company.id, vehicle_id=card.id)
        .first()
    )
    before = current.place.name if current else None
    VehicleStoragePlace.objects.update_or_create(
        vehicle_id=card.id, defaults={"company": company, "place": place}
    )
    ctx.audit(
        "warehouse.vehicle_place_set",
        object_type="vehicle_card",
        object_id=card.id,
        before={"place": before},
        after={"place": place.name},
    )
    return place.name


def place_names(company_id: UUID) -> dict[UUID, str]:
    return dict(
        VehicleStoragePlace.objects.filter(company_id=company_id).values_list(
            "vehicle_id", "place__name"
        )
    )


def move(
    ctx: CommandContext, company: Company, card_id: UUID, context_id: UUID, expected_version: int
) -> VehicleCard:
    """To another warehouse of the company. The place was of the warehouse it leaves; the
    selling price is of the vehicle and stays."""
    card = fleet.move_between_warehouses(ctx, company.id, card_id, context_id, expected_version)
    _forget(ctx, company.id, card.id)
    return card
