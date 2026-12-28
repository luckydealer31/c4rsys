"""Applications of a company's own (ТЗ § 25.7.4; customer's decisions of 28.12.2026).

The company adds an application by a name, a description and the address of its page. Only this
company sees it; while it is switched on, its page is an item of the menu of every employee and is
shown inside c4rsys. The program itself works on the side of the company: c4rsys does not run it
and passes nothing to its page. The data the company lets it read (§ 25.7.5) its server asks for
by a key (companies.app_keys, c4rsys.appdata).
"""

from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db.models import QuerySet
from django.utils import timezone

from c4rsys.companies.models import Company, CompanyApp, CompanyAppKey
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext

# The limits are a PROPOSAL: the name fits a card of the catalog, the items fit the menu.
NAME_MAX = 40
DESCRIPTION_MAX = 200
URL_MAX = 500
APPS_MAX = 20

# What the company writes about its application; «switched on» is changed apart from it.
WRITTEN = ("name", "description", "url")


def check_url(url: str, own_host: str) -> str:
    """The page is shown inside a page that is served over HTTPS, so a browser shows only an
    HTTPS address there. An address with a password in it would be seen by every employee; a page
    of c4rsys itself is not an application."""
    if not url.lower().startswith("https://"):
        raise errors.validation_error("url", code="APP_URL_NOT_HTTPS")
    try:
        parts = urlsplit(url)
        if (parts.hostname or "").rstrip(".") == own_host.lower().rstrip("."):
            raise errors.validation_error("url", code="APP_URL_OWN_SITE")
        URLValidator(schemes=["https"])(url)
    except (ValidationError, ValueError) as exc:
        raise errors.validation_error("url", code="APP_URL_INVALID") from exc
    if parts.username is not None or parts.password is not None:
        raise errors.validation_error("url", code="APP_URL_INVALID")
    return url


def check_data(value: Any) -> list[str]:
    """Which data the application may read, as chosen by the company; nothing is obligatory. The
    documents belong to the clients: without the clients they would be of nobody."""
    known = CompanyApp.Data.values
    if not isinstance(value, list) or any(x not in known for x in value):
        raise errors.validation_error("data_access")
    if CompanyApp.Data.CLIENT_DOCUMENTS in value and CompanyApp.Data.CLIENTS not in value:
        raise errors.validation_error("data_access", code="APP_DATA_NEEDS_CLIENTS")
    return [x for x in known if x in value]


def apps_of(company_id: UUID) -> QuerySet[CompanyApp]:
    return (
        CompanyApp.objects.select_related("key")
        .filter(company_id=company_id)
        .order_by("name", "id")
    )


def key_of(app: CompanyApp) -> CompanyAppKey | None:
    return getattr(app, "key", None)


def payload(app: CompanyApp, *, manages: bool = True) -> dict[str, Any]:
    """What is read by the application and its key are told only to those who manage it."""
    key = key_of(app) if manages else None
    return {
        "id": str(app.id),
        "name": app.name,
        "description": app.description,
        "url": app.url,
        "enabled": app.enabled,
        "created_at": app.created_at.isoformat(),
        "updated_at": app.updated_at.isoformat(),
        "version": app.version,
        "data_access": list(app.data_access) if manages else None,
        "key": {
            "hint": key.hint,
            "created_at": key.created_at.isoformat(),
            "last_used_at": key.last_used_at.isoformat() if key.last_used_at else None,
        }
        if key
        else None,
    }


def snapshot(app: CompanyApp) -> dict[str, Any]:
    return {
        "name": app.name,
        "description": app.description,
        "url": app.url,
        "enabled": app.enabled,
        "data_access": list(app.data_access),
    }


def _name_is_free(company_id: UUID, name: str, app_id: UUID | None = None) -> None:
    same = CompanyApp.objects.filter(company_id=company_id, name__iexact=name)
    if any(found != app_id for found in same.values_list("pk", flat=True)):
        raise errors.validation_error("name", code="APP_NAME_TAKEN")


def add(
    ctx: CommandContext,
    company_id: UUID,
    *,
    name: str,
    description: str,
    url: str,
    data_access: list[str],
) -> CompanyApp:
    """A new application works at once (PROPOSAL): it was added to be used."""
    # The company is locked: two additions at the same moment see one another.
    Company.objects.select_for_update().get(pk=company_id)
    if CompanyApp.objects.filter(company_id=company_id).count() >= APPS_MAX:
        raise errors.business_rule("APPS_TOO_MANY", max=APPS_MAX)
    _name_is_free(company_id, name)
    app = CompanyApp.objects.create(
        company_id=company_id,
        name=name,
        description=description,
        url=url,
        data_access=data_access,
    )
    ctx.audit("company.app_added", object_type="company_app", object_id=app.id, after=snapshot(app))
    return app


def lock(company_id: UUID, app_id: UUID) -> CompanyApp:
    Company.objects.select_for_update().get(pk=company_id)
    app = CompanyApp.objects.select_for_update().filter(company_id=company_id, pk=app_id).first()
    if app is None:
        raise errors.not_found()
    return app


def change(
    ctx: CommandContext,
    company_id: UUID,
    app_id: UUID,
    changes: dict[str, Any],
    expected_version: int,
) -> CompanyApp:
    app = lock(company_id, app_id)
    if app.version != expected_version:
        raise errors.version_conflict()
    before = snapshot(app)
    changed = {key: value for key, value in changes.items() if before[key] != value}
    if not changed:
        raise errors.business_rule("NOTHING_CHANGED")
    if "name" in changed:
        _name_is_free(company_id, changed["name"], app.id)
    for key, value in changed.items():
        setattr(app, key, value)
    if any(key in changed for key in WRITTEN):
        # Switching on and off is not an update of the application.
        app.updated_at = timezone.now()
    app.version += 1
    app.save(update_fields=[*changed, "updated_at", "version"])
    ctx.audit(
        "company.app_changed",
        object_type="company_app",
        object_id=app.id,
        before={key: before[key] for key in changed},
        after=changed,
    )
    return app


def delete(ctx: CommandContext, company_id: UUID, app_id: UUID) -> None:
    """Nothing in c4rsys refers to an application of one's own, so it goes for good and its key
    with it; the history of actions keeps what it was (PROPOSAL)."""
    app = lock(company_id, app_id)
    before = snapshot(app)
    app.delete()
    ctx.audit("company.app_deleted", object_type="company_app", object_id=app_id, before=before)
