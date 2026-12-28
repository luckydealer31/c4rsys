"""What a document uploaded without a place may do with the cards of people and companies
(recognition/inbox.py)."""

from collections.abc import Iterable
from datetime import date
from functools import partial
from uuid import UUID

from django.db.models import Q

from c4rsys.companies import access
from c4rsys.files.models import StoredFile
from c4rsys.parties import counterparties, papers, services
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.parties.services import MatchQuery
from c4rsys.platform.commands import Actor
from c4rsys.recognition import inbox
from c4rsys.recognition.inbox import Action, Found, Match

LISTS = ("client", counterparties.COUNTERPARTY, counterparties.INVESTOR)
PERSON_DOCUMENTS = ("id_document", "driver_license")
COMPANY_NUMBERS = ("tax_number", "registration_number")
Card = ClientCard | Counterparty


def _bare(value: object) -> str:
    return "".join(c for c in str(value or "") if c.isalnum()).casefold()


def _cards(company_id: UUID, role: str) -> Iterable[Card]:
    if role == "client":
        return services.clients_of(company_id).filter(state=ClientCard.State.ACTIVE)
    return counterparties.of_company(company_id, role).filter(state=Counterparty.State.ACTIVE)


def _by_number(company_id: UUID, role: str, found: Found) -> list[Card]:
    """The numbers are written with spaces and without them, so they are compared bare."""
    cards = _cards(company_id, role)
    number = _bare(found["person_document_number"])
    if found["kind"] == "person_paper":
        if not number:
            return []
        held = cards.filter(Q(id_document__isnull=False) | Q(driver_license__isnull=False))  # type: ignore[attr-defined]
        return [
            c
            for c in held
            if any(_bare((getattr(c, d) or {}).get("number")) == number for d in PERSON_DOCUMENTS)
        ]
    numbers = {name: _bare(found[name]) for name in COMPANY_NUMBERS}
    if not any(numbers.values()):
        return []
    held = cards.exclude(tax_number="", registration_number="")  # type: ignore[attr-defined]
    return [c for c in held if any(n and _bare(getattr(c, k)) == n for k, n in numbers.items())]


def find(role: str, actor: Actor, company_id: UUID, found: Found) -> list[Match]:
    """By the number of a document or of a company; by the name — as a likeness only: the employee
    chooses."""
    rights = access.RightsResolver()
    seen = ("client.find", "client.list") if role == "client" else (f"{role}.view",)
    if not any(rights.has_permission(actor, p) for p in seen):
        return []
    person = found["kind"] == "person_paper"
    born = date.fromisoformat(found["birth_date"]) if person and found["birth_date"] else None
    sure = _by_number(company_id, role, found)
    matches = {
        c.id: Match(
            role, c.id, str(c), ("document_number" if person else "company_number",), (), True
        )
        for c in sure
    }
    query = (
        MatchQuery(first_name=found["first_name"], last_name=found["last_name"], birth_date=born)
        if person
        else MatchQuery(company_name=found["company_name"])
    )
    alike: list[tuple[Card, list[str]]] = (
        list(services.matches(company_id, query))
        if role == "client"
        else list(counterparties.matches(company_id, query, role))
    )
    for card, by in alike:
        if card.id in matches or card.state != "active":
            continue
        differs = ("birth_date",) if born and card.birth_date and card.birth_date != born else ()
        matches[card.id] = Match(role, card.id, str(card), tuple(by), differs)
    return sorted(matches.values(), key=lambda m: (not m.sure, len(m.differs), -len(m.by), m.label))


def _may_create(actor: Actor, company_id: UUID) -> str:
    rights = access.RightsResolver()
    allowed = any(rights.has_permission(actor, f"{role}.create") for role in LISTS)
    return "" if allowed else "no_right"


def _made(company_id: UUID, item: StoredFile) -> Match | None:
    held = [{"file_id": str(item.id)}]
    client = ClientCard.objects.filter(company_id=company_id, papers__contains=held).first()
    if client is not None:
        return Match("client", client.id, str(client))
    card = Counterparty.objects.filter(company_id=company_id, papers__contains=held).first()
    return Match(card.role, card.id, str(card)) if card else None


def register() -> None:
    for role in LISTS:
        inbox.register_finder(role, partial(find, role))
    inbox.register(
        Action(
            "party_paper",
            inbox.READ,
            {"person_paper": 1, "company_paper": 1},
            task="party_paper",
            purpose=papers.PURPOSE,
            targets=LISTS,
            after="new_card",
        )
    )
    inbox.register(
        Action(
            "new_card",
            inbox.OPEN,
            {"person_paper": 2, "company_paper": 2},
            purpose=papers.PURPOSE,
            allowed=_may_create,
            made=_made,
            unless=LISTS,
        )
    )
