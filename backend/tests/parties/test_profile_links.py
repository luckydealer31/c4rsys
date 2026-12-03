"""Linking cards to c4rsys profiles (ТЗ § 6.2.5–6.3, § 6.4.2, § 6.6.2–6.6.6, § 20.3.4; part К4)."""

from datetime import timedelta
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.test import Client
from django.utils import timezone

from c4rsys.accounts.models import LoginContact, UserAccount
from c4rsys.notifications.models import Notification
from c4rsys.parties import links, notices
from c4rsys.parties.models import ClientCard, Counterparty, ProfileLink
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key, named_user

pytestmark = pytest.mark.django_db


@pytest.fixture
def cmp(owner: Client) -> str:
    public_id: str = create_company(owner).json()["company"]["public_id"]
    return public_id


def person(owner: Client, cmp: str, phone: str = "+66 81 234 5678") -> str:
    body = {
        "kind": "person",
        "first_name": "Somchai",
        "last_name": "K",
        "contacts": [{"kind": "phone", "value": phone}],
    }
    created = post(owner, f"/api/c/{cmp}/clients", body, key())
    assert created.status_code == 201, created.content
    card_id: str = created.json()["client"]["id"]
    return card_id


def ask(owner: Client, cmp: str, card_id: str, target: str, card_type: str = "client") -> Any:
    body = {"card_type": card_type, "card_id": card_id, "target": target}
    return post(owner, f"/api/c/{cmp}/profile-links", body, key())


def links_of(owner: Client, cmp: str, card_id: str, card_type: str = "client") -> list[Any]:
    url = f"/api/c/{cmp}/profile-links?card_type={card_type}&card_id={card_id}"
    found: list[Any] = owner.get(url).json()["links"]
    return found


def grant(permission: str) -> list[dict[str, Any]]:
    return [
        {
            "type": "grant",
            "permission": permission,
            "locations": "all",
            "contexts": "all",
            "cash_accounts": "all",
        }
    ]


def user_client(email: str) -> tuple[Client, str]:
    client = Client()
    named_user(client, email)
    public_id: str = client.get("/api/me").json()["user"]["public_id"]
    return client, public_id


def test_request_by_id_accept_apply_and_break(owner: Client, cmp: str) -> None:
    card_id = person(owner, cmp)
    somchai, usr = user_client("somchai@example.com")

    sent = ask(owner, cmp, card_id, usr.lower())
    assert sent.status_code == 201, sent.content
    link = sent.json()["link"]
    assert link["state"] == "pending" and link["target"] == usr
    # § 6.3.1: nothing of the profile before the answer.
    assert link["linked_profile"] is None and link["shared"] == {}
    assert ask(owner, cmp, card_id, usr).json()["error"]["code"] == "LINK_REQUEST_PENDING"

    mine = somchai.get("/api/profile-links").json()["links"]
    assert [m["id"] for m in mine] == [link["id"]]
    assert mine[0]["company"]["display_name"] == "Sunrise Rent"
    assert mine[0]["available"]["email"] == "somchai@example.com"
    accepted = post(
        somchai,
        f"/api/profile-links/{link['id']}/accept",
        {"fields": ["first_name", "last_name", "email"]},
        key(),
    )
    assert accepted.status_code == 200, accepted.content
    card = ClientCard.objects.get(pk=card_id)
    assert card.linked_user_id is not None
    # § 6.4.2: the working fields of the card do not change by themselves.
    assert card.last_name == "K"

    shown = links_of(owner, cmp, card_id)[0]
    assert shown["state"] == "accepted" and shown["linked_profile"]["public_id"] == usr
    assert shown["shared"] == {
        "first_name": "Anna",
        "last_name": "Petrova",
        "email": "somchai@example.com",
    }
    # What the card holds now beside each given value (customer's remark of 25.11.2026).
    assert shown["compare"] == {
        "first_name": {"current": "Somchai", "status": "different"},
        "last_name": {"current": "K", "status": "different"},
        "email": {"current": None, "status": "empty"},
    }

    version = owner.get(f"/api/c/{cmp}/clients/{card_id}").json()["client"]["version"]
    for field in ("email", "last_name"):
        applied = post(
            owner,
            f"/api/c/{cmp}/profile-links/{link['id']}/apply",
            {"field": field, "expected_version": version},
            key(),
        )
        assert applied.status_code == 200, applied.content
        version = applied.json()["version"]
    client = owner.get(f"/api/c/{cmp}/clients/{card_id}").json()["client"]
    assert client["last_name"] == "Petrova"
    taken = links_of(owner, cmp, card_id)[0]["compare"]
    assert taken["last_name"]["status"] == "same" and taken["email"]["status"] == "same"
    assert {c["value"] for c in client["contacts"]} == {"+66 81 234 5678", "somchai@example.com"}
    assert AuditEvent.objects.filter(action="profile_link.value_applied").count() == 2

    # The person breaks the link himself (customer's decision of 03.12.2026).
    broken = post(somchai, f"/api/profile-links/{link['id']}/break", {}, key())
    assert broken.status_code == 200, broken.content
    stored = links_of(owner, cmp, card_id)[0]
    assert stored["state"] == "broken" and stored["broken_initiator"] == "client"
    event = AuditEvent.objects.get(action="profile_link.broken")
    assert str(event.company_id) == str(ClientCard.objects.get(pk=card_id).company_id)
    assert ClientCard.objects.get(pk=card_id).linked_user_id is None
    # § 6.6.3: the person still sees the link of the history given before.
    assert somchai.get("/api/profile-links").json()["links"][0]["state"] == "broken"
    # § 6.6.6: a new request links the same card again.
    assert ask(owner, cmp, card_id, usr).status_code == 201


def test_invitation_by_email_decline_and_resend(owner: Client, cmp: str) -> None:
    card_id = person(owner, cmp)
    sent = ask(owner, cmp, card_id, "New.Client@Example.com")
    assert sent.status_code == 201, sent.content
    link = sent.json()["link"]
    assert link["target"] == "new.client@example.com"

    # § 6.2.6: after registering with the address the request of this card is there.
    newcomer, _usr = user_client("new.client@example.com")
    mine = newcomer.get("/api/profile-links").json()["links"]
    assert [m["id"] for m in mine] == [link["id"]]
    declined = post(newcomer, f"/api/profile-links/{link['id']}/decline", {}, key())
    assert declined.json()["link"]["state"] == "declined"
    assert ClientCard.objects.get(pk=card_id).linked_user_id is None
    assert newcomer.get("/api/profile-links").json()["links"] == []
    # Decision Б-5: a new request by hand after a decline.
    assert ask(owner, cmp, card_id, "new.client@example.com").status_code == 201


def test_target_rules_cancel_and_expiry(owner: Client, cmp: str) -> None:
    card_id = person(owner, cmp)
    missing = ask(owner, cmp, card_id, "USR-ZZZZZZZZ")
    assert missing.json()["error"]["code"] == "LINK_TARGET_NOT_FOUND"
    wrong_kind = ask(owner, cmp, card_id, cmp)
    assert wrong_kind.json()["error"]["code"] == "LINK_TARGET_NOT_FOUND"
    # A request goes by a phone only when it is confirmed in a profile (decision of 25.11.2026).
    unconfirmed = ask(owner, cmp, card_id, "+66 (81) 999-0000")
    assert unconfirmed.json()["error"]["code"] == "LINK_CONTACT_NOT_CONFIRMED"
    _holder, holder_usr = user_client("holder@example.com")
    LoginContact.objects.create(
        user=UserAccount.objects.get(public_id=holder_usr), kind="phone", value="+66819990000"
    )
    phone = ask(owner, cmp, card_id, "+66 (81) 999-0000")
    assert phone.json()["link"]["target"] == "+66819990000"
    assert phone.json()["link"]["by_phone"] is True

    link_id = phone.json()["link"]["id"]
    cancelled = post(owner, f"/api/c/{cmp}/profile-links/{link_id}/cancel", {}, key())
    assert cancelled.json()["link"]["state"] == "cancelled"
    again = post(owner, f"/api/c/{cmp}/profile-links/{link_id}/cancel", {}, key())
    assert again.json()["error"]["code"] == "LINK_NOT_PENDING"

    somchai, usr = user_client("somchai@example.com")
    link = ask(owner, cmp, card_id, usr).json()["link"]
    ProfileLink.objects.filter(pk=link["id"]).update(expires_at=timezone.now() - timedelta(1))
    late = post(somchai, f"/api/profile-links/{link['id']}/accept", {"fields": []}, key())
    assert late.json()["error"]["code"] == "LINK_EXPIRED"
    assert links_of(owner, cmp, card_id)[0]["state"] == "expired"
    accepted_id = ask(owner, cmp, card_id, usr).json()["link"]["id"]
    assert post(somchai, f"/api/profile-links/{accepted_id}/accept", {}, key()).status_code == 200

    # One card of the list per profile in a company.
    other = person(owner, cmp, phone="+66 81 000 1111")
    assert ask(owner, cmp, other, usr).json()["error"]["code"] == "LINK_PROFILE_TAKEN"
    assert ask(owner, cmp, card_id, usr).json()["error"]["code"] == "LINK_ALREADY_EXISTS"


def test_rights_of_the_request(owner: Client, cmp: str) -> None:
    card_id = person(owner, cmp)
    reader, _ = hire(owner, cmp, "reader@example.com", grant("client.find"))
    denied = ask(reader, cmp, card_id, "someone@example.com")
    assert denied.status_code == 403
    assert (
        reader.get(f"/api/c/{cmp}/profile-links?card_type=client&card_id={card_id}").status_code
        == 200
    )


def test_company_profile_answer_and_notifications(owner: Client, cmp: str) -> None:
    body = {
        "kind": "company",
        "company_name": "Parts",
        "contacts": [{"kind": "phone", "value": "+66 81 234 5678"}],
    }
    card_id = post(owner, f"/api/c/{cmp}/counterparties", body, key()).json()["counterparty"]["id"]
    supplier = Client()
    named_user(supplier, "boss@example.com")
    other = create_company(supplier, display_name="Parts Supplier").json()["company"]["public_id"]

    by_email = ask(owner, cmp, card_id, "boss@example.com", "counterparty")
    assert by_email.json()["error"]["code"] == "LINK_COMPANY_BY_ID"
    assert ask(owner, cmp, card_id, cmp, "counterparty").json()["error"]["code"] == "LINK_SELF"
    link = ask(owner, cmp, card_id, other, "counterparty").json()["link"]

    # § 6.3.8: only who may answer sees it; the notification lasts until the answer.
    clerk, _ = hire(supplier, other, "clerk@example.com", grant("client.find"))
    assert clerk.get(f"/api/c/{other}/incoming-links").status_code == 403
    now = timezone.now()
    assert notices.requests(now) == 1
    requested = Notification.objects.get(event="link.requested")
    assert requested.state == Notification.State.ACTIVE
    assert requested.recipients.count() == 1

    incoming = supplier.get(f"/api/c/{other}/incoming-links").json()["links"]
    assert incoming[0]["available"]["display_name"] == "Parts Supplier"
    accepted = post(
        supplier,
        f"/api/c/{other}/incoming-links/{link['id']}/accept",
        {"fields": ["display_name"]},
        key(),
    )
    assert accepted.status_code == 200, accepted.content
    card = Counterparty.objects.get(pk=card_id)
    assert card.linked_company_id is not None and card.linked_user_id is None
    shown = links_of(owner, cmp, card_id, "counterparty")[0]
    assert shown["linked_profile"]["public_id"] == other
    assert shown["shared"] == {"display_name": "Parts Supplier"}

    notices.requests(timezone.now())
    requested.refresh_from_db()
    assert requested.state == Notification.State.DONE
    entry = AuditEvent.objects.get(action="profile_link.accepted")
    assert notices.on_answer(entry) == 1
    answered = Notification.objects.get(event="link.answered")
    assert answered.params["accepted"] is True and answered.object_type == "counterparty"
    # The answer is journaled in the answering company too.
    assert AuditEvent.objects.filter(action="profile_link.answered").count() == 1


def accept(client: Client, link_id: str) -> Any:
    return post(client, f"/api/profile-links/{link_id}/accept", {"fields": ["email"]}, key())


def test_accept_rechecks_that_the_card_is_active(owner: Client, cmp: str) -> None:
    card_id = person(owner, cmp)
    somchai, usr = user_client("somchai@example.com")
    link = ask(owner, cmp, card_id, usr).json()["link"]
    ClientCard.objects.filter(pk=card_id).update(state=ClientCard.State.ARCHIVED)
    refused = accept(somchai, link["id"])
    assert refused.json()["error"]["code"] == "CARD_ARCHIVED"
    assert ClientCard.objects.get(pk=card_id).linked_user_id is None
    assert links_of(owner, cmp, card_id)[0]["state"] == "pending"


def test_one_card_of_a_list_per_profile_in_the_database(
    owner: Client, cmp: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = person(owner, cmp)
    second = person(owner, cmp, phone="+66 81 234 5679")
    somchai, usr = user_client("somchai@example.com")
    one = ask(owner, cmp, first, usr).json()["link"]
    two = ask(owner, cmp, second, usr).json()["link"]
    assert accept(somchai, one["id"]).status_code == 200
    # A concurrent accept passes the read check; the constraint stops it with the same error.
    monkeypatch.setattr(links, "_taken", lambda *args: False)
    refused = accept(somchai, two["id"])
    assert refused.json()["error"]["code"] == "LINK_PROFILE_TAKEN"
    assert ClientCard.objects.filter(linked_user_id__isnull=False).count() == 1
    assert links_of(owner, cmp, second)[0]["state"] == "pending"

    linked = ClientCard.objects.get(pk=first)
    with pytest.raises(IntegrityError), transaction.atomic():
        ClientCard.objects.filter(pk=second).update(linked_user_id=linked.linked_user_id)
    # The other list of the company may be linked to the same profile.
    Counterparty.objects.create(
        company_id=linked.company_id,
        kind="person",
        first_name="Somchai",
        last_name="K",
        linked_user_id=linked.linked_user_id,
        created_by_user_id=linked.created_by_user_id,
    )


def test_an_answer_for_a_company_needs_the_right_for_the_whole_company(
    owner: Client, cmp: str
) -> None:
    supplier = Client()
    named_user(supplier, "boss@example.com")
    other = create_company(supplier, display_name="Parts Supplier").json()["company"]["public_id"]
    created = post(supplier, f"/api/c/{other}/locations", {"name": "Krabi"}, key())
    krabi = created.json()["location"]["id"]
    limited = [
        {
            "type": "grant",
            "permission": "company.link.answer",
            "locations": [krabi],
            "contexts": "all",
            "cash_accounts": "all",
        }
    ]
    local, _ = hire(supplier, other, "local@example.com", limited)
    # Notified are only those with the right for the whole company; the answer is the same.
    assert local.get(f"/api/c/{other}/incoming-links").status_code == 403
    assert local.get(f"/api/c/{other}/incoming-owner-requests").status_code == 403
    whole, _ = hire(supplier, other, "whole@example.com", grant("company.link.answer"))
    assert whole.get(f"/api/c/{other}/incoming-links").status_code == 200
    assert whole.get(f"/api/c/{other}/incoming-owner-requests").status_code == 200


def test_the_card_shows_which_contacts_can_carry_a_request(owner: Client, cmp: str) -> None:
    """Decision of 25.11.2026: a contact confirmed in a profile carries the request into the
    system; an email without a profile gets a letter; other contacts cannot be used yet."""
    _somchai, usr = user_client("somchai@example.com")
    LoginContact.objects.create(
        user=UserAccount.objects.get(public_id=usr), kind="phone", value="+66812345678"
    )
    body = {
        "kind": "person",
        "first_name": "Somchai",
        "last_name": "K",
        "contacts": [
            {"kind": "phone", "value": "+66 81 234 5678"},
            {"kind": "email", "value": "nobody@example.com"},
            {"kind": "messenger", "messenger": "whatsapp", "value": "+66 81 000 2222"},
            {"kind": "messenger", "messenger": "telegram", "value": "@somchai_k"},
        ],
    }
    card_id = post(owner, f"/api/c/{cmp}/clients", body, key()).json()["client"]["id"]
    url = f"/api/c/{cmp}/profile-links?card_type=client&card_id={card_id}"
    reach = {c["value"]: c["reach"] for c in owner.get(url).json()["contacts"]}
    assert reach == {
        "+66 81 234 5678": "profile",
        "nobody@example.com": "email",
        "+66 81 000 2222": "none",
        "@somchai_k": "none",
    }
    sent = ask(owner, cmp, card_id, "+66 81 234 5678")
    assert sent.status_code == 201, sent.content


def test_the_document_type_of_the_profile_is_kept_in_the_card() -> None:
    """Customer's remark of 25.11.2026: a passport of the profile came into the card as «Other»;
    the profile keeps the type as the text of the person's language."""
    from c4rsys.parties.links import document_type

    for text in ("Паспорт", "Passport", "passport", "Заграничный паспорт", "หนังสือเดินทาง"):
        assert document_type(text) == "passport", text
    for text in ("ID-карта", "ID card", "id_card"):
        assert document_type(text) == "national_id", text
    for other in ("Водительское удостоверение", "Driver's license", "", None):
        assert document_type(other) == "other", other


def test_a_driving_licence_of_the_profile_goes_to_the_licence_of_the_card(
    owner: Client, cmp: str
) -> None:
    """Customer's remark of 25.11.2026: every person card has its own driving licence; a licence
    given from the profile goes there, not to the identity document."""
    card_id = person(owner, cmp)
    ClientCard.objects.filter(pk=card_id).update(
        id_document={
            "type": "passport",
            "number": "P1",
            "country": "",
            "issued_on": None,
            "expires_on": None,
        },
        driver_license={
            "number": "77 01 123456",
            "country": "RU",
            "issued_on": None,
            "expires_on": None,
            "categories": ["B"],
        },
    )
    somchai, usr = user_client("somchai@example.com")
    licence = {
        "type": "driver_license",
        "title": "",
        "number": "7701123456",
        "issued_on": "2020-01-02",
        "expires_on": "2030-01-02",
        "issued_by": "ГИБДД 7701",
        "categories": [],
    }
    passport = {**licence, "type": "passport", "number": "P2", "issued_by": ""}
    UserAccount.objects.filter(public_id=usr).update(documents=[passport, licence])
    link = ask(owner, cmp, card_id, usr).json()["link"]
    post(somchai, f"/api/profile-links/{link['id']}/accept", {"fields": ["driver_license"]}, key())
    shown = links_of(owner, cmp, card_id)[0]
    # Only what the person chose: the licence without the passport.
    assert list(shown["shared"]) == ["driver_license"]
    compared = shown["compare"]["driver_license"]
    assert compared["status"] == "same" and compared["current"]["number"] == "77 01 123456"
    version = owner.get(f"/api/c/{cmp}/clients/{card_id}").json()["client"]["version"]
    applied = post(
        owner,
        f"/api/c/{cmp}/profile-links/{link['id']}/apply",
        {"field": "driver_license", "expected_version": version},
        key(),
    )
    assert applied.status_code == 200, applied.content
    card = ClientCard.objects.get(pk=card_id)
    assert (card.id_document or {})["number"] == "P1"
    # The profile has no categories: those of the card stay with the same licence.
    assert card.driver_license == {
        "number": "7701123456",
        "country": "RU",
        "issued_on": "2020-01-02",
        "expires_on": "2030-01-02",
        "issued_by": "ГИБДД 7701",
        "categories": ["B"],
    }

    # The categories given by the profile take the place of those of the card.
    UserAccount.objects.filter(public_id=usr).update(
        documents=[passport, {**licence, "categories": ["B", "C"]}]
    )
    post(
        owner,
        f"/api/c/{cmp}/profile-links/{link['id']}/break",
        {"initiator": "company", "reason": "No more work"},
        key(),
    )
    again = ask(owner, cmp, card_id, usr).json()["link"]
    post(somchai, f"/api/profile-links/{again['id']}/accept", {"fields": ["driver_license"]}, key())
    version = owner.get(f"/api/c/{cmp}/clients/{card_id}").json()["client"]["version"]
    post(
        owner,
        f"/api/c/{cmp}/profile-links/{again['id']}/apply",
        {"field": "driver_license", "expected_version": version},
        key(),
    )
    assert (ClientCard.objects.get(pk=card_id).driver_license or {})["categories"] == ["B", "C"]


def test_other_documents_of_the_profile_are_added_to_the_card(owner: Client, cmp: str) -> None:
    """Customer's remark of 26.11.2026: the documents of the kind «other» of the profile are given
    apart and added to the other documents of the card; one already there stays as it is."""
    card_id = person(owner, cmp)
    held = {
        "title": "Страховка",
        "number": "S-1",
        "issued_on": None,
        "expires_on": None,
        "issued_by": "AXA",
        "note": "",
    }
    ClientCard.objects.filter(pk=card_id).update(other_documents=[held])
    somchai, usr = user_client("somchai@example.com")
    blank: dict[str, Any] = {
        "type": "other",
        "issued_on": None,
        "expires_on": None,
        "categories": [],
    }
    UserAccount.objects.filter(public_id=usr).update(
        documents=[
            {**blank, "title": "Страховка", "number": "S 1", "issued_by": ""},
            {**blank, "title": "Виза", "number": "V-7", "issued_by": "Посольство"},
        ]
    )
    link = ask(owner, cmp, card_id, usr).json()["link"]
    post(somchai, f"/api/profile-links/{link['id']}/accept", {"fields": ["other_documents"]}, key())
    assert links_of(owner, cmp, card_id)[0]["compare"]["other_documents"]["status"] == "different"
    version = owner.get(f"/api/c/{cmp}/clients/{card_id}").json()["client"]["version"]
    applied = post(
        owner,
        f"/api/c/{cmp}/profile-links/{link['id']}/apply",
        {"field": "other_documents", "expected_version": version},
        key(),
    )
    assert applied.status_code == 200, applied.content
    others = ClientCard.objects.get(pk=card_id).other_documents or []
    assert [(d["title"], d["number"], d["issued_by"]) for d in others] == [
        ("Страховка", "S-1", "AXA"),
        ("Виза", "V-7", "Посольство"),
    ]
    assert links_of(owner, cmp, card_id)[0]["compare"]["other_documents"]["status"] == "same"


def _two_cards_of_one_profile(owner: Client, cmp: str) -> tuple[Client, str, str, str, str]:
    """A client and a counterparty of the company, both linked with one profile."""
    somchai, usr = user_client("somchai@example.com")
    client_id = person(owner, cmp)
    body = {
        "kind": "person",
        "first_name": "Somchai",
        "last_name": "K",
        "contacts": [{"kind": "phone", "value": "+66 81 234 5678"}],
    }
    made = post(owner, f"/api/c/{cmp}/counterparties", body, key())
    assert made.status_code == 201, made.content
    other_id: str = made.json()["counterparty"]["id"]
    ids = []
    for card_id, card_type in ((client_id, "client"), (other_id, "counterparty")):
        link = ask(owner, cmp, card_id, usr, card_type).json()["link"]
        accepted = post(somchai, f"/api/profile-links/{link['id']}/accept", {"fields": []}, key())
        assert accepted.status_code == 200, accepted.content
        ids.append(link["id"])
    return somchai, client_id, other_id, ids[0], ids[1]


def test_the_company_breaks_only_a_mistake_and_for_every_card(owner: Client, cmp: str) -> None:
    """Customer's decisions of 03.12.2026: a link broken by the company as a mistake has the
    access to the history revoked; the other cards linked with the same profile lose their links
    with it too."""
    _somchai, client_id, other_id, first, second = _two_cards_of_one_profile(owner, cmp)
    body = {"reason": "Wrong man", "mistake": True}
    done = post(owner, f"/api/c/{cmp}/profile-links/{first}/break", body, key())
    assert done.status_code == 200, done.content
    for link_id in (first, second):
        stored = ProfileLink.objects.get(pk=link_id)
        assert stored.state == "broken" and stored.broken_initiator == "company"
        assert stored.access_revoked_at is not None and stored.broken_reason == "Wrong man"
    assert ClientCard.objects.get(pk=client_id).linked_user_id is None
    assert Counterparty.objects.get(pk=other_id).linked_user_id is None


def test_the_company_breaks_a_true_link_and_the_history_stays(owner: Client, cmp: str) -> None:
    """Customer's decision of 03.12.2026: the company breaks a link for any reason; when the
    link was not a mistake, the history shown stays with the person — the access is not revoked."""
    _somchai, client_id, other_id, first, second = _two_cards_of_one_profile(owner, cmp)
    done = post(owner, f"/api/c/{cmp}/profile-links/{first}/break", {"reason": "Left"}, key())
    assert done.status_code == 200, done.content
    for link_id in (first, second):
        stored = ProfileLink.objects.get(pk=link_id)
        assert stored.state == "broken" and stored.broken_initiator == "company"
        assert stored.access_revoked_at is None and stored.broken_reason == "Left"
    assert ClientCard.objects.get(pk=client_id).linked_user_id is None
    assert Counterparty.objects.get(pk=other_id).linked_user_id is None


def test_the_person_breaks_the_link_with_the_company_himself(owner: Client, cmp: str) -> None:
    """Customer's decision of 03.12.2026: the person breaks the link in his cabinet — all his
    links with that company; what was shown stays with him, the access is not revoked."""
    somchai, client_id, other_id, first, second = _two_cards_of_one_profile(owner, cmp)
    stranger, _usr = user_client("stranger@example.com")
    assert post(stranger, f"/api/profile-links/{first}/break", {}, key()).status_code == 404
    done = post(somchai, f"/api/profile-links/{second}/break", {}, key())
    assert done.status_code == 200, done.content
    for link_id in (first, second):
        stored = ProfileLink.objects.get(pk=link_id)
        assert stored.state == "broken" and stored.broken_initiator == "client"
        assert stored.access_revoked_at is None
    assert ClientCard.objects.get(pk=client_id).linked_user_id is None
    assert Counterparty.objects.get(pk=other_id).linked_user_id is None
    # The company sees both in its journal.
    events = AuditEvent.objects.filter(action="profile_link.broken")
    assert events.count() == 2 and all(e.company_id is not None for e in events)


def test_old_cards_of_one_being_get_the_same_data(owner: Client, cmp: str) -> None:
    """Customer's decision of 03.12.2026: the cards joined into one being before the data became
    common are levelled at once — the contacts are put together, the filled value is taken."""
    import importlib

    from django.apps import apps

    from c4rsys.parties.models import ClientContact, CounterpartyContact, Party

    _somchai, client_id, other_id, _first, _second = _two_cards_of_one_profile(owner, cmp)
    client = ClientCard.objects.get(pk=client_id)
    other = Counterparty.objects.get(pk=other_id)
    party = client.party or other.party or Party.objects.create(company_id=client.company_id)
    ClientCard.objects.filter(pk=client_id).update(party=party, address="", middle_name="Old")
    Counterparty.objects.filter(pk=other_id).update(party=party, address="Soi 1", middle_name="")
    ClientContact.objects.filter(client_id=client.id).delete()
    CounterpartyContact.objects.filter(counterparty_id=other.id).delete()
    ClientContact.objects.create(
        company_id=client.company_id,
        client_id=client.id,
        kind="email",
        value="one@example.com",
        value_normalized="one@example.com",
    )
    for kind, value in (("email", "two@example.com"), ("phone", "+66800000001")):
        CounterpartyContact.objects.create(
            company_id=client.company_id,
            counterparty_id=other.id,
            kind=kind,
            value=value,
            value_normalized=value,
        )

    migration = importlib.import_module("c4rsys.parties.migrations.0022_level_party_data")
    migration.level(apps, None)

    client.refresh_from_db()
    other.refresh_from_db()
    expected = {"one@example.com", "two@example.com", "+66800000001"}
    assert {c.value for c in client.contacts.all()} == expected
    assert {c.value for c in other.contacts.all()} == expected
    assert client.address == other.address == "Soi 1"
    assert client.middle_name == other.middle_name == "Old"
    assert AuditEvent.objects.filter(action="card.common_data_levelled").count() == 2
    # Nothing is left to level: a second run changes nothing.
    migration.level(apps, None)
    assert AuditEvent.objects.filter(action="card.common_data_levelled").count() == 2


def test_the_old_single_address_goes_to_the_address_of_the_kind(owner: Client, cmp: str) -> None:
    """Customer's decision of 03.12.2026: the single address of the old form is moved to the
    registration address; when another one stands there, it is kept in the comment."""
    import importlib

    from django.apps import apps

    first = ClientCard.objects.get(pk=person(owner, cmp))
    second = ClientCard.objects.get(pk=person(owner, cmp, "+66 81 234 5679"))
    ClientCard.objects.filter(pk=first.id).update(address="Soi 1")
    ClientCard.objects.filter(pk=second.id).update(address="Soi 2", registration_address="Soi 9")

    migration = importlib.import_module("c4rsys.parties.migrations.0023_old_address_moved")
    migration.move(apps, None)

    first.refresh_from_db()
    second.refresh_from_db()
    assert (first.address, first.registration_address) == ("", "Soi 1")
    assert (second.address, second.registration_address) == ("", "Soi 9")
    assert "Soi 2" in second.comment
    assert AuditEvent.objects.filter(action="card.old_address_moved").count() == 2

    # Given the old way in a change, the address goes where it belongs and is not kept apart.
    third = ClientCard.objects.get(pk=person(owner, cmp, "+66 81 234 5680"))
    changed = owner.patch(
        f"/api/c/{cmp}/clients/{third.id}",
        data={"address": "Soi 3", "expected_version": third.version},
        content_type="application/json",
        headers=key(),
    )
    assert changed.status_code == 200, changed.content
    third.refresh_from_db()
    assert (third.address, third.registration_address) == ("", "Soi 3")
