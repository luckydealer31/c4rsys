"""The sealed PDF of a signed document (customer's decisions П-1…П-10 of 24.12.2026)."""

import base64
import io
import subprocess
import sys
from pathlib import Path
from typing import Any
from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.db import DatabaseError, transaction
from django.test import Client
from django.utils import timezone
from pyhanko.pdf_utils.reader import PdfFileReader

from c4rsys.documents import seal, signed_pdf
from c4rsys.documents.models import SignedPdf
from c4rsys.files.models import StoredFile
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import CODE, post
from tests.companies.helpers import hire, key
from tests.documents.test_registry import _file, _kind, _ok
from tests.documents.test_signing import (
    EMAIL,
    _act,
    _by_link,
    _invite,
    _send,
    _signer,
    _signing,
    boss,
    doc,
    links,
)
from tests.rentals.scenario import Scenario

__all__ = ["boss", "doc", "links"]  # fixtures of the signing tests

pytestmark = pytest.mark.django_db

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


@pytest.fixture(autouse=True)
def key_of_seal(settings: Any, tmp_path: Path) -> None:
    settings.C4R_SEAL_KEY = ""
    settings.C4R_SEAL_DEV_FILE = str(tmp_path / "seal" / "dev.p12")


@pytest.fixture
def made(owner: Client, s: Scenario, doc: dict[str, Any]) -> dict[str, Any]:
    """A document by a template of the company, in Thai, signed by the company and the client."""
    answer = post(
        owner,
        f"/api/c/{s.cmp}/document-templates",
        {
            "title": "สัญญา",
            "kind_id": _kind(owner, s),
            "source": "client",
            "language": "th",
            "content": "# สัญญาเช่ารถ\n\nผู้เช่า: {{client.full_name}}\n\nПункт 1",
            "signers": {"company": True, "client": True},
        },
        key(),
    )
    own = answer.json()["template"]
    body = {"template_id": own["id"], "source_id": s.client}
    return _ok(post(owner, f"/api/c/{s.cmp}/documents/from-template", body, key()), 201)


def _version(client: Client, s: Scenario, d: dict[str, Any], number: int = 1) -> dict[str, Any]:
    body = client.get(f"/api/c/{s.cmp}/documents/{d['id']}").json()["document"]
    found: dict[str, Any] = next(v for v in body["versions"] if v["number"] == number)
    return found


def _fonts(content: bytes) -> set[str]:
    reader = PdfFileReader(io.BytesIO(content))
    pages = [x.get_object() for x in reader.root["/Pages"]["/Kids"]]
    assert len(pages) == 2  # the content and the signing record
    return {
        str(font.get_object()["/BaseFont"])
        for page in pages
        for font in page["/Resources"]["/Font"].values()
    }


def _check(client: Client, s: Scenario, content: bytes) -> dict[str, Any]:
    file = SimpleUploadedFile("signed.pdf", content, content_type="application/pdf")
    answer = client.post(f"/api/c/{s.cmp}/documents/check-signed", {"file": file})
    assert answer.status_code == 200, answer.content
    found: dict[str, Any] = answer.json()["check"]
    return found


def _sign_all(
    owner: Client,
    s: Scenario,
    d: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    capture: Any,
) -> None:
    signer_client, employment = boss
    assert _send(owner, s, d, ("company", employment), ("client", s.client)).status_code == 200
    token = _invite(owner, s, d, links, capture)
    _by_link(token, "code")
    with capture(execute=True):
        assert _by_link(token, "decide", code=CODE, decision="sign").status_code == 200
    # One of two signatures: no file yet (П-1).
    assert _version(owner, s, d)["signed_pdf"] is None
    company = _signer(signer_client, s, d, "company")
    _act(signer_client, s, d, company["id"], "code")
    with capture(execute=True):
        signed = _act(signer_client, s, d, company["id"], "decide", code=CODE, decision="sign")
    assert signed.status_code == 200, signed.content


def test_last_signature_makes_a_sealed_pdf(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    django_capture_on_commit_callbacks: Any,
) -> None:
    _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    found = _version(owner, s, made)["signed_pdf"]
    assert found["state"] == "ready" and found["made_at"]
    item = SignedPdf.objects.get()
    assert len(item.content_sha256) == 64 and len(item.certificate) == 64

    content = owner.get(f"/api/files/{found['file_id']}").content
    assert content.startswith(b"%PDF")
    assert seal.state_of(content) == "whole"
    # The letters of Thai and Russian travel inside the file.
    names = _fonts(content)
    assert any("Noto-Sans-Thai" in x for x in names) and any("Noto-Sans" in x for x in names)
    assert AuditEvent.objects.filter(action="document.signed_pdf_made").count() == 1
    # § 24.4.1: the download is journaled with the version.
    read = AuditEvent.objects.get(action="document.file_downloaded")
    assert read.after is not None and read.after["version"] == 1

    # Whoever may not view the document reads neither it nor its file; the uploader of a file of
    # the system is nobody.
    stranger, _ = hire(owner, s.cmp, "other@example.com", [])
    assert stranger.get(f"/api/files/{found['file_id']}").status_code == 404
    assert StoredFile.objects.get(pk=found["file_id"]).uploaded_by.int == 0
    assert stranger.post(f"/api/c/{s.cmp}/documents/check-signed").status_code == 403

    # The check of a file someone holds.
    same = _check(owner, s, content)
    assert same["result"] == "same" and same["document"]["id"] == made["id"]
    changed = bytearray(content)
    changed[content.index(b"stream") + 40] ^= 1
    assert _check(owner, s, bytes(changed)) == {"result": "changed", "document": None}
    assert _check(owner, s, content + b"\n% added")["result"] == "changed"
    assert _check(owner, s, seal.seal(signed_pdf.pdf("<p>x</p>")).content)["result"] == "foreign"
    assert _check(owner, s, signed_pdf.pdf("<p>x</p>"))["result"] == "not_sealed"
    assert _check(owner, s, b"not a pdf")["result"] == "not_sealed"


def test_record_names_who_when_and_how(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    django_capture_on_commit_callbacks: Any,
) -> None:
    pages: list[str] = []
    real = signed_pdf.pdf

    def kept(html: str) -> bytes:
        pages.append(html)
        return real(html)

    with mock.patch.object(signed_pdf, "pdf", side_effect=kept):
        _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    (page,) = pages
    version = _version(owner, s, made)
    # Exactly the signed content, then the record in the language of the template.
    assert version["content"] in page and '<html lang="th">' in page
    record = page.split('class="record"')[1]
    assert signed_pdf.TEXTS["th"]["title"] in record
    assert signed_pdf.TEXTS["th"]["link"] in record and signed_pdf.TEXTS["th"]["in_app"] in record
    # П-5: the address is partly hidden in the file, whole in the interface.
    assert "i***@example.com" in record and EMAIL not in page and "boss@example.com" not in page
    assert SignedPdf.objects.get().content_sha256 in record
    assert _signer(owner, s, made, "client")["confirmed_contact"] == EMAIL


def test_failure_keeps_the_signature_and_is_tried_again(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    links: list[str],
    settings: Any,
    django_capture_on_commit_callbacks: Any,
) -> None:
    # A server without the key: the signatures stand, the file waits, without losing its tries.
    settings.C4R_SEAL_DEV_FILE = ""
    _sign_all(owner, s, made, boss, links, django_capture_on_commit_callbacks)
    assert _signing(owner, s, made)["status"]["state"] == "signed"
    assert _version(owner, s, made)["signed_pdf"] == {
        "state": "failed",
        "file_id": None,
        "made_at": None,
    }
    item = SignedPdf.objects.get()
    assert (item.last_error, item.attempts) == (signed_pdf.NOT_CONFIGURED, 0)

    # The key is set as the command prints it; a wrong password is an error of its own.
    out = io.StringIO()
    call_command("make_seal_key", stdout=out)
    lines = dict(line.split("=", 1) for line in out.getvalue().split())
    settings.C4R_SEAL_KEY = lines["C4R_SEAL_KEY"]
    settings.C4R_SEAL_PASSWORD = "wrong"  # noqa: S105
    url = f"/api/c/{s.cmp}/documents/{made['id']}/signed-pdf"
    body = {
        "expected_version": owner.get(f"/api/c/{s.cmp}/documents/{made['id']}").json()["document"][
            "version"
        ],
        "version_number": 1,
    }
    viewer = boss[0]
    assert post(viewer, url, body, key()).status_code == 403
    with django_capture_on_commit_callbacks(execute=True):
        assert post(owner, url, body, key()).status_code == 200
    item.refresh_from_db()
    assert (item.state, item.attempts, item.last_error) == ("failed", 1, "ValueError")

    # The schedule makes it once it can, but not a row a request is still working on.
    settings.C4R_SEAL_PASSWORD = lines["C4R_SEAL_PASSWORD"]
    call_command("seal_documents", stdout=io.StringIO())
    item.refresh_from_db()
    assert item.state == "failed"
    SignedPdf.objects.update(created_at=timezone.now() - signed_pdf.SETTLE * 2)
    call_command("seal_documents", stdout=io.StringIO())
    item.refresh_from_db()
    assert item.state == "ready" and item.last_error == ""
    again = post(owner, url, body, key())
    assert again.json()["error"]["code"] == "SIGNED_PDF_READY"
    # A made file is not changed or removed.
    for change in (lambda: item.save(), lambda: SignedPdf.objects.all().delete()):
        with pytest.raises(DatabaseError), transaction.atomic():
            change()


def test_paper_and_declined(
    owner: Client,
    s: Scenario,
    made: dict[str, Any],
    boss: tuple[Client, str],
    django_capture_on_commit_callbacks: Any,
) -> None:
    signer_client, employment = boss
    _send(owner, s, made, ("company", employment), ("client", s.client))
    client = _signer(owner, s, made, "client")
    paper = {"file_id": _file(owner), "signed_on": timezone.localdate().isoformat()}
    with django_capture_on_commit_callbacks(execute=True):
        assert _act(owner, s, made, client["id"], "paper", **paper).status_code == 200
        company = _signer(signer_client, s, made, "company")
        _act(signer_client, s, made, company["id"], "code")
        _act(signer_client, s, made, company["id"], "decide", code=CODE, decision="decline")
    # Not signed by everyone: no file.
    assert not SignedPdf.objects.exists()


def test_uploaded_file_gets_no_pdf_yet(
    owner: Client, s: Scenario, doc: dict[str, Any], django_capture_on_commit_callbacks: Any
) -> None:
    _send(owner, s, doc, ("client", s.client))
    signer = _signer(owner, s, doc, "client")
    paper = {"file_id": _file(owner), "signed_on": timezone.localdate().isoformat()}
    with django_capture_on_commit_callbacks(execute=True):
        assert _act(owner, s, doc, signer["id"], "paper", **paper).status_code == 200
    assert _signing(owner, s, doc)["status"]["state"] == "signed"
    assert _version(owner, s, doc)["signed_pdf"] is None


def test_key_command_runs_by_itself() -> None:
    """In a process of its own, as on the server: nothing else has loaded the libraries."""
    done = subprocess.run(  # noqa: S603 - the interpreter of the tests, no input from outside
        [sys.executable, "manage.py", "make_seal_key"], capture_output=True, text=True, check=False
    )
    assert done.returncode == 0, done.stderr[-500:]
    lines = dict(line.split("=", 1) for line in done.stdout.split())
    assert set(lines) == {"C4R_SEAL_KEY", "C4R_SEAL_PASSWORD"} and all(lines.values())


def test_purpose_is_not_uploaded_and_page_reads_nothing_outside(owner: Client) -> None:
    file = SimpleUploadedFile("a.png", PNG, content_type="image/png")
    refused = owner.post("/api/files?purpose=signed_document", {"file": file}, headers=key())
    assert refused.status_code == 400
    # Neither a file of the server nor an address of the network gets into the page.
    empty = len(signed_pdf.pdf("<p>x</p>"))
    for source in ("file:///usr/share/pixmaps/debian-logo.png", "http://127.0.0.1:1/x.png"):
        with mock.patch("urllib.request.OpenerDirector.open") as opened:
            assert abs(len(signed_pdf.pdf(f'<p>x</p><img src="{source}">')) - empty) < 200
        opened.assert_not_called()
