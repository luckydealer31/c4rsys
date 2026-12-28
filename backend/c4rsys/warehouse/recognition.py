"""Reading a delivery note, a receipt or another document of a supplier (customer's decision of
20.11.2026): the supplier, the date, the number and the lines with their articles, quantities
and prices, for a warehouse receipt to be filled from them.

The reading itself is done by an outer service through `c4rsys.recognition`: it is given
`INSTRUCTION` and answers with the JSON of `SCHEMA`, and `parse` checks the answer.

Nothing is written here: the result is an offer the employee accepts line by line."""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from c4rsys.platform import errors
from c4rsys.recognition.services import Kind

# What a service is asked for. The languages and the handwriting are the customer's decision.
INSTRUCTION = (
    "The document is a delivery note, an invoice or a receipt of a supplier of spare parts and "
    "materials. It may be in Russian, Thai or English, printed or handwritten. Read the "
    "supplier and the buyer with their tax numbers, the date and the number of the document, the "
    "currency and every line of goods: its name as written, its article (part number) — not the "
    "number of the line, its barcode, its quantity and unit, its price for one unit, its discount "
    "for the line — an amount, or a percent with the sign %, its tax rate in percent and its sum, "
    "all as printed. "
    "Totals, taxes, delivery and discounts of the whole document are not lines of goods: read "
    "them apart — the discount of the whole document, the delivery, the tax and the final amount "
    "to pay. Say whether the prices of the lines include the tax only when the document shows it. "
    "Leave out whatever cannot be read with confidence: do not guess, and do not work out a "
    "number from the others: give an empty text instead."
)
NUMBER = "a decimal number; empty — not in the document"
# Texts without `null`: a schema with many such fields is refused by the service.
HEAD = {
    "supplier_name": "",
    "supplier_tax_number": "",
    "buyer_name": "",
    "buyer_tax_number": "",
    "document_date": "YYYY-MM-DD",
    "document_number": "",
    "currency": "ISO 4217",
    "discount": NUMBER,
    "delivery": NUMBER,
    "tax": NUMBER,
    "total": NUMBER,
}
LINE = {
    "name": "",
    "article": "",
    "barcode": "",
    "quantity": NUMBER,
    "unit": "",
    "unit_cost": NUMBER,
    "discount": "a decimal number, or a percent as 10%; empty — not in the document",
    "tax_rate": NUMBER,
    "total": NUMBER,
}


def _object(fields: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": list(fields),
        "properties": fields,
    }


def _texts(fields: dict[str, str]) -> dict[str, Any]:
    return {
        name: {"type": "string", **({"description": about} if about else {})}
        for name, about in fields.items()
    }


SCHEMA: dict[str, Any] = _object(
    {
        **_texts(HEAD),
        "tax_included": {"type": "string", "enum": ["yes", "no", "unknown"]},
        "lines": {"type": "array", "items": _object(_texts(LINE))},
    }
)
MAX_LINES = 200
MAX_NUMBER = Decimal("10000000000")


@dataclass(frozen=True)
class Line:
    name: str
    article: str
    quantity: Decimal | None
    unit_cost: Decimal | None
    barcode: str = ""
    unit: str = ""
    discount: Decimal | None = None
    tax_rate: Decimal | None = None
    total: Decimal | None = None


@dataclass(frozen=True)
class Document:
    supplier_name: str
    document_date: date | None
    document_number: str
    currency: str
    lines: tuple[Line, ...]
    supplier_tax_number: str = ""
    buyer_name: str = ""
    buyer_tax_number: str = ""
    discount: Decimal | None = None
    delivery: Decimal | None = None
    tax: Decimal | None = None
    total: Decimal | None = None
    tax_included: bool | None = None


def _text(value: Any, limit: int) -> str:
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def _number(value: Any) -> Decimal | None:
    """A positive decimal; anything else is as good as not read."""
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return None
    try:
        number = Decimal(str(value).replace(" ", "").replace(",", "."))
    except InvalidOperation:
        return None
    return number if number.is_finite() and 0 < number < MAX_NUMBER else None


def _rate(value: Any) -> Decimal | None:
    number = _number(value.replace("%", "") if isinstance(value, str) else value)
    return number if number is not None and number < 100 else None


def _line_discount(raw: dict[str, Any]) -> Decimal | None:
    """The discount of the line as an amount; one printed as a percent is of its full price."""
    printed = raw.get("discount")
    if not isinstance(printed, str) or "%" not in printed:
        return _number(printed)
    rate, quantity, price = (
        _rate(printed),
        _number(raw.get("quantity")),
        _number(raw.get("unit_cost")),
    )
    if rate is None or quantity is None or price is None:
        return None
    return (quantity * price * rate / 100).quantize(Decimal("0.01"))


def _date(value: Any) -> date | None:
    try:
        return date.fromisoformat(value) if isinstance(value, str) else None
    except ValueError:
        return None


def parse(answer: Any) -> Document:
    """The answer of a service, checked: a wrong value is dropped, a line without a name too."""
    if not isinstance(answer, dict) or not isinstance(answer.get("lines"), list):
        raise errors.business_rule("RECOGNITION_FAILED")
    lines = []
    for raw in answer["lines"][:MAX_LINES]:
        if not isinstance(raw, dict):
            continue
        name = _text(raw.get("name"), 200)
        if name:
            lines.append(
                Line(
                    name=name,
                    article=_text(raw.get("article"), 100),
                    quantity=_number(raw.get("quantity")),
                    unit_cost=_number(raw.get("unit_cost")),
                    barcode=_text(raw.get("barcode"), 100).replace(" ", ""),
                    unit=_text(raw.get("unit"), 20),
                    discount=_line_discount(raw),
                    tax_rate=_rate(raw.get("tax_rate")),
                    total=_number(raw.get("total")),
                )
            )
    currency = _text(answer.get("currency"), 3).upper()
    return Document(
        supplier_name=_text(answer.get("supplier_name"), 200),
        document_date=_date(answer.get("document_date")),
        document_number=_text(answer.get("document_number"), 100),
        currency=currency if len(currency) == 3 and currency.isalpha() else "",
        lines=tuple(lines),
        supplier_tax_number=_text(answer.get("supplier_tax_number"), 100),
        buyer_name=_text(answer.get("buyer_name"), 200),
        buyer_tax_number=_text(answer.get("buyer_tax_number"), 100),
        discount=_number(answer.get("discount")),
        delivery=_number(answer.get("delivery")),
        tax=_number(answer.get("tax")),
        total=_number(answer.get("total")),
        tax_included={"yes": True, "no": False}.get(str(answer.get("tax_included"))),
    )


KIND = Kind("invoice", INSTRUCTION, SCHEMA, parse)
