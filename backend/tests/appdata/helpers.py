from typing import Any

from django.test import Client

from c4rsys.appdata.catalog import ALWAYS, BY_DATA, CHOICE, LIST, SECTIONS, Section
from tests.accounts.helpers import post
from tests.companies.helpers import key

ALL = [section.data for section in SECTIONS]


def every(*kinds: str) -> dict[str, list[str]]:
    """These kinds of data with every field of them."""
    return {
        kind: [x.code for x in BY_DATA[kind].codes if x.group != ALWAYS]
        for kind in ALL
        if kind in kinds
    }


def add_app(
    owner: Client, cmp: str, data: list[str] | dict[str, list[str]], name: str = "Calls"
) -> dict[str, Any]:
    """`data` — kinds of data with all their fields, or the fields themselves."""
    chosen = every(*data) if isinstance(data, list) else data
    made = post(
        owner,
        f"/api/c/{cmp}/own-apps",
        {"name": name, "url": "https://calls.example.com/", "data_access": chosen},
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


def check_codes(shown: str, section: Section) -> None:
    """The answers of the section have exactly the codes of the reference, in its order."""
    found = items(shown, section.name)
    assert found, section.name
    names = tuple(x for x in section.names if x not in section.nested)
    for record in found:
        assert tuple(record) == names, section.name
        for item in section.codes:
            if item.within:
                for line in record[item.within]:
                    assert item.code.removeprefix(f"{item.within}.") in line, item.code
                continue
            value = record[item.code]
            if item.type == CHOICE and value is not None:
                assert value in item.values, item.code
            if item.type == LIST and value is not None:
                assert isinstance(value, list), item.code
    one = read(shown, f"{section.name}/{found[0][section.id_code]}")
    assert one.status_code == 200 and one.json()["item"] == found[0]
