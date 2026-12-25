"""What suits a model of vehicles and the hint in the card of an operation (customer's decision of
25.12.2026)."""

from typing import Any

import pytest
from django.test import Client

from c4rsys.fleet.models import Vehicle, VehicleCard
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import Scenario
from tests.service.test_materials import _add, _asset, _material, stock
from tests.service.test_service import _code, _do, _ok, _op, _work
from tests.warehouse.test_operations import item, receive_stock

pytestmark = pytest.mark.django_db
__all__ = ["stock"]

OIL = {"kind": "engine_oil", "note": "10W-30, 0.8 l"}


def grant(*codes: str) -> list[dict[str, Any]]:
    return [{"type": "grant", "permission": code} for code in codes]


def _body(**changes: Any) -> dict[str, Any]:
    return {
        "vehicle_type": "motorcycle",
        "make": "Honda",
        "model": "Click 125",
        "lines": [OIL],
        **changes,
    }


def _new(client: Client, s: Scenario, **changes: Any) -> Any:
    return post(client, f"/api/c/{s.cmp}/service/fits", _body(**changes), key())


def _change(client: Client, s: Scenario, fit: dict[str, Any], **changes: Any) -> Any:
    return client.patch(
        f"/api/c/{s.cmp}/service/fits/{fit['id']}",
        data=_body(expected_version=fit["version"], **changes),
        content_type="application/json",
        headers=key(),
    )


def _is(s: Scenario, **fields: Any) -> Vehicle:
    vehicle = VehicleCard.objects.get(pk=s.vehicle).vehicle
    for name, value in fields.items():
        setattr(vehicle, name, value)
    vehicle.save()
    return vehicle


def _hint(client: Client, s: Scenario, op: dict[str, Any]) -> dict[str, Any]:
    response = client.get(f"/api/c/{s.cmp}/service/operations/{op['id']}/fit")
    assert response.status_code == 200, response.content
    hint: dict[str, Any] = response.json()
    return hint


def _part(item_id: str, quantity: str) -> dict[str, str]:
    return {"item_id": item_id, "quantity": quantity}


def test_a_model_in_the_catalog(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    oil = {**OIL, "items": [_part(stock["oil"], "0.8")]}
    pressure = {"kind": "tyre_pressure", "note": "2.0 / 2.25 bar"}
    made = _new(owner, s, lines=[oil, pressure, {"name": "Valve cap", "note": "small"}])
    assert made.status_code == 201, made.content
    fit = made.json()["fit"]
    assert [(line["kind"], line["name"]) for line in fit["lines"]] == [
        ("engine_oil", ""),
        ("tyre_pressure", ""),
        ("", "Valve cap"),
    ]
    assert fit["lines"][0]["items"][0]["quantity"] == "0.8"
    assert fit["lines"][0]["items"][0]["unit"] == "liter"

    def lines(*rows: dict[str, Any]) -> str:
        return _code(_new(owner, s, model="Other", lines=list(rows)))

    assert lines({"kind": "engine_oil"}) == "SERVICE_FIT_LINE_EMPTY"
    assert lines({"note": "2 bar"}) == "FIELD_REQUIRED"
    assert lines({"kind": "wings", "note": "two"}) == "SERVICE_FIT_KIND_UNKNOWN"
    assert lines(OIL, OIL) == "SERVICE_FIT_REPEATED"
    assert lines({"name": "Cap", "note": "1"}, {"name": "cap", "note": "2"}) == (
        "SERVICE_FIT_REPEATED"
    )
    half = {"kind": "oil_filter", "items": [_part(stock["filter"], "0.5")]}
    assert lines(half) == "QUANTITY_WHOLE_UNITS"
    assert lines({"kind": "oil_filter", "items": [_part(s.vehicle, "1")]}) == "ITEM_UNKNOWN"
    assert _code(_new(owner, s, model=" - ")) == "FIELD_REQUIRED"
    assert _code(_new(owner, s, year_from=2022, year_to=2018)) == "PERIOD_INVALID"
    assert _new(owner, s, year_from=18).status_code == 400

    # The same model once; its version with other years or another engine is an entry of its own.
    assert _code(_new(owner, s, make="HONDA", model="click-125")) == "SERVICE_FIT_EXISTS"
    assert _new(owner, s, year_from=2018).status_code == 201

    changed = _change(owner, s, fit, lines=[oil])
    assert changed.status_code == 200, changed.content
    assert len(changed.json()["fit"]["lines"]) == 1
    fit = changed.json()["fit"]
    assert _code(_change(owner, s, fit, lines=[oil])) == "NOTHING_CHANGED"
    event = AuditEvent.objects.get(action="service_fit.changed")
    assert event.after is not None and list(event.after) == ["lines"]

    # An archived entry gives its place, and comes back only while the place is free.
    url = f"/api/c/{s.cmp}/service/fits/{fit['id']}"
    archived = post(owner, f"{url}/archive", {"expected_version": fit["version"]}, key())
    version = {"expected_version": archived.json()["fit"]["version"]}
    assert _new(owner, s).status_code == 201
    assert _code(post(owner, f"{url}/restore", version, key())) == "SERVICE_FIT_EXISTS"
    listed = owner.get(f"/api/c/{s.cmp}/service/fits").json()
    assert sorted(f["state"] for f in listed["fits"]) == ["active", "active", "archived"]
    assert {"code": "coolant", "system_works": ["coolant"]} in listed["kinds"]


def test_the_rights_of_the_reference(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    fit = _new(owner, s, lines=[{**OIL, "items": [_part(stock["oil"], "0.8")]}]).json()["fit"]
    viewer, _ = hire(owner, s.cmp, "view@example.com", grant("service.view"))
    assert len(viewer.get(f"/api/c/{s.cmp}/service/fits").json()["fits"]) == 1
    assert _new(viewer, s, model="Wave").status_code == 403
    assert _change(viewer, s, fit).status_code == 403

    # Without the warehouse the items of the model may be kept, but no new one is named.
    keeper, _ = hire(owner, s.cmp, "keep@example.com", grant("service.view", "service.catalog"))
    kept = {"kind": "engine_oil", "note": "new", "items": [_part(stock["oil"], "0.9")]}
    changed = _change(keeper, s, fit, lines=[kept])
    assert changed.status_code == 200, changed.content
    more = {"kind": "oil_filter", "items": [_part(stock["filter"], "1")]}
    assert _change(keeper, s, changed.json()["fit"], lines=[kept, more]).status_code == 403


def test_which_entries_suit_a_vehicle(owner: Client, s: Scenario) -> None:
    op = _op(owner, s, [_work(owner, s)["id"]])

    def found(**fields: Any) -> list[tuple[int | None, int | None]]:
        _is(s, **fields)
        return [(f["year_from"], f["engine_volume_cc"]) for f in _hint(owner, s, op)["fits"]]

    _new(owner, s)
    _new(owner, s, year_from=2018, year_to=2022)
    _new(owner, s, year_from=2018, year_to=2022, engine_volume_cc=125)
    _new(owner, s, engine_volume_cc=160)
    _new(owner, s, model="Wave")
    assert found() == []  # The vehicle has only a name.
    assert found(make_other="Honda") == []
    # The case and the signs do not matter. What is not known of the vehicle hides nothing; the
    # most exact entry stands first.
    known = {"make_other": "honda", "model_other": "CLICK-125"}
    assert found(**known) == [(2018, 125), (2018, None), (None, 160), (None, None)]
    assert found(year=2019, engine_volume_cc=124) == [(2018, 125), (2018, None), (None, None)]
    assert found(year=2023) == [(None, None)]
    assert found(vehicle_type="passenger_car") == []

    # A text of the vehicle that the system catalog names now is the same model.
    _new(owner, s, vehicle_type="passenger_car", make="toyota", model="Yaris")
    catalog = {"make_id": "TOYOTA", "make_other": "", "model_id": "TOYOTA_YARIS"}
    assert found(**catalog, model_other="") == [(None, None)]


def test_the_hint_of_an_operation(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    oil_change = _work(owner, s, system_work="engine_oil")
    op = _op(owner, s, [oil_change["id"]])
    _is(s, vehicle_type="passenger_car", make_id="TOYOTA", model_id="TOYOTA_YARIS")
    rare = item(owner, s.cmp, "Rare oil", "liter")
    oil = {**OIL, "items": [_part(stock["oil"], "3.5"), _part(rare["id"], "3.5")]}
    model = {"vehicle_type": "passenger_car", "make": "Toyota", "model": "Yaris"}
    _new(owner, s, **model, lines=[oil])

    # The warehouse marks its own items with models: those that are there are told apart.
    context = stock["ctx"]
    for name, applies, there in [
        ("Yaris pads", {"make": "TOYOTA", "model": "TOYOTA_YARIS"}, True),
        ("Any Toyota cap", {"make": "TOYOTA"}, True),
        ("Yaris belt", {"make": "TOYOTA", "model": "TOYOTA_YARIS"}, False),
        ("Camry pads", {"make": "TOYOTA", "model": "TOYOTA_CAMRY"}, True),
    ]:
        made = post(
            owner,
            f"/api/c/{s.cmp}/warehouse/items",
            {"name": name, "unit": "piece", "applicability": [applies]},
            key(),
        )
        assert made.status_code == 201, made.content
        if there:
            line = {"item_id": made.json()["item"]["id"], "quantity": 2, "unit_cost": "10"}
            receive_stock(owner, s.cmp, context, [line])

    hint = _hint(owner, s, op)
    assert hint["vehicle"]["make"] == "Toyota" and hint["vehicle"]["model"] == "Yaris"
    assert [i["name"] for i in hint["marked"]] == ["Any Toyota cap", "Yaris pads"]
    assert [row["free"] for row in hint["stock"][stock["oil"]]] == ["10"]
    assert hint["stock"][rare["id"]] == []
    assert hint["used"] == []

    # What suits is taken by the same command as the parts of the sets.
    job = op["jobs"][0]
    parts = [{"job_id": job["id"], "item_id": stock["oil"], "quantity": "3.5"}]
    op = _ok(_do(owner, s, op, "parts", context_id=context, issue=True, parts=parts))
    hint = _hint(owner, s, op)
    assert [row["free"] for row in hint["stock"][stock["oil"]]] == ["6.5"]
    assert [(u["name"], u["quantity"], u["system_work"]) for u in hint["used"]] == [
        ("Oil 10W-40", "3.5", "engine_oil")
    ]

    # What came back or was taken off was not used.
    op = _ok(_material(owner, s, op["materials"][0], "return", quantity="1"))
    assert _hint(owner, s, op)["used"][0]["quantity"] == "2.5"
    job = op["jobs"][0]
    planned = _add(
        owner,
        s,
        job,
        stock,
        item_id=stock["filter"],
        asset_ids=[_asset(stock["filter"])],
        plan=True,
    ).json()["operation"]
    assert len(_hint(owner, s, planned)["used"]) == 2
    extra = next(m for m in planned["materials"] if m["item_name"] == "Oil filter")
    op = _ok(_material(owner, s, extra, "take-off", reason="x"))
    assert len(_hint(owner, s, op)["used"]) == 1


def test_who_sees_the_hint(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    op = _op(owner, s, [_work(owner, s)["id"]])
    _is(s, make_other="Honda", model_other="Click 125")
    _new(owner, s, lines=[{**OIL, "items": [_part(stock["oil"], "0.8")]}])
    url = f"/api/c/{s.cmp}/service/operations/{op['id']}/fit"

    # A mechanic without the warehouse sees what suits and nothing of the stock.
    mechanic, _ = hire(owner, s.cmp, "mech@example.com", grant("service.view", "service.work"))
    hint = mechanic.get(url).json()
    assert hint["fits"][0]["lines"][0]["items"][0]["name"] == "Oil 10W-40"
    assert hint["stock"] is None and hint["marked"] == []
    stranger, _ = hire(owner, s.cmp, "other@example.com", grant("client.list"))
    assert stranger.get(url).status_code == 404
    assert Client().get(url).status_code == 401
