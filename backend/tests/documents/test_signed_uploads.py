"""The signing record of an uploaded file and the file of a document signed before (customer's
decisions П-8 and П-10 of 24.12.2026)."""

import hashlib
import io
import zipfile
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest import mock

import pytest
from django.test import Client
from django.utils import timezone
from pyhanko.pdf_utils.reader import PdfFileReader

from c4rsys.accounts.models import UserAccount
from c4rsys.documents import seal, services, signed_pdf
from c4rsys.documents.models import Document, DocumentSigner, SignedPdf, SignedPdfLink
from c4rsys.files.models import StoredFile
from c4rsys.platform.commands import Actor
from c4rsys.platform.models import AuditEvent
from tests.accounts.helpers import CODE, post
from tests.companies.helpers import hire, key
from tests.documents.test_registry import _create, _file, _ok
from tests.documents.test_signed_pdf import PNG, _check, _version, key_of_seal
from tests.documents.test_signing import (
    EMAIL,
    _act,
    _by_link,
    _invite,
    _send,
    _signer,
    _signing,
    doc,
    links,
)
from tests.rentals.scenario import Scenario

__all__ = ["doc", "key_of_seal", "links"]  # fixtures of the signing tests

pytestmark = pytest.mark.django_db

PAGES = "<p>Договор</p><p style='break-before: page'>Page 2</p>"


def _docx() -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as package:
        package.writestr("[Content_Types].xml", "<Types/>")
        package.writestr("word/document.xml", "<w:document/>")
    return out.getvalue()


def _uploaded(
    owner: Client, s: Scenario, doc: dict[str, Any], content: bytes, name: str
) -> dict[str, Any]:
    """`doc` gives the client an address; the document itself holds the file."""
    link = {"object_type": "client", "object_id": s.client}
    file_id = _file(owner, content)
    return _ok(_create(owner, s, links=[link], file_id=file_id, file_name=name), 201)


def _on_paper(owner: Client, s: Scenario, d: dict[str, Any], capture: Any) -> None:
    assert _send(owner, s, d, ("client", s.client)).status_code == 200
    signer = _signer(owner, s, d, "client")
    paper = {"file_id": _file(owner), "signed_on": timezone.localdate().isoformat()}
    with capture(execute=True):
        assert _act(owner, s, d, signer["id"], "paper", **paper).status_code == 200
    assert _signing(owner, s, d)["status"]["state"] == "signed"


def _pages(content: bytes) -> int:
    return int(PdfFileReader(io.BytesIO(content)).root["/Pages"]["/Count"])


def _read(owner: Client, file_id: str) -> bytes:
    content: bytes = owner.get(f"/api/files/{file_id}").content
    return content


def _pdf_url(s: Scenario, d: dict[str, Any]) -> str:
    return f"/api/c/{s.cmp}/documents/{d['id']}/signed-pdf"


def _body(owner: Client, s: Scenario, d: dict[str, Any], number: int = 1) -> dict[str, Any]:
    found = owner.get(f"/api/c/{s.cmp}/documents/{d['id']}").json()["document"]
    return {"expected_version": found["version"], "version_number": number}


def test_record_is_the_last_page_of_an_uploaded_pdf(
    owner: Client, s: Scenario, doc: dict[str, Any], django_capture_on_commit_callbacks: Any
) -> None:
    original = signed_pdf.pdf(PAGES)
    d = _uploaded(owner, s, doc, original, "Договор <1>.pdf")
    html: list[str] = []
    real = signed_pdf.pdf

    def kept(page: str) -> bytes:
        html.append(page)
        return real(page)

    with mock.patch.object(signed_pdf, "pdf", side_effect=kept):
        _on_paper(owner, s, d, django_capture_on_commit_callbacks)
    found = _version(owner, s, d)["signed_pdf"]
    assert (found["state"], found["separate"]) == ("ready", False)
    content = _read(owner, found["file_id"])
    # The uploaded file is inside byte for byte, the seal covers all of it.
    assert content.startswith(original) and seal.state_of(content) == "whole"
    assert (_pages(original), _pages(content)) == (2, 3)
    digest = hashlib.sha256(original).hexdigest()
    assert SignedPdf.objects.get().content_sha256 == digest
    (page,) = html
    t = signed_pdf.TEXTS["en"]
    assert digest in page and t["within"] in page and t["file_hash"] in page and t["made"] in page
    assert "Договор &lt;1&gt;.pdf" in page

    assert _check(owner, s, content)["result"] == "same"
    changed = bytearray(content)
    changed[original.index(b"stream") + 40] ^= 1
    assert _check(owner, s, bytes(changed))["result"] == "changed"
    # The file as it was uploaded, without the record.
    plain = _check(owner, s, original)
    assert plain["result"] == "original" and plain["document"]["id"] == d["id"]


def test_page_of_the_record_does_not_take_the_turn_of_the_original() -> None:
    from pyhanko.pdf_utils import generic as objects
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter

    generic: Any = objects
    writer: Any = IncrementalPdfFileWriter(io.BytesIO(signed_pdf.pdf(PAGES)))
    tree = writer.root["/Pages"]
    tree[generic.NameObject("/Rotate")] = generic.NumberObject(90)
    writer.mark_update(writer.root.raw_get("/Pages"))
    out = io.BytesIO()
    writer.write(out)
    # A record of several pages, when there are many signers.
    joined = seal.append(out.getvalue(), signed_pdf.pdf(PAGES))
    root = PdfFileReader(io.BytesIO(joined)).root["/Pages"]
    assert root["/Count"] == 4 and root["/Rotate"] == 90
    added = root["/Kids"][len(root["/Kids"]) - 1]
    assert added["/Count"] == 2
    assert [p.get_object()["/Rotate"] for p in added["/Kids"]] == [0, 0]
    assert seal.state_of(seal.seal(joined).content) == "whole"


@pytest.mark.parametrize("kind", ["docx", "photo", "broken_pdf", "signed_pdf"])
def test_other_files_get_a_separate_record(
    owner: Client,
    s: Scenario,
    doc: dict[str, Any],
    links: list[str],
    kind: str,
    django_capture_on_commit_callbacks: Any,
) -> None:
    original, name = {
        "docx": (_docx(), "a.docx"),
        "photo": (PNG, "a.png"),
        "broken_pdf": (b"%PDF-1.4\n%%EOF", "a.pdf"),
        "signed_pdf": (seal.seal(signed_pdf.pdf(PAGES)).content, "b.pdf"),
    }[kind]
    d = _uploaded(owner, s, doc, original, name)
    _send(owner, s, d, ("client", s.client))
    token = _invite(owner, s, d, links, django_capture_on_commit_callbacks)
    _by_link(token, "code")
    with (
        mock.patch("c4rsys.accounts.mail.send_signed_pdf_link", return_value=True) as mailed,
        django_capture_on_commit_callbacks(execute=True),
    ):
        assert _by_link(token, "decide", code=CODE, decision="sign").status_code == 200
    found = _version(owner, s, d)["signed_pdf"]
    assert (found["state"], found["separate"]) == ("ready", True)
    record = _read(owner, found["file_id"])
    assert seal.state_of(record) == "whole" and _pages(record) == 1
    assert SignedPdf.objects.get().content_sha256 == hashlib.sha256(original).hexdigest()
    assert _check(owner, s, original)["result"] == "original"
    assert _check(owner, s, original + b" ")["result"] != "original"

    # The client gets both the record and the file it is about, and nothing else.
    guest = Client()
    link = mailed.call_args.args[3].rsplit("/", 1)[1]
    page = guest.get(f"/api/signed/{link}").json()["link"]
    assert (page["separate"], page["original"]) == (True, name)
    assert guest.get(f"/api/signed/{link}/file").content == record
    given = guest.get(f"/api/signed/{link}/original")
    assert given.content == original and given["Content-Disposition"].startswith("attachment")
    viewed = AuditEvent.objects.filter(
        action="document.file_viewed", system_process="signed_pdf_link"
    )
    assert viewed.count() == 2

    held = Document.objects.get(pk=d["id"])
    actor = Actor(user_id=held.author_user_id, company_id=held.company_id)
    with mock.patch.object(services, "can", return_value=True):
        names = [x for x, _ in services.files_for_export(actor, held.company_id)]
    assert any(x.endswith("/v1_signing_record.pdf") for x in names)


def test_changed_file_on_the_disk_is_not_sealed(
    owner: Client,
    s: Scenario,
    doc: dict[str, Any],
    settings: Any,
    django_capture_on_commit_callbacks: Any,
) -> None:
    d = _uploaded(owner, s, doc, _docx(), "a.docx")
    stored = StoredFile.objects.get(pk=_version(owner, s, d)["file_id"])
    (Path(settings.C4R_FILES_ROOT) / str(stored.id)).write_bytes(b"other")
    _on_paper(owner, s, d, django_capture_on_commit_callbacks)
    item = SignedPdf.objects.get()
    assert (item.state, item.last_error) == ("failed", "ValueError")


def test_document_signed_before_gets_the_file_by_the_button(
    owner: Client,
    s: Scenario,
    doc: dict[str, Any],
    links: list[str],
    django_capture_on_commit_callbacks: Any,
) -> None:
    capture = django_capture_on_commit_callbacks
    url = _pdf_url(s, doc)
    # Nothing to make: not sent, then not signed yet, then no such version.
    refused = post(owner, url, _body(owner, s, doc), key())
    assert refused.json()["error"]["code"] == "SIGNED_PDF_NOT_SIGNED"
    _send(owner, s, doc, ("client", s.client))
    assert _version(owner, s, doc)["signed_without_pdf"] is False
    refused = post(owner, url, _body(owner, s, doc), key())
    assert refused.json()["error"]["code"] == "SIGNED_PDF_NOT_SIGNED"
    assert post(owner, url, _body(owner, s, doc, 9), key()).status_code == 404

    # Signed as before this work: by a link, and no file was asked for.
    token = _invite(owner, s, doc, links, capture)
    _by_link(token, "code")
    with mock.patch.object(signed_pdf, "after_answer"), capture(execute=True):
        assert _by_link(token, "decide", code=CODE, decision="sign").status_code == 200
    version = _version(owner, s, doc)
    assert version["signed_pdf"] is None and version["signed_without_pdf"] is True
    # The schedule leaves such documents alone.
    assert signed_pdf.make_pending() == 0 and not SignedPdf.objects.exists()

    # A server without the key: the file waits and is made later, still without a letter.
    with (
        mock.patch.object(seal, "_signer", side_effect=seal.NotConfigured),
        capture(execute=True),
    ):
        assert post(owner, url, _body(owner, s, doc), key()).status_code == 200
    assert SignedPdf.objects.get().state == "failed"
    SignedPdf.objects.update(created_at=timezone.now() - timedelta(hours=1))
    with capture(execute=True):
        assert signed_pdf.make_pending() == 1
    version = _version(owner, s, doc)
    assert version["signed_pdf"]["state"] == "ready" and version["signed_without_pdf"] is False
    assert not SignedPdfLink.objects.exists()
    again = post(owner, url, _body(owner, s, doc), key())
    assert again.json()["error"]["code"] == "SIGNED_PDF_READY"

    # The company sends the link itself.
    signer = _signer(owner, s, doc, "client")
    send = f"/api/c/{s.cmp}/documents/{doc['id']}/signers/{signer['id']}/pdf-link"
    assert post(owner, send, {"email": EMAIL}, key()).status_code == 200


@pytest.mark.parametrize(
    ("sent", "profile", "expected"),
    [("ru", "en", "ru"), ("", "th", "th"), ("", "", "en"), ("de", "ru", "ru")],
)
def test_record_of_an_upload_is_in_the_language_of_the_sender(
    owner: Client,
    s: Scenario,
    doc: dict[str, Any],
    sent: str,
    profile: str,
    expected: str,
    django_capture_on_commit_callbacks: Any,
) -> None:
    """Customer's decision of 25.12.2026: the interface language of the employee who sent it."""
    d = _uploaded(owner, s, doc, _docx(), "a.docx")
    body = {
        "expected_version": d["version"],
        "signers": [{"role": "client", "id": s.client}],
        "language": sent,
    }
    url = f"/api/c/{s.cmp}/documents/{d['id']}/signing"
    assert post(owner, url, body, key()).status_code == 200
    row = DocumentSigner.objects.get(document_id=d["id"])
    assert row.sent_language == (sent if sent in signed_pdf.TEXTS else "")
    UserAccount.objects.filter(pk=row.created_by_user_id).update(language=profile)
    paper = {"file_id": _file(owner), "signed_on": timezone.localdate().isoformat()}
    with (
        mock.patch.object(signed_pdf, "pdf", return_value=signed_pdf.pdf("<p>x</p>")) as made,
        django_capture_on_commit_callbacks(execute=True),
    ):
        assert _act(owner, s, d, str(row.id), "paper", **paper).status_code == 200
    page = made.call_args.args[0]
    assert f'<html lang="{expected}">' in page and signed_pdf.TEXTS[expected]["title"] in page


def test_company_chooses_the_language_of_the_record(
    owner: Client, s: Scenario, doc: dict[str, Any], django_capture_on_commit_callbacks: Any
) -> None:
    """Customer's decision of 25.12.2026: a setting of the company, changed when sending."""
    url = f"/api/c/{s.cmp}/signing-setting"
    assert owner.get(url).json()["setting"] == {"record_language": "", "version": 0}
    viewer, _ = hire(
        owner, s.cmp, "viewer@example.com", [{"type": "grant", "permission": "documents.view"}]
    )
    stranger, _ = hire(owner, s.cmp, "other@example.com", [])
    body = {"record_language": "ru", "expected_version": 0}
    assert viewer.get(url).status_code == 200 and stranger.get(url).status_code == 403
    assert post(viewer, url, body, key()).status_code == 403
    wrong = post(owner, url, {**body, "record_language": "de"}, key())
    assert wrong.status_code == 400
    changed = post(owner, url, body, key())
    assert changed.json()["setting"] == {"record_language": "ru", "version": 1}
    assert post(owner, url, body, key()).status_code == 409
    same = post(owner, url, {**body, "expected_version": 1}, key())
    assert same.json()["error"]["code"] == "NOTHING_CHANGED"
    event = AuditEvent.objects.get(action="document.signing_setting_changed")
    assert (event.before, event.after) == ({"record_language": ""}, {"record_language": "ru"})

    # Offered when sending; what is chosen there wins, nothing chosen takes the setting.
    for chosen, expected in (("th", "th"), ("", "ru")):
        d = _uploaded(owner, s, doc, _docx(), "a.docx")
        shown = _signing(owner, s, d)
        assert (shown["record_language_asked"], shown["record_language"]) == (True, "ru")
        sending = {
            "expected_version": d["version"],
            "signers": [{"role": "client", "id": s.client}],
            "language": chosen,
        }
        sent = post(owner, f"/api/c/{s.cmp}/documents/{d['id']}/signing", sending, key())
        assert sent.status_code == 200
        assert DocumentSigner.objects.get(document_id=d["id"]).sent_language == expected
    # A file sent before the language was kept: the company's one, not that of the profile.
    row = DocumentSigner.objects.get(document_id=d["id"])
    DocumentSigner.objects.filter(pk=row.id).update(sent_language="")
    UserAccount.objects.filter(pk=row.created_by_user_id).update(language="th")
    with mock.patch.object(signed_pdf, "pdf", return_value=signed_pdf.pdf("<p>x</p>")) as made:
        paper = {"file_id": _file(owner), "signed_on": timezone.localdate().isoformat()}
        with django_capture_on_commit_callbacks(execute=True):
            assert _act(owner, s, d, str(row.id), "paper", **paper).status_code == 200
    assert '<html lang="ru">' in made.call_args.args[0]
