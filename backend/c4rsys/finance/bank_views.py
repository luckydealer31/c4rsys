"""HTTP API of the slips of bank transfers (bank_transfers.py). The money itself is recorded by
the commands of payments and money records, which take the slip along."""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_http_methods

from c4rsys.accounts.models import UserAccount
from c4rsys.companies.views import run_and_respond
from c4rsys.files import services as files
from c4rsys.files.models import StoredFile
from c4rsys.finance import bank_transfers as transfers
from c4rsys.finance.models import BankTransfer
from c4rsys.finance.views import _actor, _uuid
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext, CommandResult
from c4rsys.platform.http import parse_json
from c4rsys.recognition import services as reader

LIMIT = 200


def _payload(
    transfer: BankTransfer,
    authors: dict[UUID, str],
    repeats: list[BankTransfer],
    user_id: UUID,
) -> dict[str, Any]:
    def amount(value: Any) -> str | None:
        return format(value.normalize(), "f") if value is not None else None

    return {
        "id": str(transfer.id),
        "own": transfer.author_user_id == user_id,
        "author": authors.get(transfer.author_user_id, ""),
        "file_id": str(transfer.file_id),
        **{name: getattr(transfer, name) for name in (*transfers.TEXTS, "currency", "paid_at")},
        "amount": amount(transfer.amount),
        "fee": amount(transfer.fee),
        "paid_on": transfer.paid_on.isoformat() if transfer.paid_on else None,
        "created_at": transfer.created_at.isoformat(),
        "repeats": [
            {
                "state": other.state,
                "created_at": other.created_at.isoformat(),
                "record_number": other.movement.number if other.movement else None,
            }
            for other in repeats
        ],
    }


@require_http_methods(["GET", "POST"])
def transfer_list(request: HttpRequest, cmp: str) -> JsonResponse:
    """The slips that wait to be compared with an account; POST — one more is read."""
    context, actor = _actor(request, cmp)
    company = context.company
    if request.method == "POST":
        file_id = _uuid(parse_json(request).get("file_id"), "file_id")
        item = files.readable(actor.user_id, file_id)
        if (
            item is None
            or item.purpose != StoredFile.Purpose.BANK_TRANSFER
            or item.uploaded_by != actor.user_id
        ):
            raise errors.validation_error("file_id", code="FILE_NOT_USABLE")
        known = transfers.same_picture(company.id, item.sha256)
        read, refusal = transfers.Read(), None
        if known is None:
            asker = reader.Asker(company_id=company.id, user_id=actor.user_id)
            try:
                read = reader.read(transfers.KIND, files.content(item), item.content_type, asker)
            except errors.ApiError as exc:
                # The picture is kept all the same, and why it is not read is told.
                refusal = {"code": exc.code, "params": exc.params}

        def create(ctx: CommandContext) -> CommandResult:
            # The same picture is one transfer: no second slip is made of it.
            same = transfers.same_picture(company.id, item.sha256)
            if same is not None and same.file_id != item.id:
                number = same.movement.number if same.movement else None
                ctx.audit(
                    "bank_transfer.repeated",
                    object_type="bank_transfer",
                    object_id=same.id,
                    after={"file": str(item.id)},
                )
                repeated = {"state": same.state, "record_number": number}
                return CommandResult(200, {"id": None, "refusal": None, "repeated": repeated})
            made = transfers.create(ctx, company, item, read)
            return CommandResult(201, {"id": str(made.id), "refusal": refusal, "repeated": None})

        payload = {"file_id": str(file_id)}
        return run_and_respond(request, "bank_transfer.create", actor, payload, create)

    found = list(
        transfers.visible(company.id, actor)
        .filter(state=BankTransfer.State.WAITING)
        .order_by("-created_at")[:LIMIT]
    )
    authors = {
        u.id: f"{u.first_name} {u.last_name}".strip()
        for u in UserAccount.objects.filter(pk__in={t.author_user_id for t in found})
    }
    others = transfers.repeats(company.id, found)
    return JsonResponse(
        {"transfers": [_payload(t, authors, others.get(t.id, []), actor.user_id) for t in found]}
    )


@require_http_methods(["DELETE"])
def transfer_detail(request: HttpRequest, cmp: str, transfer_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)

    def handler(ctx: CommandContext) -> CommandResult:
        transfers.remove(ctx, context.company.id, transfer_id)
        return CommandResult(200, {"status": "removed"})

    payload = {"transfer_id": str(transfer_id)}
    return run_and_respond(request, "bank_transfer.remove", actor, payload, handler)
