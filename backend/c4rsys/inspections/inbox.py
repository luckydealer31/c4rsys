"""A photo of a dashboard uploaded without a place (recognition/inbox.py). Nothing in it tells of
which vehicle it is, and the mileage is saved with the form of an inspection, so only the way to
the inspections being filled in is shown."""

from uuid import UUID

from c4rsys.inspections import access
from c4rsys.inspections.dashboard import FILLING
from c4rsys.inspections.models import Inspection
from c4rsys.platform.commands import Actor
from c4rsys.recognition import inbox
from c4rsys.recognition.inbox import MOST, Action, Found, Match


def find(actor: Actor, company_id: UUID, found: Found) -> list[Match]:
    filling = (
        Inspection.objects.filter(company_id=company_id, state__in=FILLING)
        .select_related("vehicle_card")
        .order_by("-performed_at", "-id")[: MOST * 5]
    )
    return [
        Match("inspection", i.id, i.vehicle_card.name) for i in filling if access.can_view(actor, i)
    ]


def register() -> None:
    inbox.register_finder("inspection", find)
    inbox.register(Action("inspection", inbox.GO, {"dashboard": 1}, targets=("inspection",)))
