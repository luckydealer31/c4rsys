"""What a document uploaded without a place may do with the vehicles (recognition/inbox.py)."""

import re
from uuid import UUID

from django.db.models import Q

from c4rsys.companies import access
from c4rsys.files.models import StoredFile
from c4rsys.fleet import characteristics, services
from c4rsys.fleet.models import VehicleCard, VehicleCardDocument
from c4rsys.fleet.paper_jobs import TARGET
from c4rsys.platform.commands import Actor
from c4rsys.recognition import checks, inbox
from c4rsys.recognition.inbox import Action, Found, Match

BODY = ("body_number", "chassis_number", "frame_number")


def _bare(value: str) -> str:
    return re.sub(r"[\s\-]", "", value).upper()


def find(actor: Actor, company_id: UUID, found: Found) -> list[Match]:
    """By the VIN, the number of the body or the plate, whole ones only. A plate passes from one
    vehicle to another, so it is sure only while the VIN does not say otherwise."""
    vin, body = _bare(found["vin"]), _bare(found["chassis_number"])
    plate = characteristics.normalize_plate(found["plate"])
    # The letters that look alike may be written in either alphabet.
    plates = {plate, plate.translate(checks.LATIN), plate.translate(checks.CYRILLIC)} - {""}
    numbers = {n for n in (vin, body) if len(n) >= 5}
    condition = Q(pk__in=[])
    for number in numbers:
        condition |= Q(vehicle__vin__iexact=number)
        for name in BODY:
            condition |= Q(**{f"vehicle__{name}__iexact": number})
    if plates:
        condition |= Q(
            vehicle__plates__number_normalized__in=plates, vehicle__plates__valid_to__isnull=True
        )
    rights = access.RightsResolver()
    matches = []
    cards = services.cards_of(company_id).filter(condition, state=VehicleCard.State.ACTIVE)
    for card in cards.distinct().order_by("name", "id"):
        if not rights.has_permission(
            actor, "vehicle.view", location_id=card.accounting_location_id
        ):
            continue
        vehicle = card.vehicle
        own = {_bare(v) for v in (vehicle.vin, *(getattr(vehicle, n) for n in BODY)) if v}
        current = vehicle.plates.filter(valid_to__isnull=True).first()
        by, differs = [], []
        if numbers & own:
            by.append("vin" if vin and _bare(vehicle.vin) == vin else "body_number")
        elif vin and vehicle.vin:
            differs.append("vin")
        if current and current.number_normalized in plates:
            by.append("plate")
        elif current and plates:
            differs.append("plate")
        matches.append(
            Match(TARGET, card.id, card.name, tuple(by), tuple(differs), sure="vin" not in differs)
        )
    # The one that agrees in more comes first.
    return sorted(matches, key=lambda m: (len(m.differs), -len(m.by), m.label))


def _may_create(actor: Actor, company_id: UUID) -> str:
    return "" if access.RightsResolver().has_permission(actor, "vehicle.create") else "no_right"


def _made(company_id: UUID, item: StoredFile) -> Match | None:
    document = (
        VehicleCardDocument.objects.filter(company_id=company_id, file_id=item.id)
        .select_related("vehicle_card")
        .first()
    )
    return Match(TARGET, document.vehicle_card_id, document.vehicle_card.name) if document else None


def register() -> None:
    inbox.register_finder(TARGET, find)
    paper = StoredFile.Purpose.VEHICLE_PAPER
    inbox.register(
        Action(
            "new_vehicle",
            inbox.OPEN,
            {"vehicle_paper": 1},
            purpose=paper,
            allowed=_may_create,
            made=_made,
            unless=(TARGET,),
        )
    )
    # A policy or an order does not have the data of the vehicle, so its form is empty.
    inbox.register(
        Action(
            "add_vehicle",
            inbox.GO,
            {"insurance": 1, "service_order": 1},
            allowed=_may_create,
            unless=(TARGET,),
        )
    )
    inbox.register(
        Action(
            "vehicle_paper",
            inbox.READ,
            {"vehicle_paper": 2},
            task="vehicle_paper",
            purpose=paper,
            targets=(TARGET,),
            after="new_vehicle",
        )
    )
    inbox.register(
        Action(
            "insurance",
            inbox.READ,
            {"insurance": 2},
            task="insurance",
            purpose=paper,
            targets=(TARGET,),
            after="add_vehicle",
        )
    )
