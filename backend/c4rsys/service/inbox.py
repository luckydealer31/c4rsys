"""What a document uploaded without a place may do in the service (recognition/inbox.py): the
order of an outer service goes into an open record of its vehicle, and into the card of the
vehicle for a company without the application «Service» too."""

from uuid import UUID

from c4rsys.companies import access, locations
from c4rsys.files.models import StoredFile
from c4rsys.fleet import inbox as vehicles
from c4rsys.platform.commands import Actor
from c4rsys.recognition import inbox
from c4rsys.recognition.inbox import Action, Found, Match
from c4rsys.service import operations
from c4rsys.service.order_jobs import OPERATION, VEHICLE, _may


def find(actor: Actor, company_id: UUID, found: Found) -> list[Match]:
    """The records of the vehicle that are not finished, those with a contractor first."""
    cards = {m.target_id: m for m in vehicles.find(actor, company_id, found)}
    records = (
        operations.operations_of(company_id)
        .filter(vehicle_card_id__in=cards)
        .exclude(state__in=operations.FINAL_OPERATION)
        .order_by("-number")
    )
    matches = []
    for op in sorted(records, key=lambda op: op.counterparty_id is None):
        if _may(actor, op, "service.view"):
            card = cards[op.vehicle_card_id]
            label = f"{op.number} · {card.label}"
            matches.append(Match(OPERATION, op.id, label, card.by, card.differs, card.sure))
    return matches


def _may_begin(actor: Actor, company_id: UUID) -> str:
    if "service" not in locations.context_types_in_company(company_id):
        return "hidden"
    return "" if access.RightsResolver().has_permission(actor, "service.create") else "no_right"


def register() -> None:
    inbox.register_finder(OPERATION, find)
    inbox.register(
        Action(
            "service_order",
            inbox.READ,
            {"service_order": 3},
            task="service_order",
            purpose=StoredFile.Purpose.VEHICLE_PAPER,
            targets=(OPERATION, VEHICLE),
            after="add_vehicle",
        )
    )
    inbox.register(
        Action(
            "new_operation",
            inbox.GO,
            {"service_order": 2},
            targets=(VEHICLE,),
            allowed=_may_begin,
            unless=(OPERATION,),
            quiet=True,
        )
    )
