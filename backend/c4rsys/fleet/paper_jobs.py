"""Documents read into a vehicle that is in the garage already (ТЗ § 25.9.4, stage 3): a paper of
the vehicle corrects its data and is kept as a document of its card, an insurance policy becomes
such a document. The employee checks everything first (recognition/queue.py); the values are
written by the functions that write what is entered by hand."""

from datetime import date
from typing import Any
from uuid import UUID

from django.utils import timezone

from c4rsys.companies import access
from c4rsys.companies.models import Company
from c4rsys.files.models import StoredFile
from c4rsys.fleet import card_documents, characteristics, imports, recognition, services
from c4rsys.fleet.models import VehicleCard, VehicleCardWorkingValue
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.recognition import checks, queue
from c4rsys.recognition.models import Job
from c4rsys.recognition.queue import Checked, Group, Review, Task, field_read
from c4rsys.recognition.services import Kind

TARGET = "vehicle_card"
PLATE_FIELDS = ("plate", "plate_country", "plate_region")
CARD_FIELDS = (
    "vehicle_type",
    "make",
    "model",
    "year",
    *PLATE_FIELDS,
    "vin",
    "body_number",
    "chassis_number",
    "frame_number",
    "engine_number",
    "color",
    "body_type",
    "fuel_type",
    "transmission",
    "drive",
    "engine_volume_cc",
    "power_hp",
    "power_kw",
    "seats",
    "doors",
    "curb_weight_kg",
    "gross_weight_kg",
    "vehicle_category",
    "eco_class",
    "type_approval",
    "special_marks",
)
WHOLE_NUMBERS = ("year", *recognition.NUMBERS)
# The fields of a document of the card and their longest length.
DOCUMENT_TEXTS = {"name": 200, "number": 150, "issued_by": 200}
DOCUMENT_DATES = ("valid_from", "valid_until")


def allow(actor: Actor, company_id: UUID, target_type: str, target_id: UUID) -> None:
    card = services.get_card(company_id, target_id)
    rights = access.RightsResolver()
    location_id = card.accounting_location_id
    if not rights.has_permission(actor, "vehicle.view", location_id=location_id):
        raise errors.not_found()
    if not rights.has_permission(actor, "vehicle.edit", location_id=location_id):
        raise errors.permission_denied("vehicle.edit")


# --- The card ------------------------------------------------------------------------------------


def values_of(card: VehicleCard) -> dict[str, Any]:
    """The data the card shows, as input of `characteristics.parse`: the values of the vehicle
    with those the card keeps for itself."""
    vehicle = card.vehicle
    own = dict(
        VehicleCardWorkingValue.objects.filter(
            vehicle_card=card, ended_at__isnull=True
        ).values_list("field", "value")
    )
    data: dict[str, Any] = {"transport_class": vehicle.transport_class}
    for name in characteristics.FIELDS:
        value = own.get(name, characteristics.value_of(vehicle, name))
        data.update(characteristics.input_of(name, value))
    plate = vehicle.plates.filter(valid_to__isnull=True).first()
    data.update(
        plate=plate.number if plate else "",
        plate_country=plate.country if plate else "",
        plate_country_other=plate.country_other if plate else "",
        plate_region=plate.region if plate else "",
        inventory_number=card.inventory_number,
        barcode=card.barcode,
    )
    return data


def _text_of(name: str, value: Any) -> str:
    if value in (None, ""):
        return ""
    # «110.0» of the database is «110» of a paper.
    return f"{float(value):g}" if name in characteristics.DECIMAL_FIELDS else str(value)


def _current(data: dict[str, Any], name: str) -> str:
    if name in ("make", "model"):
        named = {"code": data[name], "other": data[f"{name}_other"]}
        return characteristics.display(name, named)
    return _text_of(name, data.get(name))


def _details(card: VehicleCard, given: dict[str, str]) -> characteristics.Characteristics:
    unknown = set(given) - set(CARD_FIELDS)
    if unknown:
        raise errors.validation_error(f"card.{min(unknown)}", code="VALUE_UNKNOWN")
    data = values_of(card)
    for name, value in given.items():
        if name in WHOLE_NUMBERS:
            if value and not (value.isascii() and value.isdigit() and len(value) < 10):
                raise errors.validation_error(name, code="NUMBER_INVALID")
            data[name] = int(value) if value else None
        elif name not in ("make", "model"):
            data[name] = value
    if given.get("plate_country"):
        data["plate_country_other"] = ""
    if data["body_type"] not in characteristics.BODY_TYPES.get(data["vehicle_type"], []):
        # A body belongs to the type; of a changed type the former one is not kept.
        data["body_type"] = ""
    if "make" in given:
        data["make"], data["make_other"], found = imports._make(given["make"], data["vehicle_type"])
        data["vehicle_type"] = data["vehicle_type"] or found
    if "make" in given or "model" in given:
        # A model of the catalog belongs to its make.
        named = given.get("model", _current(values_of(card), "model"))
        data["model"], data["model_other"] = imports._model(named, data["make"])
    return characteristics.parse(data, timezone.localdate().year)


def other_vehicle(data: dict[str, Any], vin: str, plate: str) -> list[tuple[str, str]]:
    """The document names another VIN or plate than the card: it may be of another vehicle."""
    found = []
    if vin and data["vin"] and vin != data["vin"]:
        found.append(("vin_other", vin))
    mine = characteristics.normalize_plate(data["plate"]).translate(checks.LATIN)
    read = characteristics.normalize_plate(plate).translate(checks.LATIN)
    if mine and read and mine != read:
        found.append(("plate_other", plate))
    return found


def document_group(
    name: str, card: VehicleCard, values: dict[str, str], warnings: list[tuple[str, str]]
) -> Group:
    known = bool(values["number"]) and any(
        characteristics.normalize_plate(d.number)
        == characteristics.normalize_plate(values["number"])
        for d in card_documents.active_of(card.id)
    )
    if known:
        warnings.append(("document_known", values["number"]))
    until = values["valid_until"]
    if until and until < timezone.localdate().isoformat():
        warnings.append(("document_expired", until))
    fields = [
        field_read(key, values[key], error=_period(values) if key == "valid_until" else "")
        for key in (*DOCUMENT_TEXTS, *DOCUMENT_DATES)
    ]
    return Group(name, fields, whole=True, chosen=not known)


def _period(values: dict[str, str]) -> str:
    start, end = values["valid_from"], values["valid_until"]
    return "period" if start and end and end < start else ""


def keepable(job: Job) -> bool:
    return StoredFile.objects.filter(
        pk=job.file_id, content_type__in=card_documents.FILE_TYPES
    ).exists()


def add_document(
    ctx: CommandContext, job: Job, card_id: UUID, given: dict[str, str], *, with_file: bool
) -> None:
    unknown = set(given) - {*DOCUMENT_TEXTS, *DOCUMENT_DATES}
    if unknown:
        raise errors.validation_error(min(unknown), code="VALUE_UNKNOWN")
    texts = {}
    for key, limit in DOCUMENT_TEXTS.items():
        texts[key] = given.get(key, "")
        if len(texts[key]) > limit:
            raise errors.validation_error(key, code="TOO_LONG", max_length=limit)
    if not texts["name"]:
        raise errors.validation_error("name", code="FIELD_REQUIRED")
    days: dict[str, date | None] = {}
    for key in DOCUMENT_DATES:
        try:
            days[key] = date.fromisoformat(given[key]) if given.get(key) else None
        except ValueError as exc:
            raise errors.validation_error(key, code="DATE_INVALID") from exc
    card_documents.add(
        ctx,
        job.company_id,
        card_id,
        card_documents.DocumentData(
            name=texts["name"],
            number=texts["number"],
            issued_by=texts["issued_by"],
            valid_from=days["valid_from"],
            valid_until=days["valid_until"],
            file_id=job.file_id if with_file else None,
            file_name=job.file_name if with_file else "",
        ),
    )


# --- A paper of the vehicle ----------------------------------------------------------------------


def _paper_review(job: Job, actor: Actor) -> Review:
    card = services.get_card(job.company_id, job.target_id)
    data = values_of(card)
    texts = job.result or {}
    read = {name: _text_of(name, texts.get(name)) for name in CARD_FIELDS}
    doubts = checks.vin(read["vin"])
    fields = [
        field_read(
            name,
            read[name],
            _current(data, name),
            proved=name == "vin" and checks.vin_proved(read["vin"]),
            error=doubts[0].code if name == "vin" and doubts else "",
        )
        for name in CARD_FIELDS
    ]
    warnings = other_vehicle(data, read["vin"], read["plate"])
    if texts.get("other_vehicles"):
        warnings.append(("other_vehicles", texts["other_vehicles"]))
    blank = dict.fromkeys((*DOCUMENT_TEXTS, *DOCUMENT_DATES), "")
    paper = {
        **blank,
        "name": texts.get("paper_name") or "",
        "number": texts.get("paper_number") or "",
        "issued_by": texts.get("paper_issued_by") or "",
        "valid_from": texts.get("paper_issued_on") or "",
    }
    groups = [Group("card", fields), document_group("paper", card, paper, warnings)]
    if texts.get("passport_number"):
        passport = {**blank, "number": texts["passport_number"]}
        groups.append(document_group("passport", card, passport, warnings))
    return Review(groups, warnings, card.version, keepable(job))


def _paper_apply(ctx: CommandContext, company: Company, job: Job, checked: Checked) -> None:
    known_groups(checked, ("card", "paper", "passport"))
    # Before the documents: they do not change the version of the card.
    if "card" in checked.groups:
        card = services.get_card(company.id, job.target_id)
        details = _details(card, checked.groups["card"])
        # A name made of the data follows them; one given by hand stays.
        before = characteristics.parse(values_of(card), timezone.localdate().year)
        name = "" if card.name == characteristics.make_name(before) else card.name
        services.update_details(
            ctx, company, card.id, details, None, name, checked.expected_version
        )
    for group in ("paper", "passport"):
        if group in checked.groups:
            with_file = checked.keep_file and group == "paper"
            add_document(ctx, job, job.target_id, checked.groups[group], with_file=with_file)


def known_groups(checked: Checked, allowed: tuple[str, ...]) -> None:
    unknown = set(checked.groups) - set(allowed)
    if unknown or not checked.groups:
        raise errors.validation_error("groups", code="VALUE_UNKNOWN")


PAPER = Task(
    code="vehicle_paper",
    kind=recognition.KIND,
    purpose=StoredFile.Purpose.VEHICLE_PAPER,
    targets=(TARGET,),
    allow=allow,
    dump=lambda paper: {**paper.texts, **paper.numbers},
    review=_paper_review,
    apply=_paper_apply,
)


# --- An insurance policy -------------------------------------------------------------------------

POLICY_TEXTS = {"name": 200, "number": 150, "issued_by": 200, "vin": 40, "plate": 20}

POLICY_INSTRUCTION = (
    "The document is an insurance policy of a vehicle: a compulsory one (such as the Thai «Por Ror "
    "Bor» or the Russian OSAGO) or a voluntary one, its certificate or its schedule. It may be in "
    "Russian, Thai or English, printed or handwritten; its pages are parts of one document. Read "
    "the name of the document as printed, with the kind of the insurance; the number of the policy "
    "with its series, as written — not the number of an application, a receipt or a sticker; the "
    "name of the insurer; the first and the last day of the insurance; the VIN or the chassis "
    "number of the vehicle and its plate as written, without the province. "
    "Dates are given in the Gregorian calendar: a year of the Buddhist era is turned into it. If "
    "the insurance ends at midnight or at noon of a day, that day is the last one. "
    "Leave out whatever cannot be read with confidence: do not guess, and do not work out a value "
    "from another one: give an empty text instead."
)
POLICY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": [*POLICY_TEXTS, *DOCUMENT_DATES],
    "properties": {
        **{k: recognition._field(f"up to {v} characters") for k, v in POLICY_TEXTS.items()},
        **{k: recognition._field("YYYY-MM-DD") for k in DOCUMENT_DATES},
    },
}


def parse_policy(answer: Any) -> dict[str, str]:
    if not isinstance(answer, dict):
        raise errors.business_rule("RECOGNITION_FAILED")
    read = {k: recognition._text(answer.get(k), v) for k, v in POLICY_TEXTS.items()}
    read["vin"] = read["vin"].replace(" ", "").upper()
    for key in DOCUMENT_DATES:
        try:
            read[key] = date.fromisoformat(recognition._text(answer.get(key), 10)).isoformat()
        except ValueError:
            read[key] = ""
    return read


def _policy_review(job: Job, actor: Actor) -> Review:
    card = services.get_card(job.company_id, job.target_id)
    read = {**dict.fromkeys((*POLICY_TEXTS, *DOCUMENT_DATES), ""), **(job.result or {})}
    warnings = other_vehicle(values_of(card), read["vin"], read["plate"])
    return Review(
        [document_group("policy", card, read, warnings)], warnings, card.version, keepable(job)
    )


def _policy_apply(ctx: CommandContext, company: Company, job: Job, checked: Checked) -> None:
    known_groups(checked, ("policy",))
    add_document(ctx, job, job.target_id, checked.groups["policy"], with_file=checked.keep_file)


POLICY = Task(
    code="insurance",
    kind=Kind("insurance", POLICY_INSTRUCTION, POLICY_SCHEMA, parse_policy),
    purpose=StoredFile.Purpose.VEHICLE_PAPER,
    targets=(TARGET,),
    allow=allow,
    dump=lambda read: read,
    review=_policy_review,
    apply=_policy_apply,
)


def register() -> None:
    queue.register(PAPER)
    queue.register(POLICY)
