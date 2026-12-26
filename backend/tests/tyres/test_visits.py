"""Visits of the tyre fitting (customer's decision of 26.12.2026; ТЗ § 25.8): the price of what is
done, the live queue and the appointments, several executors, the payment through an ordinary
order."""

import json
import os
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from django.conf import settings
from django.test import Client

from c4rsys.finance.models import ChargeEntry
from c4rsys.fleet.models import Vehicle, VehicleCard
from c4rsys.orders.models import Order
from c4rsys.parties.models import ClientCard
from c4rsys.tyres import pricing
from c4rsys.tyres.models import TyreJob, TyreVisit
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.tyres.helpers import (
    Clock,
    Shop,
    at,
    board,
    came,
    catalog,
    cell,
    client_card,
    code,
    create,
    do,
    done,
    location,
    me,
    number_plate,
    ok,
    order_of,
    patch,
    put,
    taken,
)

pytestmark = pytest.mark.django_db


def _sum(visit: dict[str, Any]) -> str:
    total: str = visit["totals"].get("THB", "")
    return total


def _works(s: Shop, *lines: tuple[str, str | None, int]) -> list[dict[str, Any]]:
    return [
        {"work_id": s.works[work], "radius": radius, "quantity": quantity}
        for work, radius, quantity in lines
    ]


def _charged(visit: dict[str, Any]) -> Decimal:
    rows = ChargeEntry.objects.filter(order_id=visit["order_id"]).values_list("amount", flat=True)
    return sum(rows, Decimal(0))


# --- The price (§ 25.8.2, § 25.8.6–7) ------------------------------------------------------------


def test_prices_are_counted_as_in_the_interface() -> None:
    """The same examples are read by the test of the interface (pages/tyres/price.test.ts)."""
    contract = os.environ.get("C4R_CONTRACT_FILE") or str(
        Path(settings.BASE_DIR).parent / "frontend/src/api/contract.generated.ts"
    )
    for example in json.loads((Path(contract).parent / "tyrePriceExamples.json").read_text()):
        price = pricing.line_price(
            Decimal(example["base"]),
            [Decimal(p) for p in example["percents"]],
            example["quantity"],
            example["minor_units"],
        )
        assert price == Decimal(example["price"]), example


def test_complex_has_one_price_and_special_tyres_add_percents(owner: Client, s: Shop) -> None:
    visit = taken(owner, s)
    assert [(j["name"], j["quantity"], j["price"]) for j in visit["jobs"]] == [
        ("Seasonal change", 1, "1000")
    ]
    marked = done(
        owner,
        s,
        visit,
        "composition",
        vehicle_type_id=s.types["suv"],
        radius="16",
        surcharge_ids=[s.marks["runflat"], s.marks["low"]],
        works=_works(s, ("complex", None, 1)),
    )
    assert _sum(marked) == "1890"  # 1400 and 35 %
    assert [x["name"] for x in marked["surcharges"]] == ["RunFlat", "Low profile"]


def test_wheels_of_two_radii_have_their_own_prices(owner: Client, s: Shop) -> None:
    visit = taken(
        owner,
        s,
        radius="16",
        rear_radius="17",
        surcharge_ids=[s.marks["runflat"]],
        works=_works(
            s,
            ("balance", "16", 2),
            ("balance", "17", 2),
            ("off", "16", 2),
            ("valve", None, 3),
        ),
    )
    # The mark makes the balancing dearer, not the taking off; a valve has no radius.
    assert [(j["name"], j["radius"], j["price"]) for j in visit["jobs"]] == [
        ("Balancing", "16", "240"),
        ("Balancing", "17", "288"),
        ("Off and on", "16", "100"),
        ("Valve", None, "90"),
    ]
    assert _sum(visit) == "718"
    # A complex with two radii is counted by the larger one.
    visit = done(
        owner,
        s,
        visit,
        "composition",
        vehicle_type_id=s.types["car"],
        radius="16",
        rear_radius="17",
        works=_works(s, ("complex", None, 1)),
    )
    assert (visit["jobs"][0]["radius"], _sum(visit)) == ("17", "1200")


def test_location_has_its_own_price(owner: Client, s: Shop) -> None:
    there = location(owner, s.cmp, "Patong")
    car = s.types["car"]
    ok(
        put(
            owner,
            s,
            "prices",
            work_id=s.works["complex"],
            location_id=there,
            cells=[cell(car, "16", "1300")],
        )
    )
    assert _sum(came(owner, s, 1, location_id=there)) == "1300"
    # Another cell of that location is the company's.
    assert _sum(came(owner, s, 2, location_id=there, radius="17")) == "1200"
    assert _sum(came(owner, s, 3)) == "1000"


def test_price_changed_meanwhile_is_not_overwritten(owner: Client, s: Shop) -> None:
    car, work = s.types["car"], s.works["complex"]
    seen = [cell(car, "16", "900", was="1000")]
    ok(put(owner, s, "prices", work_id=work, location_id=None, cells=seen))
    refused = put(owner, s, "prices", work_id=work, location_id=None, cells=seen)
    assert refused.status_code == 409
    cleared = [cell(car, "16", None, was="900")]
    ok(put(owner, s, "prices", work_id=work, location_id=None, cells=cleared))
    assert came(owner, s, 1)["price_missing"] is True


def test_a_line_keeps_its_price_until_what_it_depends_on_changes(owner: Client, s: Shop) -> None:
    visit = taken(owner, s, works=_works(s, ("balance", "16", 4)))
    car = s.types["car"]
    cells = [cell(car, "16", "150", was="100")]
    ok(put(owner, s, "prices", work_id=s.works["balance"], location_id=None, cells=cells))
    same = {"vehicle_type_id": car, "radius": "16"}
    visit = done(
        owner,
        s,
        visit,
        "composition",
        works=_works(s, ("balance", "16", 4), ("valve", None, 4)),
        **same,
    )
    assert _sum(visit) == "520"  # 400 as agreed and 120
    # A price put by hand stays too, until the number of the wheels is changed.
    [balancing, _] = visit["jobs"]
    visit = done(owner, s, visit, "price", job_id=balancing["id"], price="350")
    visit = done(owner, s, visit, "composition", works=_works(s, ("balance", "16", 4)), **same)
    assert (visit["jobs"][0]["price"], visit["jobs"][0]["manual_price"]) == ("350", True)
    visit = done(owner, s, visit, "composition", works=_works(s, ("balance", "16", 2)), **same)
    assert (visit["jobs"][0]["price"], visit["jobs"][0]["manual_price"]) == ("300", False)
    visit = done(owner, s, visit, "price", job_id=visit["jobs"][0]["id"], price="10")
    visit = done(owner, s, visit, "price", job_id=visit["jobs"][0]["id"], price=None)
    assert visit["jobs"][0]["price"] == "300"


# --- The course of a visit -----------------------------------------------------------------------


def test_from_the_gate_to_the_payment_without_the_service(owner: Client, s: Shop) -> None:
    visit = taken(owner, s, note="No cap on the front left")
    assert visit["state"] == "waiting"
    assert (visit["vehicle_name"], visit["client"]["name"]) == (
        "Toyota Vios กข 1234",
        "Somchai Dee",
    )
    assert _charged(visit) == 0
    visit = done(owner, s, visit, "start", post_id=s.posts["one"])
    assert (visit["state"], visit["post_name"]) == ("in_progress", "Post 1")
    # Somebody did it: the works are not written on anyone silently.
    assert code(do(owner, s, visit, "finish")) == "TYRE_EXECUTOR_REQUIRED"
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    assert visit["state"] == "done"
    assert _charged(visit) == 1000

    order = order_of(owner, s, visit)
    [line] = order["operations"]
    assert (line["type"], line["state"], line["finished"]) == ("tyre_visit", "done", True)
    assert order["amounts"]["THB"]["charged"] == "1000.00"
    account = ok(
        post(
            owner,
            f"/api/c/{s.cmp}/cash-accounts",
            {"name": "Till", "currency": "THB", "type": "cash"},
            key(),
        ),
        201,
    )["cash_account"]["id"]
    ok(
        post(
            owner,
            f"/api/c/{s.cmp}/payments/cash",
            {
                "client_id": order["client_id"],
                "cash_account_id": account,
                "amount": "1000",
                "currency": "THB",
                "allocations": [{"order_id": visit["order_id"], "amount": "1000"}],
            },
            key(),
        ),
        201,
    )
    order = order_of(owner, s, visit)
    assert order["closing_conditions"] == []
    ok(
        post(
            owner,
            f"/api/c/{s.cmp}/orders/{order['id']}/close",
            {"expected_version": order["version"]},
            key(),
        )
    )


def test_a_new_card_is_not_left_behind_by_a_refusal(owner: Client, s: Shop) -> None:
    came(owner, s, 1, post_id=s.posts["one"])

    def counts() -> list[int]:
        return [m.objects.count() for m in (ClientCard, Vehicle, VehicleCard, Order, TyreVisit)]

    before = counts()
    assert code(create(owner, s, post_id=s.posts["one"])) == "POST_OCCUPIED"
    assert counts() == before


def test_several_executors_of_one_work(owner: Client, s: Shop) -> None:
    fitter, first = hire(owner, s.cmp, "one@example.com", [{"type": "set", "set": "tyre_fitter"}])
    _, second = hire(owner, s.cmp, "two@example.com", [{"type": "set", "set": "tyre_fitter"}])
    visit = came(
        owner, s, 1, works=_works(s, ("off", "16", 4), ("balance", "16", 4)), post_id=s.posts["one"]
    )
    visit = done(fitter, s, visit, "executors", job_id=None, executor_ids=[first, second])
    assert [[e["id"] for e in j["executors"]] for j in visit["jobs"]] == [[first, second]] * 2
    balancing = visit["jobs"][1]["id"]
    visit = done(fitter, s, visit, "executors", job_id=balancing, executor_ids=[second])
    # A work added on the post is done by those who do the others.
    visit = done(
        fitter,
        s,
        visit,
        "composition",
        vehicle_type_id=s.types["car"],
        radius="16",
        works=_works(s, ("off", "16", 4), ("balance", "16", 4), ("valve", None, 1)),
    )
    assert [e["id"] for e in visit["jobs"][2]["executors"]] == [first, second]
    visit = done(fitter, s, visit, "finish")
    assert visit["state"] == "done"
    # The fitter works without the prices.
    assert {j["price"] for j in visit["jobs"]} == {None} and visit["totals"] == {}
    assert _charged(visit) == 630


def test_works_without_a_price_do_not_let_the_order_close(owner: Client, s: Shop) -> None:
    visit = came(owner, s, 1, radius="15", post_id=s.posts["one"])
    assert visit["price_missing"] is True
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    [condition] = order_of(owner, s, visit)["closing_conditions"]
    assert (condition["operation"], condition["condition"]) == ("tyre_visit", "tyre_price_missing")
    visit = done(owner, s, visit, "price", job_id=visit["jobs"][0]["id"], price="800")
    assert _charged(visit) == 800
    assert order_of(owner, s, visit)["closing_conditions"] == []


def test_a_price_put_into_the_table_meanwhile_is_taken_at_the_end(owner: Client, s: Shop) -> None:
    visit = came(owner, s, 1, radius="15", post_id=s.posts["one"])
    cells = [cell(s.types["car"], "15", "950")]
    ok(put(owner, s, "prices", work_id=s.works["complex"], location_id=None, cells=cells))
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    assert _charged(visit) == 950


def test_reopened_visit_is_charged_anew(owner: Client, s: Shop) -> None:
    visit = came(owner, s, 1, post_id=s.posts["one"])
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    assert code(do(owner, s, visit, "composition", works=[])) == "TYRE_VISIT_FINISHED"
    assert code(do(owner, s, visit, "reopen", reason=" ")) == "FIELD_REQUIRED"
    visit = done(owner, s, visit, "reopen", reason="Balancing was forgotten")
    assert (visit["state"], visit["post_id"]) == ("in_progress", None)
    assert _charged(visit) == 0
    assert [v["id"] for v in board(owner, s)["working"]] == [visit["id"]]
    visit = done(
        owner,
        s,
        visit,
        "composition",
        vehicle_type_id=s.types["car"],
        radius="16",
        works=_works(s, ("complex", None, 1), ("balance", "16", 4)),
    )
    visit = done(owner, s, visit, "finish")
    assert _charged(visit) == 1400


def test_cancelled_visit_takes_its_empty_order_with_it(owner: Client, s: Shop) -> None:
    visit = came(owner, s, 1)
    assert code(do(owner, s, visit, "cancel", reason="")) == "FIELD_REQUIRED"
    visit = done(owner, s, visit, "cancel", reason="Changed his mind")
    assert (visit["state"], visit["jobs"]) == ("cancelled", [])
    assert order_of(owner, s, visit)["state"] == "cancelled"
    assert TyreJob.objects.get(visit_id=visit["id"]).state == "cancelled"


def test_order_with_a_started_visit_is_not_cancelled(owner: Client, s: Shop) -> None:
    def cancel(visit: dict[str, Any]) -> Any:
        order = order_of(owner, s, visit)
        body = {"expected_version": order["version"], "reason": "No"}
        return post(owner, f"/api/c/{s.cmp}/orders/{order['id']}/cancel", body, key())

    waiting = came(owner, s, 1)
    started = came(owner, s, 2, post_id=s.posts["one"])
    assert code(cancel(started)) == "ORDER_HAS_STARTED_OPERATIONS"
    ok(cancel(waiting))
    assert TyreVisit.objects.get(pk=waiting["id"]).state == "cancelled"


# --- The posts, the queue and the appointments (§ 25.8.3, § 25.8.5) ------------------------------


def test_who_is_called_next(owner: Client, s: Shop, clock: Clock) -> None:
    """With an appointment, when its time has come — first; the others by their arrival."""
    plan = {"planned_start": at(30), "planned_end": at(60)}
    booked = came(owner, s, 1, **plan)
    assert (booked["state"], booked["arrived_at"]) == ("planned", None)
    first = came(owner, s, 2)
    clock.later(5)
    second = came(owner, s, 3)
    clock.later(5)
    booked = done(owner, s, booked, "arrive")

    def queued() -> list[tuple[str, bool]]:
        return [(v["id"], v["by_appointment"]) for v in board(owner, s)["queue"]]

    # It came before its time: it waits with the others.
    assert queued() == [(first["id"], False), (second["id"], False), (booked["id"], False)]
    clock.later(20)
    assert queued() == [(booked["id"], True), (first["id"], False), (second["id"], False)]
    # The queue is a hint: any of them may be called.
    done(owner, s, second, "start", post_id=s.posts["two"])
    shown = board(owner, s)
    assert [(p["name"], (p["visit"] or {}).get("id")) for p in shown["posts"]] == [
        ("Post 1", None),
        ("Post 2", second["id"]),
    ]
    assert len(shown["queue"]) == 2


def test_post_takes_one_vehicle_and_one_appointment(owner: Client, s: Shop, clock: Clock) -> None:
    one, two = s.posts["one"], s.posts["two"]
    plan = {"planned_start": at(30), "planned_end": at(60), "post_id": one}
    booked = came(owner, s, 1, **plan)
    later = {**plan, "planned_start": at(45), "planned_end": at(75)}
    assert (
        code(create(owner, s, vehicle=number_plate(2), client=client_card(2), **later))
        == "POST_NOT_AVAILABLE"
    )
    came(owner, s, 2, **{**later, "post_id": two})
    [free, _] = board(owner, s)["posts"]
    assert free["visit"] is None and free["next_appointment"]["id"] == booked["id"]
    # Its time has passed and it has not come.
    clock.later(31)
    assert [v["late"] for v in board(owner, s)["planned"]] == [True, False]

    inside = came(owner, s, 3, post_id=one)
    refused = do(owner, s, booked, "start", post_id=one)
    assert code(refused) == "POST_OCCUPIED"
    assert refused.json()["error"]["params"]["operation"] == inside["number"]
    # Called at once from an appointment: the arrival is written too.
    booked = done(owner, s, booked, "start", post_id=two)
    assert (booked["state"], booked["post_id"]) == ("in_progress", two)
    assert booked["arrived_at"] == booked["started_at"]
    # Moved to another post, and back into the queue.
    done(owner, s, inside, "queue")
    booked = done(owner, s, booked, "start", post_id=one)
    assert booked["post_id"] == one
    assert code(do(owner, s, booked, "start")) == "FIELD_REQUIRED"


def test_the_time_of_an_appointment(owner: Client, s: Shop) -> None:
    passed = {"planned_start": at(-90), "planned_end": at(-30)}
    assert code(create(owner, s, **passed)) == "TYRE_TIME_PASSED"
    assert code(create(owner, s, planned_start=at(30))) == "FIELD_REQUIRED"
    backwards = {"planned_start": at(60), "planned_end": at(30)}
    assert code(create(owner, s, **backwards)) == "PERIOD_INVALID"
    # By the telephone the size may be unknown.
    plan = {"planned_start": at(60), "planned_end": at(90)}
    visit = taken(owner, s, vehicle_type_id=None, radius=None, works=[], **plan)
    visit = done(
        owner, s, visit, "plan", planned_start=at(120), planned_end=at(180), note="Own tyres"
    )
    assert visit["note"] == "Own tyres"
    visit = done(owner, s, visit, "start", post_id=s.posts["one"])
    assert code(do(owner, s, visit, "plan", **plan)) == "TYRE_VISIT_CAME"
    assert code(do(owner, s, visit, "finish")) == "TYRE_WITHOUT_WORKS"


def test_location_without_posts_works_without_them(owner: Client, s: Shop) -> None:
    there = location(owner, s.cmp, "Patong")
    first = done(owner, s, came(owner, s, 1, location_id=there), "start")
    second = done(owner, s, came(owner, s, 2, location_id=there), "start")
    shown = ok(owner.get(f"/api/c/{s.cmp}/tyres/board?location_id={there}"))
    assert [v["id"] for v in shown["working"]] == [first["id"], second["id"]]
    # A post of another location is not taken.
    third = came(owner, s, 3, location_id=there)
    assert code(do(owner, s, third, "start", post_id=s.posts["one"])) == "POST_UNKNOWN"


def test_vehicle_is_here_once_and_is_found_by_its_plate(owner: Client, s: Shop) -> None:
    visit = taken(owner, s, radius="17", surcharge_ids=[s.marks["low"]])

    def found(text: str) -> dict[str, Any]:
        response = post(owner, f"/api/c/{s.cmp}/tyres/intake/search", {"text": text})
        [vehicle] = ok(response)["vehicles"]
        result: dict[str, Any] = vehicle
        return result

    [current] = found("1234")["current"]
    assert (current["id"], current["state"]) == (visit["id"], "waiting")
    again = {"vehicle_card_id": visit["vehicle_card_id"], "client_id": visit["client"]["id"]}
    refused = create(owner, s, **again)
    assert code(refused) == "TYRE_VEHICLE_HERE"
    visit = done(owner, s, visit, "start", post_id=s.posts["one"])
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    # The next time the size is known, and the order that is still open is offered.
    vehicle = found("กข-1234")
    assert vehicle["current"] == []
    assert (vehicle["last"]["radius"], vehicle["last"]["surcharge_ids"]) == (
        "17",
        [s.marks["low"]],
    )
    [open_order] = vehicle["client"]["open_orders"]
    assert open_order["id"] == visit["order_id"]
    second = taken(owner, s, vehicle_card_id=vehicle["id"], order_id=open_order["id"])
    assert second["order_id"] == visit["order_id"]
    assert len(order_of(owner, s, visit)["operations"]) == 2


def test_own_vehicle_of_the_company_has_an_internal_order(owner: Client, s: Shop) -> None:
    card = ok(
        post(
            owner,
            f"/api/c/{s.cmp}/vehicles",
            {"name": "Van", "location_id": s.location, "odometer_unit": "km"},
            key(),
        ),
        201,
    )["vehicle"]["id"]
    visit = taken(owner, s, vehicle_card_id=card, internal=True, post_id=s.posts["one"])
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    assert visit["is_internal"] is True and _charged(visit) == 0


# --- The settings and the context ----------------------------------------------------------------


def test_lists_of_the_company(owner: Client, s: Shop) -> None:
    taken_name = post(owner, f"/api/c/{s.cmp}/tyres/vehicle-types", {"name": "car"}, key())
    assert code(taken_name) == "TYRE_NAME_TAKEN"
    found = catalog(owner, s)
    assert found["radii"][:2] == ["13", "14"] and found["radii_version"] == 0
    changed = ok(put(owner, s, "radii", radii=["17.5", "16", "22.5"], expected_version=0))
    assert changed == {"radii": ["16", "17.5", "22.5"], "radii_version": 1}
    assert put(owner, s, "radii", radii=["16"], expected_version=0).status_code == 409
    assert code(put(owner, s, "radii", radii=["16.55"], expected_version=1)) == (
        "TYRE_RADIUS_INVALID"
    )
    # An archived mark is not offered any more; a visit that has it keeps it.
    visit = came(owner, s, 1, surcharge_ids=[s.marks["low"]])
    [low] = [x for x in found["surcharges"] if x["id"] == s.marks["low"]]
    ok(patch(owner, s, f"surcharges/{low['id']}", archived=True, expected_version=low["version"]))
    refused = create(owner, s, surcharge_ids=[low["id"]])
    assert code(refused) == "TYRE_SURCHARGE_UNKNOWN"
    visit = done(
        owner,
        s,
        visit,
        "composition",
        vehicle_type_id=s.types["car"],
        radius="17",
        surcharge_ids=[low["id"]],
        works=_works(s, ("complex", None, 1)),
    )
    assert _sum(visit) == "1380"


def test_post_in_use_is_not_archived(owner: Client, s: Shop) -> None:
    visit = came(owner, s, 1, post_id=s.posts["one"])
    path = f"posts/{s.posts['one']}"
    assert code(patch(owner, s, path, archived=True, expected_version=1)) == "POST_IN_USE"
    done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    archived = ok(patch(owner, s, path, archived=True, expected_version=1))["entry"]
    assert archived["state"] == "archived"


def test_starting_lists_fill_an_empty_catalog(owner: Client, s: Shop) -> None:
    path = f"/api/c/{s.cmp}/tyres/starter"
    assert code(post(owner, path, {"language": "ru"}, key())) == "TYRE_CATALOG_NOT_EMPTY"
    from tests.companies.helpers import create_company

    other = create_company(
        owner, "c-2", display_name="Second", main_currency="THB", apps=("tyres",)
    ).json()["company"]["public_id"]
    ok(post(owner, f"/api/c/{other}/tyres/starter", {"language": "ru"}, key()), 201)
    found = ok(owner.get(f"/api/c/{other}/tyres/catalog"))
    assert found["vehicle_types"][0]["name"] == "Легковой"
    assert found["works"][0]["kind"] == "complex" and found["prices"] == []


def test_context_of_the_location(owner: Client, s: Shop) -> None:
    """Switched on in each location; ready with a work; kept by a visit not finished."""

    def contexts() -> dict[str, Any]:
        [found] = ok(owner.get(f"/api/c/{s.cmp}/locations"))["locations"]
        [context] = found["contexts"]
        result: dict[str, Any] = context
        return result

    readiness = ok(owner.get(f"/api/c/{s.cmp}/readiness"))
    assert readiness["locations"][0]["contexts"][0] | {"id": ""} == {
        "id": "",
        "type": "tyres",
        "ready": True,
        "missing": [],
    }
    visit = came(owner, s, 1)
    path = f"/api/c/{s.cmp}/locations/{s.location}/contexts/{contexts()['id']}/disable"
    refused = post(owner, path, {}, key())
    assert refused.status_code == 422, refused.content
    assert "tyre_visits_not_finished" in json.dumps(refused.json())
    done(owner, s, visit, "cancel", reason="Left")
    # The last works taken off the list are asked about first (§ 4.3.2).
    works = catalog(owner, s)["works"]
    for work in works[:-1]:
        ok(patch(owner, s, f"works/{work['id']}", archived=True, expected_version=work["version"]))
    last = f"works/{works[-1]['id']}"
    asked = patch(owner, s, last, archived=True, expected_version=works[-1]["version"])
    assert code(asked) == "CONTEXT_WOULD_BE_UNCONFIGURED"


def test_location_without_the_context_takes_nobody(owner: Client, s: Shop) -> None:
    plain = ok(post(owner, f"/api/c/{s.cmp}/locations", {"name": "Office"}, key()), 201)
    refused = create(owner, s, location_id=plain["location"]["id"])
    assert code(refused) == "LOCATION_WITHOUT_TYRES"


# --- The rights ----------------------------------------------------------------------------------


def test_rights_of_the_starting_sets(owner: Client, s: Shop) -> None:
    fitter, who = hire(owner, s.cmp, "fit@example.com", [{"type": "set", "set": "tyre_fitter"}])
    manager, _ = hire(owner, s.cmp, "man@example.com", [{"type": "set", "set": "tyre_manager"}])
    stranger, _ = hire(owner, s.cmp, "drv@example.com", [{"type": "set", "set": "driver"}])
    assert create(fitter, s).status_code == 403
    visit = taken(manager, s)
    assert _sum(visit) == "1000"
    assert stranger.get(f"/api/c/{s.cmp}/tyres/visits/{visit['id']}").status_code == 404
    seen = ok(fitter.get(f"/api/c/{s.cmp}/tyres/visits/{visit['id']}"))["visit"]
    assert (seen["client"], seen["totals"], seen["jobs"][0]["price"]) == (None, {}, None)
    assert catalog(fitter, s)["prices"] is None
    visit = done(fitter, s, visit, "start", post_id=s.posts["one"])
    job = visit["jobs"][0]["id"]
    assert do(fitter, s, visit, "price", job_id=job, price="1").status_code == 403
    assert do(fitter, s, visit, "cancel", reason="x").status_code == 403
    visit = done(fitter, s, visit, "finish", executor_ids=[who])
    # «Done» is taken back with a right of its own.
    assert do(manager, s, visit, "reopen", reason="x").status_code == 403
    refused = put(
        fitter,
        s,
        "prices",
        work_id=s.works["valve"],
        location_id=None,
        cells=[cell(who, None, "1")],
    )
    assert refused.status_code == 403
    assert (
        post(
            manager,
            f"/api/c/{s.cmp}/tyres/posts",
            {"name": "Post 3", "location_id": s.location},
            key(),
        ).status_code
        == 403
    )


# --- What the others see -------------------------------------------------------------------------


def test_visit_in_the_cards_the_search_and_the_history(owner: Client, s: Shop) -> None:
    visit = taken(owner, s, post_id=s.posts["one"])
    visit = done(owner, s, visit, "finish", executor_ids=[me(owner, s)])
    client_id = visit["client"]["id"]
    history = ok(owner.get(f"/api/c/{s.cmp}/clients/{client_id}/history"))
    [row] = history["interactions"]
    assert (row["type"], row["vehicles"]) == ("tyre_visit", ["Toyota Vios กข 1234"])
    found = ok(owner.get(f"/api/c/{s.cmp}/search?q={visit['number']}"))
    assert visit["id"] in json.dumps(found)
    listed = ok(owner.get(f"/api/c/{s.cmp}/tyres/visits?show=finished"))["visits"]
    assert [v["id"] for v in listed] == [visit["id"]]
    from c4rsys.orders import services as orders

    order = Order.objects.get(pk=visit["order_id"])
    seen = orders.client_view(order)
    [operation] = seen["operations"]
    assert (operation["type"], operation["works"][0]["name"]) == ("tyres", "Seasonal change")
    assert [(x["source"], x["name"]) for x in seen["lines"]] == [("tyre_job", "Seasonal change")]


def test_vehicle_of_a_visit_is_not_taken_for_a_mistaken_card(owner: Client, s: Shop) -> None:
    visit = taken(owner, s)
    card = ok(owner.get(f"/api/c/{s.cmp}/vehicles/{visit['vehicle_card_id']}"))["vehicle"]
    assert card["name"] == "Toyota Vios กข 1234"
    from c4rsys.fleet import services as fleet

    ids = [visit["vehicle_card_id"]]
    assert any(list(provider(ids)) for provider in fleet._card_records)
