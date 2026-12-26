"""What is wrong with a vehicle, noticed by an employee (customer's decisions of 25–26.12.2026):
the list of the vehicle, the recording and the decisions of the manager. See `findings`."""

from collections.abc import Callable
from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies.models import Employment
from c4rsys.companies.views import run_and_respond
from c4rsys.files.models import StoredFile
from c4rsys.fleet import services as fleet
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.service import arrange, findings, operations
from c4rsys.service.models import ServiceFinding
from c4rsys.service.views import (
    TEXT_MAX,
    _actor,
    _can,
    _operation_for,
    _payload,
    _require,
    _text,
    _uuid,
    _uuids,
    _visible,
    findings_payload,
)

# PROPOSAL (agent): no right of its own. Whoever sees the vehicle or the service sees them;
# whoever works in the service or makes inspections records; whoever adds works decides.
VIEW = ("service.view", "vehicle.view")
RECORD = ("service.work", "service.create", "inspection.create")
DECIDE = "service.create"
KEYS = ("description", "urgency", "photos")


def _any(actor: Actor, permissions: tuple[str, ...], location_id: UUID | None) -> bool:
    return any(_can(actor, p, location_id) for p in permissions)


def _location(finding: ServiceFinding) -> UUID | None:
    if finding.operation is not None:
        return finding.operation.location_id
    return finding.vehicle_card.accounting_location_id


def _seen(actor: Actor, found: list[ServiceFinding]) -> list[ServiceFinding]:
    """Those the employee sees; the rights are asked once for a location."""
    places: dict[UUID | None, bool] = {}

    def sees(location_id: UUID | None) -> bool:
        if location_id not in places:
            places[location_id] = _any(actor, VIEW, location_id)
        return places[location_id]

    return [f for f in found if sees(_location(f)) or sees(f.vehicle_card.accounting_location_id)]


def _may_view(actor: Actor, finding: ServiceFinding) -> bool:
    return bool(_seen(actor, [finding]))


def photo_reader(user_id: UUID, item: StoredFile) -> bool:
    """A photo is read by whoever sees the finding; the client has an address of his own."""
    if item.company_id is None:
        return False
    employment = Employment.objects.filter(
        company_id=item.company_id, user_id=user_id, state=Employment.State.ACTIVE
    ).first()
    finding = findings.of_photo(item.company_id, item.id)
    if employment is None or finding is None:
        return False
    actor = Actor(user_id=user_id, company_id=item.company_id, employment_id=employment.id)
    return _may_view(actor, finding)


def _data(data: dict[str, Any]) -> findings.FindingData:
    urgency = get_str(data, "urgency", max_length=10)
    if urgency not in findings.Urgency.values:
        raise errors.validation_error("urgency", code="CHOICE_REQUIRED")
    return findings.FindingData(
        description=_text(data, "description", required=True),
        urgency=urgency,
        photos=_uuids(data, "photos"),
    )


def _one(finding: ServiceFinding) -> dict[str, Any]:
    return findings_payload(finding.company_id, [finding])[0]


def _with_operations(
    actor: Actor, company_id: UUID, found: list[ServiceFinding]
) -> list[dict[str, Any]]:
    """Outside an operation: with the service the vehicle is in or is written to already."""
    cards = [findings.main_card(f).id for f in found]
    open_ones = arrange.open_operations(company_id, set(cards))
    items = findings_payload(company_id, found)
    for card_id, item in zip(cards, items, strict=True):
        item["open_operations"] = [
            {"id": str(op.id), "number": op.number, "state": op.state}
            for op in open_ones.get(card_id, [])
            if _visible(actor, op)
        ]
    return items


@require_GET
def finding_list(request: HttpRequest, cmp: str) -> JsonResponse:
    """What is not put right, over all the vehicles the employee sees."""
    context, actor = _actor(request, cmp)
    if not _any(actor, VIEW, None):
        raise errors.permission_denied(VIEW[0])
    company_id = context.company.id
    found = _seen(actor, findings.waiting(company_id))
    return JsonResponse({"findings": _with_operations(actor, company_id, found)})


@require_http_methods(["GET", "POST"])
def vehicle_findings(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """All of the vehicle, the urgent ones first; a new one is recorded in the operation the
    vehicle is in or, without it, in the card."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    card = fleet.get_card(company_id, card_id)
    if request.method == "GET":
        if not _any(actor, VIEW, card.accounting_location_id):
            raise errors.permission_denied(VIEW[0])
        found = _seen(actor, findings.of_vehicle(company_id, card.id))
        return JsonResponse({"findings": _with_operations(actor, company_id, found)})
    body = parse_json(request)
    operation_id = _uuid(body, "operation_id", required=False)
    if operation_id is not None:
        location_id = _operation_for(context, actor, operation_id).location_id
    else:
        location_id = card.accounting_location_id
    if not _any(actor, RECORD, location_id):
        raise errors.permission_denied(RECORD[0])
    data = _data(body)

    def handler(ctx: CommandContext) -> CommandResult:
        finding = findings.record(ctx, company_id, card.id, operation_id, data)
        return CommandResult(201, {"finding": _one(finding)})

    payload = {"vehicle_card_id": str(card_id), **_payload(body, "operation_id", *KEYS)}
    return run_and_respond(request, "service_finding.record", actor, payload, handler)


Action = Callable[[CommandContext, ServiceFinding], ServiceFinding]


def _command(
    request: HttpRequest,
    cmp: str,
    finding_id: UUID,
    name: str,
    permissions: tuple[str, ...],
    prepare: Callable[[dict[str, Any]], Action],
    *keys: str,
) -> JsonResponse:
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    finding = findings.get_finding(company_id, finding_id)
    if not _may_view(actor, finding):
        raise errors.not_found()
    if not _any(actor, permissions, _location(finding)):
        raise errors.permission_denied(permissions[0])
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    action = prepare(data)

    def handler(ctx: CommandContext) -> CommandResult:
        done = action(ctx, findings.locked_finding(company_id, finding_id, expected_version))
        return CommandResult(200, {"finding": _one(findings.get_finding(company_id, done.id))})

    payload = {
        "finding_id": str(finding_id),
        "expected_version": expected_version,
        **_payload(data, *keys),
    }
    return run_and_respond(request, f"service_finding.{name}", actor, payload, handler)


@require_http_methods(["PATCH"])
def finding_detail(request: HttpRequest, cmp: str, finding_id: UUID) -> JsonResponse:
    def prepare(data: dict[str, Any]) -> Action:
        changes = _data(data)
        return lambda ctx, finding: findings.change(ctx, finding, changes)

    return _command(request, cmp, finding_id, "change", RECORD, prepare, *KEYS)


@require_POST
def finding_work(request: HttpRequest, cmp: str, finding_id: UUID) -> JsonResponse:
    """A work for the finding: `work_id` of the catalog, or `job_id` the operation has already."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id

    def prepare(data: dict[str, Any]) -> Action:
        operation_id = _uuid(data, "operation_id")
        work_id = _uuid(data, "work_id", required=False)
        job_id = _uuid(data, "job_id", required=False)
        if operation_id is None or (work_id is None) == (job_id is None):
            raise errors.validation_error("work_id", code="FIELD_REQUIRED")
        op = _operation_for(context, actor, operation_id)
        _require(actor, DECIDE, op.location_id)

        def action(ctx: CommandContext, finding: ServiceFinding) -> ServiceFinding:
            locked = operations.locked_operation(company_id, op.id)
            return findings.put_right(ctx, locked, finding, work_id=work_id, job_id=job_id)

        return action

    return _command(
        request, cmp, finding_id, "work", (DECIDE,), prepare, "operation_id", "work_id", "job_id"
    )


@require_POST
def finding_defer(request: HttpRequest, cmp: str, finding_id: UUID) -> JsonResponse:
    def prepare(data: dict[str, Any]) -> Action:
        comment = get_str(data, "comment", max_length=TEXT_MAX, required=False).strip()
        return lambda ctx, finding: findings.defer(ctx, finding, comment)

    return _command(request, cmp, finding_id, "defer", (DECIDE,), prepare, "comment")


@require_POST
def finding_close(request: HttpRequest, cmp: str, finding_id: UUID) -> JsonResponse:
    def prepare(data: dict[str, Any]) -> Action:
        reason = _text(data, "reason", required=True)
        return lambda ctx, finding: findings.close(ctx, finding, reason)

    return _command(request, cmp, finding_id, "close", (DECIDE,), prepare, "reason")


@require_POST
def finding_reopen(request: HttpRequest, cmp: str, finding_id: UUID) -> JsonResponse:
    return _command(request, cmp, finding_id, "reopen", (DECIDE,), lambda data: findings.reopen)
