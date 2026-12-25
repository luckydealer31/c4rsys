"""What suits a model of vehicles: the reference in the catalogs of the service and the hint in the
card of an operation (customer's decision of 25.12.2026)."""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies import locations
from c4rsys.companies.views import run_and_respond
from c4rsys.fleet import characteristics
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import Vehicle
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.service import catalog, fits, materials, operations
from c4rsys.service.models import ServiceFit
from c4rsys.service.set_views import _part_quantity, _rows
from c4rsys.service.views import (
    _actor,
    _can,
    _operation_for,
    _payload,
    _require,
    _require_any,
    _required_uuid,
)
from c4rsys.warehouse import work_issues
from c4rsys.warehouse.stock_views import visible_warehouses

KEYS = (
    "vehicle_type",
    "make",
    "model",
    "year_from",
    "year_to",
    "engine_volume_cc",
    "lines",
)
YEAR_MIN, YEAR_MAX = 1886, 2100
ENGINE_MAX = 99999
# A technical ceiling only.
MARKED_MAX = 30


def _kinds() -> list[dict[str, Any]]:
    """The first work of a thing is its own; with the others it is usually looked at too."""
    return [{"code": code, "system_works": list(works)} for code, works in fits.KINDS.items()]


def _item(brief: work_issues.ItemBrief) -> dict[str, Any]:
    return {
        "item_id": str(brief.id),
        "name": brief.name,
        "unit": brief.unit,
        "individual": brief.individual,
        "active": brief.active,
    }


def _fits_payload(company_id: UUID, found: list[ServiceFit]) -> list[dict[str, Any]]:
    items = work_issues.items(company_id, fits.items_in(found))
    return [
        {
            "id": str(fit.id),
            "version": fit.version,
            "state": fit.state,
            "vehicle_type": fit.vehicle_type,
            "make": fit.make,
            "model": fit.model,
            "year_from": fit.year_from,
            "year_to": fit.year_to,
            "engine_volume_cc": fit.engine_volume_cc,
            "lines": [
                {
                    "kind": line.kind,
                    "name": line.name,
                    "note": line.note,
                    "items": [
                        {**_item(items[i.item_id]), "quantity": catalog.amount_text(i.quantity)}
                        for i in fits.items_of(line)
                    ],
                }
                for line in fits.lines_of(fit)
            ],
        }
        for fit in found
    ]


def _one(company_id: UUID, fit_id: UUID) -> dict[str, Any]:
    return {"fit": _fits_payload(company_id, [fits.get_fit(company_id, fit_id)])[0]}


def _whole(data: dict[str, Any], key: str, low: int, high: int) -> int | None:
    if data.get(key) in (None, ""):
        return None
    value = get_int(data, key)
    if not low <= value <= high:
        raise errors.validation_error(key)
    return value


def _fit_data(data: dict[str, Any]) -> fits.FitData:
    def text(row: dict[str, Any], key: str, limit: int) -> str:
        return get_str(row, key, max_length=limit, required=False).strip()

    vehicle_type = text(data, "vehicle_type", 30)
    types = characteristics.VEHICLE_TYPES[Vehicle.TransportClass.GROUND]
    if vehicle_type and vehicle_type not in types:
        raise errors.validation_error("vehicle_type")
    return fits.FitData(
        vehicle_type=vehicle_type,
        make=text(data, "make", 100),
        model=text(data, "model", 150),
        year_from=_whole(data, "year_from", YEAR_MIN, YEAR_MAX),
        year_to=_whole(data, "year_to", YEAR_MIN, YEAR_MAX),
        engine_volume_cc=_whole(data, "engine_volume_cc", 1, ENGINE_MAX),
        lines=tuple(
            fits.LineData(
                kind=text(line, "kind", 30),
                name=text(line, "name", 100),
                note=text(line, "note", 200),
                items=tuple(
                    fits.ItemData(
                        _required_uuid(item, "item_id"), _part_quantity(item, positive=True)
                    )
                    for item in _rows(line, "items")
                ),
            )
            for line in _rows(data, "lines")
        ),
    )


def _may_name_items(actor: Actor, data: fits.FitData, known: ServiceFit | None) -> None:
    """As for a set of works: a new item is chosen in the catalog of the warehouse, so it takes
    the right to see it."""
    old = fits.items_in([known]) if known is not None else set()
    if fits.item_ids(data) - old and not _can(actor, "warehouse.view"):
        raise errors.permission_denied("warehouse.view")


@require_http_methods(["GET", "POST"])
def fit_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    if request.method == "GET":
        _require_any(actor, "service.view", "service.catalog", "service.create")
        found = list(fits.fits_of(company_id))
        return JsonResponse({"fits": _fits_payload(company_id, found), "kinds": _kinds()})
    _require(actor, "service.catalog")
    data = parse_json(request)
    new = _fit_data(data)
    _may_name_items(actor, new, None)

    def handler(ctx: CommandContext) -> CommandResult:
        created = fits.create_fit(ctx, context.company, new)
        return CommandResult(201, _one(company_id, created.id))

    return run_and_respond(request, "service_fit.create", actor, _payload(data, *KEYS), handler)


@require_http_methods(["PATCH"])
def fit_detail(request: HttpRequest, cmp: str, fit_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require(actor, "service.catalog")
    company_id = context.company.id
    known = fits.get_fit(company_id, fit_id)
    data = parse_json(request)
    new = _fit_data(data)
    _may_name_items(actor, new, known)
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        fits.change_fit(ctx, fits.locked_fit(company_id, fit_id, expected_version), new)
        return CommandResult(200, _one(company_id, fit_id))

    payload = {"fit_id": str(fit_id), **_payload(data, *KEYS, "expected_version")}
    return run_and_respond(request, "service_fit.change", actor, payload, handler)


def _archive(request: HttpRequest, cmp: str, fit_id: UUID, archived: bool) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require(actor, "service.catalog")
    company_id = context.company.id
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        found = fits.locked_fit(company_id, fit_id, expected_version)
        fits.set_archived(ctx, found, archived=archived)
        return CommandResult(200, _one(company_id, fit_id))

    payload = {"fit_id": str(fit_id), "expected_version": expected_version}
    command = "service_fit.archive" if archived else "service_fit.restore"
    return run_and_respond(request, command, actor, payload, handler)


@require_POST
def fit_archive(request: HttpRequest, cmp: str, fit_id: UUID) -> JsonResponse:
    return _archive(request, cmp, fit_id, True)


@require_POST
def fit_restore(request: HttpRequest, cmp: str, fit_id: UUID) -> JsonResponse:
    return _archive(request, cmp, fit_id, False)


# --- The hint in the card of an operation --------------------------------------------------------


@require_GET
def operation_fit(request: HttpRequest, cmp: str, operation_id: UUID) -> JsonResponse:
    """What suits the vehicle of the operation, how much of it is free in the warehouses whose
    stock the employee sees, and what the works were given."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    op = _operation_for(context, actor, operation_id)
    vehicle = fleet.get_card(company_id, op.vehicle_card_id).vehicle
    make, model = fits.names_of(vehicle)
    found = fits.for_vehicle(company_id, vehicle)
    known = fits.items_in(found)

    warehouses = {
        c.id: c
        for c in visible_warehouses(company_id, actor).values()
        if locations.storage_context(company_id, c.id) is not None
    }
    marked: list[UUID] = []
    if vehicle.make_id and _can(actor, "warehouse.view"):
        ids = work_issues.items_marked(company_id, vehicle.make_id, vehicle.model_id)
        marked = [item_id for item_id in ids if item_id not in known]
    # Only what is there: the whole catalog of a make would be a list of its own.
    places = {
        context_id: item_ids
        for context_id, item_ids in work_issues.places_of(company_id, {*known, *marked}).items()
        if context_id in warehouses
    }
    there = set().union(*places.values())
    marked = [item_id for item_id in marked if item_id in there][:MARKED_MAX]
    shown = {*known, *marked}
    skip = materials.planned_assets(company_id)
    stock: dict[str, list[dict[str, Any]]] = {str(item_id): [] for item_id in shown}
    for context_id, warehouse in warehouses.items():
        wanted = places.get(context_id, set()) & shown
        for item_id, free in work_issues.free(company_id, context_id, wanted, skip).items():
            if free.quantity > 0:
                stock[str(item_id)].append(
                    {
                        "context_id": str(context_id),
                        "location_id": str(warehouse.location_id),
                        "location_name": warehouse.location.name,
                        "free": catalog.amount_text(free.quantity),
                    }
                )
    briefs = work_issues.items(company_id, marked)
    return JsonResponse(
        {
            "vehicle": {
                "vehicle_type": vehicle.vehicle_type,
                "make": make,
                "model": model,
                "year": vehicle.year,
                "engine_volume_cc": vehicle.engine_volume_cc,
            },
            "kinds": _kinds(),
            "fits": _fits_payload(company_id, found),
            "marked": [_item(briefs[item_id]) for item_id in marked if stock[str(item_id)]],
            "used": fits.used_in(company_id, operations.jobs_of(op)),
            # Without a warehouse to see, nothing is said of the stock.
            "stock": stock if warehouses else None,
        }
    )
