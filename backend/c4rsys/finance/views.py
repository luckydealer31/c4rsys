"""HTTP API of finance: accounts and their records, articles, payments (ТЗ гл. 17, § 22.1.7,
§ 23.1.11–23.1.12, § 23.7.1)."""

from datetime import UTC, date, datetime, time
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.http import HttpRequest, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods, require_POST

from c4rsys.accounts.middleware import require_user
from c4rsys.accounts.models import UserAccount
from c4rsys.companies import access
from c4rsys.companies import services as companies
from c4rsys.companies.views import run_and_respond
from c4rsys.finance import (
    articles,
    bank_transfers,
    deposits,
    payments,
    rates,
    records,
    services,
    settlements,
    transfers,
)
from c4rsys.finance.models import CashAccount, FinanceArticle, MoneyMovement, Transfer
from c4rsys.parties import services as parties
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.platform.models import Currency
from c4rsys.platform.money import round_money
from c4rsys.recognition import services as reader

MANAGE = "finance.cash_account.manage"
RECEIVE = "finance.payment.receive"
VIEW = "finance.account.view"
INCOME = "finance.income.record"
PAYOUT = "finance.payout"
ARTICLES = "finance.article.manage"
TRANSFER = "finance.transfer"
RATE = "finance.rate.override"
ACCOUNT_RIGHTS = (MANAGE, RECEIVE, VIEW, INCOME, PAYOUT, TRANSFER)
NAME_MAX = 150
NOTE_MAX = 500


def _account_payload(
    account: CashAccount, balance: Decimal | None = None, *, with_balance: bool = False
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "id": str(account.id),
        "name": account.name,
        "type": account.type,
        "currency": account.currency_id,
        "state": account.state,
        "version": account.version,
    }
    if with_balance:
        places = Currency.objects.get(code=account.currency_id).minor_units
        payload["balance"] = str(round_money(balance or Decimal(0), places))
    return payload


def _actor(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    user, session = require_user(request)
    context = companies.resolve_company(user, cmp, session.id)
    return context, companies.company_actor(user, context, session.id)


def _visible(actor: Actor, account_id: UUID) -> bool:
    """An account is visible within the scope of the employee's finance rights (decision
    22.10.2026): managing accounts, receiving payments, viewing, recording money."""
    resolver = access.RightsResolver()
    return any(resolver.has_permission(actor, p, resource_id=account_id) for p in ACCOUNT_RIGHTS)


def _can(actor: Actor, permission: str, account_id: UUID | None = None) -> bool:
    return access.RightsResolver().has_permission(actor, permission, resource_id=account_id)


def _require_manage(actor: Actor, account_id: UUID) -> None:
    if not _visible(actor, account_id):
        raise errors.not_found()
    if not access.RightsResolver().has_permission(actor, MANAGE, resource_id=account_id):
        raise errors.permission_denied(MANAGE)


@require_http_methods(["GET", "POST"])
def account_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    if request.method == "GET":
        # The balance is shown to those who may view the account's money (§ 23.2.7).
        balances = records.balances(context.company.id)
        items = []
        valued = []
        for account in services.accounts_of(context.company.id):
            if not _visible(actor, account.id):
                continue
            shown = _can(actor, VIEW, account.id)
            items.append(_account_payload(account, balances.get(account.id), with_balance=shown))
            if shown:
                valued.append((account.currency_id, balances.get(account.id) or Decimal(0)))
        body: dict[str, Any] = {"cash_accounts": items}
        # Any currency may be chosen for the common balance; the main one by default (§ 17.1.2).
        main = request.GET.get("total_currency", "").upper() or context.company.main_currency_id
        if main and not Currency.objects.filter(code=main).exists():
            raise errors.validation_error("total_currency", code="CURRENCY_INVALID")
        if valued and main:
            # The common balance in the main currency by the current rates; it does not change
            # the currencies of accounts (§ 17.1.2, § 17.1.5).
            total = records.total(valued, main)
            body["total"] = {
                "amount": str(total.amount),
                "currency": total.currency,
                "missing": list(total.missing),
                "rates_at": total.fetch.fetched_at.isoformat() if total.fetch else None,
                "stale": total.stale,
            }
        return JsonResponse(body)

    if not access.RightsResolver().has_permission(actor, MANAGE):
        raise errors.permission_denied(MANAGE)
    data = parse_json(request)
    account_type = get_str(data, "type", max_length=10)
    if account_type not in CashAccount.Type.values:
        raise errors.validation_error("type")
    new = services.NewAccount(
        name=get_str(data, "name", max_length=NAME_MAX),
        type=account_type,
        currency=get_str(data, "currency", max_length=3, required=False).upper(),
    )

    def handler(ctx: CommandContext) -> CommandResult:
        account = services.create_account(ctx, context.company, new)
        # The new account must be within the creator's own access (§ 23.1.11–23.1.12).
        if not access.RightsResolver().has_permission(actor, MANAGE, resource_id=account.id):
            raise errors.permission_denied(MANAGE)
        return CommandResult(201, {"cash_account": _account_payload(account)})

    payload = {
        "name": new.name,
        "type": new.type,
        "currency": new.currency,
    }
    return run_and_respond(request, "cash_account.create", actor, payload, handler)


@require_http_methods(["PATCH"])
def account_detail(request: HttpRequest, cmp: str, account_id: UUID) -> JsonResponse:
    """Renaming; currency, type and scope do not change (decision 22.10.2026)."""
    context, actor = _actor(request, cmp)
    _require_manage(actor, account_id)
    data = parse_json(request)
    name = get_str(data, "name", max_length=NAME_MAX)
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        account = services.rename_account(
            ctx, context.company.id, account_id, name, expected_version
        )
        return CommandResult(200, {"cash_account": _account_payload(account)})

    payload = {"account_id": str(account_id), "name": name, "expected_version": expected_version}
    return run_and_respond(request, "cash_account.rename", actor, payload, handler)


@require_POST
def account_archive(request: HttpRequest, cmp: str, account_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require_manage(actor, account_id)
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        account = services.archive_account(ctx, context.company.id, account_id, expected_version)
        return CommandResult(200, {"cash_account": _account_payload(account)})

    payload = {"account_id": str(account_id), "expected_version": expected_version}
    return run_and_respond(request, "cash_account.archive", actor, payload, handler)


# --- Payments (§ 12.2.5, § 17.2) ------------------------------------------------------------


def _amount(value: Any, field: str, places: int) -> Decimal:
    """A positive decimal string or integer within the minor units of the currency."""
    if isinstance(value, bool) or not isinstance(value, str | int):
        raise errors.validation_error(field, code="AMOUNT_INVALID")
    try:
        number = Decimal(str(value).strip())
    except InvalidOperation as exc:
        raise errors.validation_error(field, code="AMOUNT_INVALID") from exc
    exponent = number.as_tuple().exponent
    if not number.is_finite() or number <= 0:
        raise errors.validation_error(field, code="AMOUNT_INVALID")
    if isinstance(exponent, int) and -exponent > places:
        raise errors.validation_error(field, code="AMOUNT_TOO_PRECISE", max_places=places)
    return number


def _rate(value: Any, field: str) -> Decimal | None:
    """An optional manual exchange rate: positive, up to 12 decimal places (§ 17.1.8)."""
    if value in (None, ""):
        return None
    return _amount(value, field, rates.RATE_PLACES)


def _wanted_currency(value: Any, field: str) -> str | None:
    """The currency of the order's charges that a part of a payment settles; optional."""
    if value in (None, ""):
        return None
    if not isinstance(value, str) or len(value.strip()) != 3:
        raise errors.validation_error(field, code="CURRENCY_INVALID")
    return value.strip().upper()


def _uuid(value: Any, field: str) -> UUID:
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise errors.validation_error(field) from exc


def _optional_uuid(data: dict[str, Any], field: str) -> UUID | None:
    value = data.get(field)
    return None if value in (None, "") else _uuid(value, field)


def _currency(data: dict[str, Any]) -> Currency:
    code = get_str(data, "currency", max_length=3).upper()
    currency = Currency.objects.filter(code=code).first()
    if currency is None:
        raise errors.validation_error("currency", code="CURRENCY_INVALID")
    return currency


def _movement_payload(movement: MoneyMovement) -> dict[str, Any]:
    places = Currency.objects.get(code=movement.currency_id).minor_units
    return {
        "id": str(movement.id),
        "number": movement.number,
        "kind": movement.kind,
        "direction": movement.direction,
        "cash_account_id": str(movement.cash_account_id),
        # The current client after a correction (§ 17.2.12).
        "client_id": _optional_str(settlements.client_of(movement)),
        "client_changed": movement.client_changes.exists(),
        "counterparty_id": str(movement.counterparty_id) if movement.counterparty_id else None,
        "article_id": str(movement.article_id) if movement.article_id else None,
        # A reversal names the record it cancels; a reversed record names its reversal.
        "reverses_id": str(movement.reverses_id) if movement.reverses_id else None,
        "reversed_by_id": _reversal_of(movement),
        "reason": movement.reason,
        "funds_amount": _rounded(movement.funds_amount, movement.funds_currency_id),
        "funds_currency": movement.funds_currency_id,
        "applied_rate": str(movement.applied_rate) if movement.applied_rate is not None else None,
        "supplier_links": [
            {
                "purchase_id": str(link.purchase_id) if link.purchase_id else None,
                "receipt_id": str(link.receipt_id) if link.receipt_id else None,
                "amount": str(round_money(link.amount, places)),
                "state": link.state,
            }
            for link in movement.supplier_allocations.order_by("created_at")
        ],
        "shares": [
            {
                "vehicle_id": str(share.vehicle_id) if share.vehicle_id else None,
                "order_id": str(share.order_id) if share.order_id else None,
                "amount": str(round_money(share.amount, places)),
            }
            for share in movement.shares.filter(state="active").order_by("created_at")
        ],
        "location_id": str(movement.location_id) if movement.location_id else None,
        "context_id": str(movement.context_id) if movement.context_id else None,
        "vehicle_id": str(movement.vehicle_id) if movement.vehicle_id else None,
        "note": movement.note,
        "amount": str(round_money(movement.amount, places)),
        "currency": movement.currency_id,
        "state": movement.state,
        "method": movement.method,
        "posted_at": movement.posted_at.isoformat() if movement.posted_at else None,
        "allocations": [
            {
                "id": str(a.id),
                "order_id": str(a.order_id),
                "amount": str(round_money(a.amount, places)),
                "purpose": a.purpose,
                "state": a.state,
                # What it settles in the order's currency when that differs (§ 17.1.4).
                "settled_amount": str(a.settled_amount) if a.settled_amount is not None else None,
                "settled_currency": a.settled_currency_id,
                "applied_rate": str(a.applied_rate) if a.applied_rate is not None else None,
            }
            for a in movement.allocations.order_by("created_at")
        ],
        "transfer": _transfer_side(movement),
    }


def _optional_str(value: UUID | None) -> str | None:
    return str(value) if value else None


def _rounded(amount: Decimal | None, currency: str | None) -> str | None:
    if amount is None or currency is None:
        return None
    return str(round_money(amount, Currency.objects.get(code=currency).minor_units))


def _reversal_of(movement: MoneyMovement) -> str | None:
    reversal = MoneyMovement.objects.filter(reverses=movement).values_list("id", flat=True).first()
    return str(reversal) if reversal else None


def _transfer_side(movement: MoneyMovement) -> dict[str, Any] | None:
    """The other account and the rate of a transfer (§ 17.1.6)."""
    if movement.kind != MoneyMovement.Kind.TRANSFER:
        return None
    transfer = Transfer.objects.select_related("out_movement", "in_movement").get(
        Q(out_movement=movement) | Q(in_movement=movement)
    )
    other = (
        transfer.in_movement if transfer.out_movement_id == movement.id else transfer.out_movement
    )
    places = Currency.objects.get(code=other.currency_id).minor_units
    return {
        "id": str(transfer.id),
        "other_account_id": str(other.cash_account_id),
        "other_amount": str(round_money(other.amount, places)),
        "other_currency": other.currency_id,
        "applied_rate": str(transfer.applied_rate),
        "suggested_rate": str(transfer.suggested_rate) if transfer.suggested_rate else None,
        "rate_manual": transfer.rate_manual,
    }


def _by_transfer(data: dict[str, Any]) -> bank_transfers.Confirmation | None:
    """The slip of a bank transfer this money is recorded by, when it is (§ 25.9.4, stage 4)."""
    transfer_id = _optional_uuid(data, "bank_transfer_id")
    if transfer_id is None:
        return None
    return bank_transfers.Confirmation(transfer_id, data.get("not_a_repeat") is True)


@require_POST
def payment_cash(request: HttpRequest, cmp: str) -> JsonResponse:
    """Cash received to an account within the employee's finance.payment.receive scope."""
    context, actor = _actor(request, cmp)
    data = parse_json(request)
    account_id = _uuid(data.get("cash_account_id"), "cash_account_id")
    if not _visible(actor, account_id):
        raise errors.not_found()
    if not access.RightsResolver().has_permission(actor, RECEIVE, resource_id=account_id):
        raise errors.permission_denied(RECEIVE)
    currency_code = get_str(data, "currency", max_length=3).upper()
    currency = Currency.objects.filter(code=currency_code).first()
    if currency is None:
        raise errors.validation_error("currency", code="CURRENCY_INVALID")
    raw_allocations = data.get("allocations", [])
    if not isinstance(raw_allocations, list):
        raise errors.validation_error("allocations")
    allocations = []
    for index, item in enumerate(raw_allocations):
        where = f"allocations[{index}]"
        if not isinstance(item, dict):
            raise errors.validation_error(where)
        allocations.append(
            payments.Allocation(
                order_id=_uuid(item.get("order_id"), f"{where}.order_id"),
                amount=_amount(item.get("amount"), f"{where}.amount", currency.minor_units),
                rate=_rate(item.get("rate"), f"{where}.rate"),
                currency=_wanted_currency(item.get("currency"), f"{where}.currency"),
            )
        )
    if len({a.order_id for a in allocations}) != len(allocations):
        raise errors.validation_error("allocations", code="ORDER_DUPLICATED")
    # § 14.7.3: the employee names the deposit part of the receipt explicitly.
    raw_deposits = data.get("deposits", [])
    if not isinstance(raw_deposits, list):
        raise errors.validation_error("deposits")
    deposit_parts = []
    for index, item in enumerate(raw_deposits):
        where = f"deposits[{index}]"
        if not isinstance(item, dict):
            raise errors.validation_error(where)
        deposit_parts.append(
            deposits.Part(
                rental_id=_uuid(item.get("rental_id"), f"{where}.rental_id"),
                amount=_amount(item.get("amount"), f"{where}.amount", currency.minor_units),
                rate=_rate(item.get("rate"), f"{where}.rate"),
            )
        )
    if len({d.rental_id for d in deposit_parts}) != len(deposit_parts):
        raise errors.validation_error("deposits", code="RENTAL_DUPLICATED")
    receipt = payments.CashReceipt(
        cash_account_id=account_id,
        client_id=_uuid(data.get("client_id"), "client_id"),
        amount=_amount(data.get("amount"), "amount", currency.minor_units),
        currency=currency.code,
        allocations=tuple(allocations),
        deposit_parts=tuple(deposit_parts),
        note=get_str(data, "note", max_length=500, required=False),
    )

    may_override = _can(actor, RATE)
    by_transfer = _by_transfer(data)

    def handler(ctx: CommandContext) -> CommandResult:
        with bank_transfers.confirming(ctx, context.company.id, by_transfer) as confirmed:
            movement = payments.receive(ctx, receipt, may_override_rate=may_override)
            confirmed(movement)
        return CommandResult(201, {"payment": _movement_payload(movement)})

    payload = {
        "cash_account_id": str(account_id),
        "client_id": str(receipt.client_id),
        "amount": str(receipt.amount),
        "currency": receipt.currency,
        "allocations": [
            {
                "order_id": str(a.order_id),
                "amount": str(a.amount),
                "rate": str(a.rate) if a.rate is not None else None,
            }
            for a in receipt.allocations
        ],
        "deposits": [
            {
                "rental_id": str(d.rental_id),
                "amount": str(d.amount),
                "rate": str(d.rate) if d.rate is not None else None,
            }
            for d in deposit_parts
        ],
        "note": receipt.note,
        **(by_transfer.as_dict() if by_transfer else {}),
    }
    return run_and_respond(request, "payment.receive_cash", actor, payload, handler)


@require_http_methods(["GET"])
def payment_list(request: HttpRequest, cmp: str) -> JsonResponse:
    """Payments to accounts visible to the employee."""
    context, actor = _actor(request, cmp)
    movements = MoneyMovement.objects.filter(company=context.company)
    if request.GET.get("q", "").strip():
        # § 2.8.3: the search in the section, by the number or the id.
        from c4rsys.finance import search
        from c4rsys.platform.search import parse

        movements = search.matching(movements, parse(request.GET["q"]))
    movements = movements.order_by("-number")[:100]
    items = [_movement_payload(m) for m in movements if _visible(actor, m.cash_account_id)]
    return JsonResponse({"payments": items})


@require_http_methods(["GET"])
def client_balance(request: HttpRequest, cmp: str, client_id: UUID) -> JsonResponse:
    """Settlement balance of the client (§ 6.7.2): positive — advance or overpayment, negative —
    debt; with available funds and unpaid charges, whose difference it is (§ 17.2.13). Visible
    to those who may find the client."""
    context, actor = _actor(request, cmp)
    resolver = access.RightsResolver()
    if not any(resolver.has_permission(actor, p) for p in ("client.find", "client.list")):
        raise errors.permission_denied("client.find")
    parties.get_client(context.company.id, client_id)
    figures = settlements.client_figures(context.company.id, client_id)

    def money(amounts: dict[str, Decimal]) -> dict[str, str]:
        places = {c.code: c.minor_units for c in Currency.objects.filter(code__in=amounts)}
        return {c: str(round_money(v, places[c])) for c, v in sorted(amounts.items())}

    return JsonResponse(
        {
            "balance": money(figures.balance),
            "available": money(figures.available),
            "unpaid": money(figures.unpaid),
            # Held apart from the balance and not available (§ 6.7.2).
            "deposit_held": money(deposits.held_by_client(context.company.id, client_id)),
            # By rentals: how much is held and when the hold ends — empty until the rental is
            # returned or when no term is set.
            "deposits": [
                {
                    "rental_id": str(rental_id),
                    "currency": data.currency,
                    "held": money({data.currency: data.held})[data.currency],
                    "hold_days": data.hold_days,
                    "release_at": data.release_at.isoformat() if data.release_at else None,
                }
                for rental_id, data in deposits.held_rentals_of_client(
                    context.company.id, client_id
                )
            ],
        }
    )


# --- Money of an account (§ 17.2.1, § 22.1.7) -----------------------------------------------


@require_http_methods(["GET"])
def account_records(request: HttpRequest, cmp: str, account_id: UUID) -> JsonResponse:
    """Balance and posted records of one account."""
    context, actor = _actor(request, cmp)
    if not _visible(actor, account_id):
        raise errors.not_found()
    if not _can(actor, VIEW, account_id):
        raise errors.permission_denied(VIEW)
    account = services.get_account(context.company.id, account_id)
    balance = records.balances(context.company.id).get(account.id)
    movements = records.movements_of(context.company.id, account.id)[:200]
    return JsonResponse(
        {
            "cash_account": _account_payload(account, balance, with_balance=True),
            "records": [_movement_payload(m) for m in movements],
        }
    )


@require_POST
def account_opening(request: HttpRequest, cmp: str, account_id: UUID) -> JsonResponse:
    """Initial balance: part of setting up the account (§ 22.1.7), so it needs the right to
    manage accounts."""
    context, actor = _actor(request, cmp)
    _require_manage(actor, account_id)
    data = parse_json(request)
    currency = _currency(data)
    amount = _amount(data.get("amount"), "amount", currency.minor_units)

    def handler(ctx: CommandContext) -> CommandResult:
        movement = records.set_opening(ctx, context.company.id, account_id, amount, currency.code)
        return CommandResult(201, {"record": _movement_payload(movement)})

    payload = {"account_id": str(account_id), "amount": str(amount), "currency": currency.code}
    return run_and_respond(request, "cash_account.set_opening", actor, payload, handler)


@require_POST
def money_record(request: HttpRequest, cmp: str) -> JsonResponse:
    """A receipt (`in`, finance.income.record) or payout (`out`, finance.payout) entered by hand,
    in the scope of the chosen account (§ 17.2.7, § 23.7.1–23.7.2)."""
    context, actor = _actor(request, cmp)
    data = parse_json(request)
    direction = get_str(data, "direction", max_length=3)
    if direction not in MoneyMovement.Direction.values:
        raise errors.validation_error("direction")
    account_id = _uuid(data.get("cash_account_id"), "cash_account_id")
    if not _visible(actor, account_id):
        raise errors.not_found()
    permission = INCOME if direction == MoneyMovement.Direction.IN else PAYOUT
    if not _can(actor, permission, account_id):
        raise errors.permission_denied(permission)
    currency = _currency(data)
    record = records.ManualRecord(
        cash_account_id=account_id,
        direction=direction,
        amount=_amount(data.get("amount"), "amount", currency.minor_units),
        currency=currency.code,
        article_id=_uuid(data.get("article_id"), "article_id"),
        client_id=_optional_uuid(data, "client_id"),
        counterparty_id=_optional_uuid(data, "counterparty_id"),
        location_id=_optional_uuid(data, "location_id"),
        context_id=_optional_uuid(data, "context_id"),
        vehicle_id=_optional_uuid(data, "vehicle_id"),
        note=get_str(data, "note", max_length=NOTE_MAX, required=False),
    )

    by_transfer = _by_transfer(data)

    def handler(ctx: CommandContext) -> CommandResult:
        with bank_transfers.confirming(ctx, context.company.id, by_transfer) as confirmed:
            movement = records.record_manual(ctx, context.company.id, record)
            confirmed(movement)
        return CommandResult(201, {"record": _movement_payload(movement)})

    def optional(value: UUID | None) -> str | None:
        return str(value) if value else None

    payload = {
        "cash_account_id": str(account_id),
        "direction": direction,
        "amount": str(record.amount),
        "currency": record.currency,
        "article_id": str(record.article_id),
        "client_id": optional(record.client_id),
        "counterparty_id": optional(record.counterparty_id),
        "location_id": optional(record.location_id),
        "context_id": optional(record.context_id),
        "vehicle_id": optional(record.vehicle_id),
        "note": record.note,
        **(by_transfer.as_dict() if by_transfer else {}),
    }
    return run_and_respond(request, "money.record", actor, payload, handler)


# --- Income and expense articles (§ 17.2.8) -------------------------------------------------


def _article_payload(article: FinanceArticle, used: set[UUID]) -> dict[str, Any]:
    return {
        "id": str(article.id),
        "kind": article.kind,
        # The interface translates a starting article by its code while `name` is empty.
        "code": article.code or None,
        "name": article.name or None,
        "state": article.state,
        "used": article.id in used,
        "version": article.version,
    }


def _require_articles(actor: Actor) -> None:
    if not _can(actor, ARTICLES):
        raise errors.permission_denied(ARTICLES)


@require_http_methods(["GET", "POST"])
def article_list(request: HttpRequest, cmp: str) -> JsonResponse:
    """Articles are seen by those with any finance right; managed with finance.article.manage."""
    context, actor = _actor(request, cmp)
    if request.method == "GET":
        if not any(_can(actor, p) for p in (*ACCOUNT_RIGHTS, ARTICLES)):
            raise errors.permission_denied(ARTICLES)
        used = articles.used_ids(context.company.id)
        items = [_article_payload(a, used) for a in articles.articles_of(context.company.id)]
        return JsonResponse({"articles": items})

    _require_articles(actor)
    data = parse_json(request)
    kind = get_str(data, "kind", max_length=10)
    if kind not in FinanceArticle.Kind.values:
        raise errors.validation_error("kind")
    name = get_str(data, "name", max_length=NAME_MAX)

    def handler(ctx: CommandContext) -> CommandResult:
        article = articles.create_article(ctx, context.company.id, kind, name)
        return CommandResult(201, {"article": _article_payload(article, set())})

    return run_and_respond(
        request, "finance_article.create", actor, {"kind": kind, "name": name}, handler
    )


@require_http_methods(["PATCH", "DELETE"])
def article_detail(request: HttpRequest, cmp: str, article_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require_articles(actor)
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    company_id = context.company.id

    if request.method == "DELETE":

        def delete(ctx: CommandContext) -> CommandResult:
            articles.delete_article(ctx, company_id, article_id, expected_version)
            return CommandResult(200, {"deleted": True})

        payload = {"article_id": str(article_id), "expected_version": expected_version}
        return run_and_respond(request, "finance_article.delete", actor, payload, delete)

    name = get_str(data, "name", max_length=NAME_MAX)

    def rename(ctx: CommandContext) -> CommandResult:
        article = articles.rename_article(ctx, company_id, article_id, name, expected_version)
        return CommandResult(200, {"article": _article_payload(article, set())})

    payload = {"article_id": str(article_id), "name": name, "expected_version": expected_version}
    return run_and_respond(request, "finance_article.rename", actor, payload, rename)


def _article_state(request: HttpRequest, cmp: str, article_id: UUID, state: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _require_articles(actor)
    expected_version = get_int(parse_json(request), "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        article = articles.set_state(ctx, context.company.id, article_id, state, expected_version)
        used = articles.used_ids(context.company.id)
        return CommandResult(200, {"article": _article_payload(article, used)})

    payload = {"article_id": str(article_id), "state": state, "expected_version": expected_version}
    return run_and_respond(request, f"finance_article.set_{state}", actor, payload, handler)


@require_POST
def article_archive(request: HttpRequest, cmp: str, article_id: UUID) -> JsonResponse:
    return _article_state(request, cmp, article_id, FinanceArticle.State.ARCHIVED)


@require_POST
def article_restore(request: HttpRequest, cmp: str, article_id: UUID) -> JsonResponse:
    return _article_state(request, cmp, article_id, FinanceArticle.State.ACTIVE)


# --- Exchange rates and transfers (§ 17.1) --------------------------------------------------


@require_http_methods(["GET"])
def rate_suggestion(request: HttpRequest, cmp: str) -> JsonResponse:
    """The rate offered for an operation (§ 17.1.8): the last system rate, its time and source,
    and whether it is outdated; `rate` is null when there is none. `may_override` tells the
    interface whether the employee may enter another rate (§ 23.7.6)."""
    _, actor = _actor(request, cmp)
    if not any(_can(actor, p) for p in ACCOUNT_RIGHTS):
        raise errors.permission_denied(VIEW)
    codes = []
    for field in ("from", "to"):
        code = request.GET.get(field, "").upper()
        if not Currency.objects.filter(code=code).exists():
            raise errors.validation_error(field, code="CURRENCY_INVALID")
        codes.append(code)
    suggestion = rates.suggest(codes[0], codes[1])
    latest = rates.latest_fetch()
    return JsonResponse(
        {
            "from": codes[0],
            "to": codes[1],
            "rate": str(suggestion.rate) if suggestion else None,
            "source": suggestion.fetch.source if suggestion else None,
            "fetched_at": suggestion.fetch.fetched_at.isoformat() if suggestion else None,
            "stale": suggestion.stale if suggestion else None,
            "latest_fetch_at": latest.fetched_at.isoformat() if latest else None,
            "may_override": _can(actor, RATE),
        }
    )


@require_POST
def transfer_create(request: HttpRequest, cmp: str) -> JsonResponse:
    """A transfer between own accounts; the right covers both accounts (§ 17.1.6, § 23.2.7)."""
    context, actor = _actor(request, cmp)
    data = parse_json(request)
    from_id = _uuid(data.get("from_account_id"), "from_account_id")
    to_id = _uuid(data.get("to_account_id"), "to_account_id")
    for account_id in (from_id, to_id):
        if not _visible(actor, account_id):
            raise errors.not_found()
        if not _can(actor, TRANSFER, account_id):
            raise errors.permission_denied(TRANSFER)
    source = services.get_account(context.company.id, from_id)
    places = Currency.objects.get(code=source.currency_id).minor_units
    new = transfers.NewTransfer(
        from_account_id=from_id,
        to_account_id=to_id,
        amount=_amount(data.get("amount"), "amount", places),
        rate=_rate(data.get("rate"), "rate"),
        note=get_str(data, "note", max_length=NOTE_MAX, required=False),
    )
    may_override = _can(actor, RATE)

    def handler(ctx: CommandContext) -> CommandResult:
        transfer = transfers.create(ctx, context.company.id, new, may_override_rate=may_override)
        return CommandResult(
            201,
            {
                "out": _movement_payload(transfer.out_movement),
                "in": _movement_payload(transfer.in_movement),
            },
        )

    payload = {
        "from_account_id": str(from_id),
        "to_account_id": str(to_id),
        "amount": str(new.amount),
        "rate": str(new.rate) if new.rate is not None else None,
        "note": new.note,
    }
    return run_and_respond(request, "money.transfer", actor, payload, handler)


# --- Drafts of expenses (customer's decisions of 23.11.2026) -------------------------------------


def _draft_payload(draft: Any, authors: dict[UUID, str], user_id: UUID) -> dict[str, Any]:
    return {
        "id": str(draft.id),
        "own": draft.author_user_id == user_id,
        "author": authors.get(draft.author_user_id, ""),
        "file_id": str(draft.file_id),
        "spent_on": draft.spent_on.isoformat() if draft.spent_on else None,
        "amount": format(draft.amount.normalize(), "f") if draft.amount is not None else None,
        "currency": draft.currency,
        "seller": draft.seller,
        "purpose": draft.purpose,
        "created_at": draft.created_at.isoformat(),
    }


@require_http_methods(["GET", "POST"])
def expense_drafts(request: HttpRequest, cmp: str) -> JsonResponse:
    """The open drafts the person sees; POST — a receipt uploaded on the site (or in the window
    of the bot) is read into a new draft, as the bot does with a photo sent to the chat."""
    from c4rsys.files import services as files
    from c4rsys.files.models import StoredFile
    from c4rsys.finance import expense_drafts as drafts
    from c4rsys.finance.inbox import draft_of

    context, actor = _actor(request, cmp)
    if request.method == "POST":
        file_id = _uuid(parse_json(request).get("file_id"), "file_id")
        item = files.readable(actor.user_id, file_id)
        if (
            item is None
            or item.purpose != StoredFile.Purpose.EXPENSE_RECEIPT
            or item.uploaded_by != actor.user_id
        ):
            raise errors.validation_error("file_id", code="FILE_NOT_USABLE")
        held = draft_of(context.company.id, item)
        if held is not None:
            # Sent once more: one photo makes one draft.
            return JsonResponse({"id": str(held.id), "refusal": None})
        asker = reader.Asker(company_id=context.company.id, user_id=actor.user_id)
        refusal = None
        try:
            read = reader.read(drafts.KIND, files.content(item), item.content_type, asker)
        except errors.ApiError as exc:
            # The photo is kept all the same: the draft is filled in by hand, and why is told.
            read, refusal = drafts.Read(), {"code": exc.code, "params": exc.params}

        def create(ctx: CommandContext) -> CommandResult:
            StoredFile.objects.select_for_update().get(pk=item.id)
            if draft_of(context.company.id, item) is not None:
                raise errors.validation_error("file_id", code="FILE_NOT_USABLE")
            draft = drafts.create(ctx, context.company, item.id, read, "site")
            return CommandResult(201, {"id": str(draft.id), "refusal": refusal})

        return run_and_respond(
            request, "expense_draft.create", actor, {"file_id": str(file_id)}, create
        )
    found = list(drafts.visible(context.company.id, actor)[:200])
    authors = {
        u.id: f"{u.first_name} {u.last_name}".strip()
        for u in UserAccount.objects.filter(pk__in={d.author_user_id for d in found})
    }
    return JsonResponse({"drafts": [_draft_payload(d, authors, actor.user_id) for d in found]})


@require_http_methods(["DELETE"])
def expense_draft(request: HttpRequest, cmp: str, draft_id: UUID) -> JsonResponse:
    from c4rsys.finance import expense_drafts as drafts

    context, actor = _actor(request, cmp)

    def handler(ctx: CommandContext) -> CommandResult:
        drafts.remove(ctx, context.company.id, draft_id)
        return CommandResult(200, {"status": "removed"})

    return run_and_respond(
        request, "expense_draft.remove", actor, {"draft_id": str(draft_id)}, handler
    )


@require_POST
def expense_draft_record(request: HttpRequest, cmp: str, draft_id: UUID) -> JsonResponse:
    """The expense of a draft is recorded as a payout from the chosen account, by the rights of a
    payout (§ 23.7.1–23.7.2); the draft is closed in the same command."""
    from c4rsys.finance import expense_drafts as drafts

    context, actor = _actor(request, cmp)
    data = parse_json(request)
    account_id = _uuid(data.get("cash_account_id"), "cash_account_id")
    if not _visible(actor, account_id):
        raise errors.not_found()
    if not _can(actor, PAYOUT, account_id):
        raise errors.permission_denied(PAYOUT)
    currency = _currency(data)
    record = records.ManualRecord(
        cash_account_id=account_id,
        direction=MoneyMovement.Direction.OUT,
        amount=_amount(data.get("amount"), "amount", currency.minor_units),
        currency=currency.code,
        article_id=_uuid(data.get("article_id"), "article_id"),
        note=get_str(data, "note", max_length=NOTE_MAX, required=False),
        posted_at=_spent_at(data.get("spent_on"), context.company.timezone),
    )

    def handler(ctx: CommandContext) -> CommandResult:
        movement = drafts.record(ctx, context.company.id, draft_id, record)
        return CommandResult(201, {"record": _movement_payload(movement)})

    payload = {
        "draft_id": str(draft_id),
        "cash_account_id": str(account_id),
        "amount": str(record.amount),
        "currency": record.currency,
        "article_id": str(record.article_id),
        "spent_on": record.posted_at.isoformat() if record.posted_at else None,
        "note": record.note,
    }
    return run_and_respond(request, "expense_draft.record", actor, payload, handler)


def _spent_at(value: Any, zone: str) -> datetime | None:
    """The date of the receipt as the moment of the expense: the noon of that day in the time
    zone of the company; the date of today — now; empty — now."""
    if value in (None, ""):
        return None
    try:
        day = date.fromisoformat(str(value))
        tz = ZoneInfo(zone) if zone else UTC
    except (ValueError, KeyError) as exc:
        raise errors.validation_error("spent_on") from exc
    if day == timezone.now().astimezone(tz).date():
        return None
    return datetime.combine(day, time(12), tzinfo=tz)
