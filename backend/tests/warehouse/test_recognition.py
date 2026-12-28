"""Reading a document of a supplier into a receipt (customer's decision of 20.11.2026). The outer
service is not chosen yet: the tests put a function in its socket."""

from decimal import Decimal
from typing import Any

import pytest
from django.test import Client

from c4rsys.warehouse import invoices, recognition
from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.files.helpers import PNG, upload
from tests.recognition.helpers import service as reading_service
from tests.warehouse.test_receipts import (  # noqa: F401
    cmp,
    item,
    receipt,
    supplier,
    warehouse,
)

pytestmark = pytest.mark.django_db

ANSWER: dict[str, Any] = {
    "supplier_name": "  Phuket  Parts Co ",
    "document_date": "2026-11-12",
    "document_number": "INV-77",
    "currency": "thb",
    "lines": [
        {"name": "Brake pads front", "article": "bp-100", "quantity": "2", "unit_cost": "1 250,50"},
        {"name": "Oil filter", "article": None, "quantity": "4", "unit_cost": None},
        {"name": "Wiper blade 600", "article": "WB-600", "quantity": "minus", "unit_cost": "-5"},
        {"name": "   ", "article": "X", "quantity": "1", "unit_cost": "1"},
    ],
}


def _document(owner: Client) -> str:
    made = upload(owner, "warehouse_document", key=next(iter(key().values())))
    assert made.status_code == 201, made.content
    return str(made.json()["file"]["id"])


def _read(owner: Client, cmp: str, document: str | None, **more: Any) -> Any:  # noqa: F811
    body = {"document_id": document, **more}
    return post(owner, f"/api/c/{cmp}/warehouse/receipts/recognize", body, key())


def _line(**values: str) -> dict[str, str]:
    fields = (
        "name article barcode quantity unit unit_cost discount tax_rate total"  # as in the schema
    )
    return {**dict.fromkeys(fields.split(), ""), **values}


# The line discount is 100, the discount of the document 10 % of the rest, the tax 7 % on top.
TAXED: dict[str, Any] = {
    "supplier_name": "AUTO PARTS CO",
    "supplier_tax_number": "",
    "buyer_name": "Phuket Cars",
    "buyer_tax_number": "",
    "document_date": "2026-11-12",
    "document_number": "INV-88",
    "currency": "THB",
    "discount": "190",
    "delivery": "",
    "tax": "119.70",
    "tax_included": "no",
    "total": "1829.70",
    "lines": [
        _line(
            name="Pads", article="S-1", quantity="2", unit_cost="500", discount="100", total="900"
        ),
        _line(name="Oil", article="S-2", quantity="4", unit_cost="250", total="1,000.00"),
    ],
}


@pytest.fixture
def service(settings: Any) -> Any:
    """A service in the socket: it answers with what the test has put into `answer`."""
    box: dict[str, Any] = {"answer": ANSWER, "seen": []}

    def fake(content: bytes, content_type: str) -> Any:
        box["seen"].append((len(content), content_type))
        if isinstance(box["answer"], Exception):
            raise box["answer"]
        return box["answer"]

    with reading_service(settings, fake):
        yield box


def test_without_a_service_the_feature_is_off(owner: Client, cmp: str) -> None:  # noqa: F811
    assert owner.get("/api/catalog/warehouse-options").json()["invoice_recognition"] is False
    refused = _read(owner, cmp, _document(owner))
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "RECOGNITION_NOT_CONFIGURED"


def test_the_lines_are_compared_with_the_catalog(owner: Client, cmp: str, service: Any) -> None:  # noqa: F811
    assert owner.get("/api/catalog/warehouse-options").json()["invoice_recognition"] is True
    items = f"/api/c/{cmp}/warehouse/items"
    pads = post(
        owner, items, {"name": "Колодки передние", "unit": "piece", "article": "BP-100"}, key()
    )
    oil = post(owner, items, {"name": "oil filter", "unit": "piece"}, key()).json()["item"]
    wiper = post(owner, items, {"name": "Wiper blade 600 mm", "unit": "piece"}, key()).json()[
        "item"
    ]

    read = _read(owner, cmp, _document(owner))
    assert read.status_code == 200, read.content
    body = read.json()
    assert service["seen"] == [(len(PNG), "image/png")]
    assert (body["supplier_name"], body["document_date"]) == ("Phuket Parts Co", "2026-11-12")
    assert (body["document_number"], body["currency"]) == ("INV-77", "THB")
    by_article, by_name, unknown = body["lines"]  # the line without a name is dropped
    # The article finds the item whatever its name here is; the number is read with its comma.
    assert by_article["item"]["id"] == pads.json()["item"]["id"]
    assert (by_article["quantity"], by_article["unit_cost"]) == ("2", "1250.50")
    # Without an article the exact name does, whatever the capitals.
    assert by_name["item"]["id"] == oil["id"]
    assert by_name["unit_cost"] is None
    # Nothing found: the likely items are named, the wrong numbers are as good as not read.
    assert unknown["item"] is None
    assert [c["id"] for c in unknown["candidates"]] == [wiper["id"]]
    assert (unknown["quantity"], unknown["unit_cost"]) == (None, None)
    # Nothing is written by reading.
    assert owner.get(f"/api/c/{cmp}/warehouse/receipts").json()["receipts"] == []


def test_a_failure_of_the_service_and_a_wrong_file(owner: Client, cmp: str, service: Any) -> None:  # noqa: F811
    document = _document(owner)
    for broken in (RuntimeError("down"), "not a document", {"lines": "none"}):
        service["answer"] = broken
        failed = _read(owner, cmp, document)
        assert failed.status_code == 422
        assert failed.json()["error"]["code"] == "RECOGNITION_FAILED"
    for wrong in (None, "0190a000-0000-7000-8000-000000000000"):
        refused = _read(owner, cmp, wrong)
        assert refused.status_code == 400
        assert refused.json()["error"]["code"] == "FILE_NOT_USABLE"


def test_the_article_of_the_supplier_finds_the_item(
    owner: Client,
    cmp: str,  # noqa: F811
    service: Any,
) -> None:
    service["answer"] = TAXED
    pads = item(owner, cmp, "Колодки", "piece")
    seller = supplier(owner, cmp)
    document = _document(owner)

    before = _read(owner, cmp, document).json()
    # The supplier is known by its name, whatever the capitals; the article is not linked yet.
    assert before["supplier_id"] == seller
    assert before["lines"][0]["item"] is None
    link = {"supplier_id": seller, "article": "s-1"}
    url = f"/api/c/{cmp}/warehouse/items/{pads['id']}/supplier-articles"
    assert post(owner, url, link, key()).status_code == 201

    after = _read(owner, cmp, document).json()
    assert after["lines"][0]["item"]["id"] == pads["id"]
    assert after["lines"][0]["matched_by"] == "supplier_article"
    # The same file is not read again; of another supplier this article says nothing.
    assert len(service["seen"]) == 1
    other = post(
        owner,
        f"/api/c/{cmp}/counterparties",
        {
            "kind": "company",
            "company_name": "Other Parts",
            "contacts": [{"kind": "email", "value": "a@other.example"}],
        },
        key(),
    ).json()["counterparty"]["id"]
    asked = _read(owner, cmp, document, supplier_id=other).json()
    assert asked["lines"][0]["item"] is None


def test_several_alike_items_are_a_choice(owner: Client, cmp: str, service: Any) -> None:  # noqa: F811
    items = f"/api/c/{cmp}/warehouse/items"
    for name in ("Колодки А", "Колодки Б"):
        made = post(owner, items, {"name": name, "unit": "piece", "article": "S-1"}, key())
        assert made.status_code == 201, made.content
    service["answer"] = TAXED
    line = _read(owner, cmp, _document(owner)).json()["lines"][0]
    assert line["item"] is None
    assert {c["name"] for c in line["candidates"]} == {"Колодки А", "Колодки Б"}


def test_a_percent_discount_and_a_taxed_delivery() -> None:
    """As a made-up Russian invoice was read by the real service (28.12.2026)."""
    head = dict.fromkeys(recognition.HEAD, "")
    line = dict.fromkeys(recognition.LINE, "")
    document = recognition.parse(
        {
            **head,
            "delivery": "500.00",
            "tax": "2418.00",
            "total": "14508.00",
            "tax_included": "no",
            "lines": [
                {**line, "name": "Filter", "quantity": "4", "unit_cost": "650.00"}
                | {"discount": "10%", "total": "2340.00"},
                {**line, "name": "Oil", "quantity": "2", "unit_cost": "4625", "total": "9250"},
            ],
        }
    )
    assert document.lines[0].discount == Decimal(260)
    assert not invoices.line_differs(document.lines[0], document)
    assert invoices.sums(document)["state"] == "agrees"
    first, second = invoices.costs(document, 2)
    assert {k: str(v) for k, v in first.items()} == {
        "document": "650.00",
        "discounted": "585.00",
        "with_tax": "702.00",
    }
    assert second["with_tax"] == Decimal("5550.00")


def test_discounts_tax_and_the_total(owner: Client, cmp: str, service: Any) -> None:  # noqa: F811
    service["answer"] = TAXED
    document = _document(owner)
    read = _read(owner, cmp, document).json()
    # 900 + 1000 − 190 + 119.70 = 1829.70
    assert read["sums"] == {"state": "agrees", "goods": "1900.00", "difference": None}
    assert read["warnings"] == []
    pads, oil = read["lines"]
    assert (pads["differs"], oil["differs"]) == (False, False)
    # 500 → (1000 − 100) × 0.9 / 2 = 405 → with the tax of 7 % 433.35.
    assert pads["costs"] == {"document": "500.00", "discounted": "405.00", "with_tax": "433.35"}
    assert oil["costs"] == {"document": "250.00", "discounted": "225.00", "with_tax": "240.75"}

    # A misread total and a misread quantity are told, and so is another currency.
    wrong = {**TAXED, "total": "1929.70", "currency": "USD"}
    wrong["lines"] = [{**TAXED["lines"][0], "quantity": "3"}, TAXED["lines"][1]]
    service["answer"] = wrong
    again = upload(owner, "warehouse_document", content=PNG + b"2", key=next(iter(key().values())))
    read = _read(owner, cmp, again.json()["file"]["id"]).json()
    assert read["sums"]["state"] == "differs"
    assert read["sums"]["difference"] == "100.00"
    assert [line["differs"] for line in read["lines"]] == [True, False]
    assert read["warnings"] == [{"code": "currency_other", "value": "USD"}]
    assert read["lines"][0]["costs"] == {}


def test_a_tax_inside_the_prices(owner: Client, cmp: str, service: Any) -> None:  # noqa: F811
    service["answer"] = {
        **TAXED,
        "discount": "",
        "tax": "70",
        "tax_included": "yes",
        "total": "1070",
        "lines": [_line(name="Oil", quantity="2", unit_cost="535", total="1070")],
    }
    read = _read(owner, cmp, _document(owner)).json()
    assert read["sums"]["state"] == "agrees"
    assert read["lines"][0]["costs"] == {"document": "535.00", "without_tax": "500.00"}


def test_a_repeated_document_is_told(owner: Client, cmp: str, service: Any) -> None:  # noqa: F811
    service["answer"] = TAXED
    pads = item(owner, cmp, "Колодки", "piece")
    seller = supplier(owner, cmp)
    document = _document(owner)
    made = receipt(
        owner,
        cmp,
        context_id=warehouse(owner, cmp),
        supplier_id=seller,
        document_number="inv-88",
        lines=[{"item_id": pads["id"], "quantity": 1}],
    )
    assert made.status_code == 201, made.content
    made = made.json()["receipt"]
    assert made["document_number"] == "inv-88"
    told = [{"code": "document_repeated", "value": str(made["number"])}]
    assert _read(owner, cmp, document).json()["warnings"] == told
    # The receipt being filled in is not a repetition of itself.
    assert _read(owner, cmp, document, receipt_id=made["id"]).json()["warnings"] == []
