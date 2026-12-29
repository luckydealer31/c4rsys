"""HTTP API of the company garage (ТЗ § 8.1, § 8.7.7, § 23.5)."""

from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from django.db.models import Q
from django.http import HttpRequest, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods, require_POST

from c4rsys.accounts.middleware import require_user
from c4rsys.companies import access, locations
from c4rsys.companies import services as companies
from c4rsys.companies.models import Employment
from c4rsys.companies.views import run_and_respond
from c4rsys.files import services as files
from c4rsys.files.models import StoredFile
from c4rsys.fleet import (
    card_documents,
    characteristics,
    confirmations,
    document_transfer,
    identity,
    listing,
    merges,
    moves,
    owners,
    recognition,
    services,
)
from c4rsys.fleet.catalog.match import in_text as catalog_match_in_text
from c4rsys.fleet.models import (
    Vehicle,
    VehicleCard,
    VehicleMake,
    VehicleModel,
    VehicleMove,
    VehicleOwnerClaim,
)
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.recognition import services as reader
from c4rsys.tags import services as tags

NAME_MAX = 200


def _actor(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    user, session = require_user(request)
    context = companies.resolve_company(user, cmp, session.id)
    return context, companies.company_actor(user, context, session.id)


def _allowed(actor: Actor, permission: str, card: VehicleCard) -> bool:
    """Vehicle rights apply in the scope of the vehicle's accounting location."""
    return access.RightsResolver().has_permission(
        actor, permission, location_id=card.accounting_location_id
    )


def _payload(
    card: VehicleCard, *, detail: bool = False, batch: listing.Batch | None = None
) -> dict[str, Any]:
    body = _summary(card, batch)
    body["identifier_conflict_kinds"] = identity.open_kinds(card, batch)
    # In the list too: the archive of the garage shows since when a card is there and why
    # (customer's decision of 07.12.2026).
    body["archive"] = (
        {
            "at": card.archived_at.isoformat() if card.archived_at else None,
            "reason": card.archive_reason,
        }
        if card.state == VehicleCard.State.ARCHIVED
        else None
    )
    if not detail:
        return body
    # § 8.6.1: the conflicts of the card — the fact of a match and the number only.
    body["identifier_conflicts"] = identity.for_card(card)
    # § 8.2.1: confirmed factory values, the card's working values and its proposals.
    body["confirmed_fields"] = list(card.vehicle.confirmed_fields)
    body["factory_fields"] = list(characteristics.FACTORY_FIELDS)
    body["working_values"] = confirmations.working_values(card)
    body["proposals"] = confirmations.proposals_of(card)
    # В-12.2: whether the company changes the shared values, and where the owner's are newer.
    from c4rsys.fleet import disputes, shared

    body["changes_global"] = shared.changes_global(card)
    body["owner_data_newer"] = shared.owner_newer(card)
    # В-12.3: the disputes of ownership or management — the number of the conflict only.
    body["operational_disputes"] = disputes.operational_for_card(card)
    # § 8.6.2, § 8.6.6: one entity, the cards merged into this one, a card waiting for a merge.
    body["pending_local_merge"] = identity.pending_local_merge(card)
    body["merge_candidates"] = merges.candidates(card) if card.state == "active" else []
    body["merged_cards"] = merges.merged_cards(card)
    body["merged_into"] = (
        {"id": str(card.merged_into_id), "name": card.merged_into.name}
        if card.merged_into_id and card.merged_into
        else None
    )
    # Block 12, part Б.
    from c4rsys.fleet import disclosure, lifecycle, odometer, vehicle_documents

    body["periods"] = lifecycle.periods_payload(card)
    body["owners_history"] = lifecycle.owners_history(card)
    body["plates_history"] = lifecycle.plates_history(card)
    body["disposal"] = _disposal(card)
    body["odometer_replacements"] = odometer.replacements_payload(card.id)
    body["odometer_unit_history"] = odometer.unit_history(card.id)
    body["disclosure"] = (
        disclosure.card_payload(card) if card.relation == VehicleCard.Relation.MANAGED else None
    )
    body["global_documents"] = vehicle_documents.card_payload(card)
    body["card_documents"] = card_documents.card_payload(card)
    # Whether copies of the documents can be passed to the owner at the end of the management.
    body["documents_recipient"] = document_transfer.recipient(card)
    # The owner already has a copy of these: they are not offered again.
    body["documents_with_owner"] = document_transfer.already_with_owner(card)
    body["transfer_reversals"] = lifecycle.reversals_of_card(card)
    body["sold_to_profile"] = lifecycle.sold_ownership(card) is not None
    body["sale_offer"] = lifecycle.sale_offer_of_card(card)
    return body


def _disposal(card: VehicleCard) -> dict[str, Any] | None:
    from c4rsys.fleet.models import VehicleDisposal

    found = VehicleDisposal.objects.filter(vehicle_card=card).first()
    if found is None:
        return None
    return {"kind": found.kind, "reason": found.reason, "at": found.done_at.isoformat()}


def _summary(card: VehicleCard, batch: listing.Batch | None = None) -> dict[str, Any]:
    """The same summary with or without a batch; a list passes the batch (audit item 12)."""
    from c4rsys.fleet import odometer, restrictions

    if batch is None:
        reading = services.current_reading(card.id)
        replacements = None
        restricted = None
        enabled = None
        untouched = card.id in services.untouched([card.id])
    else:
        untouched = card.id in batch.untouched
        reading = batch.readings.get(card.id)
        replacements = batch.replacements.get(card.id, [])
        restricted = batch.restrictions.get(card.id, [])
        enabled = (
            batch.enabled.get(card.accounting_location_id, set())
            if card.accounting_location_id
            else None
        )
    return {
        "id": str(card.id),
        "vehicle_id": card.vehicle.public_id,
        "name": card.name,
        "relation": card.relation,
        "location_id": str(card.accounting_location_id) if card.accounting_location_id else None,
        "odometer_unit": card.odometer_unit,
        "contexts": sorted(services.allowed_contexts(card)),
        "state": card.state,
        "version": card.version,
        # Nothing was ever done with the vehicle: its card may be taken away as created by
        # mistake (customer's decision of 07.12.2026).
        "untouched": untouched,
        "odometer": None
        if reading is None
        else {
            "value": str(reading.value),
            "unit": reading.unit,
            "measured_at": reading.measured_at.isoformat(),
            # § 8.2.13: the accumulated mileage, apart from the dashboard reading.
            "accumulated": str(odometer.accumulated(reading, replacements)),
        },
        # § 8.8: the restriction acting now or the next one.
        "restriction": restrictions.card_payload(card, restricted)["current"],
        "rental_readiness": services.rental_readiness(card, enabled),
        "characteristics": {
            **characteristics.describe(card.vehicle, batch),
            **{k: getattr(card, k) for k in characteristics.CARD_FIELDS},
        },
        "owner": owners.describe(card, batch),
        "acquisition": None
        if card.acquisition_cost is None
        else {"cost": str(card.acquisition_cost), "currency": card.acquisition_currency_id},
        # A sold or written-off card keeps its warehouse for the cancellation of the sale, but
        # it lies there no more: it is not shown as stock (customer's remark of 09.12.2026).
        "storage": None
        if card.storage_context_id is None or card.state != VehicleCard.State.ACTIVE
        else {
            "context_id": str(card.storage_context_id),
            "location_id": str(card.accounting_location_id),
            "since": card.stored_at.isoformat() if card.stored_at else None,
        },
    }


def _only(cards: Any, only: str) -> Any:
    """`unavailable` — a restriction in force now (§ 8.8) or an open dispute of ownership or
    management (В-12.3); `identifier_conflict` — a party of an open conflict (§ 8.6.1)."""
    from c4rsys.fleet.models import (
        IdentifierConflictParty,
        VehicleOperationalDisputeParty,
        VehicleRestriction,
    )

    if only == "unavailable":
        now = timezone.now()
        restricted = VehicleRestriction.objects.filter(period__contains=now).values(
            "vehicle_card_id"
        )
        disputed = VehicleOperationalDisputeParty.objects.filter(dispute__is_open=True).values(
            "vehicle_card_id"
        )
        return cards.filter(Q(pk__in=restricted) | Q(pk__in=disputed))
    if only == "identifier_conflict":
        return cards.filter(
            pk__in=IdentifierConflictParty.objects.filter(
                left_at__isnull=True, conflict__is_open=True
            ).values("vehicle_card_id")
        )
    raise errors.validation_error("only")


@require_http_methods(["GET", "POST"])
def vehicle_list(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    if request.method == "GET":
        cards = services.cards_of(context.company.id)
        if request.GET.get("q", "").strip():
            # § 2.8.3: by the c4rsys ID, a part of the name, the VIN and the plate.
            from c4rsys.fleet import search
            from c4rsys.platform.search import parse

            # Found by a tag of that name too (customer's decision of 17.11.2026).
            also = tags.matching_ids(context.company.id, actor.user_id, "vehicle", request.GET["q"])
            found = search.matching(cards, parse(request.GET["q"]))
            cards = cards.filter(Q(pk__in=found.values("pk")) | Q(pk__in=also)) if also else found
        only = request.GET.get("only", "")
        if only:
            # § 21.3.1: the list a block of the overview is counted from.
            cards = _only(cards, only)
        # The right depends on the accounting location only: checked once per location (audit
        # item 12; it was a few queries for every vehicle of the fleet).
        visible: dict[UUID | None, bool] = {}
        shown = []
        for c in cards.select_related("company"):
            if c.accounting_location_id not in visible:
                visible[c.accounting_location_id] = _allowed(actor, "vehicle.view", c)
            if visible[c.accounting_location_id]:
                shown.append(c)
        # The data of all the vehicles is read once for the list (audit item 12).
        batch = listing.Batch(shown)
        return JsonResponse({"vehicles": [_payload(c, batch=batch) for c in shown]})

    data = parse_json(request)
    relation = get_str(data, "relation", max_length=10, required=False) or "own"
    # Own, managed or client (§ 8.1.6, decisions of 24.10.2026).
    if relation not in VehicleCard.Relation.values:
        raise errors.validation_error("relation")
    owner = owners.parse(data, relation)
    if relation == VehicleCard.Relation.MANAGED and owner.kind == VehicleOwnerClaim.Kind.NONE:
        # A vehicle is taken into the management from somebody: its owner — an investor — is
        # named when the card is made (customer's decision of 26.11.2026). A request to him is
        # not required.
        raise errors.validation_error("owner_kind", code="FIELD_REQUIRED")
    owners.check_rights(actor, owner)
    unit = get_str(data, "odometer_unit", max_length=2)
    if unit not in VehicleCard.OdometerUnit.values:
        raise errors.validation_error("odometer_unit")
    location_id: UUID | None = None
    if relation != VehicleCard.Relation.CLIENT:
        try:
            location_id = UUID(get_str(data, "location_id", max_length=40))
        except ValueError as exc:
            raise errors.validation_error("location_id") from exc
    # A client vehicle has no location: the right counts anywhere in the company.
    if not access.RightsResolver().has_permission(actor, "vehicle.create", location_id=location_id):
        raise errors.permission_denied("vehicle.create")
    details = characteristics.parse(data, timezone.localdate().year)
    new = services.NewVehicle(
        name=get_str(data, "name", max_length=NAME_MAX, required=False),
        location_id=location_id,
        odometer_unit=unit,
        details=details,
        relation=relation,
        owner=owner,
    )

    read = _read_documents(data)
    # The document the form was filled from (customer's decision of 29.12.2026).
    try:
        paper_id = UUID(str(data["paper_id"])) if data.get("paper_id") else None
    except ValueError as exc:
        raise errors.validation_error("paper_id") from exc

    def handler(ctx: CommandContext) -> CommandResult:
        if relation == VehicleCard.Relation.MANAGED:
            from c4rsys.fleet import lifecycle

            earlier = lifecycle.earlier_client_card(context.company.id, details)
            if earlier is not None:
                raise errors.business_rule(
                    "VEHICLE_WAS_CLIENT",
                    card_id=str(earlier.id),
                    name=earlier.name,
                    version=earlier.version,
                )
        card = services.create_vehicle(ctx, context.company, new)
        for document in read:
            card_documents.add(ctx, context.company.id, card.id, document)
        if paper_id is not None:
            # Attached above it belongs to the card, else it is not kept.
            reader.discard(context.company.id, actor.user_id, paper_id)
        return CommandResult(
            201,
            {
                "vehicle": _payload(services.get_card(context.company.id, card.id), detail=True),
                "warnings": details.warnings,
            },
        )

    payload = {
        "name": new.name,
        "location_id": str(location_id) if location_id else None,
        "odometer_unit": unit,
        "relation": relation,
        "owner": owner.payload(),
        "paper_id": str(paper_id or ""),
        "documents": [
            {**d.__dict__, "file_id": str(d.file_id or ""), "valid_from": str(d.valid_from or "")}
            for d in read
        ],
        **details.payload(),
    }
    return run_and_respond(request, "vehicle.create", actor, payload, handler)


MAX_READ_DOCUMENTS = 5


def _read_documents(data: dict[str, Any]) -> list[card_documents.DocumentData]:
    """The documents made with a new vehicle from the paper it was read from (customer's decision
    of 23.11.2026): the paper itself and the vehicle passport it names."""
    raw = data.get("documents")
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_READ_DOCUMENTS:
        raise errors.validation_error("documents")
    found = []
    for one in raw:
        if not isinstance(one, dict):
            raise errors.validation_error("documents")
        try:
            file_id = UUID(str(one["file_id"])) if one.get("file_id") else None
            issued = one.get("valid_from")
            valid_from = date.fromisoformat(str(issued)) if issued else None
        except ValueError as exc:
            raise errors.validation_error("documents") from exc
        found.append(
            card_documents.DocumentData(
                name=get_str(one, "name", max_length=200),
                number=get_str(one, "number", max_length=150, required=False),
                issued_by=get_str(one, "issued_by", max_length=200, required=False),
                valid_from=valid_from,
                valid_until=None,
                file_id=file_id,
                file_name=get_str(one, "file_name", max_length=255, required=False),
            )
        )
    return found


@require_http_methods(["GET"])
def catalog_makes(request: HttpRequest) -> JsonResponse:
    """Makes of the catalog for a vehicle type (§ 8.1.11); popular ones are marked."""
    require_user(request)
    vehicle_type = request.GET.get("type", "")
    items = VehicleMake.objects.filter(vehicle_type=vehicle_type).order_by("name")
    return JsonResponse(
        {
            "makes": [
                {
                    "code": m.code,
                    "name": m.name,
                    "name_cyrillic": m.name_cyrillic,
                    "popular": m.popular,
                    "country": m.country,
                }
                for m in items
            ]
        }
    )


@require_http_methods(["GET"])
def catalog_match(request: HttpRequest) -> JsonResponse:
    """Makes and models of the catalog named in a text, as an offer (20.11.2026)."""
    require_user(request)
    return JsonResponse(
        {
            "matches": [
                {
                    "type": m.vehicle_type,
                    "make": m.make,
                    "make_name": m.make_name,
                    "model": m.model,
                    "model_name": m.model_name,
                }
                for m in catalog_match_in_text(request.GET.get("text", "")[:200])
            ]
        }
    )


@require_http_methods(["GET"])
def catalog_models(request: HttpRequest, make: str) -> JsonResponse:
    require_user(request)
    items = VehicleModel.objects.filter(make_id=make).order_by("name")
    return JsonResponse(
        {
            "models": [
                {
                    "code": m.code,
                    "name": m.name,
                    "name_cyrillic": m.name_cyrillic,
                    "year_from": m.year_from,
                    "year_to": m.year_to,
                }
                for m in items
            ]
        }
    )


@require_http_methods(["GET"])
def catalog_options(request: HttpRequest) -> JsonResponse:
    """Lists of the creation card: classes, types, bodies, fuels, gearboxes, drives."""
    require_user(request)
    return JsonResponse(
        {
            "transport_classes": [
                {"code": c, "available": c in characteristics.AVAILABLE_CLASSES}
                for c in Vehicle.TransportClass.values
            ],
            "vehicle_types": characteristics.VEHICLE_TYPES[Vehicle.TransportClass.GROUND],
            "catalog_types": sorted(
                set(VehicleMake.objects.values_list("vehicle_type", flat=True))
            ),
            "body_types": characteristics.ALL_BODY_TYPES,
            "body_types_by_type": characteristics.BODY_TYPES,
            "fuel_types": characteristics.FUEL_TYPES,
            "transmissions": characteristics.TRANSMISSIONS,
            "drives": characteristics.DRIVES,
            # Whether a paper of a vehicle can be read into the card of a new one.
            "paper_recognition": reader.configured(),
        }
    )


@require_POST
def vehicle_recognize(request: HttpRequest, cmp: str) -> JsonResponse:
    """What an outer service has read from a paper of a vehicle (customer's decision of
    22.11.2026), with the make and the model looked for in the catalog. Nothing is written: the
    answer fills the form of a new vehicle, and the employee checks it before making the card."""
    context, actor = _actor(request, cmp)
    # As for a client vehicle, which has no location: the right counts anywhere in the company.
    if not access.RightsResolver().has_permission(actor, "vehicle.create", location_id=None):
        raise errors.permission_denied("vehicle.create")
    try:
        file_id = UUID(str(parse_json(request).get("document_id")))
    except ValueError as exc:
        raise errors.validation_error("document_id") from exc
    item = files.readable(actor.user_id, file_id)
    if (
        item is None
        or item.purpose != StoredFile.Purpose.VEHICLE_PAPER
        or item.company_id not in (None, context.company.id)
    ):
        raise errors.validation_error("document_id", code="FILE_NOT_USABLE")
    asker = reader.Asker(company_id=context.company.id, user_id=actor.user_id)
    paper = recognition.read_kept(item.id, files.content(item), item.content_type, asker)
    named = " ".join(filter(None, [paper.texts["make"], paper.texts["model"]]))
    match = next(iter(catalog_match_in_text(named)), None)
    return JsonResponse(
        {
            **paper.texts,
            **paper.numbers,
            # Whom the paper names as an owner, when it names several.
            "owners": paper.owners if len(paper.owners) > 1 else [],
            # What does not add up and is to be compared with the paper.
            "checks": [check.payload() for check in paper.doubts],
            # The make and the model of the catalog, when they are found there.
            "make_code": match.make if match else None,
            "model_code": match.model if match else None,
            "catalog_type": match.vehicle_type if match else None,
            # Whether the paper may be kept as a document of the card: a JPEG or a PDF.
            "paper_keepable": item.content_type in card_documents.FILE_TYPES,
        }
    )


@require_http_methods(["GET", "PATCH"])
def vehicle_detail(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    if request.method == "GET":
        return JsonResponse({"vehicle": _payload(card, detail=True)})

    if not _allowed(actor, "vehicle.edit", card):
        raise errors.permission_denied("vehicle.edit")
    data = parse_json(request)
    if set(data) - {"name", "contexts", "expected_version"}:
        raise errors.validation_error("body", code="VEHICLE_FIELD_NOT_EDITABLE")
    expected_version = get_int(data, "expected_version")
    changes = services.VehicleChanges(
        name=get_str(data, "name", max_length=NAME_MAX) if "name" in data else None,
        contexts=_contexts(data["contexts"]) if "contexts" in data else None,
    )
    if changes == services.VehicleChanges():
        raise errors.validation_error("body", code="NOTHING_TO_CHANGE")

    def handler(ctx: CommandContext) -> CommandResult:
        services.update_vehicle(ctx, context.company.id, card_id, changes, expected_version)
        return CommandResult(
            200,
            {"vehicle": _payload(services.get_card(context.company.id, card_id), detail=True)},
        )

    payload: dict[str, Any] = {"card_id": str(card_id), "expected_version": expected_version}
    if changes.name is not None:
        payload["name"] = changes.name
    if changes.contexts is not None:
        payload["contexts"] = sorted(changes.contexts)
    return run_and_respond(request, "vehicle.update", actor, payload, handler)


@require_http_methods(["PUT"])
def vehicle_details(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """The whole set of data of the creation card except relation, location and odometer unit;
    the interface sends all fields (decision of 24.10.2026: «Edit» of a vehicle)."""
    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    if not _allowed(actor, "vehicle.edit", card):
        raise errors.permission_denied("vehicle.edit")
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    details = characteristics.parse(data, timezone.localdate().year)
    owner = owners.parse(data, card.relation)
    owners.check_rights(actor, owner)
    name = get_str(data, "name", max_length=NAME_MAX, required=False)

    def handler(ctx: CommandContext) -> CommandResult:
        services.update_details(
            ctx, context.company, card_id, details, owner, name, expected_version
        )
        return CommandResult(
            200,
            {
                "vehicle": _payload(services.get_card(context.company.id, card_id), detail=True),
                "warnings": details.warnings,
            },
        )

    payload = {
        "card_id": str(card_id),
        "expected_version": expected_version,
        "name": name,
        "owner": owner.payload(),
        **details.payload(),
    }
    return run_and_respond(request, "vehicle.update_details", actor, payload, handler)


@require_POST
def vehicle_to_warehouse(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """Transfer of an own vehicle without operational contexts to a warehouse (§ 8.1.5; decision
    of 24.10.2026). The right counts in the target location."""
    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    try:
        context_id = UUID(get_str(data, "context_id", max_length=40))
    except ValueError as exc:
        raise errors.validation_error("context_id") from exc
    target = locations.storage_context(context.company.id, context_id)
    if target is None:
        raise errors.validation_error("context_id", code="WAREHOUSE_UNKNOWN")
    if not access.RightsResolver().has_permission(
        actor, "vehicle.transfer_to_warehouse", location_id=target.location_id
    ):
        raise errors.permission_denied("vehicle.transfer_to_warehouse")

    def handler(ctx: CommandContext) -> CommandResult:
        services.transfer_to_warehouse(
            ctx, context.company.id, card_id, context_id, expected_version
        )
        return CommandResult(
            200, {"vehicle": _payload(services.get_card(context.company.id, card_id))}
        )

    payload = {
        "card_id": str(card_id),
        "context_id": str(context_id),
        "expected_version": expected_version,
    }
    return run_and_respond(request, "vehicle.transfer_to_warehouse", actor, payload, handler)


@require_POST
def vehicle_to_garage(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """Move of a vehicle from a warehouse to the garage, into the named usage contexts (§ 8.4.1;
    customer's decision of 07.12.2026). PROPOSAL: the same special
    right as the transfer to a warehouse, in the location of the warehouse."""
    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    if card.storage_context_id is None:
        raise errors.business_rule("VEHICLE_NOT_IN_WAREHOUSE")
    if not access.RightsResolver().has_permission(
        actor, "vehicle.transfer_to_warehouse", location_id=card.accounting_location_id
    ):
        raise errors.permission_denied("vehicle.transfer_to_warehouse")
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    contexts = _contexts(data.get("contexts", []))
    location_id: UUID | None = None
    if data.get("location_id") is not None:
        try:
            location_id = UUID(get_str(data, "location_id", max_length=40))
        except ValueError as exc:
            raise errors.validation_error("location_id") from exc

    def handler(ctx: CommandContext) -> CommandResult:
        services.return_to_garage(
            ctx, context.company.id, card_id, expected_version, contexts, location_id
        )
        return CommandResult(
            200, {"vehicle": _payload(services.get_card(context.company.id, card_id))}
        )

    payload = {
        "card_id": str(card_id),
        "expected_version": expected_version,
        "contexts": sorted(contexts),
        "location_id": str(location_id) if location_id else None,
    }
    return run_and_respond(request, "vehicle.return_to_garage", actor, payload, handler)


def _contexts(value: Any) -> frozenset[str]:
    """Usage context types of the vehicle (§ 8.5.1); an empty list switches all off."""
    if not isinstance(value, list) or not all(isinstance(x, str) for x in value):
        raise errors.validation_error("contexts")
    types = frozenset(value)
    if types - services.USAGE_CONTEXT_TYPES:
        raise errors.validation_error("contexts", code="CONTEXT_TYPE_INVALID")
    return types


# --- Internal move recorded after it happened (§ 8.5.2, § 15.1.3–15.1.5, § 23.6.2) -----------


def _moment(data: dict[str, Any], key: str) -> datetime:
    """An ISO 8601 moment with its offset (§ 4.2.2)."""
    value = data.get(key)
    if not isinstance(value, str) or not value:
        raise errors.validation_error(key, code="FIELD_REQUIRED")
    try:
        moment = datetime.fromisoformat(value)
    except ValueError as exc:
        raise errors.validation_error(key, code="DATETIME_INVALID") from exc
    if moment.tzinfo is None:
        raise errors.validation_error(key, code="DATETIME_WITHOUT_OFFSET")
    return moment


def _uuid(data: dict[str, Any], key: str) -> UUID:
    value = data.get(key)
    if value in (None, ""):
        raise errors.validation_error(key, code="FIELD_REQUIRED")
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise errors.validation_error(key) from exc


def _move_payload(move: VehicleMove) -> dict[str, Any]:
    return {
        "id": str(move.id),
        "order_id": str(move.order_id),
        "from_location_id": str(move.from_location_id),
        "to_location_id": str(move.to_location_id),
        "driver": {
            "employment_id": str(move.driver_employment_id),
            "name": _name(move.driver_employment),
        },
        "actual_start": move.actual_start.astimezone(UTC).isoformat(),
        "actual_end": move.actual_end.astimezone(UTC).isoformat(),
        "note": move.note,
    }


def _name(employment: Employment) -> str:
    user = employment.user
    return f"{user.first_name} {user.last_name}".strip() if user else ""


@require_POST
def vehicle_move(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """vehicle.move in the source location; the destination is chosen freely among the company's
    locations without access to it (§ 15.1.4, decision 23.10.2026)."""
    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    if not _allowed(actor, "vehicle.move", card):
        raise errors.permission_denied("vehicle.move")
    data = parse_json(request)
    move_request = moves.MoveRequest(
        vehicle_card_id=card.id,
        to_location_id=_uuid(data, "to_location_id"),
        driver_employment_id=_uuid(data, "driver_employment_id"),
        actual_start=_moment(data, "actual_start"),
        actual_end=_moment(data, "actual_end"),
        note=get_str(data, "note", max_length=500, required=False),
        restriction_exception=get_str(
            data, "restriction_exception_reason", max_length=1000, required=False
        ),
    )
    if move_request.restriction_exception and not _allowed(
        actor, "vehicle.move_restricted_to_service", card
    ):
        # § 23.5.6: the usual right to move does not give the exception.
        raise errors.permission_denied("vehicle.move_restricted_to_service")

    def handler(ctx: CommandContext) -> CommandResult:
        move = moves.record_move(ctx, context.company.id, move_request)
        refreshed = services.get_card(context.company.id, card_id)
        return CommandResult(201, {"move": _move_payload(move), "vehicle": _payload(refreshed)})

    payload = {
        k: (str(v) if isinstance(v, UUID | datetime) else v)
        for k, v in move_request.__dict__.items()
    }
    return run_and_respond(request, "vehicle.move", actor, payload, handler)


@require_http_methods(["GET"])
def vehicle_moves(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    items = moves.moves_of(context.company.id, card.id)
    return JsonResponse({"moves": [_move_payload(m) for m in items]})


@require_http_methods(["GET"])
def drivers(request: HttpRequest, cmp: str) -> JsonResponse:
    """Employees who may be recorded as the driver of a move: any active employee of the company
    (§ 15.2.4). Only names, for those who move vehicles."""
    context, actor = _actor(request, cmp)
    if not access.RightsResolver().has_permission(actor, "vehicle.move"):
        raise errors.permission_denied("vehicle.move")
    employments = Employment.objects.filter(
        company=context.company, state=Employment.State.ACTIVE
    ).select_related("user")
    items = sorted(
        ({"employment_id": str(e.id), "name": _name(e)} for e in employments),
        key=lambda x: x["name"],
    )
    return JsonResponse({"drivers": items})


@require_http_methods(["PUT"])
def vehicle_acquisition(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """The cost of acquisition of an own vehicle (§ 21.4.2; decision О-3); empty — unknown."""
    from decimal import Decimal, InvalidOperation

    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    if not _allowed(actor, "vehicle.edit", card):
        raise errors.permission_denied("vehicle.edit")
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")
    raw = data.get("cost")
    cost = None
    currency = None
    if raw not in (None, ""):
        try:
            cost = Decimal(str(raw))
        except InvalidOperation as exc:
            raise errors.validation_error("cost", code="AMOUNT_INVALID") from exc
        currency = get_str(data, "currency", max_length=3).upper()

    def handler(ctx: CommandContext) -> CommandResult:
        services.set_acquisition(ctx, context.company.id, card_id, cost, currency, expected_version)
        return CommandResult(
            200, {"vehicle": _payload(services.get_card(context.company.id, card_id))}
        )

    payload = {
        "card_id": str(card_id),
        "cost": str(cost) if cost is not None else None,
        "currency": currency,
        "expected_version": expected_version,
    }
    return run_and_respond(request, "vehicle.acquisition", actor, payload, handler)


# Kinds on the schedule and the right that shows each of them in the vehicle's location.
SCHEDULE_RIGHTS = {
    "rental": "rental.view",
    "service": "service.view",
    "delivery": "delivery.view",
}
# Any period may be asked for (customer's decision of 20.11.2026: a long one is scrolled);
# ten years are a technical ceiling only.
SCHEDULE_MAX_DAYS = 3660


@require_http_methods(["GET"])
def vehicle_schedule(request: HttpRequest, cmp: str) -> JsonResponse:
    """The schedule of vehicles (decision Б3, В-4): own and managed vehicles in the garage with
    their bookings, rentals, service and moves over [from, to), optionally of one location.
    Vehicles by the right to view them; each kind only with its own right in the vehicle's
    location."""
    context, actor = _actor(request, cmp)

    def moment(key: str) -> datetime:
        try:
            value = datetime.fromisoformat(request.GET.get(key, ""))
        except ValueError as exc:
            raise errors.validation_error(key, code="DATETIME_INVALID") from exc
        if value.tzinfo is None:
            raise errors.validation_error(key, code="DATETIME_WITHOUT_OFFSET")
        return value

    start, end = moment("from"), moment("to")
    if end <= start or (end - start).days > SCHEDULE_MAX_DAYS:
        raise errors.validation_error("to", code="PERIOD_INVALID")
    location = request.GET.get("location", "")
    cards = [
        c
        for c in services.cards_of(context.company.id).filter(
            relation__in=(VehicleCard.Relation.OWN, VehicleCard.Relation.MANAGED),
            state=VehicleCard.State.ACTIVE,
            storage_context__isnull=True,
        )
        if _allowed(actor, "vehicle.view", c)
        and (not location or str(c.accounting_location_id) == location)
    ]
    by_card = {str(c.id): c for c in cards}
    kinds = set(SCHEDULE_RIGHTS)
    items = [
        item
        for item in services.schedule(context.company.id, [c.id for c in cards], start, end, kinds)
        if _allowed(
            actor,
            SCHEDULE_RIGHTS["rental" if item["kind"] == "booking" else item["kind"]],
            by_card[item["card_id"]],
        )
    ]
    return JsonResponse(
        {
            "vehicles": [
                {
                    "id": str(c.id),
                    "name": c.name,
                    "location_id": str(c.accounting_location_id)
                    if c.accounting_location_id
                    else None,
                }
                for c in cards
            ],
            "items": items,
        }
    )


@require_POST
def vehicle_owner_data(request: HttpRequest, cmp: str, card_id: UUID) -> JsonResponse:
    """«Update the data»: the card takes the owner's newer values (decision В-12.2)."""
    from c4rsys.fleet import shared

    context, actor = _actor(request, cmp)
    card = services.get_card(context.company.id, card_id)
    if not _allowed(actor, "vehicle.view", card):
        raise errors.not_found()
    if not _allowed(actor, "vehicle.edit", card):
        raise errors.permission_denied("vehicle.edit")
    data = parse_json(request)
    expected_version = get_int(data, "expected_version")

    def handler(ctx: CommandContext) -> CommandResult:
        shared.apply_owner_data(ctx, context.company.id, card_id, expected_version, timezone.now())
        return CommandResult(
            200, {"vehicle": _payload(services.get_card(context.company.id, card_id), detail=True)}
        )

    payload = {"card_id": str(card_id), "expected_version": expected_version}
    return run_and_respond(request, "vehicle.apply_owner_data", actor, payload, handler)
