"""One maintenance schedule of several vehicles: the groups in the settings of the garage and what
a vehicle takes from its group (customer's decisions of 26.12.2026). They belong to the vehicles,
not to the application «Service»: a company without it has them too.

The groups are seen with the right to view vehicles, as the reminders are (§ 9.1.13), and only
with the vehicles the employee sees; they are changed with «Maintenance rules» (§ 23.5.1) — in the
locations of all the vehicles the change is for. PROPOSAL (agent): the rights of the groups.
"""

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies import access
from c4rsys.companies.views import run_and_respond
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.service import catalog, maintenance, maintenance_groups
from c4rsys.service.maintenance_groups import Row
from c4rsys.service.models import MaintenanceGroup
from c4rsys.service.set_views import _name, _rows
from c4rsys.service.views import (
    NAME_MAX,
    RECORD,
    RULE_KEYS,
    RULES,
    _actor,
    _amount,
    _day,
    _payload,
    _require,
    _required_uuid,
    _rule_data,
    _rule_payload,
    _rules_response,
    _uuids,
)

BASE_KEYS = ("last_done_on", "last_done_odometer", "next_due_on", "next_due_odometer")
OWN_CHOICES = ("keep", "replace")
# What needs an attention first; the state of a vehicle is the first of these its rules have.
STATES = ("required", "soon", "unknown", "ok")


class _Rights:
    """The rights to a vehicle are those of its location (§ 23.1); each location is asked once."""

    def __init__(self, actor: Actor) -> None:
        self._actor = actor
        self._known: dict[tuple[str, UUID | None], bool] = {}

    def has(self, permission: str, card: VehicleCard) -> bool:
        key = (permission, card.accounting_location_id)
        if key not in self._known:
            self._known[key] = access.RightsResolver().has_permission(
                self._actor, permission, location_id=card.accounting_location_id
            )
        return self._known[key]

    def keeps(self, cards: Iterable[VehicleCard]) -> None:
        if not all(self.has(RULES, card) for card in cards):
            raise errors.permission_denied(RULES)


def _worst(rows: list[Row]) -> str:
    states = {row.status.state for row in rows}
    return next((state for state in STATES if state in states), "ok")


def _group_rules(group: MaintenanceGroup) -> list[dict[str, Any]]:
    return [
        {
            "id": str(r.id),
            "name": r.name,
            "system_work": r.system_work_id,
            "work_id": str(r.work_id) if r.work_id else None,
            **{name: getattr(r, name) for name in maintenance.TERMS},
        }
        for r in maintenance_groups.rules_in(group)
    ]


def _group_payload(
    group: MaintenanceGroup,
    seen: list[VehicleCard],
    hidden: list[VehicleCard],
    outside: list[VehicleCard],
    rows: dict[UUID, list[Row]],
    rights: _Rights,
) -> dict[str, Any]:
    worst = [_worst(rows.get(card.id, [])) for card in seen]
    return {
        "id": str(group.id),
        "version": group.version,
        "name": group.name,
        "unit": group.unit,
        "state": group.state,
        "rules": _group_rules(group),
        "vehicle_ids": [str(card.id) for card in seen],
        "hidden": len(hidden),
        "counts": {state: worst.count(state) for state in STATES},
        "outside": len(outside),
        "changeable": all(rights.has(RULES, card) for card in [*seen, *hidden]),
    }


def _plates(cards: Iterable[VehicleCard]) -> dict[UUID, str]:
    from c4rsys.fleet.models import VehiclePlate

    ids = {card.vehicle_id: card.id for card in cards}
    return {
        ids[plate.vehicle_id]: plate.number
        for plate in VehiclePlate.objects.filter(
            vehicle_id__in=ids, valid_to__isnull=True
        ).order_by("-pk")
    }


def _overview(
    company_id: UUID, actor: Actor, only: UUID | None = None
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The groups; for one of them its vehicles too."""
    groups = [g for g in maintenance_groups.groups_of(company_id) if only is None or g.id == only]
    of = maintenance_groups.group_ids(company_id)
    rights = _Rights(actor)
    cards = list(maintenance_groups.kept_cards(company_id))
    known = {group.id for group in groups}
    seen = {g.id: [c for c in cards if of.get(c.id) == g.id] for g in groups}
    visible = [c for c in cards if rights.has("vehicle.view", c)]
    outside = maintenance_groups.outside(visible, of)
    members = [c for c in visible if of.get(c.id) in known]
    rows = maintenance_groups.rows_of(company_id, groups, members)
    payload = [
        _group_payload(
            g,
            [c for c in seen[g.id] if rights.has("vehicle.view", c)],
            [c for c in seen[g.id] if not rights.has("vehicle.view", c)],
            outside.get(g.id, []),
            rows,
            rights,
        )
        for g in groups
    ]
    if only is None:
        return payload, {}
    offered = outside.get(only, [])
    plates = _plates([*members, *offered])
    odometers = _odometers(members)
    return payload, {
        "vehicles": [
            {
                **_vehicle(card, plates),
                "odometer": odometers.get(card.id),
                "rules": [
                    {
                        **_rule_payload(row.rule, row.status),
                        "group_rule_id": str(row.group_rule.id),
                    }
                    for row in rows.get(card.id, [])
                ],
            }
            for card in members
        ],
        "offered": [_vehicle(card, plates) for card in offered],
    }


def _odometers(cards: list[VehicleCard]) -> dict[UUID, str | None]:
    from c4rsys.fleet import odometer

    found = odometer.current_accumulated_of([card.id for card in cards])
    return {card_id: catalog.amount_text(value) for card_id, value in found.items()}


def _vehicle(card: VehicleCard, plates: dict[UUID, str]) -> dict[str, Any]:
    return {
        "id": str(card.id),
        "name": card.name,
        "plate": plates.get(card.id, ""),
        "unit": card.odometer_unit,
    }


def _one(company_id: UUID, actor: Actor, group_id: UUID) -> dict[str, Any]:
    groups, details = _overview(company_id, actor, group_id)
    if not groups:
        raise errors.not_found()
    return {"group": groups[0], **details}


def _group_data(data: dict[str, Any]) -> maintenance_groups.GroupData:
    unit = get_str(data, "unit", max_length=2)
    if unit not in VehicleCard.OdometerUnit.values:
        raise errors.validation_error("unit")
    return maintenance_groups.GroupData(
        name=_name(data, NAME_MAX),
        unit=unit,
        rules=tuple(
            _rule_data({k: v for k, v in row.items() if k not in BASE_KEYS})
            for row in _rows(data, "rules")
        ),
    )


def _group_command_payload(data: dict[str, Any]) -> dict[str, Any]:
    keys = [key for key in RULE_KEYS if key not in BASE_KEYS]
    return {
        **_payload(data, "name", "unit", "expected_version"),
        "rules": [_payload(row, *keys) for row in _rows(data, "rules")],
    }


@require_http_methods(["GET", "POST"])
def group_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    if request.method == "GET":
        _require(actor, "vehicle.view")
        return JsonResponse({"groups": _overview(company_id, actor)[0]})
    _require(actor, RULES)
    data = parse_json(request)
    new = _group_data(data)

    def handler(ctx: CommandContext) -> CommandResult:
        group = maintenance_groups.create_group(ctx, context.company, new)
        return CommandResult(201, _one(company_id, actor, group.id))

    payload = _group_command_payload(data)
    return run_and_respond(request, "maintenance_group.create", actor, payload, handler)


@require_http_methods(["GET", "PATCH"])
def group_detail(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    if request.method == "GET":
        _require(actor, "vehicle.view")
        return JsonResponse(_one(company_id, actor, group_id))
    _require(actor, RULES)
    data = parse_json(request)
    new = _group_data(data)
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        group = maintenance_groups.locked_group(company_id, group_id, expected_version)
        maintenance_groups.change_group(ctx, group, new, _Rights(actor).keeps)
        return CommandResult(200, _one(company_id, actor, group_id))

    payload = {"group_id": str(group_id), **_group_command_payload(data)}
    return run_and_respond(request, "maintenance_group.change", actor, payload, handler)


def _archive(request: HttpRequest, cmp: str, group_id: UUID, archived: bool) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    _require(actor, RULES)
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        group = maintenance_groups.locked_group(company_id, group_id, expected_version)
        maintenance_groups.set_archived(ctx, group, archived=archived, allowed=_Rights(actor).keeps)
        return CommandResult(200, _one(company_id, actor, group_id))

    payload = {"group_id": str(group_id), "expected_version": expected_version}
    command = "maintenance_group.archive" if archived else "maintenance_group.restore"
    return run_and_respond(request, command, actor, payload, handler)


@require_POST
def group_archive(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    return _archive(request, cmp, group_id, True)


@require_POST
def group_restore(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    return _archive(request, cmp, group_id, False)


def _vehicle_ids(data: dict[str, Any]) -> tuple[UUID, ...]:
    ids = _uuids(data, "vehicle_ids")
    if not ids:
        raise errors.validation_error("vehicle_ids", code="FIELD_REQUIRED")
    return ids


@require_POST
def group_add(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    """Puts vehicles into the group; `own_rules` — what stays when a vehicle has an own rule of
    the same work, `move` — that a vehicle of another group is moved here."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    _require(actor, RULES)
    data = parse_json(request)
    ids = _vehicle_ids(data)
    own = data.get("own_rules") or None
    if own is not None and own not in OWN_CHOICES:
        raise errors.validation_error("own_rules")
    move = data.get("move", False)
    if not isinstance(move, bool):
        raise errors.validation_error("move")

    def handler(ctx: CommandContext) -> CommandResult:
        group = maintenance_groups.locked_group(company_id, group_id)
        maintenance_groups.add_vehicles(
            ctx, group, ids, own=own, move=move, allowed=_Rights(actor).keeps
        )
        return CommandResult(200, _one(company_id, actor, group_id))

    payload = {"group_id": str(group_id), **_payload(data, "vehicle_ids", "own_rules", "move")}
    return run_and_respond(request, "maintenance_group.add", actor, payload, handler)


@require_POST
def group_remove(request: HttpRequest, cmp: str, group_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    _require(actor, RULES)
    data = parse_json(request)
    ids = _vehicle_ids(data)

    def handler(ctx: CommandContext) -> CommandResult:
        group = maintenance_groups.locked_group(company_id, group_id)
        maintenance_groups.remove_vehicles(ctx, group, ids, _Rights(actor).keeps)
        return CommandResult(200, _one(company_id, actor, group_id))

    payload = {"group_id": str(group_id), **_payload(data, "vehicle_ids")}
    return run_and_respond(request, "maintenance_group.remove", actor, payload, handler)


# --- One vehicle ----------------------------------------------------------------------------------


@require_GET
def vehicle_ready_rules(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """What the rules of the vehicle may be taken from: the groups and the vehicles that have
    rules, those of the same model first."""
    from c4rsys.fleet import services as fleet

    context, actor = _actor(request, cmp)
    company_id = context.company.id
    _require(actor, RULES)
    ready = maintenance_groups.ready_for(company_id, fleet.get_card(company_id, card_id))
    rights = _Rights(actor)
    seen = [(card, alike) for card, alike in ready.vehicles if rights.has("vehicle.view", card)]
    plates = _plates(card for card, _ in seen)
    return JsonResponse(
        {
            "groups": [
                {
                    "id": str(group.id),
                    "name": group.name,
                    "unit": group.unit,
                    "rules": _group_rules(group),
                    "same_model": alike,
                }
                for group, alike in ready.groups
            ],
            "vehicles": [{**_vehicle(card, plates), "same_model": alike} for card, alike in seen],
        }
    )


@require_POST
def rule_give_back(request: HttpRequest, cmp: str, rule_id: UUID) -> JsonResponse:
    """The rule of the group instead of the own one of the vehicle."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    _require(actor, RULES)
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        rule = maintenance.locked_rule(company_id, rule_id, expected_version)
        card = maintenance.lock_vehicle(company_id, rule.vehicle_card_id)
        maintenance_groups.give_back(ctx, rule, card)
        return CommandResult(200, _rules_response(company_id, card.id))

    payload = {"rule_id": str(rule_id), "expected_version": expected_version}
    return run_and_respond(request, "maintenance_rule.give_back", actor, payload, handler)


@require_POST
def vehicle_last_done(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """When the works of the rules were done last — for several rules at once."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    _require(actor, RECORD)
    data = parse_json(request)
    rows = [
        (
            _required_uuid(row, "rule_id"),
            get_int(row, "expected_version"),
            _day(row, "last_done_on"),
            _amount(row, "last_done_odometer", places=1),
        )
        for row in _rows(data, "items")
    ]
    if not rows:
        raise errors.validation_error("items", code="FIELD_REQUIRED")

    def handler(ctx: CommandContext) -> CommandResult:
        maintenance.lock_vehicle(company_id, card_id)
        maintenance.record_last_done(ctx, company_id, card_id, rows)
        return CommandResult(200, _rules_response(company_id, card_id))

    payload = {"vehicle_card_id": str(card_id), **_payload(data, "items")}
    return run_and_respond(request, "maintenance_rule.last_done", actor, payload, handler)
