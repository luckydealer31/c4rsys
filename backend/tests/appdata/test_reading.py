"""Reading the data of a company by the codes of the reference (ТЗ § 25.7.5)."""

from datetime import datetime
from typing import Any

import pytest
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from c4rsys.appdata.catalog import BY_NAME, CHOICE, LIST, SECTIONS, TYPES
from c4rsys.appdata.readers import READERS
from c4rsys.companies.models import CompanyApp
from c4rsys.documents.fields import FIELDS, TABLES
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import post
from tests.appdata.helpers import ALL, add_app, change_app, code, items, make_key, read
from tests.companies.helpers import key
from tests.rentals.scenario import ISSUE_AT, Scenario, add_client, add_vehicle, issue
from tests.service.test_materials import _add, _lot
from tests.service.test_service import _at, _do, _job, _ok, _op, _work

pytestmark = pytest.mark.django_db


@pytest.fixture
def shown(owner: Client, s: Scenario) -> str:
    return make_key(owner, s.cmp, add_app(owner, s.cmp, ALL))


def test_reference_is_open_and_has_no_data() -> None:
    answer = Client().get("/api/v1/reference")
    assert answer.status_code == 200
    body = answer.json()
    assert [x["name"] for x in body["sections"]] == [x.name for x in SECTIONS]
    assert body["page"] == {"default": 50, "max": 100} and body["requests_an_hour"] == 1000


def test_reference_is_whole() -> None:
    assert set(BY_NAME) == set(READERS)
    # Every kind of data a company may choose opens something, and the other way round.
    assert {x.data for x in SECTIONS} == set(CompanyApp.Data.values)
    kinds: dict[str, str] = {}
    for section in SECTIONS:
        assert len(set(section.names)) == len(section.names)
        for item in section.codes:
            assert item.type in TYPES
            assert bool(item.values) == (item.type == CHOICE), item.code
            assert item.type != LIST or isinstance(item.example, list), item.code
            # One code means one thing wherever it stands.
            assert kinds.setdefault(item.code, item.type) == item.type
    # A value the templates of documents have too is called there by the same code.
    same = {"client.full_name", "vehicle.plate", "rental.start", "order.balance", "service.total"}
    assert same <= set(kinds) and same <= {*FIELDS, *TABLES}


def _counterparty(owner: Client, s: Scenario, name: str) -> None:
    body = {
        "kind": "company",
        "company_name": name,
        "contacts": [{"kind": "phone", "value": "+6676123456"}],
    }
    made = post(owner, f"/api/c/{s.cmp}/counterparties", body, key())
    assert made.status_code == 201, made.content


def _filled(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    """One record of everything the sections tell of."""
    _counterparty(owner, s, "Andaman Parts")
    assert issue(owner, s).status_code == 201
    other = add_vehicle(owner, s, s.location, name="Honda City")
    work = _work(owner, s, price="300")
    op = _op(owner, s, [work["id"]], vehicle_card_id=other)
    op = _ok(_do(owner, s, op, "accept", accepted_at=_at(-3)))
    lot = _lot(stock["oil"])
    op = _add(
        owner, s, op["jobs"][0], stock, item_id=stock["oil"], lot_id=lot, quantity="4"
    ).json()["operation"]
    op = _ok(_job(owner, s, op["jobs"][0], "start", actual_start=_at(-2)))
    _ok(_job(owner, s, op["jobs"][0], "complete", actual_end=_at(-1), odometer="10500"))


def test_answers_have_exactly_the_codes_of_the_reference(
    owner: Client, s: Scenario, stock: dict[str, Any], shown: str
) -> None:
    _filled(owner, s, stock)
    for section in SECTIONS:
        found = items(shown, section.name)
        assert found, section.name
        for record in found:
            assert tuple(record) == section.names, section.name
            for item in section.codes:
                value = record[item.code]
                if item.type == CHOICE and value is not None:
                    assert value in item.values, item.code
                if item.type == LIST and value is not None:
                    assert isinstance(value, list), item.code
        one = read(shown, f"{section.name}/{found[0][section.id_code]}")
        assert one.status_code == 200 and one.json()["item"] == found[0]


def test_client_and_the_documents(owner: Client, s: Scenario, shown: str) -> None:
    ClientCard.objects.filter(pk=s.client).update(
        birth_date="1990-05-17",
        id_document={"type": "passport", "number": "AB 1", "issued_on": "2021-03-02"},
        driver_license={"number": "77 01", "categories": ["A", "B"]},
    )
    [record] = items(shown, "clients")
    assert record["client.full_name"] == "Petrov Ivan"
    assert record["client.phone"] == "+66812345678" and record["client.email"] == ""
    # Nothing of the documents is among the ordinary data of a client.
    assert "AB 1" not in str(record) and "1990" not in str(record)
    assert not AuditEvent.objects.filter(action="company.app_read_documents").exists()

    [papers] = items(shown, "client-documents")
    assert papers["client.birth_date"] == "1990-05-17"
    assert papers["client.id_document.number"] == "AB 1"
    assert papers["client.id_document.expires_on"] is None
    assert papers["client.driver_license.categories"] == ["A", "B"]
    event = AuditEvent.objects.get(action="company.app_read_documents")
    assert event.actor_user_id is None and event.system_process == "own_app"
    assert event.after == {"name": "Calls", "clients": [s.client]}
    # The numbers themselves are not copied into the journal.
    assert "AB 1" not in str(event.after)


def test_documents_need_a_mark_of_their_own(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["clients"])
    shown = make_key(owner, s.cmp, app)
    for path in ("client-documents", f"client-documents/{s.client}"):
        refused = read(shown, path)
        assert refused.status_code == 403 and code(refused) == "API_DATA_CLOSED"
        assert refused.json()["error"]["params"] == {"data": "client_documents"}
    asked = read(shown, "clients", fields="client.birth_date")
    assert asked.status_code == 400
    assert not AuditEvent.objects.filter(action="company.app_read_documents").exists()


def test_each_kind_of_data_opens_its_own_section_only(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["rentals"])
    shown = make_key(owner, s.cmp, app)
    issue(owner, s)
    opened = {x.name for x in SECTIONS if read(shown, x.name).status_code == 200}
    assert opened == {"rentals"}
    # A rental names its client and vehicle by the ids alone.
    [record] = items(shown, "rentals")
    assert record["client.id"] == s.client and record["vehicle.id"] == s.vehicle
    assert "Petrov" not in str(record) and "Yaris" not in str(record)
    # A choice taken back works at once, with the same key.
    assert change_app(owner, s.cmp, app, data_access=["orders"]).status_code == 200
    assert code(read(shown, "rentals")) == "API_DATA_CLOSED"
    assert read(shown, "orders").status_code == 200


def test_rental_and_its_order(owner: Client, s: Scenario, shown: str) -> None:
    rental = issue(owner, s, planned_end="2026-11-04T10:00:00+07:00").json()["rental"]
    [record] = items(shown, "rentals")
    assert record["rental.state"] == "active" and record["rental.tariff"] == "Daily"
    assert datetime.fromisoformat(record["rental.start"]) == ISSUE_AT
    assert record["rental.start"].endswith("+00:00")
    assert record["rental.cost"] == {"amount": "3000.00", "currency": "THB"}
    assert record["rental.deposit"] is None and record["rental.issue_place"] == "Phuket"
    assert record["order.id"] == rental["order_id"]
    [order] = items(shown, "orders")
    assert order["order.id"] == rental["order_id"] and order["client.id"] == s.client
    assert order["order.balance"] == order["order.charged"]


def test_service_with_its_works_and_parts(
    owner: Client, s: Scenario, stock: dict[str, Any], shown: str
) -> None:
    _filled(owner, s, stock)
    [record] = items(shown, "service")
    assert record["service.state"] == "in_progress" and record["service.location"] == "Phuket"
    [work] = record["service.works"]
    assert work["state"] == "done" and work["price"] == {"amount": "300.00", "currency": "THB"}
    [part] = record["service.materials"]
    assert part["quantity"] == "4" and part["amount"]["amount"] == "1000.00"
    assert record["service.total"] == {"amount": "1300.00", "currency": "THB"}
    # What the company itself paid for the part is not told.
    assert "150" not in str(record)


def test_warehouse(owner: Client, s: Scenario, stock: dict[str, Any], shown: str) -> None:
    found = {x["item.name"]: x for x in items(shown, "warehouse")}
    oil = found["Oil 10W-40"]
    assert oil["item.quantity"] == "10" and oil["item.unit"] == "liter"
    assert oil["item.stock"] == [{"location": "Phuket", "quantity": "10"}]
    assert oil["item.price"] == {"amount": "250.00", "currency": "THB"}
    assert found["Oil filter"]["item.price"] is None
    assert "150" not in str(oil)


def test_investors_are_not_among_the_counterparties(owner: Client, s: Scenario, shown: str) -> None:
    for name in ("Parts", "Fund"):
        _counterparty(owner, s, name)
    Counterparty.objects.filter(company_name="Fund").update(role="investor")
    assert [x["counterparty.full_name"] for x in items(shown, "counterparties")] == ["Parts"]


def test_chosen_codes(owner: Client, s: Scenario, shown: str) -> None:
    assert items(shown, "clients", fields="client.phone, client.full_name") == [
        {"client.id": s.client, "client.full_name": "Petrov Ivan", "client.phone": "+66812345678"}
    ]
    one = read(shown, f"clients/{s.client}", fields="client.phone").json()["item"]
    assert list(one) == ["client.id", "client.phone"]


def test_pages(owner: Client, s: Scenario, shown: str) -> None:
    ids = [s.client] + [
        add_client(owner, s.cmp, f"Client {i}", f"+6681234567{i}") for i in range(4)
    ]
    seen: list[str] = []
    after: dict[str, str] = {}
    for _ in range(3):
        body = read(shown, "clients", limit="2", **after).json()
        seen += [x["client.id"] for x in body["items"]]
        if body["next"] is None:
            break
        after = {"after": body["next"]}
    assert seen == ids
    # A page that ends exactly with the last record tells there is nothing further.
    assert read(shown, "clients", limit="5").json()["next"] is None


def test_changed_since_and_state(owner: Client, s: Scenario, shown: str) -> None:
    second = add_client(owner, s.cmp, "Anna", "+66812345670")
    moment = timezone.now().isoformat()
    assert items(shown, "clients", updated_since=moment) == []
    ClientCard.objects.get(pk=second).save()
    assert [x["client.id"] for x in items(shown, "clients", updated_since=moment)] == [second]
    ClientCard.objects.filter(pk=second).update(state="archived")
    assert [x["client.id"] for x in items(shown, "clients", state="active")] == [s.client]


def test_wrong_requests(owner: Client, s: Scenario, shown: str) -> None:
    wrong = [
        {"fields": "client.passport"},
        {"limit": "0"},
        {"limit": "101"},
        {"limit": "many"},
        {"after": "5"},
        {"state": "gone"},
        {"updated_since": "yesterday"},
        {"updated_since": "2026-13-45T00:00:00Z"},
        {"updated_since": "2026-12-28T10:00:00"},
        {"serch": "Ivan"},
    ]
    for params in wrong:
        answer = read(shown, "clients", **params)
        assert answer.status_code == 400, params
        assert answer.json()["error"]["field"] == next(iter(params))
    assert read(shown, "money").status_code == 404
    headers = {"Authorization": f"Bearer {shown}"}
    for method in ("post", "put", "patch", "delete"):
        assert getattr(Client(), method)("/api/v1/clients", headers=headers).status_code == 405


def test_a_page_does_not_ask_the_database_for_every_record(
    owner: Client, s: Scenario, shown: str, django_assert_max_num_queries: Any
) -> None:
    for i in range(6):
        vehicle = add_vehicle(owner, s, s.location, name=f"Honda {i}")
        client = add_client(owner, s.cmp, f"Client {i}", f"+6681234567{i}")
        assert issue(owner, s, vehicle_card_id=vehicle, client_id=client).status_code == 201
    # A rental counts its own cost, as its card does; the rest is read once for the page.
    for section in SECTIONS:
        if section.name in ("counterparties", "service", "warehouse", "rentals"):
            continue
        items(shown, section.name)  # what is remembered between requests is read here
        with CaptureQueriesContext(connection) as one:
            assert len(items(shown, section.name, limit="1")) == 1
        with django_assert_max_num_queries(len(one) + 2):
            assert len(items(shown, section.name)) >= 6
