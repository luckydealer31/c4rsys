from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from django.test import Client

from tests.accounts.helpers import post
from tests.companies.helpers import create_company, key

BKK = ZoneInfo("Asia/Bangkok")
NOW = datetime(2026, 11, 3, 10, 0, tzinfo=BKK)

CAR = {"make_other": "Toyota", "model_other": "Vios", "plate": "กข 1234"}
SOMCHAI = {
    "kind": "person",
    "first_name": "Somchai",
    "last_name": "Dee",
    "contacts": [{"kind": "phone", "value": "+66811112222"}],
}


@dataclass
class Clock:
    now: datetime

    def later(self, minutes: float) -> None:
        self.now += timedelta(minutes=minutes)


@dataclass
class Shop:
    cmp: str
    location: str
    types: dict[str, str] = field(default_factory=dict)
    works: dict[str, str] = field(default_factory=dict)
    posts: dict[str, str] = field(default_factory=dict)
    marks: dict[str, str] = field(default_factory=dict)


def at(minutes: float) -> str:
    return (NOW + timedelta(minutes=minutes)).isoformat()


def ok(response: Any, status: int = 200) -> dict[str, Any]:
    assert response.status_code == status, response.content
    body: dict[str, Any] = response.json()
    return body


def code(response: Any) -> str:
    found: str = response.json()["error"]["code"]
    return found


def make(user: Client, s: Shop, path: str, **body: Any) -> dict[str, Any]:
    response = post(user, f"/api/c/{s.cmp}/tyres/{path}", body, key())
    entry: dict[str, Any] = ok(response, 201)["entry"]
    return entry


def put(user: Client, s: Shop, path: str, **body: Any) -> Any:
    return user.put(
        f"/api/c/{s.cmp}/tyres/{path}", data=body, content_type="application/json", headers=key()
    )


def patch(user: Client, s: Shop, path: str, **body: Any) -> Any:
    return user.patch(
        f"/api/c/{s.cmp}/tyres/{path}", data=body, content_type="application/json", headers=key()
    )


def cell(vehicle_type: str, radius: str | None, price: str | None, was: str | None = None) -> Any:
    return {"vehicle_type_id": vehicle_type, "radius": radius, "price": price, "was": was}


def catalog(user: Client, s: Shop) -> dict[str, Any]:
    return ok(user.get(f"/api/c/{s.cmp}/tyres/catalog"))


def create(user: Client, s: Shop, **body: Any) -> Any:
    data = {
        "location_id": s.location,
        "vehicle_type_id": s.types["car"],
        "radius": "16",
        "works": [{"work_id": s.works["complex"]}],
        **body,
    }
    if "vehicle_card_id" not in data:
        data.setdefault("vehicle", CAR)
    if not data.keys() & {"client_id", "order_id", "internal"}:
        data.setdefault("client", SOMCHAI)
    return post(user, f"/api/c/{s.cmp}/tyres/visits", data, key())


def taken(user: Client, s: Shop, **body: Any) -> dict[str, Any]:
    visit: dict[str, Any] = ok(create(user, s, **body), 201)["visit"]
    return visit


def number_plate(index: int) -> dict[str, str]:
    return {"make_other": "Honda", "model_other": "City", "plate": f"AA {1000 + index}"}


def client_card(index: int) -> dict[str, Any]:
    phone = f"+6681000{index:04d}"
    return {
        "kind": "person",
        "first_name": f"Client{index}",
        "last_name": "Test",
        "contacts": [{"kind": "phone", "value": phone}],
    }


def came(user: Client, s: Shop, index: int, **body: Any) -> dict[str, Any]:
    """Another vehicle of another client."""
    return taken(user, s, vehicle=number_plate(index), client=client_card(index), **body)


def do(user: Client, s: Shop, visit: dict[str, Any], action: str, **body: Any) -> Any:
    data = {"expected_version": visit["version"], **body}
    return post(user, f"/api/c/{s.cmp}/tyres/visits/{visit['id']}/{action}", data, key())


def done(user: Client, s: Shop, visit: dict[str, Any], action: str, **body: Any) -> dict[str, Any]:
    found: dict[str, Any] = ok(do(user, s, visit, action, **body))["visit"]
    return found


def me(user: Client, s: Shop) -> str:
    found: str = ok(user.get(f"/api/c/{s.cmp}/tyres/executors"))["me"]
    return found


def board(user: Client, s: Shop) -> dict[str, Any]:
    return ok(user.get(f"/api/c/{s.cmp}/tyres/board?location_id={s.location}"))


def order_of(user: Client, s: Shop, visit: dict[str, Any]) -> dict[str, Any]:
    order: dict[str, Any] = ok(user.get(f"/api/c/{s.cmp}/orders/{visit['order_id']}"))["order"]
    return order


def location(owner: Client, cmp: str, name: str) -> str:
    found: str = ok(post(owner, f"/api/c/{cmp}/locations", {"name": name}, key()), 201)["location"][
        "id"
    ]
    ok(post(owner, f"/api/c/{cmp}/locations/{found}/contexts", {"type": "tyres"}, key()), 201)
    return found


def build(owner: Client) -> Shop:
    """Two types of vehicles, a complex and three works by the wheel, two marks, two posts."""
    cmp = create_company(
        owner,
        display_name="Tyre Point",
        timezone="Asia/Bangkok",
        main_currency="THB",
        apps=("tyres",),
    ).json()["company"]["public_id"]
    s = Shop(cmp=cmp, location=location(owner, cmp, "Phuket"))
    s.types = {
        "car": make(owner, s, "vehicle-types", name="Car")["id"],
        "suv": make(owner, s, "vehicle-types", name="SUV")["id"],
    }
    works: dict[str, dict[str, Any]] = {
        "complex": {"name": "Seasonal change", "kind": "complex"},
        "off": {"name": "Off and on", "kind": "wheel", "surcharged": False},
        "balance": {"name": "Balancing", "kind": "wheel"},
        "valve": {"name": "Valve", "kind": "wheel", "by_radius": False, "surcharged": False},
    }
    for name, body in works.items():
        s.works[name] = make(owner, s, "works", **body)["id"]
    s.marks = {
        "runflat": make(owner, s, "surcharges", name="RunFlat", percent="20")["id"],
        "low": make(owner, s, "surcharges", name="Low profile", percent="15")["id"],
    }
    s.posts = {
        "one": make(owner, s, "posts", name="Post 1", location_id=s.location)["id"],
        "two": make(owner, s, "posts", name="Post 2", location_id=s.location)["id"],
    }
    car, suv = s.types["car"], s.types["suv"]
    prices = {
        "complex": [
            cell(car, "16", "1000"),
            cell(car, "17", "1200"),
            cell(suv, "16", "1400"),
            cell(suv, "17", "1600"),
        ],
        "off": [cell(car, "16", "50"), cell(car, "17", "60")],
        "balance": [cell(car, "16", "100"), cell(car, "17", "120")],
        "valve": [cell(car, None, "30")],
    }
    for work, cells in prices.items():
        ok(put(owner, s, "prices", work_id=s.works[work], location_id=None, cells=cells))
    return s
