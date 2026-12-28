"""Applications of the company's own (ТЗ § 25.7.4; customer's decisions of 28.12.2026): a name, a
description and the address of a page, seen by this company only and by all its employees."""

from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.test import Client

from c4rsys.companies.models import Company, CompanyApp, Employment, OwnershipShare
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key

pytestmark = pytest.mark.django_db

CALLS = {
    "name": "Обзвон клиентов",
    "description": "Кому пора позвонить",
    "url": "https://calls.example.com/list?view=today",
}


@pytest.fixture
def cmp(owner: Client) -> str:
    public_id: str = create_company(owner, timezone="Asia/Bangkok").json()["company"]["public_id"]
    return public_id


def _add(client: Client, cmp: str, **data: Any) -> Any:
    return post(client, f"/api/c/{cmp}/own-apps", {**CALLS, **data}, headers=key())


def _change(client: Client, cmp: str, app: dict[str, Any], **data: Any) -> Any:
    return client.patch(
        f"/api/c/{cmp}/own-apps/{app['id']}",
        data={"expected_version": app["version"], **data},
        content_type="application/json",
        headers=key(),
    )


def _delete(client: Client, cmp: str, app: dict[str, Any]) -> Any:
    return client.delete(f"/api/c/{cmp}/own-apps/{app['id']}", headers=key())


def _apps(client: Client, cmp: str) -> list[dict[str, Any]]:
    apps: list[dict[str, Any]] = client.get(f"/api/c/{cmp}").json()["company"]["own_apps"]
    return apps


def _told(app: dict[str, Any]) -> dict[str, Any]:
    """What an employee who does not manage the applications is told of it."""
    return {**app, "data_access": None, "key": None}


def _code(response: Any) -> str:
    code: str = response.json()["error"]["code"]
    return code


def test_added_application_is_seen_by_every_employee_of_this_company_only(
    owner: Client, cmp: str
) -> None:
    assert _apps(owner, cmp) == []
    added = _add(owner, cmp)
    assert added.status_code == 201, added.content
    app = added.json()["app"]
    assert {k: app[k] for k in CALLS} == CALLS and app["enabled"] is True

    plain, _ = hire(owner, cmp, "plain@example.com", [])
    assert _apps(owner, cmp) == [app] and _apps(plain, cmp) == [_told(app)]
    other = create_company(owner, key="c-2", display_name="Other").json()["company"]
    assert _apps(owner, other["public_id"]) == []

    entry = AuditEvent.objects.get(action="company.app_added")
    assert (
        entry.after == {**CALLS, "enabled": True, "data_access": {}}
        and str(entry.object_id) == app["id"]
    )


def test_same_request_twice_adds_one(owner: Client, cmp: str) -> None:
    headers = key()
    first = post(owner, f"/api/c/{cmp}/own-apps", CALLS, headers=headers)
    again = post(owner, f"/api/c/{cmp}/own-apps", CALLS, headers=headers)
    assert first.json() == again.json() and CompanyApp.objects.count() == 1


@pytest.mark.parametrize(
    ("url", "code"),
    [
        ("http://calls.example.com", "APP_URL_NOT_HTTPS"),
        ("calls.example.com", "APP_URL_NOT_HTTPS"),
        ("javascript:alert(1)", "APP_URL_NOT_HTTPS"),
        ("data:text/html,x", "APP_URL_NOT_HTTPS"),
        ("https://", "APP_URL_INVALID"),
        ("https://two words.com", "APP_URL_INVALID"),
        ("https://[::1", "APP_URL_INVALID"),
        ("https://anna:secret@calls.example.com/", "APP_URL_INVALID"),
        ("https://testserver/c/CMP-1", "APP_URL_OWN_SITE"),
        ("https://TESTSERVER:8443/", "APP_URL_OWN_SITE"),
        ("", "FIELD_REQUIRED"),
        ("https://calls.example.com/" + "a" * 500, "FIELD_TOO_LONG"),
    ],
)
def test_address_that_cannot_be_shown_is_refused(
    owner: Client, cmp: str, url: str, code: str
) -> None:
    refused = _add(owner, cmp, url=url)
    assert refused.status_code == 400 and _code(refused) == code, refused.content
    assert refused.json()["error"]["field"] == "url"
    assert not CompanyApp.objects.exists()


@pytest.mark.parametrize(
    "url", ["https://склад.рф/обзвон", "https://192.168.1.5:8443/app", "HTTPS://calls.example.com"]
)
def test_other_addresses_over_https_are_taken(owner: Client, cmp: str, url: str) -> None:
    added = _add(owner, cmp, url=url)
    assert added.status_code == 201, added.content


def test_change_switching_and_deletion(owner: Client, cmp: str) -> None:
    app = _add(owner, cmp).json()["app"]
    off = _change(owner, cmp, app, enabled=False)
    assert off.status_code == 200, off.content
    off = off.json()["app"]
    # Switching is not an update of the application: the order «recently updated» keeps still.
    assert off["enabled"] is False and off["updated_at"] == app["updated_at"]
    assert _apps(owner, cmp) == [off]

    assert _code(_change(owner, cmp, app, enabled=True)) == "VERSION_CONFLICT"
    assert _code(_change(owner, cmp, off, enabled=False)) == "NOTHING_CHANGED"
    assert _code(_change(owner, cmp, off)) == "NOTHING_TO_CHANGE"
    assert _change(owner, cmp, off, enabled="yes").status_code == 400
    assert _code(_change(owner, cmp, off, url="http://a.example.com")) == "APP_URL_NOT_HTTPS"

    new = _change(owner, cmp, off, description="", url="https://new.example.com/").json()["app"]
    assert (new["description"], new["url"]) == ("", "https://new.example.com/")
    assert new["enabled"] is False and new["updated_at"] > off["updated_at"]
    entry = AuditEvent.objects.filter(action="company.app_changed").latest("occurred_at")
    assert entry.before == {"description": CALLS["description"], "url": CALLS["url"]}
    assert entry.after == {"description": "", "url": "https://new.example.com/"}

    assert _delete(owner, cmp, new).status_code == 200
    assert _apps(owner, cmp) == []
    gone = AuditEvent.objects.get(action="company.app_deleted")
    assert gone.before is not None and gone.before["name"] == CALLS["name"]
    assert _delete(owner, cmp, new).status_code == 404
    assert _change(owner, cmp, new, enabled=True).status_code == 404


def test_name_is_one_in_the_company(owner: Client, cmp: str) -> None:
    app = _add(owner, cmp).json()["app"]
    assert _code(_add(owner, cmp, name="ОБЗВОН клиентов")) == "APP_NAME_TAKEN"
    second = _add(owner, cmp, name="Отчёт").json()["app"]
    assert _code(_change(owner, cmp, second, name="обзвон клиентов")) == "APP_NAME_TAKEN"
    # Its own name in another case is not taken.
    assert _change(owner, cmp, app, name="ОБЗВОН КЛИЕНТОВ").status_code == 200
    other = create_company(owner, key="c-2", display_name="Other").json()["company"]["public_id"]
    assert _add(owner, other).status_code == 201


def test_limits(owner: Client, cmp: str) -> None:
    assert _code(_add(owner, cmp, name="")) == "FIELD_REQUIRED"
    assert _code(_add(owner, cmp, name="a" * 41)) == "FIELD_TOO_LONG"
    assert _code(_add(owner, cmp, description="a" * 201)) == "FIELD_TOO_LONG"
    company = Company.objects.get(public_id=cmp)
    CompanyApp.objects.bulk_create(
        CompanyApp(company=company, name=f"App {n}", url="https://a.example.com") for n in range(20)
    )
    refused = _add(owner, cmp)
    assert _code(refused) == "APPS_TOO_MANY"


def test_only_an_owner_or_a_full_administrator_manages(owner: Client, cmp: str) -> None:
    """The right to change the settings of the company is not enough (customer's decision of
    28.12.2026)."""
    admin, _ = hire(owner, cmp, "admin@example.com", [{"type": "set", "set": "company_admin"}])
    settings = [{"type": "grant", "permission": "company.settings"}]
    setter, _ = hire(owner, cmp, "setter@example.com", settings)
    app = _add(admin, cmp).json()["app"]
    for refused in (
        _add(setter, cmp, name="Other"),
        _change(setter, cmp, app, enabled=False),
        _delete(setter, cmp, app),
    ):
        assert refused.status_code == 403, refused.content
    assert _apps(owner, cmp) == [app] and _apps(setter, cmp) == [_told(app)]
    off = _change(owner, cmp, app, enabled=False)
    assert off.status_code == 200, off.content
    assert _delete(admin, cmp, app).status_code == 200


def test_owner_of_a_share_without_full_rights_manages(owner: Client, cmp: str) -> None:
    partner, employment_id = hire(owner, cmp, "partner@example.com", [])
    assert _add(partner, cmp).status_code == 403
    employment = Employment.objects.get(pk=employment_id)
    share = OwnershipShare.objects.get(company__public_id=cmp, valid_to__isnull=True)
    OwnershipShare.objects.filter(pk=share.pk).update(percent=60)
    OwnershipShare.objects.create(
        company=employment.company, owner_user=employment.user, percent=40
    )
    assert _add(partner, cmp).status_code == 201


def test_application_of_another_company_is_not_found(owner: Client, cmp: str) -> None:
    app = _add(owner, cmp).json()["app"]
    other = create_company(owner, key="c-2", display_name="Other").json()["company"]["public_id"]
    assert _change(owner, other, app, enabled=False).status_code == 404
    assert _delete(owner, other, app).status_code == 404
    stranger, _ = hire(owner, other, "stranger@example.com", [])
    assert _delete(stranger, cmp, app).status_code in (403, 404)
    assert _apps(owner, cmp) == [app]


def test_database_keeps_only_https(owner: Client, cmp: str) -> None:
    company = Company.objects.get(public_id=cmp)
    with pytest.raises(IntegrityError), transaction.atomic():
        CompanyApp.objects.create(company=company, name="A", url="http://a.example.com")
