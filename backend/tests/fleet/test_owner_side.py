"""What the owner receives: the history and finance of a managed vehicle, the global documents
with versions and the company copies, the sale into the personal garage and the request about a
wrong transfer, the change of the owner (ТЗ § 7.1.2, § 8.2.3–8.2.7, § 8.3.4–8.3.10, § 8.3.15,
§ 9.1.4, § 11.9.5)."""

from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import uuid4

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import (
    VehicleCard,
    VehicleManagementConfirmation,
    VehicleOwnerRequest,
    VehicleOwnership,
)
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.platform.commands import Actor, CommandContext
from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.documents.test_registry import _create
from tests.files.helpers import upload
from tests.fleet.test_owner_requests import answer, ask, person
from tests.rentals.scenario import Scenario, build
from tests.warehouse.test_operations import location as warehouse_location
from tests.warehouse.test_operations import warehouse_of
from tests.warehouse.test_sales import lines_url, put

pytestmark = pytest.mark.django_db


@pytest.fixture
def s(owner: Client) -> Scenario:
    return build(owner)


def _user_id(email: str) -> str:
    from c4rsys.accounts import services as accounts

    user = accounts.find_user_by_email(email)
    assert user is not None
    return str(user.id)


def _ctx() -> CommandContext:
    return CommandContext(actor=Actor(user_id=uuid4()), command="test", idempotency_key="k")


def _managed(owner: Client, s: Scenario, usr: str) -> dict[str, Any]:
    created = post(
        owner,
        f"/api/c/{s.cmp}/vehicles",
        {
            "name": "Civic",
            "relation": "managed",
            "location_id": s.location,
            "odometer_unit": "km",
            "vin": "JHMFA16586S000001",
            "owner_kind": "profile",
            "owner_lookup": usr,
        },
        key(),
    )
    assert created.status_code == 201, created.content
    card: dict[str, Any] = created.json()["vehicle"]
    return card


def _categories(owner: Client, s: Scenario, card: str, categories: list[str]) -> Any:
    return owner.put(
        f"/api/c/{s.cmp}/vehicles/{card}/disclosure",
        data={"categories": categories},
        content_type="application/json",
        headers=key(),
    )


def _reading(card_id: str, value: str, at: Any) -> None:
    card = VehicleCard.objects.get(pk=card_id)
    fleet.record_reading(_ctx(), card, measured_at=at, value=Decimal(value), source_type="test")


def test_history_is_passed_only_after_three_yes_and_by_category(owner: Client, s: Scenario) -> None:
    somchai, usr = person("somchai@example.com")
    card = _managed(owner, s, usr)
    assert _categories(owner, s, card["id"], ["mileage_fuel", "nonsense"]).status_code == 400
    set_ = _categories(owner, s, card["id"], ["mileage_fuel", "service", "finance_result"])
    assert set_.status_code == 200, set_.content
    _reading(card["id"], "1000", timezone.now() - timedelta(days=3))
    request = ask(owner, s.cmp, card["id"]).json()["request"]
    # § 8.3.4: «it is mine» alone passes nothing; the offered categories are listed (§ 8.3.15).
    answer(somchai, request["id"], ownership=True)
    vhl = card["vehicle_id"]
    garage = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]
    manager = garage["managers"][0]
    assert manager["confirmed"] is False
    assert [(c["category"], c["passed"]) for c in manager["categories"]] == [
        ("mileage_fuel", False),
        ("service", False),
        ("finance_result", False),
    ]
    assert all("records" not in c for c in manager["categories"])
    # Three «yes»: the history before the confirmation is passed too (§ 8.3.6).
    answer(somchai, request["id"], link=True, management=True)
    manager = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]["managers"][0]
    assert manager["confirmed"] is True
    mileage = next(c for c in manager["categories"] if c["category"] == "mileage_fuel")
    assert mileage["passed"] and mileage["records"][0]["odometer"] == "1000.0"
    result = next(c for c in manager["categories"] if c["category"] == "finance_result")
    assert result["totals"] == []
    # A reduction stops new records; the received ones stay (§ 8.3.15).
    assert _categories(owner, s, card["id"], ["service"]).status_code == 200
    _reading(card["id"], "1200", timezone.now() + timedelta(seconds=1))
    manager = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]["managers"][0]
    mileage = next(c for c in manager["categories"] if c["category"] == "mileage_fuel")
    assert [r["odometer"] for r in mileage["records"]] == ["1000.0"]
    assert mileage["until"] is not None
    # The end of the management stops the updates, the received history stays (§ 8.3.17).
    current = owner.get(f"/api/c/{s.cmp}/vehicles/{card['id']}").json()["vehicle"]
    ended = post(
        owner,
        f"/api/c/{s.cmp}/vehicles/{card['id']}/end-management",
        {"expected_version": current["version"], "reason": "Contract over"},
        key(),
    )
    assert ended.status_code == 200, ended.content
    confirmation = VehicleManagementConfirmation.objects.get()
    assert confirmation.end_reason == "management_ended"
    manager = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]["managers"][0]
    assert manager["confirmed"] is False
    assert [c["category"] for c in manager["categories"] if c["passed"]] == [
        "mileage_fuel",
        "service",
        "finance_result",
    ]


def test_global_documents_and_company_copies(owner: Client, s: Scenario) -> None:
    somchai, usr = person("somchai@example.com")
    card = _managed(owner, s, usr)
    copy = _create(
        owner,
        s,
        title="Policy copy",
        links=[{"object_type": "vehicle", "object_id": card["id"]}],
    )
    assert copy.status_code == 201, copy.content
    url = f"/api/c/{s.cmp}/vehicles/{card['id']}"
    docs = owner.get(url).json()["vehicle"]["global_documents"]
    # § 8.2.7: before the owner is confirmed the copies stay in the card, marked so.
    assert docs["access"] is None and docs["documents"] == []
    assert [(c["title"], c["owner_decision"]) for c in docs["copies"]] == [("Policy copy", None)]
    request = ask(owner, s.cmp, card["id"]).json()["request"]
    answer(somchai, request["id"], ownership=True)
    vhl = card["vehicle_id"]
    # The owner manages the documents: a new document with a file, then a new version.
    uploaded = upload(somchai, "vehicle_document", b"%PDF-1.4\n" + b"0" * 50, key="vd-1")
    assert uploaded.status_code == 201, uploaded.content
    added = post(
        somchai,
        f"/api/cabinet/garage/{vhl}/documents",
        {
            "name": "Policy",
            "number": "No. 1",
            "valid_until": "2027-10-31",
            "file_id": uploaded.json()["file"]["id"],
        },
        key(),
    )
    assert added.status_code == 201, added.content
    doc = added.json()["vehicle"]["documents"][0]
    again = post(
        somchai,
        f"/api/cabinet/garage/{vhl}/documents",
        {
            "document_id": doc["id"],
            "name": "Policy",
            "number": "No. 2",
            "valid_until": "2028-10-31",
        },
        key(),
    )
    versions = again.json()["vehicle"]["documents"][0]["versions"]
    assert [(v["number"], v["details"]) for v in versions] == [(2, "No. 2"), (1, "No. 1")]
    # The company reads nothing while only the ownership is confirmed.
    assert owner.get(url).json()["vehicle"]["global_documents"]["access"] is None
    # The copies of a company whose management is not confirmed are not offered.
    assert again.json()["vehicle"]["copies"] == []
    answer(somchai, request["id"], link=True, management=True)
    # The confirmed management alone opens nothing (decision of 12.11.2026): the company gets
    # only the copies the owner passes to it.
    docs = owner.get(url).json()["vehicle"]["global_documents"]
    assert docs["access"] is None and docs["documents"] == []
    version_file = owner.get(f"{url}/global-documents/versions/{versions[1]['id']}/file")
    assert version_file.status_code == 404
    offered = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]["copies"]
    assert offered[0]["company"] == "Test Rent"
    decide_url = (
        f"/api/cabinet/garage/{vhl}/copies/{offered[0]['card_id']}/{offered[0]['version_id']}"
        "/decide"
    )
    decided = post(somchai, decide_url, {"decision": "accepted", "document_id": doc["id"]}, key())
    assert decided.status_code == 200, decided.content
    versions = decided.json()["vehicle"]["documents"][0]["versions"]
    assert (versions[0]["number"], versions[0]["source"]) == (3, "company_copy")
    copies = owner.get(url).json()["vehicle"]["global_documents"]["copies"]
    assert copies[0]["owner_decision"] == "accepted"
    twice = post(somchai, decide_url, {"decision": "kept_private"}, key())
    assert twice.json()["error"]["code"] == "COPY_ALREADY_DECIDED"


def _sell(owner: Client, s: Scenario, buyer_user: Any) -> tuple[str, str, str]:
    place = warehouse_location(owner, s.cmp, "Store")
    ctx = warehouse_of(place)
    car = post(
        owner,
        f"/api/c/{s.cmp}/vehicles",
        {"name": "Old Vios", "location_id": place["id"], "odometer_unit": "km"},
        key(),
    ).json()["vehicle"]
    off = owner.patch(
        f"/api/c/{s.cmp}/vehicles/{car['id']}",
        data={"contexts": [], "expected_version": car["version"]},
        content_type="application/json",
        headers=key(),
    ).json()["vehicle"]
    post(
        owner,
        f"/api/c/{s.cmp}/vehicles/{car['id']}/to-warehouse",
        {"context_id": ctx, "expected_version": off["version"]},
        key(),
    )
    ClientCard.objects.filter(pk=s.client).update(linked_user_id=buyer_user)
    order = post(
        owner, f"/api/c/{s.cmp}/warehouse/sales/start", {"client_id": s.client}, key()
    ).json()["order"]["id"]
    put(owner, f"/api/c/{s.cmp}/warehouse/vehicles/{car['id']}/price", {"amount": "350000"})
    line = post(
        owner, lines_url(s.cmp, order), {"context_id": ctx, "vehicle_id": car["id"]}, key()
    ).json()["lines"][0]
    version = owner.get(f"/api/c/{s.cmp}/orders/{order}").json()["order"]["version"]
    closed = post(
        owner, f"/api/c/{s.cmp}/orders/{order}/close", {"expected_version": version}, key()
    )
    assert closed.status_code == 200, closed.content
    return car["id"], line["id"], order


def test_sale_puts_the_vehicle_into_the_buyers_garage_and_the_reversal(
    owner: Client, s: Scenario
) -> None:
    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    card_id, line_id, order = _sell(owner, s, buyer_id)
    # The ownership is not written at once (customer's decision of 09.12.2026): the buyer
    # confirms it himself.
    assert buyer.get("/api/cabinet/garage").json()["vehicles"] == []
    sold = owner.get(f"/api/c/{s.cmp}/vehicles/{card_id}").json()["vehicle"]
    seen = sold["sale_offer"]
    assert (seen["state"], seen["linked"]) == ("open", True)
    # A sold vehicle lies on the warehouse no more (customer's remark of 09.12.2026).
    assert sold["state"] == "archived" and sold["storage"] is None
    listed = owner.get(f"/api/c/{s.cmp}/vehicles").json()["vehicles"]
    assert [v["storage"] for v in listed if v["id"] == card_id] in ([], [None])
    _confirm(buyer)
    garage = buyer.get("/api/cabinet/garage").json()["vehicles"]
    assert [v["vehicle_id"] for v in garage] == [
        VehicleCard.objects.get(pk=card_id).vehicle.public_id
    ]
    assert buyer.get("/api/cabinet/sale-offers").json()["offers"] == []
    ownership = VehicleOwnership.objects.get(owner_user_id=buyer_id)
    assert (ownership.basis, str(ownership.order_id)) == ("sale", order)
    # The ownership counts from the sale, not from the later confirmation.
    from c4rsys.fleet.models import VehicleSaleOffer

    offer = VehicleSaleOffer.objects.get(ownership=ownership)
    assert offer.answered_at is not None
    assert ownership.started_at == offer.created_at < offer.answered_at
    # The seller cannot undo it alone (§ 8.3.9, § 11.9.5).
    version = owner.get(f"/api/c/{s.cmp}/orders/{order}").json()["order"]["version"]
    post(
        owner,
        f"/api/c/{s.cmp}/orders/{order}/reopen",
        {"expected_version": version, "reason": "Wrong buyer"},
        key(),
    )
    cancel_url = f"{lines_url(s.cmp, order)}/{line_id}/cancel"
    refused = post(owner, cancel_url, {"reason": "Wrong buyer"}, key())
    assert refused.json()["error"]["code"] == "VEHICLE_OWNERSHIP_TRANSFERRED"
    asked = post(
        owner,
        f"/api/c/{s.cmp}/vehicles/{card_id}/transfer-reversal",
        {"reason": "Sold to the wrong person"},
        key(),
    )
    assert asked.status_code == 201, asked.content
    assert asked.json()["vehicle"]["transfer_reversals"][0]["state"] == "open"
    pending = buyer.get("/api/cabinet/reversals").json()["reversals"]
    assert pending[0]["reason"] == "Sold to the wrong person"
    accepted = post(
        buyer, f"/api/cabinet/reversals/{pending[0]['id']}/answer", {"decision": "accept"}, key()
    )
    assert accepted.status_code == 200, accepted.content
    assert buyer.get("/api/cabinet/garage").json()["vehicles"] == []
    # Now the wrong sale is cancelled: the vehicle is back in the seller's warehouse.
    cancelled = post(owner, cancel_url, {"reason": "Wrong buyer"}, key())
    assert cancelled.status_code == 200, cancelled.content
    card = VehicleCard.objects.get(pk=card_id)
    assert card.state == "active" and card.storage_context_id is not None


def link_client(s: Scenario, user_id: str) -> None:
    """A confirmed link of the buyer's client card with the personal profile."""
    from c4rsys.parties.models import ProfileLink

    card = ClientCard.objects.get(pk=s.client)
    ProfileLink.objects.create(
        company_id=card.company_id,
        client_id=card.id,
        profile="person",
        target_label="buyer@example.com",
        target_user_id=user_id,
        state="accepted",
        created_by_user_id=uuid4(),
        expires_at=timezone.now() + timedelta(days=1),
        decided_at=timezone.now(),
    )
    ClientCard.objects.filter(pk=card.id).update(linked_user_id=user_id)


def _confirm(buyer: Client, decision: str = "accept") -> None:
    offers = buyer.get("/api/cabinet/sale-offers").json()["offers"]
    assert len(offers) == 1, offers
    answered = post(
        buyer, f"/api/cabinet/sale-offers/{offers[0]['id']}/answer", {"decision": decision}, key()
    )
    assert answered.status_code == 200, answered.content


def _cancel(owner: Client, s: Scenario, order: str, line_id: str) -> Any:
    version = owner.get(f"/api/c/{s.cmp}/orders/{order}").json()["order"]["version"]
    post(
        owner,
        f"/api/c/{s.cmp}/orders/{order}/reopen",
        {"expected_version": version, "reason": "Wrong buyer"},
        key(),
    )
    return post(
        owner, f"{lines_url(s.cmp, order)}/{line_id}/cancel", {"reason": "Wrong buyer"}, key()
    )


def test_until_the_buyer_confirms_the_seller_cancels_the_sale(owner: Client, s: Scenario) -> None:
    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    card_id, line_id, order = _sell(owner, s, buyer_id)
    assert len(buyer.get("/api/cabinet/sale-offers").json()["offers"]) == 1
    cancelled = _cancel(owner, s, order, line_id)
    assert cancelled.status_code == 200, cancelled.content
    card = VehicleCard.objects.get(pk=card_id)
    assert card.state == "active" and card.storage_context_id is not None
    # The request is taken back: the buyer has nothing to confirm.
    assert buyer.get("/api/cabinet/sale-offers").json()["offers"] == []
    assert not VehicleOwnership.objects.filter(owner_user_id=buyer_id).exists()


def test_the_buyer_answers_that_the_vehicle_is_not_his(owner: Client, s: Scenario) -> None:
    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    card_id, line_id, order = _sell(owner, s, buyer_id)
    _confirm(buyer, "reject")
    assert buyer.get("/api/cabinet/garage").json()["vehicles"] == []
    seen = owner.get(f"/api/c/{s.cmp}/vehicles/{card_id}").json()["vehicle"]["sale_offer"]
    assert seen["state"] == "declined"
    assert _cancel(owner, s, order, line_id).status_code == 200


def test_a_buyer_linked_after_the_sale_gets_the_request(owner: Client, s: Scenario) -> None:
    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    card_id, _line, _order = _sell(owner, s, None)
    seen = owner.get(f"/api/c/{s.cmp}/vehicles/{card_id}").json()["vehicle"]["sale_offer"]
    assert (seen["state"], seen["linked"]) == ("open", False)
    assert buyer.get("/api/cabinet/sale-offers").json()["offers"] == []
    link_client(s, buyer_id)
    _confirm(buyer)
    assert len(buyer.get("/api/cabinet/garage").json()["vehicles"]) == 1


def test_a_sold_vehicle_is_taken_into_management_from_the_buyer(owner: Client, s: Scenario) -> None:
    """Customer's decision of 09.12.2026: the earlier card comes back as a managed one, the
    buyer is its owner and is asked to confirm the management."""
    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    card_id, _line, _order = _sell(owner, s, buyer_id)
    url = f"/api/c/{s.cmp}/vehicles/{card_id}/take-sold-into-management"

    def take() -> Any:
        version = VehicleCard.objects.get(pk=card_id).version
        body = {"location_id": s.location, "reason": "agreed", "expected_version": version}
        return post(owner, url, body, key())

    # Not before the buyer confirmed that the vehicle is his.
    early = take()
    assert early.status_code == 422, early.content
    assert early.json()["error"]["code"] == "VEHICLE_OWNERSHIP_NOT_TRANSFERRED"
    _confirm(buyer)
    taken = take()
    assert taken.status_code == 200, taken.content
    card = VehicleCard.objects.get(pk=card_id)
    assert (card.state, card.relation) == ("active", "managed")
    assert str(card.accounting_location_id) == s.location
    assert card.storage_context_id is None and card.acquisition_cost is None
    # The buyer is an investor now: the same being got the role, and the card of the investor
    # is the declared owner (customer's decision of 09.12.2026).
    shown = owner.get(f"/api/c/{s.cmp}/vehicles/{card_id}").json()["vehicle"]["owner"]
    client = ClientCard.objects.get(pk=s.client)
    investor = Counterparty.objects.get(company_id=client.company_id, role="investor")
    assert investor.party_id == client.party_id is not None
    assert (investor.last_name, investor.first_name) == (client.last_name, client.first_name)
    assert shown["kind"] == "counterparty" and shown["counterparty"]["id"] == str(investor.id)
    assert shown["name"] == shown["counterparty"]["name"] != ""
    # The buyer stays the owner; he is asked about the management.
    assert [v["vehicle_id"] for v in buyer.get("/api/cabinet/garage").json()["vehicles"]] == [
        card.vehicle.public_id
    ]
    asked = buyer.get("/api/owner-requests").json()["requests"]
    assert len(asked) == 1 and asked[0]["state"] == "open"
    # An active card is not taken again.
    again = take()
    assert again.json()["error"]["code"] == "VEHICLE_NOT_SOLD"


def test_an_archived_investor_of_the_buyer_is_offered_to_be_restored(
    owner: Client, s: Scenario
) -> None:
    """Customer's decision of 09.12.2026: not a refusal — the card comes back from the archive."""
    buyer, _usr = person("buyer@example.com")
    card_id, _line, _order = _sell(owner, s, _user_id("buyer@example.com"))
    _confirm(buyer)
    client = ClientCard.objects.get(pk=s.client)
    from c4rsys.parties import persons

    persons.add_role(_ctx(), client.company, client, "investor")
    investor = Counterparty.objects.get(company_id=client.company_id, role="investor")
    Counterparty.objects.filter(pk=investor.pk).update(state="archived")
    url = f"/api/c/{s.cmp}/vehicles/{card_id}/take-sold-into-management"

    def take(**more: Any) -> Any:
        version = VehicleCard.objects.get(pk=card_id).version
        body = {"location_id": s.location, "reason": "agreed", "expected_version": version}
        return post(owner, url, {**body, **more}, key())

    asked = take()
    assert asked.status_code == 422 and asked.json()["error"]["code"] == "INVESTOR_ARCHIVED"
    assert VehicleCard.objects.get(pk=card_id).state == "archived"
    taken = take(restore_investor=True)
    assert taken.status_code == 200, taken.content
    investor.refresh_from_db()
    assert investor.state == "active"
    assert Counterparty.objects.filter(company_id=client.company_id, role="investor").count() == 1
    shown = taken.json()["vehicle"]["owner"]
    assert shown["counterparty"]["id"] == str(investor.id)


def test_works_before_the_sale_are_passed_to_the_buyer(owner: Client, s: Scenario) -> None:
    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    card_id, _line, _order = _sell(owner, s, buyer_id)
    _confirm(buyer)
    vhl = VehicleCard.objects.get(pk=card_id).vehicle.public_id
    detail = buyer.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]
    history = detail["seller_history"]
    assert history["company"] == "Test Rent"
    assert history["works"] == [] and history["rules"] == []


def test_change_of_owner_ends_the_confirmed_management(owner: Client, s: Scenario) -> None:
    """§ 8.3.10: company B manages the vehicle of company A; A sells it to a person."""
    from c4rsys.companies.models import Company
    from tests.companies.helpers import create_company

    buyer, _usr = person("buyer@example.com")
    buyer_id = _user_id("buyer@example.com")
    created = create_company(owner, key="c-b", display_name="Manager B").json()["company"]
    other = Company.objects.get(public_id=created["public_id"])
    _sold_with_manager(owner, s, buyer_id, other)
    # The management confirmed by the seller ends when the buyer confirms the ownership.
    _confirm(buyer)
    managed = VehicleCard.objects.get(company=other)
    confirmation = VehicleManagementConfirmation.objects.get(vehicle_card=managed)
    assert confirmation.end_reason == "ownership_changed"
    request = VehicleOwnerRequest.objects.get(vehicle_card=managed, state="open")
    assert str(request.target_user_id) == buyer_id
    claim = managed.owner_claims.order_by("-created_at").first()
    assert claim is not None and claim.source == "ownership_change"


def _sold_with_manager(owner: Client, s: Scenario, buyer_id: str, other: Any) -> None:
    from c4rsys.companies.models import Location
    from c4rsys.fleet.models import VehicleOwnerClaim

    place = warehouse_location(owner, s.cmp, "Store")
    ctx = warehouse_of(place)
    car = post(
        owner,
        f"/api/c/{s.cmp}/vehicles",
        {"name": "Old Vios", "location_id": place["id"], "odometer_unit": "km"},
        key(),
    ).json()["vehicle"]
    seller = VehicleCard.objects.get(pk=car["id"])
    VehicleOwnership.objects.create(
        vehicle_id=seller.vehicle_id,
        owner_company_id=seller.company_id,
        started_at=timezone.now() - timedelta(days=10),
    )
    location = Location.objects.create(company=other, name="B")
    managed = VehicleCard.objects.create(
        company=other,
        vehicle_id=seller.vehicle_id,
        name="Managed by B",
        relation="managed",
        accounting_location=location,
        odometer_unit="km",
        created_by_user_id=uuid4(),
    )
    claim = VehicleOwnerClaim.objects.create(
        company=other,
        vehicle_card=managed,
        kind="profile",
        lookup=seller.company.public_id,
        created_by_user_id=uuid4(),
    )
    request = VehicleOwnerRequest.objects.create(
        company=other,
        vehicle_card=managed,
        vehicle_id=seller.vehicle_id,
        claim=claim,
        target_label=seller.company.public_id,
        target_company_id=seller.company_id,
        state="complete",
        created_by_user_id=uuid4(),
        expires_at=timezone.now() + timedelta(days=1),
    )
    VehicleManagementConfirmation.objects.create(
        company=other,
        vehicle_card=managed,
        vehicle_id=seller.vehicle_id,
        request=request,
        owner_company_id=seller.company_id,
        started_at=timezone.now() - timedelta(days=5),
    )
    off = owner.patch(
        f"/api/c/{s.cmp}/vehicles/{car['id']}",
        data={"contexts": [], "expected_version": car["version"]},
        content_type="application/json",
        headers=key(),
    ).json()["vehicle"]
    post(
        owner,
        f"/api/c/{s.cmp}/vehicles/{car['id']}/to-warehouse",
        {"context_id": ctx, "expected_version": off["version"]},
        key(),
    )
    ClientCard.objects.filter(pk=s.client).update(linked_user_id=buyer_id)
    order = post(
        owner, f"/api/c/{s.cmp}/warehouse/sales/start", {"client_id": s.client}, key()
    ).json()["order"]["id"]
    put(owner, f"/api/c/{s.cmp}/warehouse/vehicles/{car['id']}/price", {"amount": "350000"})
    line = post(
        owner, lines_url(s.cmp, order), {"context_id": ctx, "vehicle_id": car["id"]}, key()
    ).json()["lines"][0]
    version = owner.get(f"/api/c/{s.cmp}/orders/{order}").json()["order"]["version"]
    closed = post(
        owner, f"/api/c/{s.cmp}/orders/{order}/close", {"expected_version": version}, key()
    )
    assert closed.status_code == 200, closed.content
    del line
    seller_period = VehicleOwnership.objects.get(owner_company_id=seller.company_id)
    assert seller_period.ended_at is not None


def _owner_document(client: Client, vhl: str, name: str, **more: Any) -> dict[str, Any]:
    added = post(client, f"/api/cabinet/garage/{vhl}/documents", {"name": name, **more}, key())
    assert added.status_code == 201, added.content
    found: dict[str, Any] = next(
        d for d in added.json()["vehicle"]["documents"] if d["name"] == name
    )
    return found


def test_owner_documents_have_the_form_of_the_company(owner: Client, s: Scenario) -> None:
    """The name, the series and number in one field, the start and the end of the term; a file
    is optional; a change is a new version; an archived document is not changed."""
    somchai, usr = person("somchai@example.com")
    card = _managed(owner, s, usr)
    request = ask(owner, s.cmp, card["id"]).json()["request"]
    answer(somchai, request["id"], ownership=True)
    vhl = card["vehicle_id"]
    assert (
        post(somchai, f"/api/cabinet/garage/{vhl}/documents", {"name": ""}, key()).status_code
        == 400
    )
    doc = _owner_document(somchai, vhl, "Blue Book")
    assert (doc["archived"], doc["current"]["details"], doc["current"]["has_file"]) == (
        False,
        "",
        False,
    )
    changed = _owner_document(
        somchai,
        vhl,
        "Green Book",
        document_id=doc["id"],
        number="AB 123",
        valid_from="2026-01-01",
        valid_until="2027-01-01",
    )
    assert changed["id"] == doc["id"]
    assert (changed["current"]["details"], changed["current"]["issued_on"]) == (
        "AB 123",
        "2026-01-01",
    )
    assert len(changed["versions"]) == 2
    archived = post(somchai, f"/api/cabinet/garage/{vhl}/documents/{doc['id']}/archive", {}, key())
    assert archived.json()["vehicle"]["documents"][0]["archived"] is True
    again = post(
        somchai,
        f"/api/cabinet/garage/{vhl}/documents",
        {"document_id": doc["id"], "name": "Other"},
        key(),
    )
    assert again.json()["error"]["code"] == "VEHICLE_DOCUMENT_ARCHIVED"


def test_owner_passes_copies_to_the_managing_company(owner: Client, s: Scenario) -> None:
    somchai, usr = person("somchai@example.com")
    card = _managed(owner, s, usr)
    url = f"/api/c/{s.cmp}/vehicles/{card['id']}"
    request = ask(owner, s.cmp, card["id"]).json()["request"]
    answer(somchai, request["id"], ownership=True)
    vhl = card["vehicle_id"]
    pdf = upload(somchai, "vehicle_document", b"%PDF-1.4\n" + b"0" * 50, key="vd-2")
    book = _owner_document(
        somchai,
        vhl,
        "Blue Book",
        number="AB 123",
        issued_by="DLT Phuket",
        file_id=pdf.json()["file"]["id"],
    )
    policy = _owner_document(somchai, vhl, "Policy", valid_until="2027-01-01")
    licence = _owner_document(somchai, vhl, "Licence")
    # The open request offers the owner his documents to pass with the answer.
    mine = somchai.get("/api/owner-requests").json()["requests"][0]
    assert {d["name"] for d in mine["documents"]} == {"Blue Book", "Policy", "Licence"}
    # Without the confirmed management there is nobody to pass them to.
    early = post(
        somchai,
        f"/api/owner-requests/{request['id']}/answer",
        {"answers": {"link": True}, "document_ids": [book["id"]]},
        key(),
    )
    assert early.json()["error"]["code"] == "VEHICLE_DOCUMENTS_NEED_MANAGEMENT"
    # With the answer that confirms the management: the chosen ones only.
    done = post(
        somchai,
        f"/api/owner-requests/{request['id']}/answer",
        {"answers": {"link": True, "management": True}, "document_ids": [book["id"]]},
        key(),
    )
    assert done.status_code == 200, done.content
    [copy] = owner.get(url).json()["vehicle"]["card_documents"]
    assert (copy["name"], copy["number"], copy["issued_by"], copy["has_file"]) == (
        "Blue Book",
        "AB 123",
        "DLT Phuket",
        True,
    )
    assert owner.get(f"{url}/card-documents/{copy['id']}/file").status_code == 200
    # Later, while the management is confirmed, from the personal garage.
    managers = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]["managers"]
    later = post(
        somchai,
        f"/api/cabinet/garage/{vhl}/documents/pass",
        {"card_id": managers[0]["card_id"], "document_ids": [policy["id"]]},
        key(),
    )
    assert later.status_code == 200, later.content
    names = [d["name"] for d in owner.get(url).json()["vehicle"]["card_documents"]]
    assert names == ["Blue Book", "Policy"]
    # A copy is not made twice (customer's decision of 28.11.2026): the document with the file
    # the company already has is passed again — nothing is added.
    again = post(
        somchai,
        f"/api/cabinet/garage/{vhl}/documents/pass",
        {"card_id": managers[0]["card_id"], "document_ids": [book["id"], licence["id"]]},
        key(),
    )
    assert again.status_code == 200, again.content
    names = [d["name"] for d in owner.get(url).json()["vehicle"]["card_documents"]]
    assert names == ["Blue Book", "Policy", "Licence"]
    # The other way too: the owner has the file of this copy, so it is not offered to him.
    assert owner.get(url).json()["vehicle"]["documents_with_owner"] == [copy["id"]]
    # The copy is the company's own: its change does not touch the owner's document.
    changed = owner.put(
        f"{url}/card-documents/{copy['id']}",
        data={"name": "Blue Book (copy)", "expected_version": copy["version"]},
        content_type="application/json",
        headers=key(),
    )
    assert changed.status_code == 200, changed.content
    own = somchai.get(f"/api/cabinet/garage/{vhl}").json()["vehicle"]["documents"]
    assert {d["name"] for d in own} == {"Blue Book", "Policy", "Licence"}


def test_company_passes_copies_to_the_owner_at_the_end(owner: Client, s: Scenario) -> None:
    somchai, usr = person("somchai@example.com")
    card = _managed(owner, s, usr)
    url = f"/api/c/{s.cmp}/vehicles/{card['id']}"
    added = post(
        owner,
        f"{url}/card-documents",
        {"name": "Insurance", "number": "P-77", "issued_by": "AXA", "valid_until": "2027-06-01"},
        key(),
    )
    [document] = added.json()["vehicle"]["card_documents"]
    post(owner, f"{url}/card-documents", {"name": "Internal note"}, key())
    current = owner.get(url).json()["vehicle"]
    # Nobody to pass to until the owner is confirmed.
    assert current["documents_recipient"] is None
    refused = post(
        owner,
        f"{url}/end-management",
        {
            "reason": "contract ended",
            "then": "archive",
            "expected_version": current["version"],
            "document_ids": [document["id"]],
        },
        key(),
    )
    assert refused.json()["error"]["code"] == "VEHICLE_DOCUMENTS_NO_RECIPIENT"
    request = ask(owner, s.cmp, card["id"]).json()["request"]
    answer(somchai, request["id"], ownership=True, link=True, management=True)
    current = owner.get(url).json()["vehicle"]
    assert current["documents_recipient"] == "person"
    ended = post(
        owner,
        f"{url}/end-management",
        {
            "reason": "contract ended",
            "then": "archive",
            "expected_version": current["version"],
            "document_ids": [document["id"]],
        },
        key(),
    )
    assert ended.status_code == 200, ended.content
    # The owner got his own copy of the chosen document; the company keeps its documents.
    mine = somchai.get(f"/api/cabinet/garage/{card['vehicle_id']}").json()["vehicle"]["documents"]
    assert [
        (d["name"], d["current"]["details"], d["current"]["issued_by"], d["current"]["valid_until"])
        for d in mine
    ] == [("Insurance", "P-77", "AXA", "2027-06-01")]
    kept = owner.get(url).json()["vehicle"]["card_documents"]
    assert {d["name"] for d in kept} == {"Insurance", "Internal note"}
