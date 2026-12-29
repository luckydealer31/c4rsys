"""The photos of the documents a card was filled from, kept with the card as files when the
employee chooses so (customer's decisions of 28.11.2026 and 29.12.2026).
The data of the documents stay in their own fields (extended.py); here are only the files."""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.utils import timezone

from c4rsys.files import services as files
from c4rsys.files.models import StoredFile
from c4rsys.parties import recognition
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.recognition import services as reader

PURPOSE = StoredFile.Purpose.PARTY_PAPER
MAX = 20


@dataclass(frozen=True)
class Read:
    """The document a new card was filled from. It is kept with the card only when the employee
    says so, else it is removed (customer's decision of 29.12.2026)."""

    file_id: UUID
    kind: str
    keep: bool


def parse(data: Any) -> Read | None:
    """`{file_id, kind, keep}` of the body of a new card, or nothing."""
    if data in (None, "", {}):
        return None
    if not isinstance(data, dict):
        raise errors.validation_error("paper")
    try:
        file_id = UUID(str(data.get("file_id")))
    except ValueError as exc:
        raise errors.validation_error("paper.file_id") from exc
    kind = data.get("kind")
    if kind not in recognition.DOCUMENT_KINDS:
        raise errors.validation_error("paper.kind", code="VALUE_UNKNOWN")
    # A page opened before 29.12.2026 does not send `keep`: it has told that the photo is kept.
    return Read(file_id, kind, data.get("keep") is not False)


def settle(ctx: CommandContext, card: ClientCard | Counterparty, read: Read | None) -> None:
    if read is None:
        return
    if read.keep:
        attach(ctx, card, read.file_id, read.kind)
    else:
        reader.discard(card.company_id, ctx.actor.user_id, read.file_id)


def attach(ctx: CommandContext, card: ClientCard | Counterparty, file_id: UUID, kind: str) -> None:
    """The file is the one its uploader read for this card; it belongs to the company from now."""
    files.usable(file_id, purpose=PURPOSE, user_id=ctx.actor.user_id, company_id=card.company_id)
    files.attach_to_company(file_id, card.company_id)
    kept = [p for p in card.papers if p.get("file_id") != str(file_id)]
    if len(kept) >= MAX:
        raise errors.validation_error("paper", code="TOO_MANY")
    kept.append(
        {
            "file_id": str(file_id),
            "kind": kind,
            "added_at": timezone.now().isoformat(),
            "added_by": str(ctx.actor.user_id),
        }
    )
    card.papers = kept
    card.save(update_fields=["papers", "updated_at"])
    ctx.audit(
        "card.paper_attached",
        object_type="client_card" if isinstance(card, ClientCard) else "counterparty",
        object_id=card.id,
        after={"file": str(file_id), "kind": kind},
    )


def payload(card: ClientCard | Counterparty) -> list[dict[str, Any]]:
    return [
        {"file_id": p["file_id"], "kind": p["kind"], "added_at": p["added_at"]} for p in card.papers
    ]


def file_of(card: ClientCard | Counterparty, file_id: UUID) -> StoredFile:
    """A file of the card for who may see the card: the access is checked by the caller."""
    if not any(p.get("file_id") == str(file_id) for p in card.papers):
        raise errors.not_found()
    item = files.of_company(card.company_id, file_id)
    if item is None:
        raise errors.not_found()
    return item
