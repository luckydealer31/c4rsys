"""Keys by which the programs of a company's own applications read its data (ТЗ § 25.7.5;
customer's decisions of 28.12.2026).

The company itself makes the key, shows it to the developer and takes it back. A key belongs to
one application of one company, so it opens no other company; what it opens is chosen in the card
of the application. PROPOSAL (agent): one key an application, no term of a key, the limit of
requests, no access while the application is switched off or the company is deactivated.
"""

from datetime import datetime, timedelta
from uuid import UUID

from django.db import connection
from django.http import HttpRequest
from django.utils import timezone

from c4rsys.accounts import security
from c4rsys.companies import own_apps
from c4rsys.companies.models import CompanyApp, CompanyAppKey
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.platform.errors import ApiError

# A key is recognized by its beginning, by people and by the scanners of leaked secrets.
PREFIX = "c4r_"
WINDOW = timedelta(hours=1)
KEEP = timedelta(days=1)
REQUESTS_AN_HOUR = 1000
# The last use is written once a minute, not at every request.
USED_STEP = timedelta(minutes=1)


def issue(ctx: CommandContext, company_id: UUID, app_id: UUID) -> tuple[CompanyApp, str]:
    app = own_apps.lock(company_id, app_id)
    if not app.data_access:
        raise errors.business_rule("APP_KEY_NO_DATA")
    token, _ = security.new_token()
    key = PREFIX + token
    CompanyAppKey.objects.filter(app=app).delete()
    made = CompanyAppKey.objects.create(
        app=app,
        key_hash=security.token_hash(key),
        hint=key[-4:],
        created_by_user_id=ctx.actor.user_id,
    )
    ctx.audit(
        "company.app_key_issued",
        object_type="company_app",
        object_id=app.id,
        after={"name": app.name, "hint": made.hint},
    )
    return own_apps.apps_of(company_id).get(pk=app.id), key


def revoke(ctx: CommandContext, company_id: UUID, app_id: UUID) -> CompanyApp:
    app = own_apps.lock(company_id, app_id)
    found = CompanyAppKey.objects.filter(app=app).first()
    if found is None:
        raise errors.not_found()
    found.delete()
    ctx.audit(
        "company.app_key_revoked",
        object_type="company_app",
        object_id=app.id,
        before={"name": app.name, "hint": found.hint},
    )
    return own_apps.apps_of(company_id).get(pk=app.id)


def _count(app_id: UUID, now: datetime) -> tuple[int, datetime]:
    """Adds the request to the hour of the application, as c4rsys.platform.ratelimit does."""
    start = now.replace(minute=0, second=0, microsecond=0)
    with connection.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO company_app_usage (app_id, window_start, count) VALUES (%s, %s, 1)
            ON CONFLICT (app_id, window_start) DO UPDATE SET count = company_app_usage.count + 1
            RETURNING count
            """,
            [app_id, start],
        )
        row = cursor.fetchone()
        value = int(row[0]) if row else 1
        if value == 1:
            cursor.execute("DELETE FROM company_app_usage WHERE window_start < %s", [now - KEEP])
    return value, start + WINDOW


def app_of(request: HttpRequest) -> CompanyApp:
    """The application whose key came in `Authorization: Bearer …`. The key is taken from this
    header only: an address with a key in it would stay in the journals of servers."""
    kind, _, key = request.META.get("HTTP_AUTHORIZATION", "").partition(" ")
    key = key.strip()
    found = None
    if kind.lower() == "bearer" and key.startswith(PREFIX):
        found = (
            CompanyAppKey.objects.select_related("app__company")
            .filter(key_hash=security.token_hash(key))
            .first()
        )
    if found is None:
        raise ApiError("API_KEY_INVALID", status=401)
    app = found.app
    if not app.enabled or app.company.deactivated_at is not None:
        raise ApiError("API_APP_OFF", status=403)
    now = timezone.now()
    count, retry_at = _count(app.id, now)
    if count > REQUESTS_AN_HOUR:
        raise ApiError(
            "API_TOO_MANY_REQUESTS", status=429, params={"retry_at": retry_at.isoformat()}
        )
    if found.last_used_at is None or now - found.last_used_at >= USED_STEP:
        CompanyAppKey.objects.filter(pk=found.pk).update(last_used_at=now)
    return app


def require(app: CompanyApp, data: str) -> None:
    if data not in app.data_access:
        raise ApiError("API_DATA_CLOSED", status=403, params={"data": data})
