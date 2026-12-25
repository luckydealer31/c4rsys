"""Groups and sets of the catalog of works, and a set added to an operation (customer's decision
of 25.12.2026)."""

from decimal import Decimal
from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies.views import run_and_respond
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.service import catalog, materials, set_adding, work_sets
from c4rsys.service.models import ServiceOperation, ServiceWorkGroup, ServiceWorkSet
from c4rsys.service.views import (
    NAME_MAX,
    _actor,
    _amount,
    _can,
    _in_warehouse,
    _operation_command,
    _payload,
    _require,
    _require_any,
    _required_uuid,
    _uuid,
    _uuids,
)
from c4rsys.warehouse import work_issues

GROUP_NAME_MAX = 100
# A technical ceiling only: a set is what is done in one visit.
SET_LINES_MAX = 100


def _name(data: dict[str, Any], limit: int) -> str:
    name = get_str(data, "name", max_length=limit).strip()
    if not name:
        raise errors.validation_error("name", code="FIELD_REQUIRED")
    return name


def _rows(data: dict[str, Any], key: str) -> list[dict[str, Any]]:
    rows = data.get(key) or []
    if (
        not isinstance(rows, list)
        or len(rows) > SET_LINES_MAX
        or not all(isinstance(row, dict) for row in rows)
    ):
        raise errors.validation_error(key)
    return rows


# --- Groups --------------------------------------------------------------------------------------


def _group_payload(group: ServiceWorkGroup) -> dict[str, Any]:
    return {"id": str(group.id), "version": group.version, "name": group.name}


@require_http_methods(["GET", "POST"])
def group_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    if request.method == "GET":
        _require_any(actor, "service.view", "service.catalog", "service.create")
        groups = work_sets.groups_of(context.company.id)
        return JsonResponse({"groups": [_group_payload(g) for g in groups]})
    _require(actor, "service.catalog")
    data = parse_json(request)
    name, work_ids = _name(data, GROUP_NAME_MAX), _uuids(data, "work_ids")

    def handler(ctx: CommandContext) -> CommandResult:
        group = work_sets.create_group(ctx, context.company, name, work_ids)
        return CommandResult(201, {"group": _group_payload(group)})

    payload = _payload(data, "name", "work_ids")
    return run_and_respond(request, "service_work_group.create", actor, payload, handler)


@require_http_methods(["PATCH"])
def group_detail(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    """The name and all the works of the group."""
    context, actor = _actor(request, cmp)
    _require(actor, "service.catalog")
    data = parse_json(request)
    name, work_ids = _name(data, GROUP_NAME_MAX), _uuids(data, "work_ids")
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        group = work_sets.locked_group(context.company.id, group_id, expected_version)
        changed = work_sets.change_group(ctx, group, name, work_ids)
        return CommandResult(200, {"group": _group_payload(changed)})

    payload = {
        "group_id": str(group_id),
        **_payload(data, "name", "work_ids", "expected_version"),
    }
    return run_and_respond(request, "service_work_group.change", actor, payload, handler)


@require_POST
def group_delete(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require(actor, "service.catalog")
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        group = work_sets.locked_group(context.company.id, group_id, expected_version)
        work_sets.delete_group(ctx, group)
        return CommandResult(200, {"deleted": True})

    payload = {"group_id": str(group_id), "expected_version": expected_version}
    return run_and_respond(request, "service_work_group.delete", actor, payload, handler)


# --- Sets ----------------------------------------------------------------------------------------


def _sets_payload(company_id: UUID, sets: list[ServiceWorkSet]) -> list[dict[str, Any]]:
    lines = {s.id: work_sets.lines_of(s) for s in sets}
    items = work_issues.items(
        company_id, {p.item_id for of_set in lines.values() for x in of_set for p in x.parts.all()}
    )
    return [
        {
            "id": str(s.id),
            "version": s.version,
            "name": s.name,
            "state": s.state,
            "lines": [
                {
                    "work_id": str(line.work_id),
                    "name": line.work.name,
                    "work_state": line.work.state,
                    "parts": [
                        {
                            "item_id": str(p.item_id),
                            "name": items[p.item_id].name,
                            "unit": items[p.item_id].unit,
                            "individual": items[p.item_id].individual,
                            "quantity": catalog.amount_text(p.quantity),
                        }
                        for p in work_sets.parts_of(line)
                    ],
                }
                for line in lines[s.id]
            ],
        }
        for s in sets
    ]


def _one(company_id: UUID, set_id: UUID) -> dict[str, Any]:
    return {"set": _sets_payload(company_id, [work_sets.get_set(company_id, set_id)])[0]}


def _part_quantity(row: dict[str, Any], *, positive: bool) -> Decimal:
    quantity = _amount(row, "quantity", places=2, positive=positive)
    if quantity is None:
        raise errors.validation_error("quantity", code="FIELD_REQUIRED")
    return quantity


def _set_data(data: dict[str, Any]) -> work_sets.SetData:
    return work_sets.SetData(
        name=_name(data, NAME_MAX),
        lines=tuple(
            work_sets.LineData(
                work_id=_required_uuid(line, "work_id"),
                parts=tuple(
                    work_sets.PartData(
                        _required_uuid(part, "item_id"), _part_quantity(part, positive=True)
                    )
                    for part in _rows(line, "parts")
                ),
            )
            for line in _rows(data, "lines")
        ),
    )


def _may_name_items(actor: Actor, data: work_sets.SetData, known: ServiceWorkSet | None) -> None:
    """A part is chosen in the catalog of the warehouse, so it takes the right to see it; the
    parts the set has already may be kept without it."""
    old = {p.item_id for x in known.lines.all() for p in x.parts.all()} if known else set()
    if work_sets.item_ids(data) - old and not _can(actor, "warehouse.view"):
        raise errors.permission_denied("warehouse.view")


@require_http_methods(["GET", "POST"])
def set_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    if request.method == "GET":
        _require_any(actor, "service.view", "service.catalog", "service.create")
        sets = list(work_sets.sets_of(company_id))
        return JsonResponse({"sets": _sets_payload(company_id, sets)})
    _require(actor, "service.catalog")
    data = parse_json(request)
    new = _set_data(data)
    _may_name_items(actor, new, None)

    def handler(ctx: CommandContext) -> CommandResult:
        created = work_sets.create_set(ctx, context.company, new)
        return CommandResult(201, _one(company_id, created.id))

    payload = _payload(data, "name", "lines")
    return run_and_respond(request, "service_work_set.create", actor, payload, handler)


@require_http_methods(["PATCH"])
def set_detail(request: HttpRequest, cmp: str, set_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require(actor, "service.catalog")
    company_id = context.company.id
    known = work_sets.get_set(company_id, set_id)
    data = parse_json(request)
    new = _set_data(data)
    _may_name_items(actor, new, known)
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        work_sets.change_set(ctx, work_sets.locked_set(company_id, set_id, expected_version), new)
        return CommandResult(200, _one(company_id, set_id))

    payload = {"set_id": str(set_id), **_payload(data, "name", "lines", "expected_version")}
    return run_and_respond(request, "service_work_set.change", actor, payload, handler)


def _archive(request: HttpRequest, cmp: str, set_id: UUID, archived: bool) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require(actor, "service.catalog")
    company_id = context.company.id
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        found = work_sets.locked_set(company_id, set_id, expected_version)
        work_sets.set_archived(ctx, found, archived=archived)
        return CommandResult(200, _one(company_id, set_id))

    payload = {"set_id": str(set_id), "expected_version": expected_version}
    command = "service_work_set.archive" if archived else "service_work_set.restore"
    return run_and_respond(request, command, actor, payload, handler)


@require_POST
def set_archive(request: HttpRequest, cmp: str, set_id: UUID) -> JsonResponse:
    return _archive(request, cmp, set_id, True)


@require_POST
def set_restore(request: HttpRequest, cmp: str, set_id: UUID) -> JsonResponse:
    return _archive(request, cmp, set_id, False)


# --- Adding to an operation ----------------------------------------------------------------------


@require_GET
def parts_stock(request: HttpRequest, cmp: str) -> JsonResponse:
    """What a warehouse can give of the parts of a set now: for those who may take from it."""
    context, actor = _actor(request, cmp)
    _require(actor, "service.create")
    context_id = _required_uuid({"context_id": request.GET.get("context_id")}, "context_id")
    _in_warehouse(actor, context.company.id, context_id, "warehouse.issue", "warehouse.reserve")
    item_ids = _uuids({"item_id": request.GET.getlist("item_id")[:SET_LINES_MAX]}, "item_id")
    found = work_issues.free(
        context.company.id, context_id, item_ids, materials.planned_assets(context.company.id)
    )
    return JsonResponse(
        {
            "stock": [
                {
                    "item_id": str(item_id),
                    "free": catalog.amount_text(free.quantity),
                    "expired": catalog.amount_text(free.expired),
                }
                for item_id, free in found.items()
            ]
        }
    )


def _parts(
    actor: Actor | None, company_id: UUID, data: dict[str, Any], owner: str
) -> set_adding.Parts | None:
    """`{context_id, issue, parts: [{<owner>, item_id, quantity}]}`; without a warehouse the
    parts are left for later. The rights are of the warehouse, as for one part."""
    context_id = _uuid(data, "context_id", required=False)
    if context_id is None:
        return None
    issue = data.get("issue") is True
    if actor is not None:
        rights = ("warehouse.issue",) if issue else ("warehouse.issue", "warehouse.reserve")
        _in_warehouse(actor, company_id, context_id, *rights)
    return set_adding.Parts(
        context_id=context_id,
        rows=tuple(
            set_adding.Part(
                _required_uuid(row, owner),
                _required_uuid(row, "item_id"),
                _part_quantity(row, positive=False),
            )
            for row in _rows(data, "parts")
        ),
        issue=issue,
    )


@require_POST
def operation_add_set(request: HttpRequest, cmp: str, operation_id: UUID) -> JsonResponse:
    """The chosen works of a set and their parts, all at once or nothing."""
    context, _ = _actor(request, cmp)
    company = context.company

    def action(ctx: CommandContext | None, op: ServiceOperation, data: dict[str, Any]) -> None:
        set_id = _required_uuid(data, "set_id")
        work_ids = _uuids(data, "work_ids")
        contractor_id = _uuid(data, "contractor_id", required=False)
        parts = _parts(data.get("_actor"), company.id, data, "work_id")
        if ctx is None:
            if contractor_id is not None:
                _require(data["_actor"], "service.external")
            return
        set_adding.add_set(ctx, company, op, set_id, work_ids, contractor_id, parts)

    keys = ("set_id", "work_ids", "contractor_id", "context_id", "issue", "parts")
    return _operation_command(
        request, cmp, operation_id, "service.create", "service_operation.add_set", action, keys
    )


@require_POST
def operation_take_parts(request: HttpRequest, cmp: str, operation_id: UUID) -> JsonResponse:
    """The parts of the sets for the works already in the operation."""
    context, _ = _actor(request, cmp)
    company = context.company

    def action(ctx: CommandContext | None, op: ServiceOperation, data: dict[str, Any]) -> None:
        _required_uuid(data, "context_id")
        parts = _parts(data.get("_actor"), company.id, data, "job_id")
        if ctx is not None and parts is not None:
            set_adding.take_parts(ctx, company, op, parts)

    keys = ("context_id", "issue", "parts")
    return _operation_command(
        request, cmp, operation_id, "service.create", "service_operation.take_parts", action, keys
    )
