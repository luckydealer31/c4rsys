"""HTTP API of sales from the warehouse through orders (ТЗ § 11.9, § 23.7.3).

Adding goods needs «Sell» in the warehouse they come from (§ 11.9.4); a new order also needs
«Create orders». Cancelling a wrongly closed sale needs the separate «Correct a closed sale».
"""

from typing import Any
from uuid import UUID

from django.db.models import Q
from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.companies import access
from c4rsys.companies.views import run_and_respond
from c4rsys.fleet import services as fleet
from c4rsys.orders import services as orders
from c4rsys.orders.models import Order
from c4rsys.parties import services as clients
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext, CommandResult
from c4rsys.platform.http import get_str, parse_json
from c4rsys.warehouse import catalog, sales, stock
from c4rsys.warehouse.models import SaleLine
from c4rsys.warehouse.operations_views import _uuids
from c4rsys.warehouse.stock_views import (
    COMMENT_MAX,
    _actor,
    _context_of,
    _has,
    _item_brief,
    _require,
    _require_in,
    _uuid,
)


def _line_payload(line: SaleLine, vehicles: dict[UUID, str]) -> dict[str, Any]:
    return {
        "id": str(line.id),
        "state": line.state,
        "context": {"id": str(line.context_id), "location_name": line.context.location.name},
        "item": _item_brief(line.item) if line.item else None,
        "vehicle": {"id": str(line.vehicle_id), "name": vehicles.get(line.vehicle_id, "")}
        if line.vehicle_id
        else None,
        # In an internal order: the vehicle of the company the goods are used on; on an own
        # one they count at the purchase cost.
        "for_vehicle": {
            "id": str(line.for_vehicle_id),
            "name": vehicles.get(line.for_vehicle_id, ""),
        }
        if line.for_vehicle_id
        else None,
        "at_cost": line.at_cost,
        "job_id": str(line.job_id) if line.job_id else None,
        "installed": sales.installed(line),
        "taken_off_at": line.taken_off_at.isoformat() if line.taken_off_at else None,
        "returned_at": line.returned_at.isoformat() if line.returned_at else None,
        "return_amount": stock.money_text(line.return_amount, line.currency)
        if line.return_amount is not None
        else None,
        "return_comment": line.return_comment,
        "asset": line.asset.public_id if line.asset else None,
        "lot": line.lot.public_id if line.lot else None,
        "packaging_quantity": str(line.packaging.quantity)
        if line.packaging and not line.opened_package_id
        else None,
        "opened": line.opened_package_id is not None,
        "quantity": str(line.quantity),
        "unit_price": stock.money_text(line.unit_price, line.currency),
        "amount": stock.money_text(line.amount, line.currency),
        "currency": line.currency,
        "created_at": line.created_at.isoformat(),
        "sold_at": line.sold_at.isoformat() if line.sold_at else None,
        "cancel_reason": line.cancel_reason,
    }


def _lines(company_id: UUID, order_id: UUID) -> dict[str, Any]:
    lines = sales.lines_of_order(company_id, order_id)
    vehicles = fleet.card_names(
        company_id,
        {card for line in lines for card in (line.vehicle_id, line.for_vehicle_id) if card},
    )
    return {"lines": [_line_payload(line, vehicles) for line in lines]}


def _order_for(request: HttpRequest, cmp: str, order_id: UUID) -> tuple[Any, Any, Order]:
    context, actor = _actor(request, cmp)
    order = orders.get_order(context.company.id, order_id)
    return context, actor, order


@require_POST
def start(request: HttpRequest, cmp: str) -> JsonResponse:
    """A new order for a sale from the warehouse to the chosen client (decision of 25.10.2026),
    or an internal one for goods used on a vehicle of the company (customer's decision of
    22.11.2026; PROPOSAL: the right to issue from the warehouse, as the consumption on a vehicle
    it replaces)."""
    context, actor = _actor(request, cmp)
    _require(actor, "order.create")
    data = parse_json(request)
    if data.get("internal") is True:
        _require(actor, "warehouse.issue")

        def internal(ctx: CommandContext) -> CommandResult:
            order = sales.start_internal_order(ctx, context.company, actor.employment_id)
            return CommandResult(201, {"order": {"id": str(order.id), "number": order.number}})

        return run_and_respond(
            request, "warehouse.start_internal", actor, {"internal": True}, internal
        )
    _require(actor, "warehouse.sell")
    client_id = _uuid(data.get("client_id"), "client_id")
    if client_id is None:
        raise errors.validation_error("client_id", code="FIELD_REQUIRED")
    clients.get_client(context.company.id, client_id)

    def handler(ctx: CommandContext) -> CommandResult:
        order = sales.start_order(ctx, context.company, client_id, actor.employment_id)
        return CommandResult(201, {"order": {"id": str(order.id), "number": order.number}})

    return run_and_respond(
        request, "warehouse.start_sale", actor, {"client_id": str(client_id)}, handler
    )


@require_GET
def open_orders(request: HttpRequest, cmp: str) -> JsonResponse:
    """Open client orders goods can be added to: the newest first, found by the number, by the
    name of the client or by a phone; each with the phone, the date and the vehicles of its
    rentals and services, so that it is told from the others (customer's decision of
    22.11.2026)."""
    from c4rsys.rentals import rentals
    from c4rsys.service import operations as service

    context, actor = _actor(request, cmp)
    # Internal orders — for goods used on a vehicle of the company — are listed with them for
    # who may issue from the warehouse (customer's decision of 22.11.2026).
    internal = _has_any(actor, "warehouse.issue")
    if not internal:
        _require(actor, "warehouse.sell")
    company_id = context.company.id
    query = orders.orders_of(company_id).filter(state=Order.State.OPEN)
    of_clients = Q(client__isnull=False, is_internal=False)
    if not _has_any(actor, "warehouse.sell"):
        query = query.filter(is_internal=True)
    elif internal:
        query = query.filter(of_clients | Q(is_internal=True))
    else:
        query = query.filter(of_clients)
    text = request.GET.get("q", "").strip()[:100]
    if text:
        match = (
            Q(client__first_name__icontains=text)
            | Q(client__last_name__icontains=text)
            | Q(client__company_name__icontains=text)
        )
        digits = "".join(ch for ch in text if ch.isdigit())
        if digits:
            match |= Q(client__contacts__value_normalized__contains=digits)
            if digits == text:
                match |= Q(number=int(digits))
        query = query.filter(match).distinct()
    found = list(query.select_related("client")[:100])
    ids = {o.id for o in found}
    cards: dict[UUID, set[UUID]] = {}
    used: dict[UUID, set[UUID]] = {}
    for order_id, card_id in SaleLine.objects.filter(
        company_id=company_id,
        order_id__in=ids,
        for_vehicle__isnull=False,
        state=SaleLine.State.RESERVED,
    ).values_list("order_id", "for_vehicle_id"):
        used.setdefault(order_id, set()).add(card_id)
    for part in (
        rentals.vehicles_of_orders(company_id, ids),
        service.vehicles_of_orders(company_id, ids),
        used,
    ):
        for order_id, of_order in part.items():
            cards.setdefault(order_id, set()).update(of_order)
    names = fleet.card_names(company_id, {card for of_order in cards.values() for card in of_order})
    phones = clients.phones_of(company_id, {o.client_id for o in found if o.client_id})
    return JsonResponse(
        {
            "orders": [
                {
                    "id": str(o.id),
                    "number": o.number,
                    "client": clients.display_name(o.client) if o.client else "",
                    "internal": o.is_internal,
                    "phone": phones.get(o.client_id, "") if o.client_id else "",
                    "created_at": o.created_at.isoformat(),
                    "vehicles": sorted(
                        names[card] for card in cards.get(o.id, ()) if card in names
                    ),
                }
                for o in found
            ]
        }
    )


@require_http_methods(["GET", "POST"])
def order_lines(request: HttpRequest, cmp: str, order_id: UUID) -> JsonResponse:
    context, actor, order = _order_for(request, cmp, order_id)
    if request.method == "GET":
        if not (_has_any(actor, "order.view") or _has_any(actor, "warehouse.view")):
            raise errors.permission_denied("order.view")
        return JsonResponse(_lines(context.company.id, order.id))
    data = parse_json(request)
    context_id = _uuid(data.get("context_id"), "context_id")
    if context_id is None:
        raise errors.validation_error("context_id", code="FIELD_REQUIRED")
    # Goods of an internal order are used on a vehicle of the company: the right to issue
    # from the warehouse (PROPOSAL), not the right to sell.
    _require_in(
        actor,
        "warehouse.issue" if order.is_internal else "warehouse.sell",
        _context_of(context.company.id, context_id),
    )
    value = data.get("quantity")
    sale = sales.SaleData(
        context_id=context_id,
        item_id=_uuid(data.get("item_id"), "item_id"),
        asset_ids=_uuids(data.get("asset_ids"), "asset_ids"),
        lot_id=_uuid(data.get("lot_id"), "lot_id"),
        packaging_id=_uuid(data.get("packaging_id"), "packaging_id"),
        opened_package_id=_uuid(data.get("opened_package_id"), "opened_package_id"),
        quantity=None if value in (None, "") else catalog.quantity(value, "quantity"),
        vehicle_id=_uuid(data.get("vehicle_id"), "vehicle_id"),
        confirm_expired=data.get("confirm_expired") is True,
        for_vehicle_id=_uuid(data.get("for_vehicle_id"), "for_vehicle_id"),
    )

    def handler(ctx: CommandContext) -> CommandResult:
        sales.add(ctx, context.company, order.id, sale)
        return CommandResult(201, _lines(context.company.id, order.id))

    payload = {"order_id": str(order.id), **sale.as_dict()}
    return run_and_respond(request, "warehouse.add_sale", actor, payload, handler)


def _has_any(actor: Any, permission: str) -> bool:
    return access.RightsResolver().has_permission(actor, permission)


def _line_for(context: Any, line_id: UUID, order: Order) -> SaleLine:
    line = (
        SaleLine.objects.select_related("context")
        .filter(company_id=context.company.id, pk=line_id, order=order)
        .first()
    )
    if line is None:
        raise errors.not_found()
    return line


@require_http_methods(["DELETE"])
def order_line_remove(
    request: HttpRequest, cmp: str, order_id: UUID, line_id: UUID
) -> JsonResponse:
    context, actor, order = _order_for(request, cmp, order_id)
    line = _line_for(context, line_id, order)
    right = "warehouse.issue" if order.is_internal else "warehouse.sell"
    if not _has(actor, right, line.context):
        raise errors.permission_denied(right)

    def handler(ctx: CommandContext) -> CommandResult:
        sales.remove(ctx, context.company.id, line_id)
        return CommandResult(200, _lines(context.company.id, order.id))

    return run_and_respond(
        request, "warehouse.remove_sale", actor, {"line_id": str(line_id)}, handler
    )


@require_POST
def order_line_return(
    request: HttpRequest, cmp: str, order_id: UUID, line_id: UUID
) -> JsonResponse:
    """Sold goods are taken back with a valuation (customer's decisions of 22.11.2026).
    PROPOSAL: the right «Correct a closed sale», as the cancellation of a sale."""
    context, actor, order = _order_for(request, cmp, order_id)
    line = _line_for(context, line_id, order)
    if not _has(actor, "warehouse.sale.correct", line.context):
        raise errors.permission_denied("warehouse.sale.correct")
    data = parse_json(request)
    # The valuation is in the currency of the line that was sold.
    amount = stock.money(data.get("amount"), "amount", sales._minor(line.currency))
    if amount is None:
        raise errors.validation_error("amount", code="FIELD_REQUIRED")
    comment = get_str(data, "comment", max_length=COMMENT_MAX, required=False)

    def handler(ctx: CommandContext) -> CommandResult:
        sales.return_goods(ctx, context.company, line_id, amount, comment)
        return CommandResult(200, _lines(context.company.id, order.id))

    return run_and_respond(
        request,
        "warehouse.return_sale",
        actor,
        {"line_id": str(line_id), "amount": str(amount), "comment": comment},
        handler,
    )


@require_POST
def order_line_cancel(
    request: HttpRequest, cmp: str, order_id: UUID, line_id: UUID
) -> JsonResponse:
    context, actor, order = _order_for(request, cmp, order_id)
    line = _line_for(context, line_id, order)
    if not _has(actor, "warehouse.sale.correct", line.context):
        raise errors.permission_denied("warehouse.sale.correct")
    reason = get_str(parse_json(request), "reason", max_length=COMMENT_MAX, required=False)

    def handler(ctx: CommandContext) -> CommandResult:
        sales.cancel(ctx, context.company.id, line_id, reason)
        return CommandResult(200, _lines(context.company.id, order.id))

    return run_and_respond(
        request,
        "warehouse.cancel_sale",
        actor,
        {"line_id": str(line_id), "reason": reason},
        handler,
    )
