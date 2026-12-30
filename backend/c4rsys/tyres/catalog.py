"""The settings of the tyre fitting: the posts, the types of vehicles, the radii, the special tyres,
the works and the table of prices (customer's decision of 26.12.2026; ТЗ § 25.8.2, § 25.8.6).

The lists are the company's own. An entry is archived, not deleted: the old visits name it. The
table of prices is the company's; a location may have its own price in any cell, the rest is taken
from the company (§ 25.8.6). Amounts are in the main currency of the company, as in the service.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Max, Q

from c4rsys.companies import locations
from c4rsys.companies.models import Company
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.platform.models import Currency
from c4rsys.tyres.models import (
    State,
    TyrePost,
    TyrePrice,
    TyreSettings,
    TyreSurcharge,
    TyreVehicleType,
    TyreVisit,
    TyreWork,
)

CONTEXT = "tyres"
# The radii of a new company; it changes the list. PROPOSAL (agent).
STARTING_RADII = tuple(Decimal(r) for r in range(13, 23))
RADIUS_MIN, RADIUS_MAX = Decimal(4), Decimal(60)
RADII_MAX = 60
WHEELS_MAX = 40

# An entry of one of the lists that are kept in the same way.
Entry = TyreVehicleType | TyreSurcharge | TyreWork | TyrePost


def number_text(value: Decimal | None) -> str | None:
    return None if value is None else f"{Decimal(value).normalize():f}"


def currency_of(company: Company) -> Currency:
    found = (
        Currency.objects.filter(pk=company.main_currency_id).first()
        if company.main_currency_id
        else None
    )
    if found is None:
        raise errors.business_rule("COMPANY_WITHOUT_CURRENCY")
    return found


def has_active_work(company_id: UUID, location_id: UUID) -> bool:
    """The context is set up with a work to do, as the context of the service is (§ 4.3.1).
    PROPOSAL (agent): § 25.8.10 leaves the condition open."""
    return TyreWork.objects.filter(company_id=company_id, state=State.ACTIVE).exists()


def require_location(company_id: UUID, location_id: UUID, field: str = "location_id") -> None:
    locations.require_usable(company_id, location_id, field)
    if CONTEXT not in locations.enabled_context_types(company_id, location_id):
        raise errors.validation_error(field, code="LOCATION_WITHOUT_TYRES")


# --- The lists -----------------------------------------------------------------------------------


def _kind(entry: type[Entry] | Entry) -> str:
    model = entry if isinstance(entry, type) else type(entry)
    return str(model._meta.db_table)


def snapshot(entry: Entry) -> dict[str, Any]:
    base = {"name": entry.name, "state": entry.state}
    if isinstance(entry, TyrePost):
        return {**base, "location": str(entry.location_id)}
    if isinstance(entry, TyreVehicleType):
        return {**base, "wheels": entry.wheels}
    if isinstance(entry, TyreSurcharge):
        return {**base, "percent": number_text(entry.percent)}
    return {
        **base,
        "kind": entry.kind,
        "by_radius": entry.by_radius,
        "surcharged": entry.surcharged,
    }


def _taken(entry: Entry) -> str:
    return "POST_NAME_TAKEN" if isinstance(entry, TyrePost) else "TYRE_NAME_TAKEN"


def add(ctx: CommandContext, entry: Entry) -> None:
    """A new entry at the end of its list."""
    if not isinstance(entry, TyrePost):
        last = (
            type(entry)
            .objects.filter(company_id=entry.company_id)
            .aggregate(last=Max("sort"))["last"]
        )
        entry.sort = 0 if last is None else last + 1
    try:
        with transaction.atomic():
            entry.save()
    except IntegrityError as exc:
        raise errors.validation_error("name", code=_taken(entry)) from exc
    ctx.audit(
        f"{_kind(entry)}.created",
        object_type=_kind(entry),
        object_id=entry.id,
        after=snapshot(entry),
    )


def change[E: (TyreVehicleType, TyreSurcharge, TyreWork, TyrePost)](
    ctx: CommandContext,
    model: type[E],
    company_id: UUID,
    entry_id: UUID,
    expected_version: int,
    changes: dict[str, Any],
) -> E:
    """Changes the fields given, `state` among them: an entry goes to the archive and back."""
    entry = model.objects.select_for_update().filter(company_id=company_id, pk=entry_id).first()
    if entry is None:
        raise errors.not_found()
    if entry.version != expected_version:
        raise errors.version_conflict()
    before = snapshot(entry)
    for name, value in changes.items():
        setattr(entry, name, value)
    after = snapshot(entry)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    if (
        isinstance(entry, TyrePost)
        and entry.state == State.ARCHIVED
        and before["state"] == State.ACTIVE
        and post_in_use(entry.id)
    ):
        raise errors.business_rule("POST_IN_USE")
    entry.version += 1
    try:
        with transaction.atomic():
            entry.save()
    except IntegrityError as exc:
        raise errors.validation_error("name", code=_taken(entry)) from exc
    ctx.audit(
        f"{_kind(entry)}.changed",
        object_type=_kind(entry),
        object_id=entry.id,
        before={k: v for k, v in before.items() if v != after[k]},
        after={k: v for k, v in after.items() if v != before[k]},
    )
    return entry


def post_in_use(post_id: UUID) -> bool:
    return (
        TyreVisit.objects.filter(post_id=post_id)
        .exclude(state__in=(TyreVisit.State.DONE, TyreVisit.State.CANCELLED))
        .exists()
    )


# --- The radii -----------------------------------------------------------------------------------


def radii_of(company_id: UUID) -> tuple[list[Decimal], int]:
    """The radii of the company with the version of the list; 0 — it was never changed."""
    row = TyreSettings.objects.filter(company_id=company_id).first()
    if row is None:
        return list(STARTING_RADII), 0
    return list(row.radii), row.version


def parse_radius(value: Any, field: str = "radius") -> Decimal:
    try:
        radius = Decimal(str(value))
    except ArithmeticError as exc:
        raise errors.validation_error(field, code="TYRE_RADIUS_INVALID") from exc
    if not radius.is_finite() or not RADIUS_MIN <= radius <= RADIUS_MAX:
        raise errors.validation_error(field, code="TYRE_RADIUS_INVALID")
    if radius != radius.quantize(Decimal("0.1")):
        raise errors.validation_error(field, code="TYRE_RADIUS_INVALID")
    return radius.quantize(Decimal("0.1"))


def set_radii(
    ctx: CommandContext, company: Company, radii: Iterable[Decimal], expected_version: int
) -> TyreSettings:
    """A radius taken off the list keeps its prices: they come back with it."""
    wanted = sorted(set(radii))
    if not wanted or len(wanted) > RADII_MAX:
        raise errors.validation_error("radii", code="FIELD_REQUIRED")
    Company.objects.select_for_update().get(pk=company.id)
    before, version = radii_of(company.id)
    if version != expected_version:
        raise errors.version_conflict()
    if before == wanted:
        raise errors.business_rule("NOTHING_CHANGED")
    row = TyreSettings.objects.filter(company=company).first() or TyreSettings(
        company=company, version=0
    )
    row.radii = wanted
    row.version += 1
    row.save()
    ctx.audit(
        "tyre_settings.radii_changed",
        object_type="company",
        object_id=company.id,
        before={"radii": [number_text(r) for r in before]},
        after={"radii": [number_text(r) for r in wanted]},
    )
    return row


# --- The table of prices -------------------------------------------------------------------------


@dataclass(frozen=True)
class Cell:
    vehicle_type_id: UUID
    radius: Decimal | None
    price: Decimal | None
    # What the employee saw in the cell: a price changed meanwhile by another is not overwritten.
    was: Decimal | None


def set_prices(
    ctx: CommandContext,
    company: Company,
    work_id: UUID,
    location_id: UUID | None,
    cells: Iterable[Cell],
) -> int:
    """Puts and clears the prices of one work: of the company, or of a location. Returns how many
    cells were changed."""
    work = TyreWork.objects.select_for_update().filter(company=company, pk=work_id).first()
    if work is None:
        raise errors.not_found()
    if location_id is not None:
        require_location(company.id, location_id)
    currency = currency_of(company)
    types = set(TyreVehicleType.objects.filter(company=company).values_list("id", flat=True))
    stored = {
        (row.vehicle_type_id, row.radius): row
        for row in TyrePrice.objects.filter(work=work).filter(
            Q(location__isnull=True) if location_id is None else Q(location_id=location_id)
        )
    }
    before: dict[str, Any] = {}
    after: dict[str, Any] = {}
    names = dict(TyreVehicleType.objects.filter(company=company).values_list("id", "name"))
    for cell in cells:
        if cell.vehicle_type_id not in types:
            raise errors.validation_error("vehicle_type_id", code="TYRE_TYPE_UNKNOWN")
        if (cell.radius is not None) != work.by_radius:
            raise errors.validation_error("radius", code="TYRE_RADIUS_INVALID")
        row = stored.get((cell.vehicle_type_id, cell.radius))
        now = row.price if row is not None else None
        if now != cell.was:
            raise errors.version_conflict()
        if now == cell.price:
            continue
        label = names[cell.vehicle_type_id]
        if cell.radius is not None:
            label = f"{label}, R{number_text(cell.radius)}"
        before[label], after[label] = number_text(now), number_text(cell.price)
        if cell.price is None:
            if row is not None:
                row.delete()
            continue
        if row is None:
            row = TyrePrice(
                company=company,
                work=work,
                vehicle_type_id=cell.vehicle_type_id,
                radius=cell.radius,
                location_id=location_id,
            )
            # A new price is in the main currency of the company; a price that is set keeps
            # its currency, whatever the main one becomes (customer's decision of 30.12.2026).
            row.currency = currency
        row.price = cell.price
        row.updated_by_user_id = ctx.actor.user_id
        row.save()
    if not after:
        raise errors.business_rule("NOTHING_CHANGED")
    ctx.audit(
        "tyre_work.prices_changed",
        object_type="tyre_work",
        object_id=work.id,
        before=before,
        after={**after, **({"location": str(location_id)} if location_id else {})},
    )
    return len(after)


@dataclass(frozen=True)
class TablePrice:
    price: Decimal
    currency: str


class Prices:
    """The prices that work in a location: its own cell, else the company's (§ 25.8.6)."""

    def __init__(self, company_id: UUID, location_id: UUID) -> None:
        self._cells: dict[tuple[UUID, UUID, Decimal | None], TablePrice] = {}
        rows = TyrePrice.objects.filter(company_id=company_id, location__isnull=True)
        own = TyrePrice.objects.filter(company_id=company_id, location_id=location_id)
        for row in (*rows, *own):
            self._cells[(row.work_id, row.vehicle_type_id, row.radius)] = TablePrice(
                row.price, row.currency_id
            )

    def of(
        self, work: TyreWork, vehicle_type_id: UUID | None, radius: Decimal | None
    ) -> TablePrice | None:
        if vehicle_type_id is None:
            return None
        return self._cells.get((work.id, vehicle_type_id, radius if work.by_radius else None))
