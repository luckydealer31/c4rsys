"""The key of an application of the company's own (ТЗ § 25.7.5; customer's decisions of
28.12.2026): what may be read is chosen by the owner or a full administrator, the key is shown
once, belongs to one company and is taken back at any moment."""

import importlib
import json
from typing import Any
from unittest import mock

import pytest
from django.apps import apps
from django.test import Client
from django.utils import timezone

from c4rsys.appdata.catalog import BY_DATA
from c4rsys.companies import app_keys
from c4rsys.companies.models import Company, CompanyApp, CompanyAppKey
from c4rsys.platform.models import AuditEvent, IdempotencyRecord
from tests.accounts.helpers import post
from tests.appdata.helpers import add_app, change_app, code, every, items, make_key, read
from tests.companies.helpers import create_company, hire, key
from tests.rentals.scenario import Scenario

pytestmark = pytest.mark.django_db


def test_nothing_is_read_unless_chosen(owner: Client, s: Scenario) -> None:
    made = post(
        owner, f"/api/c/{s.cmp}/own-apps", {"name": "Site", "url": "https://a.example.com"}, key()
    )
    app = made.json()["app"]
    assert app["data_access"] == {} and app["key"] is None
    refused = post(owner, f"/api/c/{s.cmp}/own-apps/{app['id']}/key", {}, key())
    assert refused.status_code == 422 and code(refused) == "APP_KEY_NO_DATA"


def test_choice_of_data(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["orders", "clients"])
    assert app["data_access"] == every("clients", "orders")
    assert list(app["data_access"]) == ["clients", "orders"]
    changed = change_app(owner, s.cmp, app, data_access=every("clients", "client_documents"))
    assert changed.json()["app"]["data_access"] == every("clients", "client_documents")
    event = AuditEvent.objects.get(action="company.app_changed")
    assert event.before == {"data_access": every("clients", "orders")}

    alone = change_app(owner, s.cmp, app, data_access=every("client_documents"))
    assert alone.status_code == 400 and code(alone) == "APP_DATA_NEEDS_CLIENTS"
    wrong_ones: list[Any] = [
        ["clients"],
        "clients",
        None,
        {"money": []},
        {"clients": "client.phone"},
        {"clients": ["client.birth_date"]},
        {"clients": [["client.phone"]]},
        {"clients": None},
    ]
    for wrong in wrong_ones:
        assert change_app(owner, s.cmp, app, data_access=wrong).status_code == 400, wrong


def test_choice_of_fields(owner: Client, s: Scenario) -> None:
    app = add_app(
        owner,
        s.cmp,
        {
            "orders": [],
            "service": ["service.works.price"],
            "clients": ["client.phone", "client.id", "client.full_name", "client.phone"],
        },
    )
    # In the order of the reference, once each; what always comes is not kept; the price of a work
    # brings the works; a kind without a field is not chosen.
    assert app["data_access"] == {
        "clients": ["client.full_name", "client.phone"],
        "service": ["service.works", "service.works.price"],
    }


def test_choice_made_by_kinds_is_carried_over_to_fields(owner: Client, s: Scenario) -> None:
    app = CompanyApp.objects.get(pk=add_app(owner, s.cmp, ["orders"])["id"])
    app.data_access = ["clients", "client_documents", "service"]
    app.save()
    migration = importlib.import_module("c4rsys.companies.migrations.0050_company_app_fields")
    migration.to_fields(apps, None)
    app.refresh_from_db()
    # Exactly what was open before: the debts of clients came later and stay closed.
    before = every("clients", "client_documents", "service")
    for code_ in ("client.debt", "client.balance"):
        before["clients"].remove(code_)
    assert app.data_access == before
    for section in migration.OPENED:
        assert set(migration.OPENED[section]) <= set(BY_DATA[section].names), section
    migration.to_kinds(apps, None)
    app.refresh_from_db()
    assert app.data_access == ["clients", "client_documents", "service"]


def test_key_is_shown_once_and_never_stored(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["clients"])
    headers = key()
    path = f"/api/c/{s.cmp}/own-apps/{app['id']}/key"
    first = post(owner, path, {}, headers)
    shown = first.json()["key"]
    assert shown.startswith("c4r_") and first["Cache-Control"] == "no-store"
    # A repeat of the same command makes no second key and shows none.
    again = post(owner, path, {}, headers)
    assert again.status_code == 201 and again.json()["key"] is None
    assert items(shown, "clients")

    stored = CompanyAppKey.objects.get()
    assert stored.hint == shown[-4:] and shown not in stored.key_hash
    everything = json.dumps(
        [
            list(IdempotencyRecord.objects.values_list("response_body", flat=True)),
            list(AuditEvent.objects.values_list("after", "before")),
            owner.get(f"/api/c/{s.cmp}").json(),
        ],
        default=str,
    )
    assert shown not in everything
    assert (
        owner.get(f"/api/c/{s.cmp}").json()["company"]["own_apps"][0]["key"]["hint"] == shown[-4:]
    )


def test_new_key_and_revoked_key(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["clients"])
    old = make_key(owner, s.cmp, app)
    new = make_key(owner, s.cmp, app)
    assert old != new
    assert code(read(old, "clients")) == "API_KEY_INVALID"
    assert read(new, "clients").status_code == 200

    path = f"/api/c/{s.cmp}/own-apps/{app['id']}/key"
    revoked = owner.delete(path, headers=key())
    assert revoked.status_code == 200 and revoked.json()["app"]["key"] is None
    assert read(new, "clients").status_code == 401
    assert owner.delete(path, headers=key()).status_code == 404
    told = owner.get(f"/api/c/{s.cmp}/own-apps/{app['id']}/history").json()["history"]
    assert [e["action"] for e in told] == [
        "company.app_key_revoked",
        "company.app_key_issued",
        "company.app_key_issued",
        "company.app_added",
    ]


def test_only_an_owner_or_a_full_administrator_deals_with_keys(owner: Client, s: Scenario) -> None:
    settings = [{"type": "grant", "permission": "company.settings"}]
    setter, _ = hire(owner, s.cmp, "setter@example.com", settings)
    admin, _ = hire(owner, s.cmp, "admin@example.com", [{"type": "set", "set": "company_admin"}])
    app = add_app(owner, s.cmp, ["clients"])
    make_key(admin, s.cmp, app)
    path = f"/api/c/{s.cmp}/own-apps/{app['id']}"
    assert post(setter, f"{path}/key", {}, key()).status_code == 403
    assert setter.delete(f"{path}/key", headers=key()).status_code == 403
    assert setter.get(f"{path}/history").status_code == 403
    # The application is in the menu of everybody; what it reads is not told to everybody.
    seen = setter.get(f"/api/c/{s.cmp}").json()["company"]["own_apps"][0]
    assert seen["name"] == "Calls" and seen["data_access"] is None and seen["key"] is None


def test_wrong_keys(owner: Client, s: Scenario) -> None:
    shown = make_key(owner, s.cmp, add_app(owner, s.cmp, ["clients"]))
    for wrong in (None, "", "c4r_", shown[:-1], shown[4:], "Bearer"):
        answer = read(wrong, "clients")
        assert answer.status_code == 401 and code(answer) == "API_KEY_INVALID", wrong
    # Only in the header: an address with a key would stay in the journals of servers.
    assert Client().get("/api/v1/clients", {"key": shown}).status_code == 401
    basic = Client().get("/api/v1/clients", headers={"Authorization": f"Basic {shown}"})
    assert basic.status_code == 401
    # A signed-in employee has no way in without a key either.
    assert owner.get("/api/v1/clients").status_code == 401
    # The key opens nothing of the interface of c4rsys.
    inside = Client().get(f"/api/c/{s.cmp}/clients", headers={"Authorization": f"Bearer {shown}"})
    assert inside.status_code == 401


def test_key_of_another_company_sees_nothing_of_this_one(owner: Client, s: Scenario) -> None:
    other = create_company(owner, key="c-2", display_name="Other", main_currency="THB")
    cmp = other.json()["company"]["public_id"]
    shown = make_key(owner, cmp, add_app(owner, cmp, ["clients", "vehicles"]))
    assert items(shown, "clients") == [] and items(shown, "vehicles") == []
    for path in (f"clients/{s.client}", f"vehicles/{s.vehicle}"):
        answer = read(shown, path)
        assert answer.status_code == 404 and code(answer) == "NOT_FOUND"
    assert read(shown, "me").json()["company"] == {"id": cmp, "name": "Other"}


def test_application_switched_off_or_company_deactivated(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["clients"])
    shown = make_key(owner, s.cmp, app)
    assert change_app(owner, s.cmp, app, enabled=False).status_code == 200
    off = read(shown, "clients")
    assert off.status_code == 403 and code(off) == "API_APP_OFF"
    assert change_app(owner, s.cmp, app, enabled=True).status_code == 200
    assert read(shown, "clients").status_code == 200
    Company.objects.filter(public_id=s.cmp).update(deactivated_at=timezone.now())
    assert code(read(shown, "clients")) == "API_APP_OFF"


def test_deleted_application_takes_its_key_away(owner: Client, s: Scenario) -> None:
    app = add_app(owner, s.cmp, ["clients"])
    shown = make_key(owner, s.cmp, app)
    assert read(shown, "clients").status_code == 200
    gone = owner.delete(f"/api/c/{s.cmp}/own-apps/{app['id']}", headers=key())
    assert gone.status_code == 200, gone.content
    assert not CompanyApp.objects.exists() and not CompanyAppKey.objects.exists()
    assert read(shown, "clients").status_code == 401


def test_limit_of_requests_and_last_use(owner: Client, s: Scenario) -> None:
    shown = make_key(owner, s.cmp, add_app(owner, s.cmp, ["clients"]))
    other = make_key(owner, s.cmp, add_app(owner, s.cmp, ["clients"], name="Second"))
    assert CompanyAppKey.objects.filter(last_used_at__isnull=False).count() == 0
    with mock.patch.object(app_keys, "REQUESTS_AN_HOUR", 2):
        assert read(shown, "me").status_code == 200
        assert read(shown, "clients").status_code == 200
        refused = read(shown, "clients")
        assert refused.status_code == 429 and code(refused) == "API_TOO_MANY_REQUESTS"
        assert refused.json()["error"]["params"]["retry_at"]
        # The limit of one application does not touch another.
        assert read(other, "clients").status_code == 200
    assert CompanyAppKey.objects.filter(last_used_at__isnull=False).count() == 2
