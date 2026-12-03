"""Linking a card of a client or a counterparty to a c4rsys profile (ТЗ § 6.2.4–6.2.6, § 6.3,
§ 6.4.1–6.4.2, § 6.6.2–6.6.6, § 6.1.13, § 20.3.4; decisions Б-4, Б-5).

* The company sends the request from an existing card by a USR ID, a confirmed email or phone of
  a person, or by the CMP ID of a company. The answer does not tell whether such a profile exists
  (§ 6.2.5, § 6.3.1). An email without a profile gets a link to register; after registering with
  it the person sees the request of this card without a new search (§ 6.2.6).
* One open request or link per card. Without automatic reminders: a new request may be sent by
  hand after a decline, an expiry or a cancel (Б-5). A request is valid 30 days (Б-5).
* The person answers in the personal area; a company — its top-authority director or an employee
  with the right (§ 6.3.8). Accepting gives the chosen data; they are kept as a snapshot and do
  not change the working fields of the card by themselves (§ 6.4.1–6.4.2).
* Breaking the link is done by the company; the history given before stays with the client
  (§ 6.6.2–6.6.3). A new request after it links the same card (§ 6.6.6).
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from c4rsys.accounts import mail
from c4rsys.accounts import services as accounts
from c4rsys.accounts.models import UserAccount
from c4rsys.companies import services as companies
from c4rsys.companies.models import Company
from c4rsys.parties import counterparties, extended, lists, services
from c4rsys.parties.models import ClientCard, Counterparty, ProfileDataRequest, ProfileLink
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.platform.ids import normalize_public_id

TTL = timedelta(days=30)
CARD_TYPES = ("client", "counterparty")
Profile = ProfileLink.Profile
State = ProfileLink.State
OPEN = (State.PENDING, State.ACCEPTED)

# The data a recipient may give (§ 6.2.5); each is chosen separately when accepting (PROPOSAL).
PERSON_FIELDS = (
    "first_name",
    "last_name",
    "middle_name",
    "birth_date",
    "email",
    "phone",
    "document",
    # The driving licence apart from the identity document (customer's decision of 25.11.2026).
    "driver_license",
    # The documents of the kind «other» of the profile (customer's remark of 26.11.2026).
    "other_documents",
)
COMPANY_FIELDS = (
    "display_name",
    "legal_name",
    "country",
    "legal_form",
    "identifiers",
    "legal_address",
    "actual_address",
    "phone",
    "email",
)

Card = ClientCard | Counterparty


def effective_state(link: ProfileLink, now: datetime) -> str:
    if link.state == State.PENDING and link.expires_at <= now:
        return State.EXPIRED
    return link.state


# --- Target (§ 6.2.5, § 6.3.1) ----------------------------------------------------------------


@dataclass(frozen=True)
class Target:
    profile: str
    label: str
    user: UserAccount | None = None
    company: Company | None = None
    email: str = ""
    phone: str = ""


def resolve_target(card_kind: str, value: str) -> Target:
    """A person card is linked to a person by USR ID, email or phone; a company card to a company
    by its CMP ID: a company profile has no confirmed contacts to address it (PROPOSAL)."""
    text = value.strip()
    if not text:
        raise errors.validation_error("target", code="FIELD_REQUIRED")
    public_id = normalize_public_id(text)
    if card_kind == ClientCard.Kind.COMPANY:
        company = (
            companies.find_company(public_id)
            if public_id is not None and public_id.startswith("CMP-")
            else None
        )
        if public_id is None or not public_id.startswith("CMP-"):
            raise errors.business_rule("LINK_COMPANY_BY_ID", field="target")
        if company is None:
            raise errors.business_rule("LINK_TARGET_NOT_FOUND", field="target")
        return Target(Profile.COMPANY, public_id, company=company)
    if public_id is not None:
        user = accounts.find_active_user(public_id) if public_id.startswith("USR-") else None
        if user is None:
            raise errors.business_rule("LINK_TARGET_NOT_FOUND", field="target")
        return Target(Profile.PERSON, public_id, user=user)
    if "@" in text:
        email = services.normalize_contact("email", text, "target").normalized
        return Target(Profile.PERSON, email, user=accounts.find_user_by_email(email), email=email)
    phone = services.normalize_contact("phone", text, "target").normalized
    user = accounts.find_user_by_phone(phone)
    # A request goes into the system only by a contact confirmed in a profile; without one it is
    # a letter to an email (customer's decision of 25.11.2026; SMS later).
    if user is None:
        raise errors.business_rule("LINK_CONTACT_NOT_CONFIRMED", field="target")
    return Target(Profile.PERSON, phone, user=user, phone=phone)


def contact_reach(card: Card) -> list[dict[str, str]]:
    """How each contact of a person card can carry a link request (customer's decision of
    25.11.2026): `profile` — it is confirmed in a profile, the request comes into the system;
    `email` — an email not confirmed in any profile, the request is a letter; `none` — a phone
    or a messenger not confirmed in a profile, nothing can be sent by it yet."""
    if card.kind == ClientCard.Kind.COMPANY:
        return []
    found = []
    for c in _contacts(card):
        if c.kind == "email":
            reach = "profile" if accounts.find_user_by_email(c.normalized) else "email"
        elif services.is_phone_value(c):
            reach = "profile" if accounts.find_user_by_phone(c.normalized) else "none"
        else:
            reach = "none"
        found.append({**c.as_dict(), "reach": reach})
    return found


# --- Cards ------------------------------------------------------------------------------------


def card_model(card_type: str) -> type[ClientCard] | type[Counterparty]:
    if card_type not in CARD_TYPES:
        raise errors.validation_error("card_type")
    return ClientCard if card_type == "client" else Counterparty


def _lock_card(company_id: UUID, card_type: str, card_id: UUID) -> Card:
    card = (
        card_model(card_type).objects.select_for_update().filter(company_id=company_id, pk=card_id)
    ).first()
    if card is None:
        raise errors.not_found()
    return card


def current_card_id(link: ProfileLink) -> UUID:
    """The card a link works with now: the main card when its card was merged (§ 6.5.2)."""
    card_id = card_id_of(link)
    if link.client_id is not None:
        return services.main_card_id(link.company_id, card_id)
    return counterparties.main_card_id(link.company_id, card_id)


def _lock_link_card(link: ProfileLink) -> Card:
    return _lock_card(link.company_id, card_type_of(link), current_card_id(link))


def card_type_of(link: ProfileLink) -> str:
    return "client" if link.client_id is not None else "counterparty"


def list_of(link: ProfileLink) -> str:
    """The list of the card as the interface names it: a client, a counterparty or an investor."""
    return lists.of_link(link)


def card_id_of(link: ProfileLink) -> UUID:
    found = link.client_id or link.counterparty_id
    if found is None:  # excluded by the constraint profile_link_one_card
        raise RuntimeError(f"Profile link {link.id} has no card")
    return found


def _card_filter(card_type: str, card_id: UUID) -> Q:
    return Q(client_id=card_id) if card_type == "client" else Q(counterparty_id=card_id)


def _one_per_profile(exc: IntegrityError) -> bool:
    """The constraint of one card of the list per profile in a company (migration 0009)."""
    text = str(exc)
    return any(
        f"{table}_one_per_{profile}" in text
        for table in ("client_card", "counterparty")
        for profile in ("user", "company")
    )


def _taken(
    company_id: UUID, card_type: str, card_id: UUID, user_id: UUID | None, company: UUID | None
) -> bool:
    """Another card of the same list of the company is already linked to the profile."""
    others: QuerySet[Any]
    if card_type == "client":
        others = ClientCard.objects.filter(company_id=company_id).exclude(pk=card_id)
    else:
        # The counterparties and the investors are lists apart (decision of 26.11.2026).
        others = (
            Counterparty.objects.filter(company_id=company_id)
            .exclude(pk=card_id)
            .filter(role__in=Counterparty.objects.filter(pk=card_id).values_list("role", flat=True))
        )
    if user_id is not None:
        return others.filter(linked_user_id=user_id).exists()
    return company is not None and others.filter(linked_company_id=company).exists()


def links_of_card(company_id: UUID, card_type: str, card_id: UUID) -> QuerySet[ProfileLink]:
    """The links of the card and of the cards merged into it (§ 6.5.2)."""
    family = (
        services.family_ids(company_id, card_id)
        if card_type == "client"
        else counterparties.family_ids(company_id, card_id)
    )
    field = "client_id__in" if card_type == "client" else "counterparty_id__in"
    return ProfileLink.objects.filter(**{field: family}, company_id=company_id).order_by(
        "-created_at"
    )


# --- Request by the company -------------------------------------------------------------------


def request_link(
    ctx: CommandContext, company: Company, card_type: str, card_id: UUID, target: Target
) -> ProfileLink:
    now = timezone.now()
    card = _lock_card(company.id, card_type, card_id)
    if card.state != ClientCard.State.ACTIVE:
        raise errors.business_rule("CARD_ARCHIVED")
    if card.linked_user_id is not None or card.linked_company_id is not None:
        raise errors.business_rule("LINK_ALREADY_EXISTS")
    expected = Profile.COMPANY if card.kind == ClientCard.Kind.COMPANY else Profile.PERSON
    if target.profile != expected:
        raise errors.business_rule("LINK_PROFILE_KIND", field="target")
    if target.company is not None and target.company.id == company.id:
        raise errors.business_rule("LINK_SELF", field="target")
    pending = (
        ProfileLink.objects.select_for_update()
        .filter(_card_filter(card_type, card_id), company=company, state=State.PENDING)
        .first()
    )
    if pending is not None:
        if effective_state(pending, now) != State.EXPIRED:
            raise errors.business_rule("LINK_REQUEST_PENDING")
        pending.state = State.EXPIRED
        pending.save(update_fields=["state"])
    if _taken(
        company.id,
        card_type,
        card_id,
        target.user.id if target.user else None,
        target.company.id if target.company else None,
    ):
        raise errors.business_rule("LINK_PROFILE_TAKEN", field="target")
    link = ProfileLink.objects.create(
        company=company,
        client_id=card_id if card_type == "client" else None,
        counterparty_id=card_id if card_type == "counterparty" else None,
        profile=target.profile,
        target_label=target.label,
        target_user_id=target.user.id
        if target.user and not target.email and not target.phone
        else None,
        target_company_id=target.company.id if target.company else None,
        target_email=target.email,
        target_phone=target.phone,
        created_by_user_id=ctx.actor.user_id,
        created_at=now,
        expires_at=now + TTL,
    )
    ctx.audit(
        "profile_link.requested",
        object_type="profile_link",
        object_id=link.id,
        after={
            "card_type": card_type,
            "card_id": str(card_id),
            "profile": link.profile,
            "target": link.target_label,
            "expires_at": link.expires_at,
        },
    )
    if target.email:
        email, name = target.email, company.display_name
        transaction.on_commit(lambda: mail.send_link_request(email, name))
    return link


def cancel(ctx: CommandContext, company_id: UUID, link_id: UUID) -> ProfileLink:
    """The company withdraws a request that is still pending."""
    link = ProfileLink.objects.select_for_update().filter(company_id=company_id, pk=link_id).first()
    if link is None:
        raise errors.not_found()
    if effective_state(link, timezone.now()) != State.PENDING:
        raise errors.business_rule("LINK_NOT_PENDING")
    link.state = State.CANCELLED
    link.decided_at = timezone.now()
    link.save(update_fields=["state", "decided_at"])
    ctx.audit("profile_link.cancelled", object_type="profile_link", object_id=link.id)
    return link


# What else ends with a link: (the context, the list the card is stored in, the card).
_on_break: list[Callable[[CommandContext, str, UUID], None]] = []


def register_on_break(hook: Callable[[CommandContext, str, UUID], None]) -> None:
    _on_break.append(hook)


def _broken(ctx: CommandContext, link: ProfileLink) -> None:
    for hook in _on_break:
        hook(ctx, card_type_of(link), card_id_of(link))


def break_link(
    ctx: CommandContext, company_id: UUID, link_id: UUID, *, reason: str, mistake: bool = False
) -> ProfileLink:
    """The company breaks a link for any reason, written as an explanation (§ 6.6.2, customer's
    decision of 03.12.2026, the evening; before it — only to correct a mistake). Only when the
    link was a mistake — made with a wrong profile — the access to the history shown to that
    profile is revoked, with the explanation; the record stays with the company and what was
    downloaded is not returned (§ 6.5.5). Otherwise the history shown stays with the person, as
    after his own break (§ 6.6.3; customer's decision of 03.12.2026). The initiator and the time
    are recorded (§ 6.6.6); data and history of the card stay (§ 6.6.1)."""
    reason = reason.strip()
    if not reason:
        raise errors.validation_error("reason", code="FIELD_REQUIRED")
    return _break(
        ctx,
        ProfileLink.objects.filter(company_id=company_id),
        link_id,
        ProfileLink.Initiator.COMPANY,
        revoke=mistake,
        reason=reason,
    )


def break_as_user(ctx: CommandContext, user_id: UUID, link_id: UUID) -> ProfileLink:
    """The person breaks the link with a company himself, in his cabinet (§ 6.6.2, customer's
    decision of 03.12.2026). The history shown before stays with him (§ 6.6.3), the data and the
    snapshots — with the company (§ 6.6.1); nothing new is shared."""
    return _break(
        ctx,
        ProfileLink.objects.filter(profile=Profile.PERSON, target_user_id=user_id),
        link_id,
        ProfileLink.Initiator.CLIENT,
        revoke=False,
        reason="",
    )


def same_profile_links(link: ProfileLink) -> list[UUID]:
    """The confirmed links of the same company with the same profile: the other cards of the
    person or company the link is of."""
    found = ProfileLink.objects.filter(
        company_id=link.company_id, state=State.ACCEPTED, profile=link.profile
    ).exclude(pk=link.pk)
    if link.target_user_id is not None:
        found = found.filter(target_user_id=link.target_user_id)
    elif link.target_company_id is not None:
        found = found.filter(target_company_id=link.target_company_id)
    else:
        return []
    return list(found.order_by("id").values_list("id", flat=True))


def _break(
    ctx: CommandContext,
    query: QuerySet[ProfileLink],
    link_id: UUID,
    initiator: str,
    *,
    revoke: bool,
    reason: str,
) -> ProfileLink:
    peek = query.filter(pk=link_id).first()
    if peek is None:
        raise errors.not_found()
    # The card is locked before its link, as in request_link and the answer.
    card = _lock_link_card(peek)
    link = query.select_for_update().get(pk=link_id)
    if link.state != State.ACCEPTED:
        raise errors.business_rule("LINK_NOT_ACCEPTED")
    now = timezone.now()
    if revoke:
        link.access_revoked_at = now
        link.access_revoked_by_user_id = ctx.actor.user_id
        link.access_revoke_reason = reason
        link.save(
            update_fields=["access_revoked_at", "access_revoked_by_user_id", "access_revoke_reason"]
        )
        ctx.audit(
            "profile_link.access_revoked",
            object_type="profile_link",
            object_id=link.id,
            reason=link.access_revoke_reason,
            company_id=link.company_id,
        )
    card.linked_user_id = None
    card.linked_company_id = None
    card.version += 1
    card.save(update_fields=["linked_user_id", "linked_company_id", "version", "updated_at"])
    link.state = State.BROKEN
    link.broken_at = now
    link.broken_by_user_id = ctx.actor.user_id
    link.broken_initiator = initiator
    link.broken_reason = reason
    link.save(
        update_fields=[
            "state",
            "broken_at",
            "broken_by_user_id",
            "broken_initiator",
            "broken_reason",
        ]
    )
    ctx.audit(
        "profile_link.broken",
        object_type="profile_link",
        object_id=link.id,
        after={"initiator": initiator},
        reason=reason,
        company_id=link.company_id,
    )
    _broken(ctx, link)
    return link


def find(link_id: UUID) -> ProfileLink | None:
    """A link for the system verification (§ 24.1.7), whatever the company."""
    return ProfileLink.objects.select_related("company").filter(pk=link_id).first()


def break_by_platform(ctx: CommandContext, link_id: UUID, reason: str) -> ProfileLink:
    """The system verification ends a disputed link after its check (§ 24.1.7): the same effect
    as § 6.6.2, with the initiator «platform»; the company sees it in its journal. Data and history
    of the card stay (§ 6.6.1); the access already given is not revoked here (§ 6.5.5 is the
    company's correction)."""
    peek = find(link_id)
    if peek is None:
        raise errors.not_found()
    card = _lock_link_card(peek)
    link = ProfileLink.objects.select_for_update().get(pk=link_id)
    if link.state not in (State.ACCEPTED, State.PENDING):
        raise errors.business_rule("LINK_NOT_OPEN")
    now = timezone.now()
    before = link.state
    if link.state == State.ACCEPTED:
        card.linked_user_id = None
        card.linked_company_id = None
        card.version += 1
        card.save(update_fields=["linked_user_id", "linked_company_id", "version", "updated_at"])
        link.state = State.BROKEN
        link.broken_at = now
        link.broken_by_user_id = ctx.actor.user_id
        link.broken_initiator = ProfileLink.Initiator.PLATFORM
        link.save(update_fields=["state", "broken_at", "broken_by_user_id", "broken_initiator"])
    else:
        link.state = State.CANCELLED
        link.decided_at = now
        link.save(update_fields=["state", "decided_at"])
    ctx.audit(
        "profile_link.broken" if before == State.ACCEPTED else "profile_link.cancelled",
        object_type="profile_link",
        object_id=link.id,
        before={"state": before},
        after={"state": link.state, "initiator": "platform"},
        reason=reason,
        company_id=link.company_id,
    )
    return link


def verification_payload(link: ProfileLink) -> dict[str, Any]:
    """What the verification sees of a link: the company, the kind of card and the profile, not
    the card's data."""
    target = None
    if link.target_user_id is not None:
        user = accounts.get_user(link.target_user_id)
        target = {"type": "user", "public_id": user.public_id if user else ""}
    elif link.target_company_id is not None:
        company = Company.objects.filter(pk=link.target_company_id).first()
        target = {"type": "company", "public_id": company.public_id if company else ""}
    return {
        "id": str(link.id),
        "company": {"public_id": link.company.public_id, "name": link.company.display_name},
        "card_type": list_of(link),
        "profile": link.profile,
        "target": target,
        "state": link.state,
        "created_at": link.created_at.isoformat(),
        "decided_at": link.decided_at.isoformat() if link.decided_at else None,
        "broken_at": link.broken_at.isoformat() if link.broken_at else None,
        "broken_initiator": link.broken_initiator or None,
    }


# --- The recipient's answer (§ 6.2.5, § 6.3.8) ------------------------------------------------


def for_user(user: UserAccount) -> QuerySet[ProfileLink]:
    """Requests to the person by ID or by any of their confirmed emails and phones."""
    return ProfileLink.objects.filter(profile=Profile.PERSON).filter(
        Q(target_user_id=user.id)
        | Q(target_email__in=accounts.confirmed_emails(user))
        | Q(target_phone__in=accounts.confirmed_phones(user))
    )


def links_of_user(user_id: UUID) -> QuerySet[ProfileLink]:
    """Confirmed and broken links of a person: the companies of the personal cabinet."""
    return (
        ProfileLink.objects.filter(
            profile=Profile.PERSON,
            target_user_id=user_id,
            state__in=(State.ACCEPTED, State.BROKEN),
        )
        .select_related("company")
        .order_by("-decided_at")
    )


def client_cards_of_user(user_id: UUID) -> list[tuple[UUID, UUID, datetime | None]]:
    """(company, client card, end of the shared history) of a person. A confirmed link shares
    the whole history of the card; after a break only what was shared before stays (§ 6.3.6,
    § 6.6.3). A confirmed link of a merged card works with its main card (§ 6.5.2); a revoked
    access shares nothing (§ 6.5.5)."""
    return [
        (link.company_id, card, link.broken_at)
        for link in links_of_user(user_id).filter(client__isnull=False)
        for card in history_cards(link)
    ]


def history_cards(link: ProfileLink) -> list[UUID]:
    """The cards whose history the linked profile sees (§ 6.1.14, § 6.3.6): the card of the link
    and the cards merged into it (for a confirmed link — those of its main card). Nothing after
    the access was revoked (§ 6.5.5)."""
    if link.access_revoked_at is not None or link.state not in (State.ACCEPTED, State.BROKEN):
        return []
    model = card_model(card_type_of(link))
    card = current_card_id(link) if link.state == State.ACCEPTED else card_id_of(link)
    family = (
        services.family_ids(link.company_id, card)
        if link.client_id is not None
        else counterparties.family_ids(link.company_id, card)
    )
    if link.broken_at is None:
        return family
    # After a break only what was shared before it: no card merged in later.
    later = set(
        model.objects.filter(pk__in=family, merged_at__gt=link.broken_at).values_list(
            "id", flat=True
        )
    )
    return [c for c in family if c not in later]


def for_company(company_id: UUID) -> QuerySet[ProfileLink]:
    return ProfileLink.objects.filter(profile=Profile.COMPANY, target_company_id=company_id)


def _locked(query: QuerySet[ProfileLink], link_id: UUID) -> ProfileLink:
    link = query.select_for_update().filter(pk=link_id).first()
    if link is None:
        raise errors.not_found()
    state = effective_state(link, timezone.now())
    if state == State.EXPIRED:
        raise errors.business_rule("LINK_EXPIRED")
    if state != State.PENDING:
        raise errors.business_rule("LINK_NOT_PENDING")
    return link


def _chosen(
    available: dict[str, Any], fields: list[str], allowed: tuple[str, ...]
) -> dict[str, Any]:
    unknown = [f for f in fields if f not in allowed]
    if unknown:
        raise errors.validation_error("fields", code="VALUE_UNKNOWN")
    return {f: available[f] for f in allowed if f in fields and available.get(f) not in ("", None)}


def _locked_with_card(query: QuerySet[ProfileLink], link_id: UUID) -> tuple[ProfileLink, Card]:
    """The card first, then its link: the same order as request_link and break_link, so that
    concurrent commands on one card do not deadlock."""
    peek = query.filter(pk=link_id).first()
    if peek is None:
        raise errors.not_found()
    card = _lock_link_card(peek)
    return _locked(query, link_id), card


def accept_as_user(
    ctx: CommandContext, user: UserAccount, link_id: UUID, fields: list[str]
) -> ProfileLink:
    link, card = _locked_with_card(for_user(user), link_id)
    data = _chosen(accounts.shareable_profile(user), fields, PERSON_FIELDS)
    return _accept(ctx, link, card, data, user_id=user.id, company_id=None)


def accept_as_company(
    ctx: CommandContext, company: Company, link_id: UUID, fields: list[str]
) -> ProfileLink:
    link, card = _locked_with_card(for_company(company.id), link_id)
    data = _chosen(companies.shareable_profile(company), fields, COMPANY_FIELDS)
    _answered(ctx, link, company.id, accepted=True)
    return _accept(ctx, link, card, data, user_id=None, company_id=company.id)


def _accept(
    ctx: CommandContext,
    link: ProfileLink,
    card: Card,
    data: dict[str, Any],
    *,
    user_id: UUID | None,
    company_id: UUID | None,
) -> ProfileLink:
    """The same card is linked and the given data are kept as its snapshot (§ 6.2.11). The card
    is checked again on fresh data: it may have been archived after the request was sent."""
    card_type = card_type_of(link)
    if card.state != ClientCard.State.ACTIVE:
        raise errors.business_rule("CARD_ARCHIVED")
    if _taken(link.company_id, card_type, card.id, user_id, company_id):
        raise errors.business_rule("LINK_PROFILE_TAKEN")
    now = timezone.now()
    card.linked_user_id = user_id
    card.linked_company_id = company_id
    card.version += 1
    try:
        with transaction.atomic():
            card.save(
                update_fields=["linked_user_id", "linked_company_id", "version", "updated_at"]
            )
    except IntegrityError as exc:
        # Another card was linked to the profile at the same moment.
        if _one_per_profile(exc):
            raise errors.business_rule("LINK_PROFILE_TAKEN") from exc
        raise
    link.state = State.ACCEPTED
    link.target_user_id = user_id or link.target_user_id
    link.decided_at = now
    link.decided_by_user_id = ctx.actor.user_id
    link.shared = {"data": data, "at": now.isoformat()}
    link.save(
        update_fields=["state", "target_user_id", "decided_at", "decided_by_user_id", "shared"]
    )
    # Journaled in the requesting company: its card changed (§ 20.3.4: the answer is told there).
    ctx.audit(
        "profile_link.accepted",
        object_type="profile_link",
        object_id=link.id,
        after={"card_type": card_type, "card_id": str(card.id), "fields": sorted(data)},
        company_id=link.company_id,
    )
    return link


def decline_as_user(ctx: CommandContext, user: UserAccount, link_id: UUID) -> ProfileLink:
    return _decline(ctx, _locked(for_user(user), link_id))


def decline_as_company(ctx: CommandContext, company: Company, link_id: UUID) -> ProfileLink:
    link = _locked(for_company(company.id), link_id)
    _answered(ctx, link, company.id, accepted=False)
    return _decline(ctx, link)


def _decline(ctx: CommandContext, link: ProfileLink) -> ProfileLink:
    """Nothing of the profile is loaded; the local card and its history stay (§ 6.2.11)."""
    link.state = State.DECLINED
    link.decided_at = timezone.now()
    link.decided_by_user_id = ctx.actor.user_id
    link.save(update_fields=["state", "decided_at", "decided_by_user_id"])
    ctx.audit(
        "profile_link.declined",
        object_type="profile_link",
        object_id=link.id,
        company_id=link.company_id,
    )
    return link


def _answered(ctx: CommandContext, link: ProfileLink, company_id: UUID, *, accepted: bool) -> None:
    """The answer of a company is journaled in that company as well."""
    ctx.audit(
        "profile_link.answered",
        object_type="profile_link",
        object_id=link.id,
        after={"accepted": accepted, "requester": str(link.company_id)},
        company_id=company_id,
    )


# --- A vehicle owner who confirmed the link (§ 8.3.1) ------------------------------------------


def _owner_contacts(values: list[tuple[str, str]]) -> list[services.Contact]:
    found: list[services.Contact] = []
    for kind, value in values:
        if not value:
            continue
        try:
            found.append(services.normalize_contact(kind, value))
        except errors.ApiError:
            continue  # a free-text contact of a company profile that is not valid is left out
    return found


def is_linked_client(requester_id: UUID, *, user_id: UUID | None, company_id: UUID | None) -> bool:
    """Whether the profile is already a linked client of the company."""
    if user_id is None and company_id is None:
        return False
    by_profile = (
        Q(linked_user_id=user_id) if user_id is not None else Q(linked_company_id=company_id)
    )
    return ClientCard.objects.filter(by_profile, company_id=requester_id).exists()


def client_from_owner(
    ctx: CommandContext,
    requester: Company,
    *,
    owner_user: UserAccount | None,
    owner_company: Company | None,
    requested_by: UUID,
) -> ClientCard:
    """«Yes» to the link of § 8.3.1 makes the owner a client of the company (customer's decision
    of 30.10.2026). A client card already linked to the profile is kept. A card whose link to the
    profile was broken is linked again: after a new request is accepted the previous card is
    linked (§ 6.6.6). Otherwise a new card is created and linked at once. It holds the minimum of
    § 6.2.7–6.2.8 taken from the profile: names (or the company name) and the confirmed email
    (PROPOSAL). A card with the same contact is not merged; the new card is marked as a possible
    duplicate (§ 6.5.1)."""
    user_id = owner_user.id if owner_user is not None else None
    company_id = owner_company.id if owner_company is not None else None
    by_profile = (
        Q(linked_user_id=user_id) if user_id is not None else Q(linked_company_id=company_id)
    )
    linked = ClientCard.objects.select_for_update().filter(by_profile, company=requester)
    existing = linked.first()
    if existing is not None:
        # TODO(spec): an archived card stays linked (§ 6.6.5) and is returned as it is; whether
        # the owner's «yes» restores it from the archive is not decided («можно восстановить»).
        return existing
    now = timezone.now()
    if owner_user is not None:
        data = accounts.shareable_profile(owner_user)
        shared = {
            k: data[k] for k in ("first_name", "last_name", "middle_name", "email") if data[k]
        }
        fields: dict[str, Any] = {
            "kind": ClientCard.Kind.PERSON,
            "first_name": data["first_name"],
            "last_name": data["last_name"],
            "middle_name": data["middle_name"],
        }
        contacts = _owner_contacts([("email", data["email"])])
        profile, label = Profile.PERSON, owner_user.public_id
    elif owner_company is not None:
        data = companies.shareable_profile(owner_company)
        shared = {k: data[k] for k in ("display_name", "email", "phone") if data[k]}
        fields = {"kind": ClientCard.Kind.COMPANY, "company_name": data["display_name"]}
        contacts = _owner_contacts([("email", data["email"]), ("phone", data["phone"])])
        profile, label = Profile.COMPANY, owner_company.public_id
    else:
        raise RuntimeError("An owner is a person or a company")

    def accepted_link(card: ClientCard) -> ProfileLink:
        return ProfileLink.objects.create(
            company=requester,
            client=card,
            profile=profile,
            target_label=label,
            target_user_id=user_id,
            target_company_id=company_id,
            state=State.ACCEPTED,
            created_by_user_id=requested_by,
            created_at=now,
            expires_at=now,
            decided_at=now,
            decided_by_user_id=ctx.actor.user_id,
            shared={"data": shared, "at": now.isoformat(), "source": "vehicle_owner"},
        )

    previous = _previous_card(requester.id, user_id, company_id, now)
    if previous is not None:
        previous.linked_user_id = user_id
        previous.linked_company_id = company_id
        previous.version += 1
        try:
            with transaction.atomic():
                previous.save(
                    update_fields=["linked_user_id", "linked_company_id", "version", "updated_at"]
                )
                link = accepted_link(previous)
        except IntegrityError as exc:
            return _linked_meanwhile(linked, exc)
        ctx.audit(
            "profile_link.accepted",
            object_type="profile_link",
            object_id=link.id,
            after={
                "card_type": "client",
                "card_id": str(previous.id),
                "fields": sorted(shared),
                "source": "vehicle_owner",
            },
            company_id=requester.id,
        )
        return previous
    if owner_user is not None and (not fields["first_name"] or not fields["last_name"]):
        raise errors.business_rule("NAME_REQUIRED")
    duplicates = any(
        services.matches(
            requester.id,
            services.MatchQuery(
                first_name=fields.get("first_name", ""),
                last_name=fields.get("last_name", ""),
                birth_date=None,
                company_name=fields.get("company_name", ""),
                contacts=tuple(contacts),
            ),
        )
    )
    try:
        with transaction.atomic():
            card = ClientCard.objects.create(
                company=requester,
                **fields,
                possible_duplicate=duplicates,
                linked_user_id=user_id,
                linked_company_id=company_id,
                created_by_user_id=ctx.actor.user_id,
                created_at=now,
            )
            services.write_contacts(card, contacts)
            link = accepted_link(card)
    except IntegrityError as exc:
        return _linked_meanwhile(linked, exc)
    ctx.audit(
        "client.created",
        object_type="client_card",
        object_id=card.id,
        after={**services.snapshot(card), "source": "vehicle_owner", "link": str(link.id)},
        company_id=requester.id,
    )
    return card


def _previous_card(
    company_id: UUID, user_id: UUID | None, profile_company_id: UUID | None, now: datetime
) -> ClientCard | None:
    """The client card of the latest broken link to the profile that is free to be linked again
    (§ 6.6.6). An expired request of that card is closed, as request_link does."""
    broken = ProfileLink.objects.filter(
        company_id=company_id, client__isnull=False, state=State.BROKEN
    )
    broken = (
        broken.filter(profile=Profile.PERSON, target_user_id=user_id)
        if user_id is not None
        else broken.filter(profile=Profile.COMPANY, target_company_id=profile_company_id)
    )
    seen: set[UUID] = set()
    for link in broken.order_by("-broken_at"):
        if link.client_id is None or link.client_id in seen:
            continue
        seen.add(link.client_id)
        card = _lock_card(company_id, "client", link.client_id)
        if not isinstance(card, ClientCard):  # the client list only
            continue
        if card.linked_user_id is not None or card.linked_company_id is not None:
            continue  # linked to another profile since
        pending = (
            ProfileLink.objects.select_for_update()
            .filter(client_id=card.id, company_id=company_id, state=State.PENDING)
            .first()
        )
        if pending is not None:
            if effective_state(pending, now) != State.EXPIRED:
                # TODO(spec): the previous card waits for an answer to another request; whether
                # the owner's «yes» links it anyway or a new card is created is not decided.
                continue
            pending.state = State.EXPIRED
            pending.save(update_fields=["state"])
        # TODO(spec): an archived previous card is linked again in the archive (§ 6.6.5–6.6.6);
        # whether it is restored is not decided.
        return card
    return None


def _linked_meanwhile(linked: QuerySet[ClientCard], exc: IntegrityError) -> ClientCard:
    """Another answer of the same owner linked a card at the same moment: that card is kept."""
    if not _one_per_profile(exc):
        raise exc
    card = linked.first()
    if card is None:
        raise exc
    return card


# --- Working data from the snapshot (§ 6.4.1–6.4.2) -------------------------------------------


def _contacts(card: Card) -> list[services.Contact]:
    return [
        services.Contact(c.kind, c.value, c.value_normalized, c.messenger)
        for c in card.contacts.all()
    ]


def _identifiers(value: Any) -> str:
    if not isinstance(value, list):
        return ""
    return "; ".join(
        f"{i.get('type', '')}: {i.get('value', '')}".strip(": ")
        for i in value
        if isinstance(i, dict)
    )


def is_driver_license(text: Any) -> bool:
    """A document of the profile that is a driving licence goes to the licence of the card, which
    every person card has apart from the identity document (customer's remark of 25.11.2026)."""
    value = str(text or "").strip().lower().replace("_", " ")
    return "водительск" in value or "driver" in value or "driving" in value or "ใบขับขี่" in value


def document_type(text: Any) -> str:
    """The type of the card's document for the type written in the profile, where it is a free
    text chosen from the hints «Passport», «ID card», «Driver's license» in the language of the
    person (customer's remark of 25.11.2026: a passport came as «Other»). PROPOSAL: a type that
    names a passport is a passport, an ID card is an ID card, anything else is «Other»."""
    value = str(text or "").strip().lower()
    if "passport" in value or "паспорт" in value or "หนังสือเดินทาง" in value:
        return "passport"
    if value.replace("-", " ").replace("_", " ") in {"id card", "national id", "id", "id карта"}:
        return "national_id"
    return "other"


def apply_value(
    ctx: CommandContext,
    company_id: UUID,
    link_id: UUID,
    field: str,
    expected_version: int,
    data_request_id: UUID | None = None,
) -> Card:
    """Takes one value of the snapshot into the working data of the card; the profile does not
    change (§ 6.4.2). The previous value stays in the card's history. The snapshot is the one
    given at the link or a later one given to a request of fresh data (§ 6.4.4)."""
    link = ProfileLink.objects.filter(
        company_id=company_id, pk=link_id, state__in=(State.ACCEPTED, State.BROKEN)
    ).first()
    if link is None:
        raise errors.not_found()
    shared = link.shared or {}
    if data_request_id is not None:
        found = ProfileDataRequest.objects.filter(
            link=link, pk=data_request_id, state=ProfileDataRequest.State.ACCEPTED
        ).first()
        if found is None:
            raise errors.not_found()
        shared = found.shared or {}
    data = shared.get("data", {})
    if field not in data:
        raise errors.validation_error("field", code="VALUE_UNKNOWN")
    value = data[field]
    card_type = card_type_of(link)
    card_id = current_card_id(link)
    changes: dict[str, Any] = {}
    contacts: list[services.Contact] | None = None
    card = card_model(card_type).objects.get(pk=card_id)
    if field in ("email", "phone"):
        contact = services.normalize_contact(field, str(value), "field")
        contacts = _contacts(card)
        if all((c.kind, c.normalized) != (contact.kind, contact.normalized) for c in contacts):
            contacts.append(contact)
    elif field in ("first_name", "last_name", "middle_name"):
        changes[field] = str(value)[:150]
    elif field == "birth_date" and card.kind == "person":
        # A person counterparty has a birth date too (customer's remark of 25.11.2026).
        changes[field] = date.fromisoformat(str(value))
    elif field in ("display_name", "legal_name"):
        changes["company_name"] = str(value)[:200]
    elif field in ("legal_address", "actual_address", "legal_form") and card.kind == "company":
        # § 6.2.13: the separate fields of the extended card (block 13).
        changes[field] = str(value)[: 100 if field == "legal_form" else 500]
    elif field == "country" and card.kind == "company":
        changes["country"] = str(value)[:2].upper()
    elif (
        card.kind == "person"
        and isinstance(value, dict)
        and (
            field == "driver_license"
            # A link answered before the profile kept the licence apart gave it as the document.
            or (field == "document" and is_driver_license(value.get("type")))
        )
    ):
        # The categories given by the profile; without them those of the card stay while the
        # number is the same.
        held = card.driver_license or {}
        same = _same_number(held.get("number"), value.get("number"))
        given = value.get("categories") if isinstance(value.get("categories"), list) else []
        changes["driver_license"] = extended.parse_value(
            "driver_license",
            {
                "number": value.get("number") or "",
                "country": held.get("country") if same else None,
                "issued_on": value.get("issued_on"),
                "expires_on": value.get("expires_on"),
                "issued_by": value.get("issued_by") or "",
                "categories": given or (held.get("categories", []) if same else []),
            },
        )
    elif field == "document" and card.kind == "person" and isinstance(value, dict):
        changes["id_document"] = extended.parse_value(
            "id_document",
            {
                "type": document_type(value.get("type")),
                "number": value.get("number") or "",
                "issued_on": value.get("issued_on"),
                "expires_on": value.get("expires_on"),
                "issued_by": value.get("issued_by") or "",
            },
        )
    elif field == "other_documents" and card.kind == "person" and isinstance(value, list):
        # Added to the other documents of the card; one already there by its number stays as it
        # is (PROPOSAL).
        held = list(card.other_documents or [])
        known = [d.get("number") for d in held]
        for doc in value:
            if isinstance(doc, dict) and not any(_same_number(doc.get("number"), n) for n in known):
                held.append(
                    {
                        "title": doc.get("title") or "",
                        "number": doc.get("number") or "",
                        "issued_on": doc.get("issued_on"),
                        "expires_on": doc.get("expires_on"),
                        "issued_by": doc.get("issued_by") or "",
                    }
                )
        changes["other_documents"] = extended.parse_value("other_documents", held)
    elif field == "identifiers" and card_type == "counterparty":
        changes["registration"] = _identifiers(value)[:500]
    else:
        raise errors.validation_error("field", code="FIELD_NOT_APPLICABLE")
    if card_type == "client":
        result: Card = services.update_client(
            ctx, company_id, card_id, changes, contacts, expected_version
        )
    else:
        result = counterparties.update(
            ctx, company_id, card_id, changes, contacts, expected_version
        )
    ctx.audit(
        "profile_link.value_applied",
        object_type="profile_link",
        object_id=link.id,
        after={
            "field": field,
            "source": "profile",
            "data_request": str(data_request_id) if data_request_id else None,
        },
    )
    return result


# --- Payloads ---------------------------------------------------------------------------------


def _profile_of(link: ProfileLink) -> dict[str, str] | None:
    """The linked profile is named only after the recipient accepted."""
    if link.state not in (State.ACCEPTED, State.BROKEN):
        return None
    if link.profile == Profile.COMPANY and link.target_company_id is not None:
        company = companies.get_company(link.target_company_id)
        return {"public_id": company.public_id, "name": company.display_name} if company else None
    if link.target_user_id is not None:
        user = accounts.get_user(link.target_user_id)
        if user is not None:
            return {
                "public_id": user.public_id,
                "name": f"{user.first_name} {user.last_name}".strip(),
            }
    return None


def _same_text(a: Any, b: Any) -> bool:
    return str(a or "").strip().casefold() == str(b or "").strip().casefold()


def _same_number(a: Any, b: Any) -> bool:
    """Document numbers are the same whatever spaces or dashes they are written with (PROPOSAL)."""

    def bare(value: Any) -> str:
        return "".join(ch for ch in str(value or "") if ch.isalnum()).casefold()

    return bare(a) == bare(b)


def compare(card: Card, card_type: str, data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """What the card holds now for each value given by the profile, to compare before taking it
    (customer's remark of 25.11.2026): `same` — the card has this value; `empty` — the card has
    nothing there; `different` — the card has another value; `absent` — the card has no such
    field. The mapping is the one of `apply_value`."""
    contacts = _contacts(card)
    found: dict[str, dict[str, Any]] = {}
    for field, value in data.items():
        current: Any = None
        absent = False
        if field in ("email", "phone"):
            mine = [c for c in contacts if c.kind == field]
            current = ", ".join(c.value for c in mine) or None
            try:
                given = services.normalize_contact(field, str(value), "field").normalized
            except errors.ApiError:
                given = str(value)
            status = (
                "same"
                if any(c.normalized == given for c in mine)
                else ("different" if mine else "empty")
            )
            found[field] = {"current": current, "status": status}
            continue
        if field in ("first_name", "last_name", "middle_name"):
            current = getattr(card, field, "") or None
        elif field == "birth_date":
            absent = card.kind != "person"
            birth = getattr(card, "birth_date", None)
            current = birth.isoformat() if birth else None
        elif field in ("display_name", "legal_name"):
            current = card.company_name or None
        elif field in ("legal_address", "actual_address", "legal_form", "country"):
            absent = card.kind != "company"
            current = getattr(card, field, "") or None
        elif field in ("document", "driver_license"):
            absent = card.kind != "person"
            licence = field == "driver_license" or (
                isinstance(value, dict) and is_driver_license(value.get("type"))
            )
            current = (card.driver_license if licence else card.id_document) or None
        elif field == "other_documents":
            absent = card.kind != "person"
            current = card.other_documents or None
        elif field == "identifiers":
            absent = card_type != "counterparty"
            current = getattr(card, "registration", "") or None
        else:
            absent = True
        if absent:
            status = "absent"
        elif current is None:
            status = "empty"
        elif (
            field in ("document", "driver_license")
            and isinstance(value, dict)
            and isinstance(current, dict)
        ):
            status = (
                "same" if _same_number(value.get("number"), current.get("number")) else "different"
            )
        elif field == "other_documents" and isinstance(value, list) and isinstance(current, list):
            numbers = [d.get("number") for d in current if isinstance(d, dict)]
            wanted = [d.get("number") for d in value if isinstance(d, dict)]
            every = all(any(_same_number(w, n) for n in numbers) for w in wanted)
            status = "same" if every else "different"
        elif field == "identifiers":
            status = "same" if _same_text(_identifiers(value), current) else "different"
        else:
            status = "same" if _same_text(value, current) else "different"
        found[field] = {"current": None if absent else current, "status": status}
    return found


def _compare_link(link: ProfileLink) -> dict[str, dict[str, Any]]:
    card_type = card_type_of(link)
    card = card_model(card_type).objects.filter(pk=current_card_id(link)).first()
    data = (link.shared or {}).get("data", {})
    return compare(card, card_type, data) if card is not None and data else {}


def payload(link: ProfileLink, now: datetime) -> dict[str, Any]:
    """For the requesting company."""
    accepted = link.state in (State.ACCEPTED, State.BROKEN)
    return {
        "id": str(link.id),
        "state": effective_state(link, now),
        "profile": link.profile,
        "target": link.target_label,
        # No message is sent to a phone: there is no SMS channel yet (OPEN).
        "by_phone": bool(link.target_phone),
        "created_at": link.created_at.isoformat(),
        "expires_at": link.expires_at.isoformat(),
        "decided_at": link.decided_at.isoformat() if link.decided_at else None,
        "broken_at": link.broken_at.isoformat() if link.broken_at else None,
        "broken_initiator": link.broken_initiator,
        "broken_reason": link.broken_reason,
        "linked_profile": _profile_of(link),
        "shared": (link.shared or {}).get("data", {}) if accepted else {},
        "shared_at": (link.shared or {}).get("at") if accepted else None,
        "compare": _compare_link(link) if accepted else {},
        "card_id": str(card_id_of(link)),
        "access_revoked_at": link.access_revoked_at.isoformat() if link.access_revoked_at else None,
        "access_revoke_reason": link.access_revoke_reason,
    }


def incoming_payload(link: ProfileLink, now: datetime, available: dict[str, Any]) -> dict[str, Any]:
    """For the recipient: who asks, and the recipient's own data that may be given."""
    company = link.company
    return {
        "id": str(link.id),
        "state": effective_state(link, now),
        "company": {"public_id": company.public_id, "display_name": company.display_name},
        "card_type": list_of(link),
        "created_at": link.created_at.isoformat(),
        "expires_at": link.expires_at.isoformat(),
        "decided_at": link.decided_at.isoformat() if link.decided_at else None,
        "broken_at": link.broken_at.isoformat() if link.broken_at else None,
        "available": available,
        "shared": (link.shared or {}).get("data", {}),
    }


# --- The owner of a managed vehicle is an investor (customer's decision of 26.11.2026, in place
# of the counterparty of 25.11.2026) -------------------------------------------------------------


def is_linked_counterparty(
    requester_id: UUID, *, user_id: UUID | None, company_id: UUID | None
) -> bool:
    """Whether the profile is already a linked investor of the company."""
    if user_id is None and company_id is None:
        return False
    by_profile = (
        Q(linked_user_id=user_id) if user_id is not None else Q(linked_company_id=company_id)
    )
    return Counterparty.objects.filter(
        by_profile, company_id=requester_id, role=counterparties.INVESTOR
    ).exists()


def counterparty_from_owner(
    ctx: CommandContext,
    requester: Company,
    *,
    card_id: UUID | None,
    owner_user: UserAccount | None,
    owner_company: Company | None,
    requested_by: UUID,
) -> Counterparty:
    """«Yes» to the link of § 8.3.1 links the owner of a managed vehicle as an investor
    (customer's decision of 26.11.2026, in place of the counterparty of 25.11.2026). An investor
    already linked to the profile is kept. The investor the company named as the owner is
    linked if it is free. Otherwise a new card is made of the profile, as for a client: the
    names (or the company name) and the confirmed email; a card with the same data is not merged
    but marked as a possible duplicate (§ 6.5.1)."""
    user_id = owner_user.id if owner_user is not None else None
    company_id = owner_company.id if owner_company is not None else None
    by_profile = (
        Q(linked_user_id=user_id) if user_id is not None else Q(linked_company_id=company_id)
    )
    linked = Counterparty.objects.select_for_update().filter(
        by_profile, company=requester, role=counterparties.INVESTOR
    )
    existing = linked.first()
    if existing is not None:
        return existing
    now = timezone.now()
    if owner_user is not None:
        data = accounts.shareable_profile(owner_user)
        shared = {
            k: data[k] for k in ("first_name", "last_name", "middle_name", "email") if data[k]
        }
        profile, label = Profile.PERSON, owner_user.public_id
    elif owner_company is not None:
        data = companies.shareable_profile(owner_company)
        shared = {k: data[k] for k in ("display_name", "email", "phone") if data[k]}
        profile, label = Profile.COMPANY, owner_company.public_id
    else:
        raise RuntimeError("An owner is a person or a company")

    def accepted_link(card: Counterparty) -> ProfileLink:
        return ProfileLink.objects.create(
            company=requester,
            counterparty=card,
            profile=profile,
            target_label=label,
            target_user_id=user_id,
            target_company_id=company_id,
            state=State.ACCEPTED,
            created_by_user_id=requested_by,
            created_at=now,
            expires_at=now,
            decided_at=now,
            decided_by_user_id=ctx.actor.user_id,
            shared={"data": shared, "at": now.isoformat(), "source": "vehicle_owner"},
        )

    named = (
        Counterparty.objects.select_for_update()
        .filter(
            company=requester,
            pk=card_id,
            state=Counterparty.State.ACTIVE,
            role=counterparties.INVESTOR,
        )
        .first()
        if card_id is not None
        else None
    )
    if named is not None and named.linked_user_id is None and named.linked_company_id is None:
        named.linked_user_id = user_id
        named.linked_company_id = company_id
        named.version += 1
        try:
            with transaction.atomic():
                named.save(
                    update_fields=["linked_user_id", "linked_company_id", "version", "updated_at"]
                )
                link = accepted_link(named)
        except IntegrityError as exc:
            return _linked_counterparty_meanwhile(linked, exc)
        ctx.audit(
            "profile_link.accepted",
            object_type="profile_link",
            object_id=link.id,
            after={
                "card_type": counterparties.INVESTOR,
                "card_id": str(named.id),
                "fields": sorted(shared),
                "source": "vehicle_owner",
            },
            company_id=requester.id,
        )
        return named
    if owner_user is not None:
        names = (data["first_name"], data["last_name"], data["middle_name"])
        if not names[0] or not names[1]:
            # A client already linked to the profile names the person (agent's choice).
            client = ClientCard.objects.filter(by_profile, company=requester).first()
            if client is not None:
                names = (client.first_name, client.last_name, client.middle_name)
        if not names[0] or not names[1]:
            raise errors.business_rule("NAME_REQUIRED")
        card_data = counterparties.CounterpartyData(
            kind=Counterparty.Kind.PERSON,
            first_name=names[0],
            last_name=names[1],
            middle_name=names[2],
        )
        contacts = _owner_contacts([("email", data["email"])])
    else:
        card_data = counterparties.CounterpartyData(
            kind=Counterparty.Kind.COMPANY, company_name=data["display_name"]
        )
        contacts = _owner_contacts([("email", data["email"]), ("phone", data["phone"])])
    duplicates = bool(
        counterparties.matches(
            requester.id,
            services.MatchQuery(
                first_name=card_data.first_name,
                last_name=card_data.last_name,
                company_name=card_data.company_name,
                contacts=tuple(contacts),
            ),
            counterparties.INVESTOR,
        )
    )
    try:
        with transaction.atomic():
            card = Counterparty.objects.create(
                company=requester,
                role=counterparties.INVESTOR,
                kind=card_data.kind,
                first_name=card_data.first_name,
                last_name=card_data.last_name,
                middle_name=card_data.middle_name,
                company_name=card_data.company_name,
                possible_duplicate=duplicates,
                linked_user_id=user_id,
                linked_company_id=company_id,
                created_by_user_id=ctx.actor.user_id,
                created_at=now,
            )
            counterparties.write_contacts(card, contacts)
            link = accepted_link(card)
    except IntegrityError as exc:
        return _linked_counterparty_meanwhile(linked, exc)
    ctx.audit(
        "counterparty.created",
        object_type=card.role,
        object_id=card.id,
        after={**counterparties.snapshot(card), "source": "vehicle_owner", "link": str(link.id)},
        company_id=requester.id,
    )
    return card


def _linked_counterparty_meanwhile(
    linked: QuerySet[Counterparty], exc: IntegrityError
) -> Counterparty:
    if not _one_per_profile(exc):
        raise exc
    card = linked.first()
    if card is None:
        raise exc
    return card


def linked_target(card: Counterparty) -> Target | None:
    """The profile a linked counterparty is linked to: the request to the owner goes there."""
    if card.linked_company_id is not None:
        company = Company.objects.filter(pk=card.linked_company_id).first()
        return Target(Profile.COMPANY, company.public_id, company=company) if company else None
    if card.linked_user_id is not None:
        user = UserAccount.objects.filter(pk=card.linked_user_id).first()
        return Target(Profile.PERSON, user.public_id, user=user) if user else None
    return None
