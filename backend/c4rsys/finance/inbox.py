"""What a document uploaded without a place may do in the finance (recognition/inbox.py): a draft
of an expense or a slip that waits for a check. Neither changes money."""

from uuid import UUID

from c4rsys.files.models import StoredFile
from c4rsys.finance import bank_transfers
from c4rsys.finance.models import BankTransfer, ExpenseDraft
from c4rsys.recognition import inbox
from c4rsys.recognition.inbox import Action, Match


def draft_of(company_id: UUID, item: StoredFile) -> ExpenseDraft | None:
    return (
        ExpenseDraft.objects.filter(company_id=company_id, file_id=item.id)
        .exclude(state=ExpenseDraft.State.REMOVED)
        .first()
    )


def _draft_made(company_id: UUID, item: StoredFile) -> Match | None:
    draft = draft_of(company_id, item)
    return Match("expense_draft", draft.id, draft.seller) if draft else None


def _slip_made(company_id: UUID, item: StoredFile) -> Match | None:
    # The same picture put before is the same transfer (bank_transfers.py).
    slip: BankTransfer | None = bank_transfers.same_picture(company_id, item.sha256)
    return Match("bank_transfer", slip.id, slip.sender) if slip else None


def register() -> None:
    inbox.register(
        Action(
            "expense_draft",
            inbox.MAKE,
            {"receipt": 1, "invoice": 2},
            purpose=StoredFile.Purpose.EXPENSE_RECEIPT,
            made=_draft_made,
        )
    )
    inbox.register(
        Action(
            "bank_transfer",
            inbox.MAKE,
            {"bank_transfer": 1},
            purpose=StoredFile.Purpose.BANK_TRANSFER,
            made=_slip_made,
        )
    )
