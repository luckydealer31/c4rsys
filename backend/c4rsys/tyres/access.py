"""Who may do what in the tyre fitting: the rights are checked in the location and in its context
(ТЗ § 23.6.4 as in the service, § 25.8.1)."""

from uuid import UUID

from django.http import HttpRequest

from c4rsys.accounts.middleware import require_user
from c4rsys.companies import access, locations
from c4rsys.companies import services as companies
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor
from c4rsys.tyres.catalog import CONTEXT

# As in the service: the fitter works without the prices; whoever changes them sees them.
PRICE_RIGHTS = ("tyres.price.view", "tyres.price")
CATALOG_PRICE_RIGHTS = (*PRICE_RIGHTS, "tyres.catalog")


def actor_of(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    user, session = require_user(request)
    context = companies.resolve_company(user, cmp, session.id)
    return context, companies.company_actor(user, context, session.id)


def can(actor: Actor, permission: str, location_id: UUID | None = None) -> bool:
    context_id = (
        locations.enabled_context_id(actor.company_id, location_id, CONTEXT)
        if location_id is not None and actor.company_id is not None
        else None
    )
    return access.RightsResolver().has_permission(
        actor, permission, location_id=location_id, context_id=context_id
    )


def require(actor: Actor, permission: str, location_id: UUID | None = None) -> None:
    if not can(actor, permission, location_id):
        raise errors.permission_denied(permission)


def require_any(actor: Actor, *permissions: str, location_id: UUID | None = None) -> None:
    if not any(can(actor, p, location_id) for p in permissions):
        raise errors.permission_denied(permissions[0])


def sees_prices(actor: Actor, location_id: UUID | None) -> bool:
    return any(can(actor, right, location_id) for right in PRICE_RIGHTS)
