"""HTTP API of orders: reading, manual creation, forming, the responsible employee, cancellation,
closing and reopening (ТЗ § 12.1.7, § 12.1.9–12.1.10, § 12.2, § 23.6)."""

from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Any
from uuid import UUID

from django.db.models import Q
from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.accounts.middleware import require_user
from c4rsys.companies import access, history
from c4rsys.companies import services as companies
from c4rsys.companies.views import run_and_respond
from c4rsys.orders import services
from c4rsys.orders.models import Order
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.platform.models import Currency
from c4rsys.platform.money import round_money
from c4rsys.tags import services as tags

LIST_LIMIT = 100


def _actor(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    user, session = require_user(request)
    context = companies.resolve_company(user, cmp, session.id)
    return context, companies.company_actor(user, context, session.id)


def _visible(
    actor: Actor,
    operations: list[services.OperationSummary],
    checked: dict[UUID | None, bool] | None = None,
) -> bool:
    """An order is visible with order.view in a location of one of its operations; an order
    without located operations needs order.view anywhere in the company. `checked` keeps the
    answers by location for the orders of one list (audit item 14)."""
    known = {} if checked is None else checked
    resolver = access.RightsResolver()

    def may(location_id: UUID | None) -> bool:
        if location_id not in known:
            known[location_id] = resolver.has_permission(
                actor, "order.view", location_id=location_id
            )
        return known[location_id]

    located = {op.location_id for op in operations if op.location_id is not None}
    if not located:
        return may(None)
    return any(may(x) for x in located)


def _uuid(data: dict[str, Any], key: str, *, required: bool = True) -> UUID | None:
    value = data.get(key)
    if value in (None, ""):
        if required:
            raise errors.validation_error(key, code="FIELD_REQUIRED")
        return None
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise errors.validation_error(key) from exc


def _flag(data: dict[str, Any], key: str) -> bool:
    value = data.get(key, False)
    if not isinstance(value, bool):
        raise errors.validation_error(key)
    return value


def _order_for(actor: Actor, company_id: UUID, order_id: UUID, permission: str) -> Order:
    """A visible order and a right on the whole of it."""
    order = services.get_order(company_id, order_id)
    if not services.can_view(actor, order):
        raise errors.not_found()
    if not services.has_right(actor, order, permission):
        raise errors.permission_denied(permission)
    return order


def _result(order: Order, status: int = 200) -> CommandResult:
    return CommandResult(status, {"order": _payload(order, services.operations_of(order))})


@lru_cache(maxsize=256)
def _minor_units(currency: str) -> int:
    """A currency of the system reference never changes its minor units (audit item 14)."""
    return Currency.objects.get(code=currency).minor_units


def _money(currency: str, money: services.Money) -> dict[str, str]:
    """Amounts shown with the minor units of the currency (§ 17.1.7)."""
    places = _minor_units(currency)

    def text(value: Decimal) -> str:
        return str(round_money(value, places))

    return {
        "charged": text(money.charged),
        "paid": text(money.paid),
        "to_pay": text(max(money.balance, Decimal(0))),
        "overpaid": text(max(-money.balance, Decimal(0))),
    }


def _amount(currency: str, value: Decimal) -> str:
    return str(round_money(value, _minor_units(currency)))


def _payload(
    order: Order,
    operations: list[services.OperationSummary],
    amounts: dict[str, services.Money] | None = None,
    today: date | None = None,
    estimated: dict[str, Decimal] | None = None,
) -> dict[str, Any]:
    """`amounts` and `today` — already read for a list of orders (audit item 14)."""
    if amounts is None:
        amounts = services.amounts_of(order)
    return {
        "id": str(order.id),
        "number": order.number,
        "client_id": str(order.client_id) if order.client_id else None,
        "is_internal": order.is_internal,
        "state": services.display_state(order, operations),
        "responsible_employment_id": str(order.responsible_employment_id)
        if order.responsible_employment_id
        else None,
        "created_at": order.created_at.isoformat(),
        "closed_at": order.closed_at.isoformat() if order.closed_at else None,
        "cancelled_at": order.cancelled_at.isoformat() if order.cancelled_at else None,
        "cancel_reason": order.cancel_reason,
        # § 12.2.6: the term of payment of the debt and whether the debt is overdue.
        "payment_due_on": order.payment_due_on.isoformat() if order.payment_due_on else None,
        "overdue": services.is_overdue(order, today, amounts),
        "version": order.version,
        "operations": [
            {"type": op.type, "id": str(op.id), "state": op.state, "finished": op.finished}
            for op in operations
        ],
        "closing_conditions": services.closing_conditions(operations),
        "amounts": {currency: _money(currency, m) for currency, m in sorted(amounts.items())},
        # Without a client nothing is charged; the cost of the operations is estimated (Р25).
        "estimated": {
            currency: _amount(currency, value)
            for currency, value in sorted(
                (services.estimated_of(order) if estimated is None else estimated).items()
            )
        },
    }


@require_http_methods(["GET", "POST"])
def order_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    if request.method == "POST":
        return _create(request, context, actor)
    items = []
    found = services.orders_of(context.company.id)
    client = request.GET.get("client_id")
    if client:
        # § 6.1.14: the orders of a client card and of the cards merged into it.
        from c4rsys.parties import services as clients

        try:
            client_id = UUID(client)
        except ValueError as exc:
            raise errors.validation_error("client_id") from exc
        found = found.filter(client_id__in=clients.family_ids(context.company.id, client_id))
    # § 2.8.3: the search in the section, by the number or the id.
    if request.GET.get("q", "").strip():
        from c4rsys.orders import search
        from c4rsys.platform.search import parse

        # Found by a tag of that name too (customer's decision of 17.11.2026).
        also = tags.matching_ids(context.company.id, actor.user_id, "order", request.GET["q"])
        by_text = search.matching(found, parse(request.GET["q"]))
        found = found.filter(Q(pk__in=by_text.values("pk")) | Q(pk__in=also)) if also else by_text
    # § 12.2.6: the filter of debts — any unpaid balance or the overdue one.
    debt = request.GET.get("debt", "")
    if debt not in ("", "any", "overdue"):
        raise errors.validation_error("debt")
    if debt:
        found = found.exclude(state=Order.State.CANCELLED)
        if debt == "overdue":
            found = found.filter(payment_due_on__lt=services.today_of(context.company.id))
    # Audit item 14: the operations and the amounts of the whole page are read at once.
    page = list(found[: LIST_LIMIT if not debt else LIST_LIMIT * 5])
    ids = [order.id for order in page]
    operations = services.operations_of_orders(context.company.id, ids)
    amounts = services.amounts_of_orders(context.company.id, ids)
    today = services.today_of(context.company.id)
    estimated = services.estimated_of_orders(context.company.id, page)
    checked: dict[UUID | None, bool] = {}
    for order in page:
        money = amounts[order.id]
        if debt and not (
            services.is_overdue(order, today, money)
            if debt == "overdue"
            else services.debt_of(order, money)
        ):
            continue
        if _visible(actor, operations[order.id], checked):
            items.append(_payload(order, operations[order.id], money, today, estimated[order.id]))
    return JsonResponse({"orders": items})


@require_GET
def order_detail(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    order = services.get_order(context.company.id, order_id)
    operations = services.operations_of(order)
    if not _visible(actor, operations):
        raise errors.not_found()
    return JsonResponse({"order": _payload(order, operations)})


@require_POST
def order_close(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.1.9, § 23.6.5: order.close in the locations of its operations, with debt also
    order.close_with_debt. The operations are finished in their sections by the rights of those
    sections, so closing checks no section rights (decision Р21 of 28.10.2026)."""
    context, actor = _actor(request, cmp)
    order = services.get_order(context.company.id, order_id)
    operations = services.operations_of(order)
    if not _visible(actor, operations):
        raise errors.not_found()
    resolver = access.RightsResolver()
    places = {op.location_id for op in operations}
    if not all(resolver.has_permission(actor, "order.close", location_id=x) for x in places):
        raise errors.permission_denied("order.close")
    may_close_with_debt = all(
        resolver.has_permission(actor, "order.close_with_debt", location_id=x) for x in places
    )
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        closed = services.close_order(
            ctx,
            context.company.id,
            order_id,
            expected_version,
            may_close_with_debt=may_close_with_debt,
        )
        return CommandResult(200, {"order": _payload(closed, services.operations_of(closed))})

    payload = {"order_id": str(order_id), "expected_version": expected_version}
    return run_and_respond(request, "order.close", actor, payload, handler)


@require_POST
def order_reopen(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.2.3: the closing is cancelled with the separate right «Reopen orders»."""
    context, actor = _actor(request, cmp)
    order = services.get_order(context.company.id, order_id)
    operations = services.operations_of(order)
    if not _visible(actor, operations):
        raise errors.not_found()
    resolver = access.RightsResolver()
    places = {op.location_id for op in operations}
    if not all(resolver.has_permission(actor, "order.reopen", location_id=x) for x in places):
        raise errors.permission_denied("order.reopen")
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    reason = get_str(data, "reason", max_length=2000, required=False)

    def handler(ctx: CommandContext) -> CommandResult:
        reopened = services.reopen_order(
            ctx, context.company.id, order_id, expected_version, reason
        )
        return CommandResult(200, {"order": _payload(reopened, services.operations_of(reopened))})

    payload = {"order_id": str(order_id), "expected_version": expected_version, "reason": reason}
    return run_and_respond(request, "order.reopen", actor, payload, handler)


@require_GET
def order_history(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """History tab of the order: the order, its rentals, inspections, charges and payments."""
    context, actor = _actor(request, cmp)
    order = services.get_order(context.company.id, order_id)
    if not _visible(actor, services.operations_of(order)):
        raise errors.not_found()
    # Who did what is not for everyone who sees the order (customer's decision of 16.12.2026).
    if not access.RightsResolver().has_permission(actor, "history.view"):
        raise errors.permission_denied("history.view")
    events = history.object_history(context.company.id, services.history_objects(order))
    return JsonResponse({"history": history.payload(events)})


def _create(request: HttpRequest, context: companies.CompanyContext, actor: Actor) -> JsonResponse:
    """§ 12.1.7: «Create the order», or «Save as preliminary» (decision З3)."""
    if not access.RightsResolver().has_permission(actor, "order.create"):
        raise errors.permission_denied("order.create")
    data = parse_json(request)
    client_id = _uuid(data, "client_id", required=False)
    internal = _flag(data, "internal")
    preliminary = _flag(data, "preliminary")
    if client_id is not None:
        from c4rsys.parties import services as clients

        clients.get_client(context.company.id, client_id)

    def handler(ctx: CommandContext) -> CommandResult:
        order = services.create_manual(
            ctx,
            company_id=context.company.id,
            client_id=client_id,
            internal=internal,
            preliminary=preliminary,
        )
        return _result(order, 201)

    payload = {
        "client_id": str(client_id) if client_id else None,
        "internal": internal,
        "preliminary": preliminary,
    }
    return run_and_respond(request, "order.create", actor, payload, handler)


@require_POST
def order_form(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.2.2: «Form the order»; § 23.6.5 (block 14): a right of its own. Its rental proposals
    become bookings and need «Book» there."""
    context, actor = _actor(request, cmp)
    _order_for(actor, context.company.id, order_id, "order.form")
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        return _result(services.form_order(ctx, context.company.id, order_id, expected_version))

    payload = {"order_id": str(order_id), "expected_version": expected_version}
    return run_and_respond(request, "order.form", actor, payload, handler)


@require_POST
def order_responsible(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.1.10: the responsible employee; § 23.6.5 (block 14): «Assign the responsible» is a
    right of its own (it was «Change orders» by З7, see BLOCK14_PLAN)."""
    context, actor = _actor(request, cmp)
    _order_for(actor, context.company.id, order_id, "order.assign_responsible")
    data = parse_json(request)
    employment_id = _uuid(data, "employment_id")
    if employment_id is None:
        raise RuntimeError("A required id is given")
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        order = services.set_responsible(
            ctx, context.company.id, order_id, employment_id, expected_version
        )
        return _result(order)

    payload = {
        "order_id": str(order_id),
        "employment_id": str(employment_id),
        "expected_version": expected_version,
    }
    return run_and_respond(request, "order.set_responsible", actor, payload, handler)


@require_POST
def order_client(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.1.8: the client of an order made without one is set later, with «Change orders»."""
    context, actor = _actor(request, cmp)
    _order_for(actor, context.company.id, order_id, "order.edit")
    data = parse_json(request)
    client_id = _uuid(data, "client_id")
    if client_id is None:
        raise RuntimeError("A required id is given")
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        order = services.set_client(ctx, context.company.id, order_id, client_id, expected_version)
        return _result(order)

    payload = {
        "order_id": str(order_id),
        "client_id": str(client_id),
        "expected_version": expected_version,
    }
    return run_and_respond(request, "order.set_client", actor, payload, handler)


@require_POST
def order_payment_due(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.2.6: sets, moves or removes the term of payment of the debt. PROPOSAL (block 16):
    with «Change orders» on the whole order; the reason is optional."""
    context, actor = _actor(request, cmp)
    _order_for(actor, context.company.id, order_id, "order.edit")
    data = parse_json(request)
    value = data.get("due_on")
    due_on = None
    if value not in (None, ""):
        try:
            due_on = date.fromisoformat(str(value))
        except ValueError as exc:
            raise errors.validation_error("due_on") from exc
    reason = get_str(data, "reason", max_length=2000, required=False)
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        order = services.set_payment_due(
            ctx, context.company.id, order_id, due_on, reason, expected_version
        )
        return _result(order)

    payload = {
        "order_id": str(order_id),
        "due_on": due_on.isoformat() if due_on else None,
        "reason": reason,
        "expected_version": expected_version,
    }
    return run_and_respond(request, "order.set_payment_due", actor, payload, handler)


@require_POST
def order_cancel(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    """§ 12.2.1: the whole order with the separate right «Cancel orders» (decision З4)."""
    context, actor = _actor(request, cmp)
    _order_for(actor, context.company.id, order_id, "order.cancel")
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    reason = get_str(data, "reason", max_length=2000, required=False)
    only_if_empty = data.get("only_if_empty", False)
    if not isinstance(only_if_empty, bool):
        raise errors.validation_error("only_if_empty")

    def handler(ctx: CommandContext) -> CommandResult:
        order = services.cancel_order(
            ctx,
            context.company.id,
            order_id,
            expected_version,
            reason,
            only_if_empty=only_if_empty,
        )
        return _result(order)

    payload = {
        "order_id": str(order_id),
        "expected_version": expected_version,
        "reason": reason,
        "only_if_empty": only_if_empty,
    }
    return run_and_respond(request, "order.cancel", actor, payload, handler)
