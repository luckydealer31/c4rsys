"""Reading the data of a company by the key of its application (ТЗ § 25.7.5): `GET` only, for the
server of the developer. Browsers of other sites are not answered (no CORS), so a key put into a
page by mistake does not work from there."""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.utils.dateparse import parse_datetime
from django.views.decorators.http import require_GET

from c4rsys.appdata import access
from c4rsys.appdata.catalog import BY_NAME, Section
from c4rsys.appdata.catalog import reference as sections
from c4rsys.appdata.readers import READERS
from c4rsys.companies import app_keys
from c4rsys.companies.models import CompanyApp
from c4rsys.platform import audit, errors
from c4rsys.platform.middleware import get_request_id

PAGE_DEFAULT = 50
PAGE_MAX = 100
# Who read, in the journal: no employee did.
PROCESS = "own_app"


def _answer(body: dict[str, Any]) -> JsonResponse:
    response = JsonResponse(body)
    response["Cache-Control"] = "no-store"
    return response


@require_GET
def reference(request: HttpRequest) -> JsonResponse:
    """The codes, open to everybody (customer's decision of 28.12.2026): no company is in it."""
    return JsonResponse(
        {
            "sections": sections(),
            "page": {"default": PAGE_DEFAULT, "max": PAGE_MAX},
            "requests_an_hour": app_keys.REQUESTS_AN_HOUR,
        }
    )


@require_GET
def me(request: HttpRequest) -> JsonResponse:
    """What the key opens: for a developer to check it."""
    app = app_keys.app_of(request)
    return _answer(
        {
            "app": {"id": str(app.id), "name": app.name},
            "company": {"id": app.company.public_id, "name": app.company.display_name},
            # The address of a section → the codes the company has opened.
            "sections": access.opened_all(app),
        }
    )


def _open(request: HttpRequest, name: str) -> tuple[CompanyApp, Section]:
    app = app_keys.app_of(request)
    section = BY_NAME.get(name)
    if section is None:
        raise errors.not_found()
    access.opened(app, section)
    return app, section


def _known(request: HttpRequest, *names: str) -> None:
    """A misspelt parameter is told of: ignored, it would answer with other data than asked."""
    unknown = sorted(set(request.GET) - set(names))
    if unknown:
        raise errors.validation_error(unknown[0], code="VALUE_UNKNOWN")


def _need(app: CompanyApp, section: Section, code: str) -> None:
    if code not in access.opened(app, section):
        raise access.closed(section, code)


def _codes(request: HttpRequest, app: CompanyApp, section: Section) -> tuple[str, ...]:
    """`?fields=client.full_name,client.phone` — only these codes; the id is always there. Without
    the parameter — everything the company has opened; a code it has not opened is refused."""
    asked = [x.strip() for x in request.GET.get("fields", "").split(",") if x.strip()]
    if not asked:
        return access.opened(app, section)
    for code in asked:
        if code not in section.names:
            raise errors.validation_error("fields", code="VALUE_UNKNOWN")
        _need(app, section, code)
    wanted = {*asked, *section.always, *(section.nested[x] for x in asked if x in section.nested)}
    return tuple(x for x in section.names if x in wanted)


def _shaped(record: dict[str, Any], section: Section, codes: tuple[str, ...]) -> dict[str, Any]:
    """Only the codes of the answer. A value of the lines of a list is not a field of its own: it
    leaves the lines when it is not among the codes."""
    for code, within in section.nested.items():
        if code not in codes:
            for line in record[within]:
                line.pop(code.removeprefix(f"{within}."), None)
    return {code: record[code] for code in codes if code not in section.nested}


def _records(
    request: HttpRequest,
    app: CompanyApp,
    section: Section,
    codes: tuple[str, ...],
    found: list[Any],
) -> list[dict[str, Any]]:
    if section.data == CompanyApp.Data.CLIENT_DOCUMENTS and found:
        # Every reading of the documents is journaled before they are given (customer's decision
        # of 28.12.2026).
        audit.record(
            "company.app_read_documents",
            object_type="company_app",
            object_id=app.id,
            company_id=app.company_id,
            system_process=PROCESS,
            request_id=get_request_id(request),
            after={
                "name": app.name,
                "clients": [str(x.id) for x in found],
                "codes": [x for x in codes if x not in section.always],
            },
        )
    records = READERS[section.name][1](app.company_id, found, codes)
    return [_shaped(record, section, codes) for record in records]


@require_GET
def record_list(request: HttpRequest, name: str) -> JsonResponse:
    """A page of records in the order they were made. `after` — the id the last page ended with;
    `updated_since` — only the cards changed since that moment; `state` — of this state."""
    app, section = _open(request, name)
    _known(request, "fields", "limit", "after", "state", "updated_since")
    codes = _codes(request, app, section)
    query = READERS[name][0](app.company_id).order_by("id")
    if after := request.GET.get("after"):
        try:
            query = query.filter(id__gt=UUID(after))
        except ValueError as exc:
            raise errors.validation_error("after") from exc
    if state := request.GET.get("state"):
        if state not in section.states:
            raise errors.validation_error("state", code="VALUE_UNKNOWN")
        # Asked by a closed field, the records would tell what it holds.
        _need(app, section, section.state_code)
        query = query.filter(state=state)
    if since := request.GET.get("updated_since"):
        try:
            moment = parse_datetime(since)
        except ValueError:
            moment = None
        # A moment without its zone would be another moment for every reader.
        if moment is None or moment.tzinfo is None:
            raise errors.validation_error("updated_since")
        _need(app, section, section.changed_code)
        query = query.filter(updated_at__gte=moment)
    try:
        limit = int(request.GET.get("limit") or PAGE_DEFAULT)
    except ValueError as exc:
        raise errors.validation_error("limit", code="INTEGER_REQUIRED") from exc
    if not 1 <= limit <= PAGE_MAX:
        raise errors.validation_error("limit")
    found = list(query[: limit + 1])
    page = found[:limit]
    return _answer(
        {
            "items": _records(request, app, section, codes, page),
            # Empty — there is nothing further.
            "next": str(page[-1].id) if len(found) > limit else None,
        }
    )


@require_GET
def record_detail(request: HttpRequest, name: str, record_id: UUID) -> JsonResponse:
    app, section = _open(request, name)
    _known(request, "fields")
    codes = _codes(request, app, section)
    found = READERS[name][0](app.company_id).filter(pk=record_id).first()
    if found is None:
        raise errors.not_found()
    return _answer({"item": _records(request, app, section, codes, [found])[0]})
