"""The public check of a signed file (customer's decision П-9 of 24.12.2026)."""

from typing import Any
from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client

from c4rsys.documents import seal, signed_pdf
from c4rsys.documents.models import SignedPdf
from c4rsys.files.models import StoredFile
from c4rsys.platform import ratelimit
from c4rsys.platform.models import AuditEvent
from tests.documents.test_signed_pdf import _version, key_of_seal
from tests.documents.test_signed_uploads import _docx, _on_paper, _read, _uploaded
from tests.documents.test_signing import doc
from tests.rentals.scenario import Scenario

__all__ = ["doc", "key_of_seal"]  # fixtures of the signing tests

pytestmark = pytest.mark.django_db

URL = "/api/check-signed"


def _ask(content: bytes) -> dict[str, Any]:
    """Somebody without an account."""
    answer = Client().post(URL, {"file": SimpleUploadedFile("x.pdf", content)})
    assert answer.status_code == 200, answer.content
    found: dict[str, Any] = answer.json()["check"]
    return found


def test_anybody_checks_a_signed_file(
    owner: Client, s: Scenario, doc: dict[str, Any], django_capture_on_commit_callbacks: Any
) -> None:
    original = signed_pdf.pdf("<p>Contract</p>")
    d = _uploaded(owner, s, doc, original, "contract.pdf")
    html: list[str] = []
    real = signed_pdf.pdf

    def kept(page: str) -> bytes:
        html.append(page)
        return real(page)

    with mock.patch.object(signed_pdf, "pdf", side_effect=kept):
        _on_paper(owner, s, d, django_capture_on_commit_callbacks)
    # The record says where to check the file.
    assert signed_pdf.check_url().endswith("/check") and signed_pdf.check_url() in html[0]

    content = _read(owner, _version(owner, s, d)["signed_pdf"]["file_id"])
    before = (StoredFile.objects.count(), AuditEvent.objects.count())
    item = SignedPdf.objects.select_related("company").get()
    assert item.made_at is not None
    assert _ask(content) == {
        "result": "same",
        "document": {
            "company": item.company.display_name,
            "number": d["number"],
            "version": 1,
            "made_at": item.made_at.isoformat(),
        },
    }
    # Of the original nothing is told but that it was signed.
    assert _ask(original) == {"result": "original", "document": None}
    changed = bytearray(content)
    changed[content.index(b"stream") + 40] ^= 1
    assert _ask(bytes(changed)) == {"result": "changed", "document": None}
    assert _ask(content + b"\n% added")["result"] == "changed"
    # Another certificate with the same words in it does not make the file ours.
    assert _ask(seal.seal(real("<p>x</p>")).content) == {"result": "foreign", "document": None}
    for other in (real("<p>x</p>"), _docx(), b"text", b"%PDF-1.4 /ByteRange"):
        assert _ask(other)["result"] in ("not_sealed", "changed")
    assert _ask(_docx())["result"] == "not_sealed"
    # Nothing is kept.
    assert (StoredFile.objects.count(), AuditEvent.objects.count()) == before


def test_limits_of_the_public_check(settings: Any) -> None:
    guest = Client()
    assert guest.get(URL).status_code == 405
    assert guest.post(URL).json()["error"]["code"] == "FIELD_REQUIRED"
    with mock.patch("c4rsys.files.services.MAX_DOCUMENT_BYTES", 10):
        big = guest.post(URL, {"file": SimpleUploadedFile("x.pdf", b"x" * 11)})
    assert big.json()["error"]["code"] == "FILE_TOO_LARGE"
    # A page of another site cannot send files for the visitor.
    strict = Client(enforce_csrf_checks=True)
    assert strict.post(URL, {"file": SimpleUploadedFile("x.pdf", b"x")}).status_code == 403
    with mock.patch.dict(ratelimit.LIMITS, {"file_check": 0}):
        limited = guest.post(URL, {"file": SimpleUploadedFile("x.pdf", b"x")})
    assert limited.status_code == 429 and limited.json()["error"]["code"] == "IP_RATE_LIMITED"
