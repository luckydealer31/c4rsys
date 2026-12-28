"""What the company lets its application read (ТЗ § 25.7.5; customer's decisions of 28.12.2026):
the kinds of data and, under «More», every field of them. Kept as `{kind: [codes]}`; a field or a
module c4rsys gets later is not in it, so it stays closed until it is marked."""

from typing import Any

from c4rsys.appdata.catalog import BY_DATA, SECTIONS, Section
from c4rsys.companies.models import CompanyApp
from c4rsys.platform import errors
from c4rsys.platform.errors import ApiError

Choice = dict[str, list[str]]


def check(value: Any) -> Choice:
    """The choice as it came from the interface, in the order of the catalog. Nothing is
    obligatory; a kind without a field is not chosen. The documents belong to the clients: without
    the clients they would be of nobody."""
    if not isinstance(value, dict) or any(kind not in BY_DATA for kind in value):
        raise errors.validation_error("data_access")
    chosen: Choice = {}
    for section in SECTIONS:
        asked = value.get(section.data, [])
        if not isinstance(asked, list) or any(x not in section.names for x in asked):
            raise errors.validation_error("data_access")
        # A value of the lines of a list is nothing without the list.
        wanted = {*asked, *(section.nested[x] for x in asked if x in section.nested)}
        codes = [x for x in section.names if x in wanted and x not in section.always]
        if codes:
            chosen[section.data] = codes
    if CompanyApp.Data.CLIENT_DOCUMENTS in chosen and CompanyApp.Data.CLIENTS not in chosen:
        raise errors.validation_error("data_access", code="APP_DATA_NEEDS_CLIENTS")
    return chosen


def closed(section: Section, code: str | None = None) -> ApiError:
    params = {"data": section.data} if code is None else {"data": section.data, "code": code}
    return ApiError("API_DATA_CLOSED", status=403, params=params)


def opened(app: CompanyApp, section: Section) -> tuple[str, ...]:
    """The codes of the section the application may read, with those that always come."""
    codes = app.data_access.get(section.data)
    if not codes:
        raise closed(section)
    return tuple(x for x in section.names if x in codes or x in section.always)


def opened_all(app: CompanyApp) -> dict[str, list[str]]:
    """For the check of a key: the address of a section → its codes."""
    return {
        section.name: list(opened(app, section))
        for section in SECTIONS
        if app.data_access.get(section.data)
    }
