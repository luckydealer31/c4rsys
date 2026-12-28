"""Slips of bank transfers (ТЗ § 25.9.4, stage 4). A picture of a transfer is read and waits in a
list; it changes no money. The status on a picture does not prove that the money has come: an
employee with the right to record money on an account compares it with the account and records it
as any other money (`payments.receive`, `records.record_manual`), and the slip is closed with the
record in one command.

A slip sent twice is told: the same picture makes no second slip; one with the same number of the
operation is marked, and when the first is recorded already the second is recorded only after the
employee says that it is another transfer.

PROPOSAL (агент, не подтверждено): a slip is put by any employee and seen by its author and by who
may record money on an account of the company, as a draft of an expense is."""

import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, fields
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

from django.db.models import Q, QuerySet
from django.utils import timezone

from c4rsys.companies import access
from c4rsys.companies.models import Company, Employment
from c4rsys.files.models import StoredFile
from c4rsys.finance.models import BankTransfer, CashAccount, MoneyMovement
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.recognition.services import Kind

INSTRUCTION = (
    "The picture is a slip, a receipt or a screen of a bank or of a payment application about a "
    "transfer or a payment. It may be in Russian, Thai or English. Read what is written: the kind "
    "of the operation; the bank or the application that made the slip; the sender and the "
    "receiver as written; the amount of the transfer without the fee, its currency, and the fee; "
    "the date and the time; the number of the operation, also called a reference or a transaction "
    "ID, with all its signs; the account, card or phone numbers of the parties as shown, masked "
    "ones too; the purpose or the note; and the status the picture shows. "
    "Dates are given in the Gregorian calendar: a year of the Buddhist era is turned into it. "
    "Leave out whatever cannot be read with confidence: do not guess: give an empty text instead."
)
TEXTS = {
    "operation": 100,
    "bank": 200,
    "sender": 200,
    "receiver": 200,
    "operation_id": 100,
    "requisites": 300,
    "purpose": 500,
    "shown_status": 100,
}
OTHERS = {
    "amount": "a decimal number, without the fee",
    "currency": "ISO 4217",
    "fee": "a decimal number",
    "paid_on": "YYYY-MM-DD",
    "paid_at": "HH:MM, 24 hours",
}
SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": [*TEXTS, *OTHERS],
    "properties": {
        **{name: {"type": "string"} for name in TEXTS},
        **{name: {"type": "string", "description": about} for name, about in OTHERS.items()},
    },
}
MAX_AMOUNT = Decimal(10) ** 10


@dataclass(frozen=True)
class Read:
    operation: str = ""
    bank: str = ""
    sender: str = ""
    receiver: str = ""
    operation_id: str = ""
    requisites: str = ""
    purpose: str = ""
    shown_status: str = ""
    amount: Decimal | None = None
    currency: str = ""
    fee: Decimal | None = None
    paid_on: date | None = None
    paid_at: str = ""

    @property
    def empty(self) -> bool:
        return all(getattr(self, f.name) in ("", None) for f in fields(self))


def _text(value: Any, limit: int) -> str:
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def _amount(value: Any) -> Decimal | None:
    if isinstance(value, bool) or not isinstance(value, str | int | float):
        return None
    try:
        number = Decimal("".join(str(value).split()).replace(",", "."))
    except InvalidOperation:
        return None
    if not number.is_finite() or not 0 < number < MAX_AMOUNT:
        return None
    return number.quantize(Decimal("0.0001"))


def parse(answer: Any) -> Read:
    """The answer of a service, checked: a wrong value is as good as not read."""
    if not isinstance(answer, dict):
        raise errors.business_rule("RECOGNITION_FAILED")
    try:
        paid_on = date.fromisoformat(_text(answer.get("paid_on"), 10))
    except ValueError:
        paid_on = None
    paid_at = _text(answer.get("paid_at"), 5)
    currency = _text(answer.get("currency"), 10).upper()
    return Read(
        **{name: _text(answer.get(name), limit) for name, limit in TEXTS.items()},
        amount=_amount(answer.get("amount")),
        fee=_amount(answer.get("fee")),
        currency=currency if len(currency) == 3 and currency.isalpha() else "",
        paid_on=paid_on,
        paid_at=paid_at if re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", paid_at) else "",
    )


KIND = Kind("bank_transfer", INSTRUCTION, SCHEMA, parse)


# --- Who sees -------------------------------------------------------------------------------------

RECORDING = ("finance.payment.receive", "finance.income.record", "finance.payout")


def sees_all(actor: Actor) -> bool:
    """Who may record money on an active account of the company."""
    if actor.company_id is None:
        return False
    resolver = access.RightsResolver()
    accounts = CashAccount.objects.filter(
        company_id=actor.company_id, state=CashAccount.State.ACTIVE
    )
    return any(
        resolver.has_permission(actor, permission, resource_id=account.id)
        for account in accounts
        for permission in RECORDING
    )


def visible(company_id: UUID, actor: Actor) -> QuerySet[BankTransfer]:
    found = BankTransfer.objects.filter(company_id=company_id)
    return found if sees_all(actor) else found.filter(author_user_id=actor.user_id)


def file_reader(user_id: UUID, item: Any) -> bool:
    """The picture is read by who sees its slip."""
    transfer = BankTransfer.objects.filter(file_id=item.id).first()
    if transfer is None:
        return False
    employment = Employment.objects.filter(
        company_id=transfer.company_id, user_id=user_id, state=Employment.State.ACTIVE
    ).first()
    if employment is None:
        return False
    actor = Actor(user_id=user_id, company_id=transfer.company_id, employment_id=employment.id)
    return sees_all(actor)


# --- Repetitions ----------------------------------------------------------------------------------


def _key(operation_id: str) -> str:
    """«2026 1128-00A» and «20261128-00a» are one number; a very short one proves nothing."""
    key = "".join(c for c in operation_id if c.isalnum()).casefold()
    return key if len(key) >= 6 else ""


def same_picture(company_id: UUID, sha256: str) -> BankTransfer | None:
    return (
        BankTransfer.objects.filter(company_id=company_id, sha256=sha256)
        .exclude(state=BankTransfer.State.REMOVED)
        .order_by("created_at")
        .first()
    )


def repeats(company_id: UUID, transfers: list[BankTransfer]) -> dict[UUID, list[BankTransfer]]:
    """The other slips with the same number of the operation, unless the amounts tell that they
    are different transfers."""
    keys = {t.operation_key for t in transfers if t.operation_key}
    if not keys:
        return {}
    others = list(
        BankTransfer.objects.filter(company_id=company_id, operation_key__in=keys)
        .exclude(state=BankTransfer.State.REMOVED)
        .select_related("movement")
        .order_by("created_at")
    )

    def same(a: BankTransfer, b: BankTransfer) -> bool:
        amounts = None in (a.amount, b.amount) or a.amount == b.amount
        currencies = "" in (a.currency, b.currency) or a.currency == b.currency
        return a.id != b.id and a.operation_key == b.operation_key and amounts and currencies

    return {t.id: [o for o in others if t.operation_key and same(t, o)] for t in transfers}


# --- Commands -------------------------------------------------------------------------------------


def create(ctx: CommandContext, company: Company, file: StoredFile, data: Read) -> BankTransfer:
    transfer = BankTransfer.objects.create(
        company=company,
        author_user_id=ctx.actor.user_id,
        file_id=file.id,
        sha256=file.sha256,
        operation_key=_key(data.operation_id),
        **{f.name: getattr(data, f.name) for f in fields(data)},
    )
    ctx.audit(
        "bank_transfer.created",
        object_type="bank_transfer",
        object_id=transfer.id,
        after={
            "file": str(file.id),
            "amount": str(data.amount) if data.amount is not None else None,
            "currency": data.currency,
            "operation_id": data.operation_id,
        },
    )
    return transfer


def _open(company_id: UUID, transfer_id: UUID, actor: Actor) -> BankTransfer:
    transfer = (
        BankTransfer.objects.select_for_update()
        .filter(company_id=company_id, pk=transfer_id)
        .first()
    )
    if transfer is None or (transfer.author_user_id != actor.user_id and not sees_all(actor)):
        raise errors.not_found()
    if transfer.state != BankTransfer.State.WAITING:
        raise errors.business_rule("BANK_TRANSFER_CLOSED")
    return transfer


def _close(ctx: CommandContext, transfer: BankTransfer, state: str) -> None:
    transfer.state = state
    transfer.closed_by_user_id = ctx.actor.user_id
    transfer.closed_at = timezone.now()
    transfer.save(update_fields=["state", "movement", "closed_by_user_id", "closed_at"])


def remove(ctx: CommandContext, company_id: UUID, transfer_id: UUID) -> None:
    transfer = _open(company_id, transfer_id, ctx.actor)
    _close(ctx, transfer, BankTransfer.State.REMOVED)
    ctx.audit("bank_transfer.removed", object_type="bank_transfer", object_id=transfer.id)


@dataclass(frozen=True)
class Confirmation:
    transfer_id: UUID
    # Said by the employee when a slip of the same operation is recorded already.
    not_a_repeat: bool = field(default=False)

    def as_dict(self) -> dict[str, Any]:
        return {"bank_transfer_id": str(self.transfer_id), "not_a_repeat": self.not_a_repeat}


@contextmanager
def confirming(
    ctx: CommandContext, company_id: UUID, confirmation: Confirmation | None
) -> Iterator[Callable[[MoneyMovement], None]]:
    """The money of the slip is recorded inside: the slip is held until then, so that it is not
    recorded twice, and closed with the record. Without a slip nothing is done."""
    transfer = None
    if confirmation is not None:
        # One slip of an operation after another: the rows of the repetitions are held too.
        first = BankTransfer.objects.filter(
            company_id=company_id, pk=confirmation.transfer_id
        ).first()
        if first is None:
            raise errors.not_found()
        same = Q(pk=first.pk)
        if first.operation_key:
            same |= Q(operation_key=first.operation_key)
        list(
            BankTransfer.objects.select_for_update()
            .filter(same, company_id=company_id)
            .order_by("id")
        )
        transfer = _open(company_id, confirmation.transfer_id, ctx.actor)
        recorded = [
            other
            for other in repeats(company_id, [transfer]).get(transfer.id, [])
            if other.state == BankTransfer.State.CONFIRMED
        ]
        if recorded and not confirmation.not_a_repeat:
            number = recorded[0].movement.number if recorded[0].movement else 0
            raise errors.business_rule("BANK_TRANSFER_REPEATED", number=number)

    def confirmed(movement: MoneyMovement) -> None:
        if transfer is None:
            return
        transfer.movement = movement
        _close(ctx, transfer, BankTransfer.State.CONFIRMED)
        ctx.audit(
            "bank_transfer.confirmed",
            object_type="bank_transfer",
            object_id=transfer.id,
            after={
                "movement": str(movement.id),
                "amount": str(movement.amount),
                "currency": movement.currency_id,
                "read_amount": str(transfer.amount) if transfer.amount is not None else None,
            },
        )

    yield confirmed
