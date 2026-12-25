"""What suits a model of vehicles (customer's decision of 25.12.2026): the oil and its amount, the
filters, the pads, the pressure in the tyres — by the company's own data, with the items of the
warehouse. A vehicle in the service is shown what suits it and how much of it there is.

* It is a hint: it forbids nothing and does not guarantee fitness (as § 11.1.13).
* A vehicle and a model are compared by the names of the make and the model. What contradicts the
  known data of the vehicle — the type, the year, the engine — is not shown; what is not known
  of the vehicle hides nothing.
* The items the warehouse itself marks with the model (§ 11.1.13) are told apart.

PROPOSAL (agent): all of it but the reference itself, its place in the catalogs and the hint in
the card of the operation. OPEN: the maintenance intervals of a model.
"""

import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import QuerySet
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.fleet.models import Vehicle
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import catalog, materials
from c4rsys.service.models import ServiceFit, ServiceFitItem, ServiceFitLine, ServiceJob
from c4rsys.warehouse import work_issues

# The usual things of a vehicle and the works of the system reference (§ 9.1.5) they are for. Any
# other thing is entered by its name.
KINDS: dict[str, tuple[str, ...]] = {
    "engine_oil": ("engine_oil",),
    "oil_filter": ("oil_filter", "engine_oil"),
    "air_filter": ("air_filter",),
    "cabin_filter": ("cabin_filter",),
    "fuel_filter": ("fuel_filter",),
    "spark_plugs": ("spark_plugs",),
    "transmission_oil": ("transmission_oil",),
    "fork_oil": ("fork_oil",),
    "brake_fluid": ("brake_fluid",),
    "coolant": ("coolant",),
    "brake_pads_front": ("brake_pads_front",),
    "brake_pads_rear": ("brake_pads_rear",),
    "brake_discs": ("brake_discs",),
    "timing_belt": ("timing_belt",),
    "drive_belt": ("drive_belt",),
    "cvt_belt": ("cvt_belt",),
    "chain_sprockets": ("chain_sprockets",),
    "battery": ("battery",),
    "tyre_front": ("tyre_replacement",),
    "tyre_rear": ("tyre_replacement",),
    "tyre_pressure": ("tyre_replacement", "tyre_fitting", "puncture_repair"),
    "wipers": ("wipers",),
    "bulbs": ("bulbs",),
}

# «2400» of the model and «2393» of the paper of a vehicle are one engine — PROPOSAL (agent).
ENGINE_TOLERANCE = 0.02


def name_key(text: str) -> str:
    """A name as it is compared: letters, marks and digits only, without the case."""
    return "".join(
        c
        for c in unicodedata.normalize("NFKC", text).casefold()
        if unicodedata.category(c)[0] in "LMN"
    )


@dataclass(frozen=True)
class ItemData:
    item_id: UUID
    quantity: Decimal


@dataclass(frozen=True)
class LineData:
    kind: str
    name: str
    note: str
    items: tuple[ItemData, ...]


@dataclass(frozen=True)
class FitData:
    vehicle_type: str
    make: str
    model: str
    year_from: int | None
    year_to: int | None
    engine_volume_cc: int | None
    lines: tuple[LineData, ...]


def fits_of(company_id: UUID) -> QuerySet[ServiceFit]:
    return (
        ServiceFit.objects.filter(company_id=company_id)
        .prefetch_related("lines__items")
        .order_by("make", "model", "year_from", "engine_volume_cc", "id")
    )


def lines_of(fit: ServiceFit) -> list[ServiceFitLine]:
    return sorted(fit.lines.all(), key=lambda line: line.position)


def items_of(line: ServiceFitLine) -> list[ServiceFitItem]:
    return sorted(line.items.all(), key=lambda item: item.position)


def item_ids(data: FitData) -> set[UUID]:
    return {item.item_id for line in data.lines for item in line.items}


def items_in(fits: Iterable[ServiceFit]) -> set[UUID]:
    return {i.item_id for fit in fits for line in fit.lines.all() for i in line.items.all()}


def get_fit(company_id: UUID, fit_id: UUID) -> ServiceFit:
    found = fits_of(company_id).filter(pk=fit_id).first()
    if found is None:
        raise errors.not_found()
    return found


def snapshot(fit: ServiceFit) -> dict[str, Any]:
    return {
        "vehicle_type": fit.vehicle_type,
        "make": fit.make,
        "model": fit.model,
        "year_from": fit.year_from,
        "year_to": fit.year_to,
        "engine_volume_cc": fit.engine_volume_cc,
        "state": fit.state,
        "lines": [
            {
                "kind": line.kind,
                "name": line.name,
                "note": line.note,
                "items": [
                    {"item": str(i.item_id), "quantity": catalog.amount_text(i.quantity)}
                    for i in items_of(line)
                ],
            }
            for line in lines_of(fit)
        ],
    }


def _validate(company_id: UUID, data: FitData, known: ServiceFit | None) -> None:
    """An item the model has already stays though it is archived; a new one must be active."""
    for field, value in (("make", data.make), ("model", data.model)):
        if not name_key(value):
            raise errors.validation_error(field, code="FIELD_REQUIRED")
    if data.year_from and data.year_to and data.year_from > data.year_to:
        raise errors.validation_error("year_to", code="PERIOD_INVALID")
    names = [line.kind or f" {line.name.casefold()}" for line in data.lines]
    if len(set(names)) != len(names):
        raise errors.validation_error("lines", code="SERVICE_FIT_REPEATED")
    old = items_in([known]) if known is not None else set()
    items = work_issues.items(company_id, item_ids(data))
    for line in data.lines:
        if line.kind and line.kind not in KINDS:
            raise errors.validation_error("lines", code="SERVICE_FIT_KIND_UNKNOWN")
        if not line.kind and not line.name:
            raise errors.validation_error("lines", code="FIELD_REQUIRED")
        if not line.note and not line.items:
            raise errors.validation_error("lines", code="SERVICE_FIT_LINE_EMPTY")
        if len({i.item_id for i in line.items}) != len(line.items):
            raise errors.validation_error("lines", code="SERVICE_FIT_REPEATED")
        for part in line.items:
            item = items.get(part.item_id)
            if item is None or not (item.active or item.id in old):
                raise errors.validation_error("lines", code="ITEM_UNKNOWN")
            if item.individual and part.quantity != part.quantity.to_integral_value():
                raise errors.validation_error("lines", code="QUANTITY_WHOLE_UNITS")


def _save(fit: ServiceFit) -> None:
    """One active entry for the same model, years and engine."""
    try:
        with transaction.atomic():
            fit.save()
    except IntegrityError as exc:
        raise errors.validation_error("model", code="SERVICE_FIT_EXISTS") from exc


def _write(fit: ServiceFit, data: FitData) -> None:
    fit.vehicle_type = data.vehicle_type
    fit.make, fit.make_key = data.make, name_key(data.make)
    fit.model, fit.model_key = data.model, name_key(data.model)
    fit.year_from, fit.year_to = data.year_from, data.year_to
    fit.engine_volume_cc = data.engine_volume_cc
    _save(fit)
    fit.lines.all().delete()
    for position, line in enumerate(data.lines):
        row = ServiceFitLine.objects.create(
            company_id=fit.company_id,
            fit=fit,
            kind=line.kind,
            name="" if line.kind else line.name,
            note=line.note,
            position=position,
        )
        ServiceFitItem.objects.bulk_create(
            ServiceFitItem(
                company_id=fit.company_id,
                line=row,
                item_id=part.item_id,
                quantity=part.quantity,
                position=n,
            )
            for n, part in enumerate(line.items)
        )


def create_fit(ctx: CommandContext, company: Company, data: FitData) -> ServiceFit:
    _validate(company.id, data, None)
    fit = ServiceFit(
        company=company, created_by_user_id=ctx.actor.user_id, created_at=timezone.now()
    )
    _write(fit, data)
    fit = get_fit(company.id, fit.id)
    ctx.audit(
        "service_fit.created",
        object_type="service_fit",
        object_id=fit.id,
        after=snapshot(fit),
    )
    return fit


def locked_fit(company_id: UUID, fit_id: UUID, expected_version: int) -> ServiceFit:
    found = ServiceFit.objects.select_for_update().filter(company_id=company_id, pk=fit_id).first()
    if found is None:
        raise errors.not_found()
    if found.version != expected_version:
        raise errors.version_conflict()
    return found


def change_fit(ctx: CommandContext, fit: ServiceFit, data: FitData) -> ServiceFit:
    known = get_fit(fit.company_id, fit.id)
    _validate(fit.company_id, data, known)
    before = snapshot(known)
    fit.version += 1
    _write(fit, data)
    changed = get_fit(fit.company_id, fit.id)
    after = snapshot(changed)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    ctx.audit(
        "service_fit.changed",
        object_type="service_fit",
        object_id=fit.id,
        before={k: v for k, v in before.items() if v != after[k]},
        after={k: v for k, v in after.items() if v != before[k]},
    )
    return changed


def set_archived(ctx: CommandContext, fit: ServiceFit, *, archived: bool) -> None:
    """An archived model gives no hints."""
    target = ServiceFit.State.ARCHIVED if archived else ServiceFit.State.ACTIVE
    if fit.state == target:
        raise errors.business_rule("SERVICE_FIT_STATE_UNCHANGED", state=fit.state)
    before = fit.state
    fit.state = target
    fit.version += 1
    _save(fit)
    ctx.audit(
        "service_fit.archived" if archived else "service_fit.restored",
        object_type="service_fit",
        object_id=fit.id,
        before={"state": before},
        after={"state": target},
    )


# --- What suits a vehicle ------------------------------------------------------------------------


def _suits(fit: ServiceFit, vehicle: Vehicle) -> bool:
    if fit.vehicle_type and vehicle.vehicle_type and fit.vehicle_type != vehicle.vehicle_type:
        return False
    if vehicle.year is not None and (
        (fit.year_from is not None and vehicle.year < fit.year_from)
        or (fit.year_to is not None and vehicle.year > fit.year_to)
    ):
        return False
    volume, wanted = vehicle.engine_volume_cc, fit.engine_volume_cc
    return volume is None or wanted is None or abs(volume - wanted) <= ENGINE_TOLERANCE * wanted


def names_of(vehicle: Vehicle) -> tuple[str, str]:
    make = vehicle.make.name if vehicle.make else vehicle.make_other
    model = vehicle.model.name if vehicle.model else vehicle.model_other
    return make, model


def for_vehicle(company_id: UUID, vehicle: Vehicle) -> list[ServiceFit]:
    """The entries of its model, the most exact first."""
    make, model = (name_key(name) for name in names_of(vehicle))
    if not make or not model:
        return []
    found = fits_of(company_id).filter(
        state=ServiceFit.State.ACTIVE, make_key=make, model_key=model
    )

    def said(fit: ServiceFit) -> int:
        """How much the entry says of the version of the model."""
        known = (fit.engine_volume_cc, fit.year_from, fit.year_to)
        return sum(value is not None for value in known)

    return sorted((f for f in found if _suits(f, vehicle)), key=said, reverse=True)


def used_in(company_id: UUID, jobs: list[ServiceJob]) -> list[dict[str, Any]]:
    """What the works of an operation were given and did not give back: it may be remembered for
    the model."""
    by_id = {job.id: job for job in jobs}
    rows: dict[tuple[UUID, UUID], Decimal] = {}
    for (job_id, item_id), quantity in materials.kept(list(by_id)).items():
        if quantity > 0:
            rows[job_id, item_id] = quantity
    items = work_issues.items(company_id, {item_id for _, item_id in rows})
    return [
        {
            "job_id": str(job_id),
            "system_work": by_id[job_id].snapshot.get("system_work"),
            "item_id": str(item_id),
            "name": items[item_id].name,
            "unit": items[item_id].unit,
            "individual": items[item_id].individual,
            "active": items[item_id].active,
            "quantity": catalog.amount_text(quantity),
        }
        for (job_id, item_id), quantity in rows.items()
    ]
