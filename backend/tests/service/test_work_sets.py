"""Groups of the catalog and sets of works with their parts (customer's decision of 25.12.2026)."""

from datetime import timedelta
from typing import Any

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.service.models import MaintenanceRule, ServiceJob, ServiceWork
from c4rsys.warehouse.models import Lot
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.rentals.scenario import Scenario
from tests.service.test_maintenance import _add_rule, today
from tests.service.test_materials import _add, _asset, _material, stock
from tests.service.test_service import _at, _code, _do, _job, _ok, _op, _operation, _work
from tests.warehouse.test_operations import item, packaging, receive_stock

pytestmark = pytest.mark.django_db
__all__ = ["stock", "today"]


def grant(*codes: str) -> list[dict[str, Any]]:
    return [{"type": "grant", "permission": code} for code in codes]


def _patch(client: Client, s: Scenario, path: str, body: dict[str, Any]) -> Any:
    return client.patch(
        f"/api/c/{s.cmp}/service/{path}", data=body, content_type="application/json", headers=key()
    )


def _set(client: Client, s: Scenario, name: str, lines: list[tuple[str, dict[str, str]]]) -> Any:
    return post(client, f"/api/c/{s.cmp}/service/work-sets", _body(name, lines), key())


def _body(name: str, lines: list[tuple[str, dict[str, str]]]) -> dict[str, Any]:
    return {
        "name": name,
        "lines": [
            {"work_id": w, "parts": [{"item_id": i, "quantity": q} for i, q in parts.items()]}
            for w, parts in lines
        ],
    }


@pytest.fixture
def service(owner: Client, s: Scenario, stock: dict[str, Any]) -> dict[str, Any]:
    """«Service 1»: the oil with 4 litres and a filter, and a wash without parts."""
    oil = _work(owner, s, system_work="engine_oil")["id"]
    wash = _work(owner, s, name="Wash", price="100")["id"]
    created = _set(
        owner, s, "Service 1", [(oil, {stock["oil"]: "4", stock["filter"]: "1"}), (wash, {})]
    )
    assert created.status_code == 201, created.content
    return {"set": created.json()["set"], "oil": oil, "wash": wash}


def _add_set(
    client: Client, s: Scenario, op: dict[str, Any], service: dict[str, Any], **body: Any
) -> Any:
    data = {"set_id": service["set"]["id"], "work_ids": [service["oil"], service["wash"]], **body}
    if "parts" in data:
        data["parts"] = [
            {"work_id": service["oil"], "item_id": i, "quantity": q}
            for i, q in data["parts"].items()
        ]
    return _do(client, s, op, "sets", **data)


def _free(client: Client, s: Scenario, ctx: str, *items: str) -> dict[str, str]:
    query = "&".join(f"item_id={i}" for i in items)
    response = client.get(f"/api/c/{s.cmp}/service/parts-stock?context_id={ctx}&{query}")
    assert response.status_code == 200, response.content
    return {row["item_id"]: row["free"] for row in response.json()["stock"]}


def test_groups_of_the_catalog(owner: Client, s: Scenario) -> None:
    oil, wash = _work(owner, s)["id"], _work(owner, s, name="Wash")["id"]
    url = f"/api/c/{s.cmp}/service/work-groups"
    engine = post(owner, url, {"name": "Engine", "work_ids": [oil, wash]}, key()).json()["group"]
    body = post(owner, url, {"name": "Body", "work_ids": [wash]}, key()).json()["group"]

    def groups() -> dict[str, str | None]:
        works = owner.get(f"/api/c/{s.cmp}/service/works").json()["works"]
        return {w["id"]: w["group_id"] for w in works}

    # A work is in one group: the second one took it.
    assert groups() == {oil: engine["id"], wash: body["id"]}
    assert _code(post(owner, url, {"name": "Body"}, key())) == "SERVICE_WORK_GROUP_NAME_TAKEN"

    renamed = _patch(
        owner,
        s,
        f"work-groups/{body['id']}",
        {"name": "Bodywork", "work_ids": [], "expected_version": body["version"]},
    )
    assert renamed.status_code == 200, renamed.content
    assert groups()[wash] is None
    # The card of a work has the group as well.
    assert _work(owner, s, name="Polish", group_id=body["id"])["group_id"] == body["id"]
    assert (
        _code(
            post(
                owner,
                f"/api/c/{s.cmp}/service/works",
                {"name": "X", "pricing": "fixed", "group_id": oil},
                key(),
            )
        )
        == "SERVICE_WORK_GROUP_UNKNOWN"
    )

    # A removed group leaves its works in the catalog.
    removed = post(
        owner, f"{url}/{engine['id']}/delete", {"expected_version": engine["version"]}, key()
    )
    assert removed.status_code == 200, removed.content
    assert groups()[oil] is None
    assert [g["name"] for g in owner.get(url).json()["groups"]] == ["Bodywork"]

    viewer, _ = hire(owner, s.cmp, "view@example.com", grant("service.view"))
    assert viewer.get(url).status_code == 200
    assert post(viewer, url, {"name": "Mine"}, key()).status_code == 403


def test_a_set_in_the_catalog(
    owner: Client, s: Scenario, stock: dict[str, Any], service: dict[str, Any]
) -> None:
    oil, wash, made = service["oil"], service["wash"], service["set"]
    assert [(line["name"], len(line["parts"])) for line in made["lines"]] == [
        ("Oil change", 2),
        ("Wash", 0),
    ]
    assert made["lines"][0]["parts"][0]["quantity"] == "4"
    assert made["lines"][0]["parts"][0]["unit"] == "liter"

    assert _code(_set(owner, s, "Empty", [])) == "SERVICE_WORK_SET_EMPTY"
    assert _code(_set(owner, s, "Twice", [(oil, {}), (oil, {})])) == "SERVICE_WORK_SET_REPEATED"
    half = _set(owner, s, "Half a filter", [(oil, {stock["filter"]: "0.5"})])
    assert _code(half) == "QUANTITY_WHOLE_UNITS"

    # An employee of the catalog without the warehouse keeps the parts but names no new ones.
    keeper, _ = hire(owner, s.cmp, "keep@example.com", grant("service.view", "service.catalog"))
    assert _set(keeper, s, "Mine", [(oil, {stock["oil"]: "1"})]).status_code == 403
    path = f"work-sets/{made['id']}"
    changed = _patch(
        keeper,
        s,
        path,
        {**_body("Service A", [(oil, {stock["oil"]: "5"})]), "expected_version": made["version"]},
    )
    assert changed.status_code == 200, changed.content
    made = changed.json()["set"]
    assert made["name"] == "Service A" and len(made["lines"]) == 1

    archived = post(
        owner,
        f"/api/c/{s.cmp}/service/{path}/archive",
        {"expected_version": made["version"]},
        key(),
    )
    assert archived.json()["set"]["state"] == "archived"
    op = _op(owner, s, [])
    refused = _do(owner, s, op, "sets", set_id=made["id"], work_ids=[oil])
    assert _code(refused) == "SERVICE_WORK_SET_ARCHIVED"
    assert _code(_operation(owner, s, [wash], set_ids=[made["id"]])) == "SERVICE_WORK_SET_ARCHIVED"


def test_one_button_adds_works_and_reserves_parts(
    owner: Client, s: Scenario, stock: dict[str, Any], service: dict[str, Any]
) -> None:
    ctx, oil, filters = stock["ctx"], stock["oil"], stock["filter"]
    assert _free(owner, s, ctx, oil, filters) == {oil: "10", filters: "3"}
    op = _op(owner, s, [])
    op = _ok(_add_set(owner, s, op, service, context_id=ctx, parts={oil: "4", filters: "1"}))
    assert [(j["name"], j["set_name"], j["price"]) for j in op["jobs"]] == [
        ("Oil change", "Service 1", "500"),
        ("Wash", "Service 1", "100"),
    ]
    assert {(m["item_name"], m["quantity"], m["state"]) for m in op["materials"]} == {
        ("Oil 10W-40", "4", "planned"),
        ("Oil filter", "1", "planned"),
    }
    assert all(m["reserve_state"] == "active" for m in op["materials"])
    assert op["set_parts"] == []
    assert _free(owner, s, ctx, oil, filters) == {oil: "6", filters: "2"}

    # Not more than there is, and then nothing is added at all (§ 11.8.3).
    short = _add_set(owner, s, op, service, context_id=ctx, parts={oil: "7", filters: "1"})
    assert _code(short) == "ITEM_NOT_ENOUGH"
    assert short.json()["error"]["params"]["item"] == "Oil 10W-40"
    assert ServiceJob.objects.count() == 2

    # What is there may be taken; the card tells what the set has besides.
    second = _op(owner, s, [])
    second = _ok(_add_set(owner, s, second, service, context_id=ctx, parts={oil: "3"}))
    assert [(p["name"], p["quantity"]) for p in second["set_parts"]] == [
        ("Oil 10W-40", "1"),
        ("Oil filter", "1"),
    ]
    # Said not to be needed: it is not asked for again. Issued at once.
    third = _op(owner, s, [])
    third = _ok(
        _add_set(
            owner, s, third, service, context_id=ctx, issue=True, parts={oil: "1", filters: "0"}
        )
    )
    assert [m["state"] for m in third["materials"]] == ["issued"]
    assert [p["name"] for p in third["set_parts"]] == ["Oil 10W-40"]


def test_parts_are_taken_later(
    owner: Client, s: Scenario, stock: dict[str, Any], service: dict[str, Any]
) -> None:
    ctx, oil, filters = stock["ctx"], stock["oil"], stock["filter"]
    op = _op(owner, s, [service["oil"]], set_ids=[service["set"]["id"]])
    [job] = op["jobs"]
    assert job["set_name"] == "Service 1" and op["materials"] == []
    assert [(p["job_id"], p["quantity"]) for p in op["set_parts"]] == [
        (job["id"], "4"),
        (job["id"], "1"),
    ]
    # The filter was added by hand already.
    added = _add(owner, s, job, stock, item_id=filters, asset_ids=[_asset(filters)], plan=True)
    op = added.json()["operation"]
    assert [p["name"] for p in op["set_parts"]] == ["Oil 10W-40"]
    row = {"job_id": job["id"], "item_id": oil, "quantity": "4"}
    nothing = _do(owner, s, op, "parts", context_id=ctx, parts=[{**row, "quantity": "0"}])
    assert _code(nothing) == "FIELD_REQUIRED"
    op = _ok(_do(owner, s, op, "parts", context_id=ctx, parts=[row]))
    assert op["set_parts"] == [] and len(op["materials"]) == 2

    # Taken off by the employee: it is not asked for again.
    material = next(m for m in op["materials"] if m["item_name"] == "Oil 10W-40")
    op = _ok(_material(owner, s, material, "take-off"))
    assert op["set_parts"] == []
    # The set changed in the catalog: the work keeps its terms, the finished one asks for nothing.
    op = _ok(_do(owner, s, op, "accept", accepted_at=_at(-3)))
    filter_line = next(m for m in op["materials"] if m["item_name"] == "Oil filter")
    op = _ok(_material(owner, s, filter_line, "issue"))
    op = _ok(_job(owner, s, op["jobs"][0], "start", actual_start=_at(-2)))
    op = _ok(_job(owner, s, op["jobs"][0], "complete", actual_end=_at(-1), odometer="10500"))
    assert op["set_parts"] == [] and op["jobs"][0]["set_name"] == "Service 1"


def test_lots_in_the_suggested_order(owner: Client, s: Scenario, stock: dict[str, Any]) -> None:
    """The nearest expiry first, an expired lot never by itself, whole cans before opening one
    (§ 11.3.1, § 11.2.15, § 11.1.17)."""
    ctx = stock["ctx"]
    fluid = item(owner, s.cmp, "Brake fluid", "liter")["id"]
    can = packaging(owner, s.cmp, fluid, "2")
    for quantity in ("1", "3", "5"):
        receive_stock(owner, s.cmp, ctx, [{"item_id": fluid, "quantity": quantity}])
    receive_stock(owner, s.cmp, ctx, [{"item_id": fluid, "packaging_id": can, "packs": 2}])
    past, near, far, cans = Lot.objects.filter(item_id=fluid).order_by("created_at")
    for lot, days in ((past, -2), (near, 10), (far, 20)):
        lot.expiry_date = timezone.localdate() + timedelta(days=days)
        lot.save()
    assert _free(owner, s, ctx, fluid) == {fluid: "12"}
    work = _work(owner, s, name="Brake fluid")["id"]
    made = _set(owner, s, "Brakes", [(work, {fluid: "4"})]).json()["set"]
    op = _op(owner, s, [])
    row = {"work_id": work, "item_id": fluid, "quantity": "10"}
    op = _ok(
        _do(owner, s, op, "sets", set_id=made["id"], work_ids=[work], context_id=ctx, parts=[row])
    )
    assert [(m["label"], m["quantity"]) for m in op["materials"]] == [
        (near.public_id, "3"),
        (far.public_id, "5"),
        (cans.public_id, "2"),
    ]
    assert _free(owner, s, ctx, fluid) == {fluid: "2"}


def test_rights_of_the_warehouse(
    owner: Client, s: Scenario, stock: dict[str, Any], service: dict[str, Any]
) -> None:
    maker, _ = hire(owner, s.cmp, "make@example.com", grant("service.view", "service.create"))
    op = _op(owner, s, [])
    with_parts = _add_set(maker, s, op, service, context_id=stock["ctx"], parts={stock["oil"]: "4"})
    assert with_parts.status_code == 403
    assert (
        maker.get(
            f"/api/c/{s.cmp}/service/parts-stock?context_id={stock['ctx']}&item_id={stock['oil']}"
        ).status_code
        == 403
    )
    # The works without the parts: the parts are left for those who may take them.
    op = _ok(_add_set(maker, s, op, service))
    assert len(op["jobs"]) == 2 and len(op["set_parts"]) == 2
    foreign = _do(maker, s, op, "sets", set_id=service["set"]["id"], work_ids=[stock["oil"]])
    assert _code(foreign) == "SERVICE_WORK_UNKNOWN"


def test_a_set_for_the_maintenance_rules(
    owner: Client, s: Scenario, service: dict[str, Any], today: None
) -> None:
    fluid = _work(owner, s, name="Brake fluid", system_work="brake_fluid")["id"]
    _add_rule(owner, s, last_done_on="2026-01-10")
    _add_rule(
        owner,
        s,
        name="Brake",
        system_work="brake_fluid",
        interval_days=30,
        last_done_on="2026-01-10",
    )
    rules = {r.name: str(r.id) for r in MaintenanceRule.objects.all()}

    def arrange(items: list[dict[str, str]], **body: Any) -> Any:
        data = {"vehicle_card_id": s.vehicle, "items": items, "reason": "Service", **body}
        return post(owner, f"/api/c/{s.cmp}/service/maintenance-due/arrange", data, key())

    set_id = service["set"]["id"]
    # The set has no work for this rule.
    wrong = arrange([{"rule_id": rules["Brake"], "set_id": set_id}], location_id=s.location)
    assert _code(wrong) == "SERVICE_WORK_UNKNOWN"
    made = arrange([{"rule_id": rules["Oil"], "set_id": set_id}], location_id=s.location)
    assert made.status_code == 201, made.content
    op = made.json()["operation"]
    assert [(j["name"], j["set_name"]) for j in op["jobs"]] == [
        ("Oil change", "Service 1"),
        ("Wash", "Service 1"),
    ]
    # Into the same operation: what it has already is not added again.
    line: list[tuple[str, dict[str, str]]] = [(fluid, {}), (service["wash"], {})]
    brakes = _set(owner, s, "Brakes", line).json()["set"]["id"]
    op = _ok(
        arrange(
            [{"rule_id": rules["Brake"], "set_id": brakes}],
            operation_id=op["id"],
            expected_version=op["version"],
        )
    )
    assert [j["name"] for j in op["jobs"]] == ["Oil change", "Wash", "Brake fluid"]
    assert ServiceWork.objects.count() == 3
