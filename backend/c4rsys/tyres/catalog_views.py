"""HTTP API of the settings of the tyre fitting (ТЗ § 25.8.2, § 25.8.6): the lists, the radii and
the table of prices.

The whole of them is read by one address: they are small and the intake needs all of them at once.
The works, the types, the special tyres, the radii and the prices are kept with «Catalog of the
tyre fitting»; the posts — with the policy right, as in the service (§ 16.3.1).
"""

from collections.abc import Callable
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies.views import run_and_respond
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.tyres import catalog, parsing, starter
from c4rsys.tyres.access import CATALOG_PRICE_RIGHTS, actor_of, can, require, require_any
from c4rsys.tyres.catalog import number_text
from c4rsys.tyres.models import (
    State,
    TyrePost,
    TyrePrice,
    TyreSurcharge,
    TyreVehicleType,
    TyreWork,
)

NAME_MAX = 100
WORK_NAME_MAX = 200
CELLS_MAX = 2000


def entry_payload(entry: catalog.Entry) -> dict[str, Any]:
    result = {"id": str(entry.id), "version": entry.version, **catalog.snapshot(entry)}
    if isinstance(entry, TyrePost):
        result["location_id"] = result.pop("location")
    return result


@require_GET
def catalog_view(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    require_any(actor, "tyres.view", "tyres.create", "tyres.catalog", "tyres.policy.manage")
    company = context.company
    prices = None
    if any(can(actor, right) for right in CATALOG_PRICE_RIGHTS):
        prices = [
            {
                "work_id": str(row.work_id),
                "vehicle_type_id": str(row.vehicle_type_id),
                "radius": number_text(row.radius),
                "location_id": str(row.location_id) if row.location_id else None,
                "price": number_text(row.price),
                "currency": row.currency_id,
            }
            for row in TyrePrice.objects.filter(company=company).order_by("work_id", "radius")
        ]
    radii, version = catalog.radii_of(company.id)

    def listed(model: type[catalog.Entry], *order: str) -> list[dict[str, Any]]:
        return [entry_payload(e) for e in model.objects.filter(company=company).order_by(*order)]

    return JsonResponse(
        {
            "radii": [number_text(r) for r in radii],
            "radii_version": version,
            "vehicle_types": listed(TyreVehicleType, "sort", "created_at"),
            "surcharges": listed(TyreSurcharge, "sort", "created_at"),
            "works": listed(TyreWork, "sort", "created_at"),
            "posts": listed(TyrePost, "location_id", "created_at"),
            "prices": prices,
            "currency": company.main_currency_id,
            "minor_units": company.main_currency.minor_units if company.main_currency else 2,
        }
    )


@require_POST
def starter_view(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    require(actor, "tyres.catalog")
    language = get_str(parse_json(request), "language", max_length=5)

    def handler(ctx: CommandContext) -> CommandResult:
        starter.fill(ctx, context.company, language)
        return CommandResult(201, {})

    return run_and_respond(request, "tyres.starter", actor, {"language": language}, handler)


@require_http_methods(["PUT"])
def radii_view(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    require(actor, "tyres.catalog")
    data = parse_json(request)
    values = data.get("radii")
    if not isinstance(values, list) or len(values) > catalog.RADII_MAX:
        raise errors.validation_error("radii")
    radii = [catalog.parse_radius(value, "radii") for value in values]
    version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        row = catalog.set_radii(ctx, context.company, radii, version)
        return CommandResult(
            200, {"radii": [number_text(r) for r in row.radii], "radii_version": row.version}
        )

    payload = {"radii": values, "expected_version": version}
    return run_and_respond(request, "tyres.radii", actor, payload, handler)


# --- The lists -----------------------------------------------------------------------------------

Fields = Callable[[dict[str, Any]], dict[str, Any]]


def _name(data: dict[str, Any], limit: int = NAME_MAX) -> dict[str, Any]:
    if "name" not in data:
        return {}
    name = get_str(data, "name", max_length=limit).strip()
    if not name:
        raise errors.validation_error("name", code="FIELD_REQUIRED")
    return {"name": name}


def _type_fields(data: dict[str, Any]) -> dict[str, Any]:
    fields = _name(data)
    if "wheels" in data:
        wheels = get_int(data, "wheels")
        if not 0 < wheels <= catalog.WHEELS_MAX:
            raise errors.validation_error("wheels", code="TYRE_QUANTITY_INVALID")
        fields["wheels"] = wheels
    return fields


def _surcharge_fields(data: dict[str, Any]) -> dict[str, Any]:
    fields = _name(data)
    if "percent" in data:
        percent = parsing.amount(data["percent"], "percent", places=2)
        if percent is None or not Decimal(0) < percent <= Decimal(1000):
            raise errors.validation_error("percent", code="AMOUNT_INVALID")
        fields["percent"] = percent
    return fields


def _work_fields(data: dict[str, Any]) -> dict[str, Any]:
    fields = _name(data, WORK_NAME_MAX)
    if "kind" in data:
        if data["kind"] not in TyreWork.Kind.values:
            raise errors.validation_error("kind", code="CHOICE_REQUIRED")
        fields["kind"] = data["kind"]
    for key in ("by_radius", "surcharged"):
        if key in data:
            if not isinstance(data[key], bool):
                raise errors.validation_error(key)
            fields[key] = data[key]
    return fields


def _create(
    request: HttpRequest, cmp: str, model: type[Any], read: Fields, needed: tuple[str, ...]
) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    require(actor, "tyres.catalog")
    fields = read(parse_json(request))
    for key in needed:
        if key not in fields:
            raise errors.validation_error(key, code="FIELD_REQUIRED")

    def handler(ctx: CommandContext) -> CommandResult:
        extra = {"created_by_user_id": ctx.actor.user_id} if model is TyreWork else {}
        entry = model(company=context.company, **fields, **extra)
        catalog.add(ctx, entry)
        return CommandResult(201, {"entry": entry_payload(entry)})

    name = f"{model._meta.db_table}.create"
    payload = {k: str(v) for k, v in fields.items()}
    return run_and_respond(request, name, actor, payload, handler)


def _change(
    request: HttpRequest, cmp: str, model: type[Any], read: Fields, entry_id: UUID
) -> JsonResponse:
    """A change of the fields given; `archived` takes the entry off the list or back. Taking off
    the last work leaves the context not set up: said before it is done (§ 4.3.2)."""
    context, actor = actor_of(request, cmp)
    require(actor, "tyres.catalog")
    data = parse_json(request)
    fields = read(data)
    archived = data.get("archived")
    if archived is not None:
        if not isinstance(archived, bool):
            raise errors.validation_error("archived")
        fields["state"] = State.ARCHIVED if archived else State.ACTIVE
    version = get_int(data, "expected_version")
    confirmed = data.get("confirm_unconfigured") is True

    def handler(ctx: CommandContext) -> CommandResult:
        from c4rsys.companies import readiness

        before = readiness.ready_contexts(context.company.id, catalog.CONTEXT)
        entry = catalog.change(ctx, model, context.company.id, entry_id, version, fields)
        readiness.check_still_ready(ctx, context.company.id, catalog.CONTEXT, before, confirmed)
        return CommandResult(200, {"entry": entry_payload(entry)})

    payload = {
        "id": str(entry_id),
        "expected_version": version,
        "confirm_unconfigured": confirmed,
        **{k: str(v) for k, v in fields.items()},
    }
    return run_and_respond(request, f"{model._meta.db_table}.change", actor, payload, handler)


@require_POST
def type_list(request: HttpRequest, cmp: str) -> JsonResponse:
    return _create(request, cmp, TyreVehicleType, _type_fields, ("name",))


@require_http_methods(["PATCH"])
def type_detail(request: HttpRequest, cmp: str, entry_id: UUID) -> JsonResponse:
    return _change(request, cmp, TyreVehicleType, _type_fields, entry_id)


@require_POST
def surcharge_list(request: HttpRequest, cmp: str) -> JsonResponse:
    return _create(request, cmp, TyreSurcharge, _surcharge_fields, ("name", "percent"))


@require_http_methods(["PATCH"])
def surcharge_detail(request: HttpRequest, cmp: str, entry_id: UUID) -> JsonResponse:
    return _change(request, cmp, TyreSurcharge, _surcharge_fields, entry_id)


@require_POST
def work_list(request: HttpRequest, cmp: str) -> JsonResponse:
    return _create(request, cmp, TyreWork, _work_fields, ("name", "kind"))


@require_http_methods(["PATCH"])
def work_detail(request: HttpRequest, cmp: str, entry_id: UUID) -> JsonResponse:
    return _change(request, cmp, TyreWork, _work_fields, entry_id)


# --- The posts: of a location, with the policy right ---------------------------------------------


@require_POST
def post_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    data = parse_json(request)
    location_id = parsing.required_uuid(data, "location_id")
    require(actor, "tyres.policy.manage", location_id)
    fields = _name(data)
    if not fields:
        raise errors.validation_error("name", code="FIELD_REQUIRED")

    def handler(ctx: CommandContext) -> CommandResult:
        catalog.require_location(context.company.id, location_id)
        post = TyrePost(company=context.company, location_id=location_id, **fields)
        catalog.add(ctx, post)
        return CommandResult(201, {"entry": entry_payload(post)})

    payload = {"location_id": str(location_id), **fields}
    return run_and_respond(request, "tyre_post.create", actor, payload, handler)


@require_http_methods(["PATCH"])
def post_detail(request: HttpRequest, cmp: str, entry_id: UUID) -> JsonResponse:
    context, actor = actor_of(request, cmp)
    post = TyrePost.objects.filter(company=context.company, pk=entry_id).first()
    if post is None:
        raise errors.not_found()
    require(actor, "tyres.policy.manage", post.location_id)
    data = parse_json(request)
    fields = _name(data)
    archived = data.get("archived")
    if archived is not None:
        if not isinstance(archived, bool):
            raise errors.validation_error("archived")
        fields["state"] = State.ARCHIVED if archived else State.ACTIVE
    version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        found = catalog.change(ctx, TyrePost, context.company.id, entry_id, version, fields)
        return CommandResult(200, {"entry": entry_payload(found)})

    payload = {"id": str(entry_id), "expected_version": version, **fields}
    return run_and_respond(request, "tyre_post.change", actor, payload, handler)


# --- The table of prices -------------------------------------------------------------------------


@require_http_methods(["PUT"])
def prices_view(request: HttpRequest, cmp: str) -> JsonResponse:
    """`{work_id, location_id | null, cells: [{vehicle_type_id, radius, price, was}]}`: a cell with
    no price is cleared; `was` is what the employee saw in it."""
    context, actor = actor_of(request, cmp)
    data = parse_json(request)
    location_id = parsing.uuid(data, "location_id")
    require(actor, "tyres.catalog", location_id)
    work_id = parsing.required_uuid(data, "work_id")
    raw = data.get("cells")
    if not isinstance(raw, list) or not raw or len(raw) > CELLS_MAX:
        raise errors.validation_error("cells")
    cells = []
    for item in raw:
        if not isinstance(item, dict):
            raise errors.validation_error("cells")
        cells.append(
            catalog.Cell(
                vehicle_type_id=parsing.required_uuid(item, "vehicle_type_id"),
                radius=parsing.radius(item, "radius"),
                price=parsing.amount(item.get("price"), "price"),
                was=parsing.amount(item.get("was"), "was"),
            )
        )

    def handler(ctx: CommandContext) -> CommandResult:
        changed = catalog.set_prices(ctx, context.company, work_id, location_id, cells)
        return CommandResult(200, {"changed": changed})

    payload = {
        "work_id": str(work_id),
        "location_id": str(location_id) if location_id else None,
        "cells": raw,
    }
    return run_and_respond(request, "tyres.prices", actor, payload, handler)
