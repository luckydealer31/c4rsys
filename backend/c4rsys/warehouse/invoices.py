"""A document of a supplier that was read (recognition.py) next to what the company has: the
supplier, the item of every line, the sums and the receipts made already (ТЗ § 25.9.4, stage 4).
Everything here is an offer or a warning; nothing is written."""

from collections import Counter
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db.models import Q

from c4rsys.companies.models import Company
from c4rsys.files.models import StoredFile
from c4rsys.parties import counterparties
from c4rsys.platform.money import round_money
from c4rsys.warehouse import catalog, stock
from c4rsys.warehouse.models import Item, Receipt
from c4rsys.warehouse.recognition import Document, Line

ZERO = Decimal(0)
CENT = Decimal("0.01")


# --- The supplier ---------------------------------------------------------------------------------


def supplier_of(company_id: UUID, document: Document) -> UUID | None:
    return counterparties.of_document(
        company_id, document.supplier_tax_number, document.supplier_name
    )


# --- The item of a line ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Match:
    """One item, or several to choose from; `by` — what it was found by."""

    item: Item | None = None
    by: str = ""
    candidates: list[Item] = field(default_factory=list)


def match(company_id: UUID, line: Line, supplier_id: UUID | None) -> Match:
    """§ 11.2.17: first the article of this supplier, which the company has linked by hand; then
    the barcode, the article of the item and, for a line without an article, its exact name.
    When several items are alike the employee chooses."""
    if supplier_id and line.article:
        entry = stock.find_supplier_article(company_id, supplier_id, line.article)
        if entry is not None and entry.item.state == Item.State.ACTIVE:
            return Match(entry.item, "supplier_article")
    active = catalog.items_of(company_id).filter(state=Item.State.ACTIVE)
    ways = [
        ("barcode", Q(barcodes__code=line.barcode) if line.barcode else None),
        ("article", Q(article__iexact=line.article) if line.article else None),
        ("name", None if line.article else Q(name__iexact=line.name)),
    ]
    for by, same in ways:
        found = list(active.filter(same).distinct()[:10]) if same is not None else []
        if len(found) == 1:
            return Match(found[0], by)
        if found:
            return Match(candidates=found)
    return Match(candidates=list(catalog.search(company_id, line.name)[:5]))


# --- The sums -------------------------------------------------------------------------------------


def _full(line: Line) -> Decimal | None:
    """The sum of a line by its quantity and price, less its discount."""
    if line.quantity is None or line.unit_cost is None:
        return None
    return line.quantity * line.unit_cost - (line.discount or ZERO)


def _near(a: Decimal, b: Decimal, rounded: Decimal) -> bool:
    """`rounded` — how many rounded numbers the sums are made of."""
    return abs(a - b) <= CENT * (1 + rounded)


def line_differs(line: Line, document: Document) -> bool:
    """The sum printed in the line is neither its price by its quantity nor that with the tax or
    before the discount: something of it was read wrong."""
    full = _full(line)
    if full is None or line.total is None or line.quantity is None:
        return False
    before = full + (line.discount or ZERO)
    rate = _rate(line, document)
    likely = [full, before, full * (1 + rate), before * (1 + rate)]
    return not any(_near(line.total, value, line.quantity) for value in likely)


def _goods(document: Document) -> Decimal | None:
    """The sum of the lines; unknown when one of them is."""
    sums = [line.total if line.total is not None else _full(line) for line in document.lines]
    known = [s for s in sums if s is not None]
    return sum(known, ZERO) if known and len(known) == len(sums) else None


def sums(document: Document) -> dict[str, Any]:
    """The lines, less the discount, with the delivery and the tax, against the final amount."""
    goods = _goods(document)
    if goods is None or document.total is None:
        return {"state": "unknown", "goods": _text(goods), "difference": None}
    discount, delivery, tax = (
        value or ZERO for value in (document.discount, document.delivery, document.tax)
    )
    rounded = Decimal(len(document.lines))
    net = goods - discount + delivery
    ways = [net] if document.tax_included is True else [net + tax]
    if document.tax_included is None:
        ways.append(net)
    # The discounts of the lines may be told once more as the discount of the document.
    shown = sum((line.discount or ZERO for line in document.lines), ZERO)
    if shown and _near(shown, discount, rounded):
        ways += [way + discount for way in ways]
    total = document.total
    nearest = min(ways, key=lambda way: abs(way - total))
    agrees = _near(nearest, document.total, rounded)
    return {
        "state": "agrees" if agrees else "differs",
        "goods": _text(goods),
        "difference": None if agrees else _text(document.total - nearest),
    }


def _text(value: Decimal | None) -> str | None:
    return str(value.quantize(CENT)) if value is not None else None


# --- What a unit costs ----------------------------------------------------------------------------


def _rate(line: Line, document: Document) -> Decimal:
    """The tax of a line as a part of its price: its own rate, else that of the document."""
    if line.tax_rate is not None:
        return line.tax_rate / 100
    goods = _goods(document)
    if not document.tax or goods is None:
        return ZERO
    base = goods - (document.discount or ZERO)
    if document.tax_included is True:
        base -= document.tax
    if base <= 0:
        return ZERO
    # The delivery may be taxed as well: the base that gives a whole percent is the right one.
    if document.delivery:
        rate = document.tax / (base + document.delivery)
        if abs(rate * 100 - round(rate * 100)) < CENT:
            return rate
    return document.tax / base


def costs(document: Document, minor_units: int) -> list[dict[str, Decimal]]:
    """For every line, the prices of a unit the employee may take as its cost (§ 11.2.13): as
    printed, with the discounts, with the discounts and the tax that the prices do not include,
    or without the tax they do include. A choice is offered only where it changes something.
    What of these the cost of the company is, is the choice of the employee."""
    full = [_full(line) for line in document.lines]
    goods = sum((f for f in full if f is not None), ZERO)
    known = all(f is not None for f in full)
    shown = sum((line.discount or ZERO for line in document.lines), ZERO)
    discount = document.discount or ZERO
    if shown and _near(shown, discount, Decimal(len(full))):
        discount = ZERO  # it is the sum of the discounts of the lines
    # The discount of the document is divided by the sums of the lines.
    part = 1 - discount / goods if known and goods > 0 and discount < goods else Decimal(1)
    result: list[dict[str, Decimal]] = []
    for line, amount in zip(document.lines, full, strict=True):
        if line.unit_cost is None:
            result.append({})
            continue
        ways = {"document": line.unit_cost}
        if amount is not None and line.quantity:
            net = amount * part / line.quantity
            rate = _rate(line, document)
            ways["discounted"] = net
            if document.tax_included is False:
                ways["with_tax"] = net * (1 + rate)
            elif document.tax_included is True:
                ways["without_tax"] = net / (1 + rate)
        result.append({k: round_money(v, minor_units) for k, v in ways.items()})

    def differs(way: str) -> bool:
        return any(way in ways and ways[way] != ways["document"] for ways in result)

    return [
        {way: cost for way, cost in ways.items() if way == "document" or differs(way)}
        for ways in result
    ]


# --- What to look at ------------------------------------------------------------------------------


def warnings(company: Company, document: Document, currency: str) -> list[tuple[str, str]]:
    found = []
    if document.currency and document.currency != currency:
        found.append(("currency_other", document.currency))
    articles = Counter(line.article.casefold() for line in document.lines if line.article)
    found += [
        ("line_repeated", line)
        for line in dict.fromkeys(
            line.article for line in document.lines if articles[line.article.casefold()] > 1
        )
    ]
    return found


def repeated(
    company_id: UUID,
    file: StoredFile,
    document: Document,
    supplier_id: UUID | None,
    receipt_id: UUID | None,
    visible: set[UUID],
) -> list[tuple[str, str]]:
    """Receipts by the same file or the same number of the same supplier, in the warehouses the
    employee sees: the goods may be in the stock already."""
    same = Q(document__sha256=file.sha256)
    if document.document_number:
        same |= Q(document_number__iexact=document.document_number) & (
            Q(supplier_id=supplier_id) | Q(supplier__isnull=True)
            if supplier_id
            else Q(supplier__isnull=True)
        )
    made = Receipt.objects.filter(same, company_id=company_id, context_id__in=visible)
    if receipt_id:
        made = made.exclude(pk=receipt_id)
    numbers = made.order_by("-created_at").values_list("number", flat=True)[:5]
    return [("document_repeated", str(number)) for number in numbers]
