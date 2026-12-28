"""The mileage read from a photo of the dashboard into an inspection being filled in (ТЗ § 25.9.4,
stage 3). The total mileage (ODO) is never taken from the trip counter (TRIP). The value goes to
the form of the inspection and is saved with it, so the rules of the sequence of readings (§ 8.2.12)
work as for a value entered by hand; here a conflict is only told early."""

import re
from decimal import Decimal
from typing import Any
from uuid import UUID

from c4rsys.companies.models import Company
from c4rsys.files.models import StoredFile
from c4rsys.fleet import odometer
from c4rsys.inspections import access, services
from c4rsys.inspections.models import Inspection
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.recognition import queue
from c4rsys.recognition.models import Job
from c4rsys.recognition.queue import Checked, Group, Review, Task, field_read
from c4rsys.recognition.services import Kind

FILLING = (Inspection.State.DRAFT, Inspection.State.IN_PROGRESS)
UNITS = ("km", "mi")
INSTRUCTION = (
    "The picture is the dashboard of a vehicle, a car or a motorcycle. Read the total mileage: "
    "the odometer, often marked ODO or TOTAL. It is not the trip counter, which is marked TRIP, "
    "TRIP A or TRIP B, is usually smaller and has a digit after the point; it is not the range "
    "left, the average consumption, the clock, the speed or the temperature either. If only one "
    "distance is shown and it is marked as a trip, or nothing tells which of the two it is, leave "
    "the odometer empty. On a mechanical counter the last wheel of another colour shows tenths: "
    "write it after a point. Copy the digits as shown, without spaces and without leading zeros. "
    "Read the trip counter apart, and the unit of the distance only if it is shown. "
    "Leave out whatever cannot be read with confidence, a digit covered by glare too: do not "
    "guess, give an empty text instead."
)


def _field(description: str) -> dict[str, Any]:
    return {"type": "string", "description": description + "; an empty text if not read"}


SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["odometer", "trip", "unit"],
    "properties": {
        "odometer": _field("the total mileage in digits"),
        "trip": _field("the trip counter in digits"),
        "unit": _field("one of: km, mi"),
    },
}


def _distance(value: Any) -> str:
    text = re.sub(r"\s", "", value).replace(",", ".") if isinstance(value, str) else ""
    if not re.fullmatch(r"\d{1,8}(\.\d)?", text):
        return ""
    return f"{Decimal(text).normalize():f}"


def parse(answer: Any) -> dict[str, str]:
    if not isinstance(answer, dict):
        raise errors.business_rule("RECOGNITION_FAILED")
    unit = answer.get("unit")
    unit = unit.strip().lower() if isinstance(unit, str) else ""
    return {
        "odometer": _distance(answer.get("odometer")),
        "trip": _distance(answer.get("trip")),
        "unit": unit if unit in UNITS else "",
    }


def _inspection(company_id: UUID, inspection_id: UUID) -> Inspection:
    return services.get(company_id, inspection_id)


def allow(actor: Actor, company_id: UUID, target_type: str, target_id: UUID) -> None:
    inspection = _inspection(company_id, target_id)
    if not access.can_view(actor, inspection):
        raise errors.not_found()
    if not access._has(actor, "inspection.create", access._location(inspection)):
        raise errors.permission_denied("inspection.create")


def _conflict(inspection: Inspection, value: str) -> str:
    """The reading of the vehicle this one contradicts, empty — none."""
    try:
        odometer.check_new_reading(inspection.vehicle_card, inspection.performed_at, Decimal(value))
    except errors.ApiError as exc:
        found = exc.params.get("conflicts") or [{}]
        return f"{Decimal(found[-1].get('value', '0')).normalize():f}"
    return ""


def review(job: Job) -> Review:
    inspection = _inspection(job.company_id, job.target_id)
    read = job.result or {}
    value, trip, unit = read.get("odometer", ""), read.get("trip", ""), read.get("unit", "")
    warnings: list[tuple[str, str]] = []
    if not value and trip:
        warnings.append(("trip_only", trip))
    if unit and unit != inspection.odometer_unit:
        warnings.append(("unit_other", unit))
    earlier = _conflict(inspection, value) if value else ""
    if earlier:
        warnings.append(("odometer_conflict", earlier))
    held = inspection.odometer_value
    current = f"{held.normalize():f}" if held is not None else ""
    # Never «proved»: nothing in the picture confirms the digits.
    wrong = "odometer_conflict" if earlier else "unit_other" if warnings and value else ""
    fields = [
        field_read("odometer", value, current, error=wrong),
        field_read("trip", trip),
    ]
    return Review(
        [Group("dashboard", fields, whole=True, chosen=bool(value))],
        warnings,
        inspection.version,
        keepable=True,
    )


def apply(ctx: CommandContext, company: Company, job: Job, checked: Checked) -> None:
    """Nothing is written: the value stands in the form and is saved with the inspection."""
    if _inspection(company.id, job.target_id).state not in FILLING:
        raise errors.business_rule("INSPECTION_NOT_EDITABLE")


TASK = Task(
    code="dashboard",
    kind=Kind("dashboard", INSTRUCTION, SCHEMA, parse),
    purpose=StoredFile.Purpose.INSPECTION_PHOTO,
    targets=("inspection",),
    allow=allow,
    dump=lambda read: read,
    review=review,
    apply=apply,
)


def register() -> None:
    queue.register(TASK)
