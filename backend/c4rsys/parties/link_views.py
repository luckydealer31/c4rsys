"""HTTP API of linking cards to c4rsys profiles (ТЗ § 6.2.5–6.3, § 6.4.2, § 6.6.2; decision Б-4).

The requesting company works from the card: the right to change clients or counterparties. The
recipient answers: a person in the personal area, a company in its own interface (§ 6.3.8).
"""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.accounts import services as accounts
from c4rsys.accounts.middleware import require_user
from c4rsys.companies import access
from c4rsys.companies import services as companies
from c4rsys.companies.views import run_and_respond
from c4rsys.parties import links, lists
from c4rsys.parties.models import ProfileLink
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json

# The rights of each list of cards (parties/lists.py). § 23.8.2 (block 14): sending an invitation
# or a request to link is a right of its own; cancelling, breaking and applying stay with «edit».
VIEW = lists.VIEW
EDIT = lists.EDIT
REQUEST = lists.REQUEST
REVOKE = lists.SPLIT


def _actor(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    user, session = require_user(request)
    context = companies.resolve_company(user, cmp, session.id)
    return context, companies.company_actor(user, context, session.id)


def _has(actor: Actor, *permissions: str) -> bool:
    resolver = access.RightsResolver()
    return any(resolver.has_permission(actor, p) for p in permissions)


def _card_type(value: str) -> str:
    """The list of the card: a client, a counterparty or an investor."""
    return lists.parse(value)


def _own_link(
    company_id: UUID, link_id: UUID, actor: Actor, rights: dict[str, str] = EDIT
) -> ProfileLink:
    link = ProfileLink.objects.filter(company_id=company_id, pk=link_id).first()
    if link is None:
        raise errors.not_found()
    permission = rights[links.list_of(link)]
    if not _has(actor, permission):
        raise errors.permission_denied(permission)
    return link


def _fields(data: dict[str, Any]) -> list[str]:
    value = data.get("fields", [])
    if not isinstance(value, list) or not all(isinstance(f, str) for f in value):
        raise errors.validation_error("fields")
    return value


# --- The requesting company -------------------------------------------------------------------


@require_http_methods(["GET", "POST"])
def card_links(request: HttpRequest, cmp: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    if request.method == "GET":
        card_type = _card_type(request.GET.get("card_type", ""))
        if not _has(actor, *VIEW[card_type]):
            raise errors.permission_denied(VIEW[card_type][0])
        try:
            card_id = UUID(request.GET.get("card_id", ""))
        except ValueError as exc:
            raise errors.validation_error("card_id") from exc
        lists.require_card(context.company.id, card_type, card_id)
        now = timezone.now()
        items = [
            links.payload(link, now)
            for link in links.links_of_card(context.company.id, lists.stored(card_type), card_id)
        ]
        answer: dict[str, Any] = {"links": items}
        # Which contacts of the card can carry a request: shown only to who may send it.
        card = (
            links.card_model(lists.stored(card_type))
            .objects.filter(company_id=context.company.id, pk=card_id)
            .first()
        )
        if card is not None and _has(actor, REQUEST[card_type]):
            answer["contacts"] = links.contact_reach(card)
        return JsonResponse(answer)

    data = parse_json(request)
    card_type = _card_type(get_str(data, "card_type", max_length=20))
    if not _has(actor, REQUEST[card_type]):
        raise errors.permission_denied(REQUEST[card_type])
    try:
        card_id = UUID(get_str(data, "card_id", max_length=40))
    except ValueError as exc:
        raise errors.validation_error("card_id") from exc
    target_text = get_str(data, "target", max_length=254)
    lists.require_card(context.company.id, card_type, card_id)

    def handler(ctx: CommandContext) -> CommandResult:
        card = (
            links.card_model(lists.stored(card_type))
            .objects.filter(company_id=context.company.id, pk=card_id)
            .first()
        )
        if card is None:
            raise errors.not_found()
        target = links.resolve_target(card.kind, target_text)
        link = links.request_link(ctx, context.company, lists.stored(card_type), card_id, target)
        return CommandResult(201, {"link": links.payload(link, timezone.now())})

    payload = {"card_type": card_type, "card_id": str(card_id), "target": target_text}
    return run_and_respond(request, "profile_link.request", actor, payload, handler)


@require_POST
def link_cancel(request: HttpRequest, cmp: str, link_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _own_link(context.company.id, link_id, actor)

    def handler(ctx: CommandContext) -> CommandResult:
        link = links.cancel(ctx, context.company.id, link_id)
        return CommandResult(200, {"link": links.payload(link, timezone.now())})

    return run_and_respond(
        request, "profile_link.cancel", actor, {"link_id": str(link_id)}, handler
    )


@require_POST
def link_break(request: HttpRequest, cmp: str, link_id: UUID) -> JsonResponse:
    """The company breaks a link for any reason, with an explanation (§ 6.6.2, customer's
    decisions of 03.12.2026) — the elevated right of the split (§ 6.5.5, PROPOSAL). The other
    cards of the same person linked with the same profile lose their links with it too: the link
    is one for the person."""
    context, actor = _actor(request, cmp)
    link = _own_link(context.company.id, link_id, actor)
    data = parse_json(request)
    reason = get_str(data, "reason", max_length=500, required=False)
    # The link was made with a wrong profile: only then the access to the history is revoked.
    mistake = data.get("mistake", False)
    if not isinstance(mistake, bool):
        raise errors.validation_error("mistake")
    permission = REVOKE[links.list_of(link)]
    if not _has(actor, permission):
        raise errors.permission_denied(permission)

    def handler(ctx: CommandContext) -> CommandResult:
        others = links.same_profile_links(link)
        found = links.break_link(ctx, context.company.id, link_id, reason=reason, mistake=mistake)
        for other in others:
            links.break_link(ctx, context.company.id, other, reason=reason, mistake=mistake)
        return CommandResult(200, {"link": links.payload(found, timezone.now())})

    payload = {"link_id": str(link_id), "reason": reason, "mistake": mistake}
    return run_and_respond(request, "profile_link.break", actor, payload, handler)


@require_POST
def link_apply(request: HttpRequest, cmp: str, link_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    _own_link(context.company.id, link_id, actor)
    data = parse_json(request)
    field = get_str(data, "field", max_length=40)
    expected_version = get_int(data, "expected_version")
    request_id = data.get("data_request_id")
    try:
        data_request_id = UUID(str(request_id)) if request_id else None
    except ValueError as exc:
        raise errors.validation_error("data_request_id") from exc

    def handler(ctx: CommandContext) -> CommandResult:
        card = links.apply_value(
            ctx, context.company.id, link_id, field, expected_version, data_request_id
        )
        return CommandResult(200, {"card_id": str(card.id), "version": card.version})

    payload = {
        "link_id": str(link_id),
        "field": field,
        "expected_version": expected_version,
        "data_request_id": str(data_request_id) if data_request_id else None,
    }
    return run_and_respond(request, "profile_link.apply", actor, payload, handler)


# --- A company that is asked (§ 6.3.8) ----------------------------------------------------------


def _answerer(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    context, actor = _actor(request, cmp)
    # The same holders as those notified of the request (companies.link_answerers): a right
    # limited to locations or contexts does not answer for the whole company.
    if not context.is_top_authority and not access.RightsResolver().has_permission(
        actor, "company.link.answer", whole_company=True
    ):
        raise errors.permission_denied("company.link.answer")
    return context, actor


@require_GET
def incoming(request: HttpRequest, cmp: str) -> JsonResponse:
    context, _actor_ = _answerer(request, cmp)
    now = timezone.now()
    available = companies.shareable_profile(context.company)
    items = [
        links.incoming_payload(link, now, available)
        for link in links.for_company(context.company.id)
        .select_related("company")
        .order_by("-created_at")[:100]
    ]
    return JsonResponse({"links": items})


@require_POST
def incoming_accept(request: HttpRequest, cmp: str, link_id: UUID) -> JsonResponse:
    context, actor = _answerer(request, cmp)
    fields = _fields(parse_json(request))

    def handler(ctx: CommandContext) -> CommandResult:
        link = links.accept_as_company(ctx, context.company, link_id, fields)
        available = companies.shareable_profile(context.company)
        return CommandResult(200, {"link": links.incoming_payload(link, timezone.now(), available)})

    payload = {"link_id": str(link_id), "fields": fields}
    return run_and_respond(request, "profile_link.accept", actor, payload, handler)


@require_POST
def incoming_decline(request: HttpRequest, cmp: str, link_id: UUID) -> JsonResponse:
    context, actor = _answerer(request, cmp)

    def handler(ctx: CommandContext) -> CommandResult:
        link = links.decline_as_company(ctx, context.company, link_id)
        available = companies.shareable_profile(context.company)
        return CommandResult(200, {"link": links.incoming_payload(link, timezone.now(), available)})

    return run_and_respond(
        request, "profile_link.decline", actor, {"link_id": str(link_id)}, handler
    )


# --- A person (§ 6.3.8, § 7.1.2) --------------------------------------------------------------


@require_POST
def my_break(request: HttpRequest, link_id: UUID) -> JsonResponse:
    """The person breaks the link with a company himself (§ 6.6.2, customer's decision of
    03.12.2026): all his confirmed links with that company — the company is one for him."""
    user, session = require_user(request)
    link = links.links_of_user(user.id).filter(pk=link_id).first()
    if link is None:
        raise errors.not_found()

    def handler(ctx: CommandContext) -> CommandResult:
        others = links.same_profile_links(link)
        found = links.break_as_user(ctx, user.id, link_id)
        for other in others:
            links.break_as_user(ctx, user.id, other)
        available = accounts.shareable_profile(user)
        return CommandResult(
            200, {"link": links.incoming_payload(found, timezone.now(), available)}
        )

    actor = Actor(user_id=user.id, session_id=session.id)
    return run_and_respond(request, "profile_link.break", actor, {"link_id": str(link_id)}, handler)


@require_GET
def my_links(request: HttpRequest) -> JsonResponse:
    """Pending requests and the links of the person (accepted or broken)."""
    user, _session = require_user(request)
    now = timezone.now()
    available = accounts.shareable_profile(user)
    items = [
        links.incoming_payload(link, now, available)
        for link in links.for_user(user).select_related("company").order_by("-created_at")
        if links.effective_state(link, now)
        in (ProfileLink.State.PENDING, ProfileLink.State.ACCEPTED, ProfileLink.State.BROKEN)
    ]
    return JsonResponse({"links": items})


@require_POST
def my_accept(request: HttpRequest, link_id: UUID) -> JsonResponse:
    user, session = require_user(request)
    fields = _fields(parse_json(request))

    def handler(ctx: CommandContext) -> CommandResult:
        link = links.accept_as_user(ctx, user, link_id, fields)
        available = accounts.shareable_profile(user)
        return CommandResult(200, {"link": links.incoming_payload(link, timezone.now(), available)})

    actor = Actor(user_id=user.id, session_id=session.id)
    payload = {"link_id": str(link_id), "fields": fields}
    return run_and_respond(request, "profile_link.accept", actor, payload, handler)


@require_POST
def my_decline(request: HttpRequest, link_id: UUID) -> JsonResponse:
    user, session = require_user(request)

    def handler(ctx: CommandContext) -> CommandResult:
        link = links.decline_as_user(ctx, user, link_id)
        available = accounts.shareable_profile(user)
        return CommandResult(200, {"link": links.incoming_payload(link, timezone.now(), available)})

    actor = Actor(user_id=user.id, session_id=session.id)
    return run_and_respond(
        request, "profile_link.decline", actor, {"link_id": str(link_id)}, handler
    )
