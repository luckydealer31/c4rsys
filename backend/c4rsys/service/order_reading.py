"""What is read from the order (the act, the bill) of an outer service: whose vehicle it was, the
works, the parts, the mileage and the next service (ТЗ § 25.9.4, stage 4). Nothing is written
here; what is done with it — `order_jobs`."""

from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from c4rsys.platform import errors
from c4rsys.recognition.services import Kind

INSTRUCTION = (
    "The document is a work order, an act of works or a bill of a car or motorcycle service. It "
    "may be in Russian, Thai or English, printed or handwritten; its pages are parts of one "
    "document. Read the title of the document, the name and the tax number of the service, the "
    "number and the date of the document, the VIN and the plate of the vehicle as written, "
    "without the province, and its mileage at the service with the unit if it is shown. "
    "Read every work as a line of works: its name as written, its quantity and its sum. Read "
    "every spare part, material and consumable (oil, filters, liquids) as a line of parts: its "
    "name, article, quantity, unit, price for one unit and sum. A line that is a work together "
    "with its material and has one sum is a work. Totals, taxes and discounts of the whole "
    "document are not lines: read them apart. "
    "Read what the service recommends to do later, its warranty, and the next service: its name, "
    "date and mileage — only when the document names them. "
    "Dates are given in the Gregorian calendar: a year of the Buddhist era is turned into it. "
    "Leave out whatever cannot be read with confidence: do not guess, and do not work out a value "
    "from the others: give an empty text instead."
)
NUMBER = "a decimal number"
DAY = "YYYY-MM-DD"
HEAD: dict[str, tuple[str, int]] = {
    "document_name": ("the title of the document as printed", 200),
    "service_name": ("", 200),
    "service_tax_number": ("", 100),
    "number": ("", 150),
    "vin": ("", 40),
    "plate": ("", 20),
    "recommendations": ("", 1000),
    "warranty": ("", 500),
    "next_service_name": ("", 200),
}
DATES = ("document_date", "next_service_on")
AMOUNTS = ("odometer", "next_service_odometer", "discount", "tax", "total")
WORK = {"name": 200}
WORK_AMOUNTS = ("quantity", "total")
PART = {"name": 200, "article": 100, "unit": 20}
PART_AMOUNTS = ("quantity", "unit_cost", "total")
UNITS = ("km", "mi")
MAX_LINES = 100
MAX_NUMBER = Decimal(10) ** 10


def _field(description: str) -> dict[str, Any]:
    about = "an empty text if not read"
    return {"type": "string", "description": f"{description}; {about}" if description else about}


def _object(fields: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": list(fields),
        "properties": fields,
    }


def _line(texts: dict[str, int], amounts: tuple[str, ...]) -> dict[str, Any]:
    fields = {**{k: _field("") for k in texts}, **{k: _field(NUMBER) for k in amounts}}
    return {"type": "array", "items": _object(fields)}


SCHEMA: dict[str, Any] = _object(
    {
        **{k: _field(about) for k, (about, _) in HEAD.items()},
        **{k: _field(DAY) for k in DATES},
        **{k: _field(NUMBER) for k in AMOUNTS},
        "odometer_unit": _field("one of: km, mi"),
        "currency": _field("ISO 4217"),
        "works": _line(WORK, WORK_AMOUNTS),
        "parts": _line(PART, PART_AMOUNTS),
    }
)


def _text(value: Any, limit: int) -> str:
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def _amount(value: Any) -> str:
    """A positive number as «1250.5»; anything else is as good as not read."""
    if isinstance(value, bool) or not isinstance(value, str | int | float):
        return ""
    try:
        number = Decimal("".join(str(value).split()).replace(",", "."))
    except InvalidOperation:
        return ""
    if not number.is_finite() or not 0 < number < MAX_NUMBER:
        return ""
    return f"{number.normalize():f}"


def _day(value: Any) -> str:
    try:
        return date.fromisoformat(_text(value, 10)).isoformat()
    except ValueError:
        return ""


def _lines(raw: Any, texts: dict[str, int], amounts: tuple[str, ...]) -> list[dict[str, str]]:
    found = []
    for line in raw[:MAX_LINES] if isinstance(raw, list) else []:
        if isinstance(line, dict) and _text(line.get("name"), 200):
            found.append(
                {
                    **{k: _text(line.get(k), limit) for k, limit in texts.items()},
                    **{k: _amount(line.get(k)) for k in amounts},
                }
            )
    return found


def parse(answer: Any) -> dict[str, Any]:
    if not isinstance(answer, dict):
        raise errors.business_rule("RECOGNITION_FAILED")
    unit = _text(answer.get("odometer_unit"), 10).lower()
    currency = _text(answer.get("currency"), 3).upper()
    read: dict[str, Any] = {
        **{k: _text(answer.get(k), limit) for k, (_, limit) in HEAD.items()},
        **{k: _day(answer.get(k)) for k in DATES},
        **{k: _amount(answer.get(k)) for k in AMOUNTS},
        "odometer_unit": unit if unit in UNITS else "",
        "currency": currency if len(currency) == 3 and currency.isalpha() else "",
        "works": _lines(answer.get("works"), WORK, WORK_AMOUNTS),
        "parts": _lines(answer.get("parts"), PART, PART_AMOUNTS),
    }
    read["vin"] = read["vin"].replace(" ", "").upper()
    return read


KIND = Kind("service_order", INSTRUCTION, SCHEMA, parse)
