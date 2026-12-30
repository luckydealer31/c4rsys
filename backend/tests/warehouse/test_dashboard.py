"""Warehouse, part С8: return of a vehicle from the warehouse to the garage and the dashboard
«Warehouse» (ТЗ § 8.4.1, § 21.1.1, § 21.6.1)."""

from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest import mock

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.fleet.models import VehicleCard
from c4rsys.warehouse import dashboard
from c4rsys.warehouse.models import Lot
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key
from tests.warehouse.test_operations import item as new_item
from tests.warehouse.test_operations import (
    location,
    packaging,
    receive_stock,
    vehicle,
    warehouse_of,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def cmp(owner: Client) -> str:
    public_id: str = create_company(owner, timezone="Asia/Bangkok", main_currency="THB").json()[
        "company"
    ]["public_id"]
    return public_id


def put(client: Client, url: str, body: dict[str, Any]) -> Any:
    return client.put(url, data=body, content_type="application/json", headers=key())


def to_warehouse(owner: Client, cmp: str, car: str, ctx: str) -> None:
    off = owner.patch(
        f"/api/c/{cmp}/vehicles/{car}",
        data={"contexts": [], "expected_version": 1},
        content_type="application/json",
        headers=key(),
    ).json()["vehicle"]
    moved = post(
        owner,
        f"/api/c/{cmp}/vehicles/{car}/to-warehouse",
        {"context_id": ctx, "expected_version": off["version"]},
        key(),
    )
    assert moved.status_code == 200, moved.content


def test_vehicle_returns_to_the_garage(owner: Client, cmp: str) -> None:
    phuket = location(owner, cmp, "Phuket")
    ctx = warehouse_of(phuket)
    car = vehicle(owner, cmp, phuket["id"])
    url = f"/api/c/{cmp}/vehicles/{car}/to-garage"
    assert (
        post(owner, url, {"expected_version": 1}, key()).json()["error"]["code"]
        == "VEHICLE_NOT_IN_WAREHOUSE"
    )
    to_warehouse(owner, cmp, car, ctx)

    # A new price takes the chosen currency and keeps it (customer's decision of 30.12.2026).
    price_url = f"/api/c/{cmp}/warehouse/vehicles/{car}/price"
    assert put(owner, price_url, {"amount": "9000", "currency": "USD"}).status_code == 200
    assert put(owner, price_url, {"amount": "9500", "currency": "THB"}).status_code == 400
    assert put(owner, price_url, {"amount": "9500"}).status_code == 200
    shown = owner.get(f"/api/c/{cmp}/warehouse/vehicle-prices").json()
    assert shown["currencies"][car] == "USD"
    put(owner, price_url, {"amount": None})
    # A vehicle reserved in an open order stays in the warehouse.
    put(owner, f"/api/c/{cmp}/warehouse/vehicles/{car}/price", {"amount": "300000"})
    client = post(
        owner,
        f"/api/c/{cmp}/clients",
        {
            "kind": "person",
            "first_name": "A",
            "last_name": "B",
            "contacts": [{"kind": "phone", "value": "+66811111111"}],
        },
        key(),
    ).json()["client"]["id"]
    order = post(owner, f"/api/c/{cmp}/warehouse/sales/start", {"client_id": client}, key()).json()[
        "order"
    ]["id"]
    lines_url = f"/api/c/{cmp}/warehouse/orders/{order}/sale-lines"
    line = post(owner, lines_url, {"context_id": ctx, "vehicle_id": car}, key()).json()["lines"][0]
    version = VehicleCard.objects.get(pk=car).version
    blocked = post(owner, url, {"expected_version": version, "contexts": ["rental"]}, key())
    assert blocked.json()["error"]["code"] == "VEHICLE_HAS_OPERATIONS"

    owner.delete(f"{lines_url}/{line['id']}", headers=key())
    # It moves only into a usage: a context is named (customer's decision of 07.12.2026).
    bare = post(owner, url, {"expected_version": version}, key())
    assert bare.json()["error"]["code"] == "CONTEXT_REQUIRED"
    back = post(owner, url, {"expected_version": version, "contexts": ["rental"]}, key())
    assert back.status_code == 200, back.content
    assert back.json()["vehicle"]["contexts"] == ["rental"]
    card = VehicleCard.objects.get(pk=car)
    assert card.storage_context_id is None and card.accounting_location_id is not None
    # The selling price is of the warehouse: it is taken away with the move and is not there
    # when the vehicle comes to a warehouse again (customer's decision of 07.12.2026).
    prices_url = f"/api/c/{cmp}/warehouse/vehicle-prices"
    assert owner.get(prices_url).json()["prices"].get(car) is None
    again = post(
        owner,
        f"/api/c/{cmp}/vehicles/{car}/to-warehouse",
        {"context_id": ctx, "expected_version": card.version},
        key(),
    )
    assert again.status_code == 200, again.content
    assert owner.get(prices_url).json()["prices"].get(car) is None


def test_vehicle_moves_to_the_garage_only_into_a_context_of_its_location(
    owner: Client, cmp: str
) -> None:
    """The usage context is looked for in the location the vehicle moves to, not in the company;
    it moves to any location, as it goes to any warehouse (customer's decisions of 07.12.2026)."""
    krabi = post(
        owner, f"/api/c/{cmp}/locations", {"name": "Krabi", "contexts": ["rental"]}, key()
    ).json()["location"]
    bare = post(
        owner, f"/api/c/{cmp}/locations", {"name": "Depot", "contexts": ["warehouse"]}, key()
    ).json()["location"]
    car = vehicle(owner, cmp, bare["id"])
    to_warehouse(owner, cmp, car, warehouse_of(bare))
    url = f"/api/c/{cmp}/vehicles/{car}/to-garage"
    version = VehicleCard.objects.get(pk=car).version
    refused = post(owner, url, {"expected_version": version, "contexts": ["rental"]}, key())
    assert refused.json()["error"]["code"] == "USAGE_CONTEXT_NOT_IN_LOCATION"
    assert VehicleCard.objects.get(pk=car).storage_context_id is not None

    body = {"expected_version": version, "contexts": ["rental"], "location_id": krabi["id"]}
    moved = post(owner, url, body, key())
    assert moved.status_code == 200, moved.content
    assert moved.json()["vehicle"]["location_id"] == krabi["id"]
    assert moved.json()["vehicle"]["contexts"] == ["rental"]
    assert moved.json()["vehicle"]["storage"] is None


def test_dashboard(owner: Client, cmp: str) -> None:
    phuket = location(owner, cmp, "Phuket")
    ctx = warehouse_of(phuket)
    krabi = warehouse_of(location(owner, cmp, "Krabi"))
    oil = new_item(owner, cmp, "Oil", "liter")
    can = packaging(owner, cmp, oil["id"], "4")
    pads = new_item(owner, cmp, "Pads", "piece")
    receive_stock(
        owner,
        cmp,
        ctx,
        [
            {"item_id": oil["id"], "packaging_id": can, "packs": 3, "unit_cost": "100"},
            {"item_id": pads["id"], "quantity": 2},
        ],
    )
    Lot.objects.update(expiry_date=timezone.localdate() + timedelta(days=5))
    put(
        owner,
        f"/api/c/{cmp}/warehouse/items/{oil['id']}/price",
        {"packaging_id": can, "amount": "500"},
    )
    put(
        owner,
        f"/api/c/{cmp}/warehouse/items/{oil['id']}/minimum",
        {"context_id": ctx, "quantity": "20"},
    )
    client = post(
        owner,
        f"/api/c/{cmp}/clients",
        {
            "kind": "person",
            "first_name": "A",
            "last_name": "B",
            "contacts": [{"kind": "phone", "value": "+66811111111"}],
        },
        key(),
    ).json()["client"]["id"]
    order = post(owner, f"/api/c/{cmp}/warehouse/sales/start", {"client_id": client}, key()).json()[
        "order"
    ]["id"]
    lot = str(Lot.objects.get().id)
    post(
        owner,
        f"/api/c/{cmp}/warehouse/orders/{order}/sale-lines",
        {
            "context_id": ctx,
            "item_id": oil["id"],
            "lot_id": lot,
            "packaging_id": can,
            "quantity": "4",
        },
        key(),
    )

    board = owner.get(f"/api/c/{cmp}/warehouse/dashboard").json()["dashboard"]
    rows = {row["item"]["name"]: row for row in board["stock"]}
    assert (rows["Oil"]["actual"], rows["Oil"]["reserved"], rows["Oil"]["available"]) == (
        "12.00",
        "4.00",
        "8.00",
    )
    # Pads came without a cost and without a price: both sums are incomplete.
    assert board["value"]["cost"] == {"amount": "1200.00", "incomplete": True}
    assert board["value"]["sale"]["incomplete"] is True
    assert [row["item"]["name"] for row in board["below_minimum"]] == ["Oil"]
    assert board["expiring"][0]["expired"] is False
    assert board["period"]["receipts"]["count"] == 1
    assert board["scope"]["partial"] is False

    by_category = owner.get(f"/api/c/{cmp}/warehouse/dashboard?item_id={pads['id']}").json()[
        "dashboard"
    ]
    assert [row["item"]["name"] for row in by_category["stock"]] == ["Pads"]
    wrong = owner.get(f"/api/c/{cmp}/warehouse/dashboard?from=2026-10-10&to=2026-10-01")
    assert wrong.json()["error"]["code"] == "PERIOD_INVALID"

    grant = {
        "type": "grant",
        "permission": "warehouse.view",
        "locations": [phuket["id"]],
        "contexts": "all",
        "cash_accounts": "all",
    }
    viewer, _ = hire(owner, cmp, "viewer@example.com", [grant])
    partial = viewer.get(f"/api/c/{cmp}/warehouse/dashboard").json()["dashboard"]
    assert partial["scope"] == {"warehouses": ["Phuket"], "partial": True}
    assert krabi


def test_today_is_in_the_company_time_zone() -> None:
    """At 17:30 UTC it is already the next day in Bangkok (§ 2.7.5)."""
    evening = datetime(2026, 10, 25, 17, 30, tzinfo=UTC)
    with mock.patch("django.utils.timezone.now", return_value=evening):
        assert dashboard.company_today(Company(timezone="Asia/Bangkok")) == date(2026, 10, 26)
        assert dashboard.company_today(Company(timezone="")) == date(2026, 10, 25)


def test_open_orders_are_found_and_told_apart(owner: Client, cmp: str) -> None:
    """Customer's decision of 22.11.2026: an open order shows the phone and the date and is found
    by the number, the name or the phone; the newest stands first."""

    def order_of(first: str, phone: str) -> str:
        client = post(
            owner,
            f"/api/c/{cmp}/clients",
            {
                "kind": "person",
                "first_name": first,
                "last_name": "Buyer",
                "contacts": [{"kind": "phone", "value": phone}],
            },
            key(),
        ).json()["client"]["id"]
        started = post(owner, f"/api/c/{cmp}/warehouse/sales/start", {"client_id": client}, key())
        return str(started.json()["order"]["id"])

    older = order_of("Anna", "+66811111111")
    newer = order_of("Boris", "+66822222222")
    url = f"/api/c/{cmp}/warehouse/sales/open-orders"
    listed = owner.get(url).json()["orders"]
    assert [o["id"] for o in listed] == [newer, older]
    assert listed[0]["phone"] == "+66822222222" and listed[0]["created_at"]
    assert listed[0]["vehicles"] == []
    assert [o["id"] for o in owner.get(url, {"q": "2222"}).json()["orders"]] == [newer]
    assert [o["id"] for o in owner.get(url, {"q": "anna"}).json()["orders"]] == [older]
    number = str(listed[1]["number"])
    assert older in [o["id"] for o in owner.get(url, {"q": number}).json()["orders"]]
    assert owner.get(url, {"q": "nobody"}).json()["orders"] == []


def test_stored_vehicle_has_a_place_and_moves_to_another_warehouse(owner: Client, cmp: str) -> None:
    """Customer's decisions of 08.12.2026: a vehicle on a warehouse lies in a storage place of
    that warehouse and is moved to another warehouse; the place stays behind, the price goes
    with the vehicle."""
    phuket = location(owner, cmp, "Phuket")
    samui = location(owner, cmp, "Samui")
    ctx, other = warehouse_of(phuket), warehouse_of(samui)
    car = vehicle(owner, cmp, phuket["id"])
    place_url = f"/api/c/{cmp}/warehouse/vehicles/{car}/place"
    move_url = f"/api/c/{cmp}/warehouse/vehicles/{car}/move"
    shown_url = f"/api/c/{cmp}/warehouse/vehicle-prices"
    assert (
        post(owner, place_url, {"tags": ["Yard"]}, key()).json()["error"]["code"]
        == "VEHICLE_NOT_IN_WAREHOUSE"
    )
    to_warehouse(owner, cmp, car, ctx)
    put(owner, f"/api/c/{cmp}/warehouse/vehicles/{car}/price", {"amount": "300000"})

    # A place is chosen from the list of the warehouse the vehicle lies on.
    unknown = post(owner, place_url, {"tags": ["Yard"]}, key())
    assert unknown.json()["error"]["code"] == "PLACE_TAG_UNKNOWN"
    post(owner, f"/api/c/{cmp}/warehouse/places", {"context_id": other, "name": "Yard"}, key())
    assert post(owner, place_url, {"tags": ["Yard"]}, key()).status_code == 400
    post(owner, f"/api/c/{cmp}/warehouse/places", {"context_id": ctx, "name": "Yard"}, key())
    placed = post(owner, place_url, {"tags": ["Yard"]}, key())
    assert placed.status_code == 200, placed.content
    assert owner.get(shown_url).json()["places"] == {car: "Yard"}
    assert post(owner, place_url, {"tags": []}, key()).status_code == 200
    assert owner.get(shown_url).json()["places"] == {}
    post(owner, place_url, {"tags": ["Yard"]}, key())

    version = VehicleCard.objects.get(pk=car).version
    same = post(owner, move_url, {"context_id": ctx, "expected_version": version}, key())
    assert same.json()["error"]["code"] == "MOVE_SAME_WAREHOUSE"
    stale = post(owner, move_url, {"context_id": other, "expected_version": version - 1}, key())
    assert stale.status_code == 409
    # Who may move goods in one warehouse only does not move the vehicle to another.
    mover, _ = hire(
        owner,
        cmp,
        "mover@example.com",
        [
            {
                "type": "grant",
                "permission": "warehouse.move",
                "locations": [phuket["id"]],
                "contexts": "all",
                "cash_accounts": "all",
            }
        ],
    )
    denied = post(mover, move_url, {"context_id": other, "expected_version": version}, key())
    assert denied.status_code == 403, denied.content

    moved = post(owner, move_url, {"context_id": other, "expected_version": version}, key())
    assert moved.status_code == 200, moved.content
    card = VehicleCard.objects.get(pk=car)
    assert str(card.storage_context_id) == other
    assert str(card.accounting_location_id) == samui["id"]
    shown = owner.get(shown_url).json()
    assert shown["places"] == {} and shown["prices"][car] is not None
