from typing import Any

from django.test import Client

from c4rsys.companies.models import CompanyApp
from tests.accounts.helpers import post
from tests.companies.helpers import key

ALL = list(CompanyApp.Data.values)


def add_app(owner: Client, cmp: str, data: list[str], name: str = "Calls") -> dict[str, Any]:
    made = post(
        owner,
        f"/api/c/{cmp}/own-apps",
        {"name": name, "url": "https://calls.example.com/", "data_access": data},
        key(),
    )
    assert made.status_code == 201, made.content
    app: dict[str, Any] = made.json()["app"]
    return app


def change_app(owner: Client, cmp: str, app: dict[str, Any], **data: Any) -> Any:
    found = owner.get(f"/api/c/{cmp}").json()["company"]["own_apps"]
    version = next(x["version"] for x in found if x["id"] == app["id"])
    return owner.patch(
        f"/api/c/{cmp}/own-apps/{app['id']}",
        data={"expected_version": version, **data},
        content_type="application/json",
        headers=key(),
    )


def make_key(owner: Client, cmp: str, app: dict[str, Any]) -> str:
    made = post(owner, f"/api/c/{cmp}/own-apps/{app['id']}/key", {}, key())
    assert made.status_code == 201, made.content
    shown: str = made.json()["key"]
    return shown


def read(shown: str | None, path: str, **params: Any) -> Any:
    """A request of the developer's server: no session, only the key."""
    headers = {"Authorization": f"Bearer {shown}"} if shown else {}
    return Client().get(f"/api/v1/{path}", params, headers=headers)


def items(shown: str, path: str, **params: Any) -> list[dict[str, Any]]:
    answer = read(shown, path, **params)
    assert answer.status_code == 200, answer.content
    found: list[dict[str, Any]] = answer.json()["items"]
    return found


def code(answer: Any) -> str:
    found: str = answer.json()["error"]["code"]
    return found
