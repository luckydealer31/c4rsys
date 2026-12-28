"""What a document uploaded without a place may do in the warehouse (recognition/inbox.py)."""

from uuid import UUID

from c4rsys.companies import locations
from c4rsys.files.models import StoredFile
from c4rsys.platform.commands import Actor
from c4rsys.recognition import inbox
from c4rsys.recognition.inbox import Action, Match
from c4rsys.warehouse.models import Receipt


def _may_receive(actor: Actor, company_id: UUID) -> str:
    from c4rsys.warehouse.stock_views import _has

    contexts = list(locations.storage_contexts(company_id))
    if not contexts:
        return "hidden"
    return "" if any(_has(actor, "warehouse.receive", c) for c in contexts) else "no_right"


def _made(company_id: UUID, item: StoredFile) -> Match | None:
    receipt = Receipt.objects.filter(company_id=company_id, document_id=item.id).first()
    return Match("receipt", receipt.id, str(receipt.number)) if receipt else None


def register() -> None:
    inbox.register(
        Action(
            "new_receipt",
            inbox.OPEN,
            {"invoice": 1, "receipt": 2},
            purpose=StoredFile.Purpose.WAREHOUSE_DOCUMENT,
            allowed=_may_receive,
            made=_made,
        )
    )
