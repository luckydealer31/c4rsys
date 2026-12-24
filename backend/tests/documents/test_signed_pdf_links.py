"""The sealed PDF for the client: the letter with a link, the term, the cabinet (ТЗ § 18.3.11;
customer's decisions П-3, П-4 of 24.12.2026)."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from unittest import mock

import pytest
from django.db import DatabaseError, transaction
from django.test import Client
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.documents.models import SignedPdf, SignedPdfLink
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import CODE, post
from tests.cabinet.test_cabinet import CABINET, _break, linked_person
from tests.companies.helpers import create_company, hire, key, named_user
from tests.documents.test_registry import _file
from tests.documents.test_signed_pdf import _sign_all, key_of_seal, made
from tests.documents.test_signing import EMAIL, _act, _send, _signer, _token, boss, doc, links
from tests.rentals.scenario import Scenario

__all__ = ["boss", "doc", "key_of_seal", "links", "made"]  # fixtures

pytestmark = pytest.mark.django_db


@pytest.fixture
def letters() -> Iterator[list[tuple[str, str]]]:
    """(address, url) of the letters with the signed file."""
    sent: list[tuple[str, str]] = []

    def keep(email: str, company: str, title: str, url: str, days: int) -> bool:
        assert company == "Test Rent" and days == 30
        sent.append((email, url))
        return True

    with mock.patch("c4rsys.accounts.mail.send_signed_pdf_link", side_effect=keep):
        yield sent


def _open(url: str, action: str = "") -> Any:
    return Client().get(f"/api/signed/{_token(url)}{action}")


def _code(response: Any) -> str:
    code: str = response.json()["error"]["code"]
    return code


def _paper(owner: Client, s: Scenario, d: dict[str, Any], capture: Any) -> dict[str, Any]:
    """Only the client signs, on paper: no address is confirmed."""
    signer = _signer(owner, s, d, "client")
    paper = {"file_id": _file(owner), "signed_on": timezone.localdate().isoformat()}
    with capture(execute=True):
        entered = _act(owner, s, d, signer["id"], "paper", **paper)
    assert entered.status_code == 200, entered.content
    return _signer(owner, s, d, "client")


def test_client_gets_a_link_by_himself(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    letters: list[tuple[str, str]],
    django_capture_on_commit_callbacks: Any,
) -> None:
    _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    # One letter, to the address the client confirmed; the employee of the company gets none.
    ((email, url),) = letters
    assert email == EMAIL and "/signed/" in url
    row = SignedPdfLink.objects.get()
    assert row.token_hash not in url and _token(url) not in row.token_hash
    assert row.mailed_at is not None and row.created_by_user_id is None
    assert timedelta(days=29, hours=23) < row.expires_at - timezone.now() <= timedelta(days=30)

    page = _open(url)
    assert page.status_code == 200
    assert set(page.json()["link"]) == {
        "company",
        "title",
        "number",
        "version_number",
        "expires_at",
        "timezone",
        "original",
        "separate",
    }
    # Used as many times as needed within the term.
    item = SignedPdf.objects.select_related("file").get()
    assert item.file is not None
    own = owner.get(f"/api/files/{item.file.id}").content
    for _ in range(2):
        file = _open(url, "/file")
        assert file.status_code == 200 and file.content == own
        assert file["Cache-Control"] == "private, no-store"
        assert file["Content-Disposition"].startswith("attachment")
    read = AuditEvent.objects.filter(
        action="document.file_viewed", system_process="signed_pdf_link"
    )
    assert read.count() == 2
    assert _open("x/unknown").status_code == 404

    signer = _signer(owner, s, made, "client")
    assert signer["pdf_link"]["email"] == EMAIL and signer["pdf_link"]["expired"] is False
    assert signer["pdf_link"]["mailed_at"] and signer["pdf_emails"] == [EMAIL]
    assert _signer(owner, s, made, "company")["pdf_emails"] == []

    # § 24.2.2: the links of a blocked company are suspended.
    with mock.patch("c4rsys.platform.suspension.company_suspended", return_value=True):
        assert _code(_open(url, "/file")) == "SIGNING_LINK_SUSPENDED"

    # П-4: after the term it no longer works; a new link does, and the former one is revoked.
    SignedPdfLink.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
    assert _code(_open(url)) == _code(_open(url, "/file")) == "SIGNING_LINK_EXPIRED"
    assert _signer(owner, s, made, "client")["pdf_link"]["expired"] is True
    with django_capture_on_commit_callbacks(execute=True):
        sent = _act(owner, s, made, signer["id"], "pdf-link", email=EMAIL)
    assert sent.status_code == 200, sent.content
    assert _open(letters[1][1], "/file").content == own
    assert _code(_open(url)) == "SIGNING_LINK_REVOKED"

    # Revoked by the company.
    assert _act(owner, s, made, signer["id"], "pdf-link/revoke").status_code == 200
    assert _code(_open(letters[1][1], "/file")) == "SIGNING_LINK_REVOKED"
    again = _act(owner, s, made, signer["id"], "pdf-link/revoke")
    assert _code(again) == "SIGNING_LINK_NOT_ACTIVE"
    done = AuditEvent.objects.filter(action__startswith="document.signed_pdf_link")
    assert done.count() == 4


def test_paper_signer_gets_it_only_by_the_company(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    letters: list[tuple[str, str]],
    django_capture_on_commit_callbacks: Any,
) -> None:
    me = _me(owner, s)
    assert _send(owner, s, made, ("company", me), ("client", s.client)).status_code == 200
    signer = _paper(owner, s, made, django_capture_on_commit_callbacks)
    early = _act(owner, s, made, signer["id"], "pdf-link", email=EMAIL)
    assert _code(early) == "SIGNED_PDF_NOT_READY"
    mine = _signer(owner, s, made, "company")
    _act(owner, s, made, mine["id"], "code")
    with django_capture_on_commit_callbacks(execute=True):
        _act(owner, s, made, mine["id"], "decide", code=CODE, decision="sign")
    assert SignedPdf.objects.get().state == "ready"
    assert letters == [] and _signer(owner, s, made, "client")["pdf_link"] is None

    wrong = _act(owner, s, made, signer["id"], "pdf-link", email="other@example.com")
    assert _code(wrong) == "SIGNER_EMAIL_NOT_IN_CARD"
    own = _act(owner, s, made, mine["id"], "pdf-link", email="boss@example.com")
    assert _code(own) == "SIGNER_SIGNS_IN_APP"
    viewer, _ = hire(
        owner, s.cmp, "viewer@example.com", [{"type": "grant", "permission": "documents.view"}]
    )
    assert _act(viewer, s, made, signer["id"], "pdf-link", email=EMAIL).status_code == 403
    assert _act(viewer, s, made, signer["id"], "pdf-link/revoke").status_code == 403
    with django_capture_on_commit_callbacks(execute=True):
        sent = _act(owner, s, made, signer["id"], "pdf-link", email=EMAIL)
    assert sent.status_code == 200, sent.content
    assert [x[0] for x in letters] == [EMAIL]
    assert SignedPdfLink.objects.get().created_by_user_id is not None


def _me(owner: Client, s: Scenario) -> str:
    candidates = owner.get(f"/api/c/{s.cmp}/documents").json()["documents"]
    url = f"/api/c/{s.cmp}/documents/{candidates[0]['id']}/signing"
    found: str = next(
        c["id"] for c in owner.get(url).json()["signing"]["candidates"] if c["role"] == "company"
    )
    return found


def test_letter_that_did_not_leave_and_a_failure(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    settings: Any,
    django_capture_on_commit_callbacks: Any,
) -> None:
    settings.C4R_MAIL_MODE = "email"
    with mock.patch("c4rsys.accounts.mail.send_mail", side_effect=OSError("no mail")):
        _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    # The file is there; the company sees that the letter has not left.
    assert SignedPdf.objects.get().state == "ready"
    assert _signer(owner, s, made, "client")["pdf_link"]["mailed_at"] is None
    # The text of the letter: the link and the term, no file.
    with mock.patch("c4rsys.accounts.mail.send_mail") as send:
        signer = _signer(owner, s, made, "client")
        with django_capture_on_commit_callbacks(execute=True):
            _act(owner, s, made, signer["id"], "pdf-link", email=EMAIL)
    _subject, body, _sender, to = send.call_args.args
    assert to == [EMAIL] and body.count("/signed/") == 2 and "30 дней" in body
    assert _signer(owner, s, made, "client")["pdf_link"]["mailed_at"] is not None


def test_failed_sending_keeps_the_file(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    django_capture_on_commit_callbacks: Any,
) -> None:
    with mock.patch(
        "c4rsys.documents.signed_pdf_links._create", side_effect=RuntimeError("broken")
    ):
        _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    assert SignedPdf.objects.get().state == "ready" and not SignedPdfLink.objects.exists()


def test_link_is_of_one_company(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    letters: list[tuple[str, str]],
    django_capture_on_commit_callbacks: Any,
) -> None:
    _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    other = Client()
    named_user(other, "second@example.com")
    signer = _signer(owner, s, made, "client")
    assert _act(other, s, made, signer["id"], "pdf-link", email=EMAIL).status_code in (403, 404)
    foreign = create_company(other).json()["company"]["public_id"]
    with pytest.raises(DatabaseError), transaction.atomic():
        SignedPdfLink.objects.update(company_id=Company.objects.get(public_id=foreign).id)
        with transaction.get_connection().cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")


def test_client_has_the_file_in_the_cabinet(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    letters: list[tuple[str, str]],
    django_capture_on_commit_callbacks: Any,
) -> None:
    ivan = linked_person(owner, s)
    url = f"/api/cabinet/documents/{made['id']}"
    signer_client, employment = boss
    assert _send(owner, s, made, ("company", employment), ("client", s.client)).status_code == 200
    post(ivan, f"{url}/code", {}, key())
    with django_capture_on_commit_callbacks(execute=True):
        post(ivan, f"{url}/decide", {"code": CODE, "decision": "sign"}, key())
    # Not signed by everyone yet.
    assert ivan.get(url).json()["document"]["signed_pdf"] is False
    assert ivan.get(f"{url}/signed-pdf").status_code == 404
    company = _signer(signer_client, s, made, "company")
    _act(signer_client, s, made, company["id"], "code")
    with django_capture_on_commit_callbacks(execute=True):
        _act(signer_client, s, made, company["id"], "decide", code=CODE, decision="sign")

    assert ivan.get(url).json()["document"]["signed_pdf"] is True
    file = ivan.get(f"{url}/signed-pdf", HTTP_HOST=CABINET)
    assert file.status_code == 200 and file.content.startswith(b"%PDF")
    # Signed in the cabinet: the address of the profile was confirmed, the letter goes there.
    assert [x[0] for x in letters] == ["ivan@example.com"]
    # The general file API does not give it to the client.
    item = SignedPdf.objects.get()
    assert ivan.get(f"/api/files/{item.file_id}").status_code == 404
    other = Client()
    named_user(other, "other@example.com")
    assert other.get(f"{url}/signed-pdf").status_code == 404

    # § 6.6.3: after a break the file made before it stays.
    _break(owner, s, ivan)
    assert ivan.get(f"{url}/signed-pdf").status_code == 200


def test_file_made_after_a_break_is_not_shown(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    letters: list[tuple[str, str]],
    django_capture_on_commit_callbacks: Any,
) -> None:
    ivan = linked_person(owner, s)
    signer_client, employment = boss
    assert _send(owner, s, made, ("company", employment), ("client", s.client)).status_code == 200
    url = f"/api/cabinet/documents/{made['id']}"
    post(ivan, f"{url}/code", {}, key())
    post(ivan, f"{url}/decide", {"code": CODE, "decision": "sign"}, key())
    _break(owner, s, ivan)
    company = _signer(signer_client, s, made, "company")
    _act(signer_client, s, made, company["id"], "code")
    with django_capture_on_commit_callbacks(execute=True):
        _act(signer_client, s, made, company["id"], "decide", code=CODE, decision="sign")
    assert SignedPdf.objects.get().state == "ready"
    assert ivan.get(url).json()["document"]["signed_pdf"] is False
    assert ivan.get(f"{url}/signed-pdf").status_code == 404
