"""The set of starting templates (ТЗ § 18.1.5–18.1.6, § 18.1.11, § 12.1.6, § 16.7.6; customer's
request of 23.12.2026): the texts of the languages agree, every kind has a template, and each
template makes a document from its source."""

import re
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest import mock

import pytest
from django.apps import apps
from django.test import Client

from c4rsys.documents import starters, templates
from c4rsys.documents.models import DocumentKind, DocumentTemplate
from c4rsys.rentals import issue as issue_module
from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.documents.test_templates import _content, _make, _template
from tests.finance.test_records import _account
from tests.orders.test_order_actions import _create, _propose
from tests.rentals.scenario import NOW, Scenario, issue

pytestmark = pytest.mark.django_db
CODES = [x.code for x in starters.STARTERS]


@pytest.fixture
def frozen() -> Iterator[None]:
    with mock.patch.object(issue_module, "timezone", SimpleNamespace(now=lambda: NOW)):
        yield


def _made(client: Client, s: Scenario, code: str, source_id: str, language: str = "en") -> str:
    made = _make(client, s, _template(client, s, code, language)["id"], source_id)
    assert made.status_code == 201, made.content
    content = _content(made.json()["document"])
    assert "{{" not in content and "missing" not in content
    return content


@pytest.mark.parametrize("code", CODES)
def test_languages_have_the_same_fields_and_structure(code: str) -> None:
    starter = next(x for x in starters.STARTERS if x.code == code)

    def shape(language: str) -> tuple[Any, ...]:
        title, content = starters.text(code, language)
        assert title and content.startswith("# ")
        templates.validate(content, starter.source, list(starter.required))
        lines = content.splitlines()
        return (
            re.findall(r"\{\{[^}]+\}\}", content),
            # A heading, an item of a list, a numbered clause, a blank to fill, a text or nothing.
            [
                re.match(r"#+ |- |\d+\.(?:\d+\.)? |\*\*|$|", line).group()  # type: ignore[union-attr]
                for line in lines
            ],
            [len(re.findall(r"_{4,}", line)) for line in lines],
        )

    assert shape("en") == shape("ru") == shape("th")


def test_every_starting_kind_has_a_template() -> None:
    kinds = set(DocumentKind.objects.filter(company__isnull=True).values_list("code", flat=True))
    assert {x.kind for x in starters.STARTERS} == kinds


def test_applying_again_changes_nothing() -> None:
    before = list(DocumentTemplate.objects.order_by("id").values("id", "version", "updated_at"))
    starters.apply(apps)
    after = list(DocumentTemplate.objects.order_by("id").values("id", "version", "updated_at"))
    assert before == after


@pytest.mark.parametrize("language", starters.LANGUAGES)
def test_a_template_is_looked_at_by_itself(owner: Client, s: Scenario, language: str) -> None:
    """Without any data: the fields are marked, a table shows its headings and one marked line."""
    found = _template(owner, s, "order_estimate", language)
    assert "html" not in found
    shown = owner.get(f"/api/c/{s.cmp}/document-templates/{found['id']}").json()["template"]
    assert shown["language"] == language and shown["title"] == found["title"]
    assert '<span class="missing">{{client.full_name}}</span>' in shown["html"]
    assert "<td>…</td>" in shown["html"] and "{{table" not in shown["html"]


def test_contract_names_the_papers_of_the_client(owner: Client, s: Scenario, frozen: None) -> None:
    changed = owner.patch(
        f"/api/c/{s.cmp}/clients/{s.client}",
        data={
            "id_document": {"type": "passport", "number": "AB 123", "issued_on": "2020-02-01"},
            "driver_license": {"number": "77 11", "categories": ["B"], "expires_on": "2030-05-31"},
            "registration_address": "1 Beach Road",
            "expected_version": 1,
        },
        content_type="application/json",
        headers=key(),
    )
    assert changed.status_code == 200, changed.content
    rental = issue(owner, s).json()["rental"]
    english = _made(owner, s, "rental_contract", rental["id"])
    assert "passport AB 123, issued on 01.02.2020" in english
    assert "77 11, categories B, valid until 31.05.2030" in english
    assert "1 Beach Road" in english and "Included mileage: unlimited" in english
    russian = _made(owner, s, "rental_contract", rental["id"], "ru")
    assert "паспорт AB 123, выдан 01.02.2020" in russian
    assert "Включённый пробег: без ограничений" in russian
    for code in ("rental_amendment", "issue_act"):
        _made(owner, s, code, rental["id"])


def test_preliminary_order_prints_its_composition(owner: Client, s: Scenario) -> None:
    # § 12.1.6: the client is shown the composition and the cost; nothing is charged yet (З2).
    order = _create(owner, s, client_id=s.client, preliminary=True).json()["order"]
    _propose(owner, s, order["id"])
    content = _made(owner, s, "order_estimate", order["id"])
    assert "<td>Rental: Toyota Yaris, " in content and "<td>2 000.00 THB</td>" in content
    assert "<strong>Total: 2 000.00 THB</strong>" in content


def test_order_in_work_prints_its_charges(owner: Client, s: Scenario, frozen: None) -> None:
    rental = issue(owner, s, planned_end="2026-11-04T10:00:00+07:00").json()["rental"]
    content = _made(owner, s, "order_statement", rental["order_id"])
    assert "<td>Rental: Toyota Yaris, 01.11.2026 10:00 – 04.11.2026 10:00</td>" in content
    assert "Charged: 3 000.00 THB" in content
    assert "3 000.00 THB" in _made(owner, s, "order_estimate", rental["order_id"])


def test_receipts_of_a_payment(owner: Client, s: Scenario, frozen: None) -> None:
    rental = issue(owner, s).json()["rental"]
    paid = post(
        owner,
        f"/api/c/{s.cmp}/payments/cash",
        {
            "cash_account_id": _account(owner, s.cmp),
            "client_id": s.client,
            "amount": "700",
            "currency": "THB",
            "allocations": [{"order_id": rental["order_id"], "amount": "700"}],
        },
        key(),
    ).json()["payment"]
    content = _made(owner, s, "money_receipt", paid["id"])
    assert "Amount: 700.00 THB" in content and "Petrov Ivan" in content
    assert "Paid in total: 700.00 THB" in _made(owner, s, "payment_receipt", rental["order_id"])


def test_documents_of_a_supplier(owner: Client, s: Scenario) -> None:
    card = post(
        owner,
        f"/api/c/{s.cmp}/counterparties",
        {
            "kind": "company",
            "company_name": "Garage Ltd",
            "contacts": [{"kind": "email", "value": "garage@x.example"}],
            "signatory_name": "John Smith",
            "signatory_basis": "charter",
            "bank_details": "Bank A\nAccount 1",
        },
        key(),
    ).json()["counterparty"]["id"]
    content = _made(owner, s, "supplier_contract", card)
    assert "John Smith, acting on the basis of: charter" in content
    assert "Bank A, Account 1" in content
    assert "Garage Ltd" in _made(owner, s, "purchase_order", card)
