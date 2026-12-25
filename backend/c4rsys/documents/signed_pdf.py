"""The sealed PDF of a signed document (decisions П-1…П-10 of 24.12.2026).

* When the last signer of a version signs, the version gets one PDF: the content exactly as it was
  signed (§ 18.3.5), the signing record and the electronic seal (`seal`).
* An uploaded PDF gets the record as its last pages. A DOCX, XLSX or photo gets a separate sealed
  record with the fingerprint of the file (П-8).
  TODO(spec): a PDF that cannot take new pages (broken, or signed electronically by others) is not
  named in П-8. PROPOSAL: a separate record, as for the other types.
* A document signed before gets the file by a button only, with the date it was made (П-10).
* The record of a document by a template is in the language of the template. That of an uploaded
  file — in the language chosen when it was sent for signing: the main one of the company is
  offered, or that of the sender while the company has none (customer's decisions of 25.12.2026).
* The file is made right after the answer is saved. A failure is kept with the row and tried again
  by `manage.py seal_documents` on the schedule; the signature itself stays in any case.
* The email in the record is partly hidden, as both sides see the file (П-5); no IP address (П-6).
"""

import base64
import hashlib
import logging
from datetime import datetime, timedelta
from functools import partial
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import transaction
from django.db.models import F
from django.utils import timezone
from django.utils.html import escape

from c4rsys.accounts import services as accounts
from c4rsys.documents import seal
from c4rsys.documents.models import Document, DocumentSigner, DocumentVersion, SignedPdf
from c4rsys.files import services as files
from c4rsys.platform import errors, jobs
from c4rsys.platform.commands import CommandContext
from c4rsys.platform.models import AuditEvent

logger = logging.getLogger(__name__)

PROCESS = "document_sealing"
MAX_ATTEMPTS = 10  # PROPOSAL: then an employee tries again by the button
# The schedule leaves a row alone while the request that made it is still at work.
SETTLE = timedelta(minutes=1)
NOT_CONFIGURED = "seal_not_configured"

TEXTS: dict[str, dict[str, str]] = {
    "en": {
        "title": "Signing record",
        "company": "Company",
        "document": "Document",
        "version": "version",
        "sent": "Sent for signing",
        "done": "Signed by all",
        "who": "Who",
        "when": "When",
        "way": "How",
        "contact": "Confirmed address",
        "role_company": "Company",
        "role_client": "Client",
        "role_counterparty": "Counterparty",
        "signed": "signed",
        "in_app": "in c4rsys, a code to the email",
        "link": "by a personal link, a code to the email",
        "on_screen": "on the screen of an employee’s device",
        "paper": "on paper, a scan is kept in c4rsys",
        "entered": "entered",
        "comment": "Comment",
        "signature": "Signature",
        "hash": "Fingerprint of the content (SHA-256)",
        "made": "File made",
        "file": "File",
        "file_hash": "Fingerprint of the file (SHA-256)",
        "within": "The signed file is on the pages before this record.",
        "apart": "The signed file is kept separately and is not changed. This record "
        "belongs to the file with the fingerprint given below.",
        "check": "Anyone can check this file at",
        "note": "The file is sealed by c4rsys: a change made after signing shows when the seal is "
        "checked. The seal confirms that the file is unchanged and does not replace a special "
        "signature where the law of a country requires one.",
    },
    "ru": {
        "title": "Лист подписания",
        "company": "Компания",
        "document": "Документ",
        "version": "версия",
        "sent": "Отправлен на подписание",
        "done": "Подписан всеми",
        "who": "Кто",
        "when": "Когда",
        "way": "Способ",
        "contact": "Подтверждённый адрес",
        "role_company": "Компания",
        "role_client": "Клиент",
        "role_counterparty": "Контрагент",
        "signed": "подписано",
        "in_app": "в c4rsys, код на почту",
        "link": "по персональной ссылке, код на почту",
        "on_screen": "на экране устройства сотрудника",
        "paper": "на бумаге, скан хранится в c4rsys",
        "entered": "внесено",
        "comment": "Комментарий",
        "signature": "Подпись",
        "hash": "Отпечаток содержания (SHA-256)",
        "made": "Файл создан",
        "file": "Файл",
        "file_hash": "Отпечаток файла (SHA-256)",
        "within": "Подписанный файл — на страницах перед этим листом.",
        "apart": "Подписанный файл хранится отдельно и не изменён. Лист относится к "
        "файлу с отпечатком, указанным ниже.",
        "check": "Проверить этот файл может любой человек на странице",
        "note": "Файл запечатан c4rsys: изменение после подписания видно при проверке печати. "
        "Печать подтверждает неизменность файла и не заменяет специальную подпись, если её "
        "требует закон страны.",
    },
    "th": {
        "title": "บันทึกการลงนาม",
        "company": "บริษัท",
        "document": "เอกสาร",
        "version": "ฉบับที่",
        "sent": "ส่งให้ลงนาม",
        "done": "ลงนามครบแล้ว",
        "who": "ผู้ลงนาม",
        "when": "เวลา",
        "way": "วิธี",
        "contact": "อีเมลที่ยืนยัน",
        "role_company": "บริษัท",
        "role_client": "ลูกค้า",
        "role_counterparty": "คู่ค้า",
        "signed": "ลงนามแล้ว",
        "in_app": "ใน c4rsys ด้วยรหัสทางอีเมล",
        "link": "ผ่านลิงก์ส่วนตัว ด้วยรหัสทางอีเมล",
        "on_screen": "บนหน้าจออุปกรณ์ของพนักงาน",
        "paper": "บนกระดาษ มีสำเนาสแกนใน c4rsys",
        "entered": "บันทึกเมื่อ",
        "comment": "ความคิดเห็น",
        "signature": "ลายมือชื่อ",
        "hash": "ลายนิ้วมือของเนื้อหา (SHA-256)",
        "made": "สร้างไฟล์เมื่อ",
        "file": "ไฟล์",
        "file_hash": "ลายนิ้วมือของไฟล์ (SHA-256)",
        "within": "ไฟล์ที่ลงนามอยู่ในหน้าก่อนบันทึกนี้",
        "apart": "ไฟล์ที่ลงนามเก็บแยกไว้และไม่ถูกแก้ไข บันทึกนี้เป็นของไฟล์ที่มีลายนิ้วมือตามด้านล่าง",
        "check": "ทุกคนสามารถตรวจสอบไฟล์นี้ได้ที่",
        "note": "ไฟล์นี้ประทับตราโดย c4rsys: หากมีการแก้ไขหลังลงนาม จะเห็นได้เมื่อตรวจสอบตราประทับ "
        "ตราประทับยืนยันว่าไฟล์ไม่ถูกแก้ไข และไม่ใช้แทนลายมือชื่อพิเศษที่กฎหมายกำหนด",
    },
}

CSS = """
@page { size: A4; margin: 18mm 16mm 20mm 18mm;
  @bottom-left { content: element(foot); vertical-align: middle; }
  @bottom-right { content: counter(page) " / " counter(pages); vertical-align: middle;
    font: 8pt 'Noto Sans', 'Noto Sans Thai', sans-serif; color: #666; } }
body { font: 9.5pt/1.45 'Noto Sans', 'Noto Sans Thai', sans-serif; color: #111; }
.foot { position: running(foot); font-size: 8pt; color: #666; }
h1 { font-size: 15pt; margin: 0 0 6pt; }
h2 { font-size: 11.5pt; margin: 12pt 0 4pt; break-after: avoid; }
h3 { font-size: 10pt; margin: 10pt 0 4pt; break-after: avoid; }
p { margin: 4pt 0; }
body { overflow-wrap: break-word; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0; }
th, td { border: .6pt solid #999; padding: 3pt 5pt; text-align: left; vertical-align: top; }
th { background: #f3f4f6; }
tr { break-inside: avoid; }
.record { break-before: page; }
.record table { table-layout: fixed; font-size: 8.5pt; }
.record th, .record td { box-sizing: border-box; }
.record td p { margin: 0 0 2pt; }
.drawn { max-width: 100%; max-height: 25mm; }
.hash { font-family: monospace; font-size: 8pt; }
.note { margin-top: 14pt; color: #444; font-size: 8.5pt; }
"""


# --- Asking for the file -------------------------------------------------------------------------


def _signed_by_all(version: DocumentVersion) -> bool:
    states = set(
        DocumentSigner.objects.filter(document_version=version).values_list("state", flat=True)
    )
    return states == {DocumentSigner.State.SIGNED}


def after_answer(signer: DocumentSigner) -> None:
    """Called with every answer, inside its transaction and with the document locked."""
    if signer.state != DocumentSigner.State.SIGNED:
        return
    version = signer.document_version
    if not _signed_by_all(version):
        return
    item, created = SignedPdf.objects.get_or_create(
        document_version=version,
        defaults={"company_id": signer.company_id, "document_id": signer.document_id},
    )
    if created:
        transaction.on_commit(partial(make, item.id), robust=True)


def ask(ctx: CommandContext, d: Document, number: int) -> None:
    """An employee asks for a file: one that was not made, or of a version signed before the files
    were made by themselves (П-10). To the client of the latter nothing is sent by itself: П-10
    says not to touch such documents (PROPOSAL: the company sends the link by the button)."""
    item = (
        SignedPdf.objects.select_for_update()
        .filter(document=d, document_version__number=number)
        .first()
    )
    if item is None:
        version = DocumentVersion.objects.filter(document=d, number=number).first()
        if version is None:
            raise errors.not_found()
        if not _signed_by_all(version):
            raise errors.business_rule("SIGNED_PDF_NOT_SIGNED")
        item = SignedPdf(company_id=d.company_id, document=d, document_version=version, late=True)
    if item.state == SignedPdf.State.READY:
        raise errors.business_rule("SIGNED_PDF_READY")
    item.state = SignedPdf.State.MAKING
    item.attempts = 0
    item.save()
    ctx.audit(
        "document.signed_pdf_asked", object_type="document", object_id=d.id, after={"v": number}
    )
    transaction.on_commit(partial(make, item.id), robust=True)


# --- Making --------------------------------------------------------------------------------------


def make(item_id: UUID) -> bool:
    """Makes the file in its own transaction; a failure is kept with the row and logged."""
    try:
        with transaction.atomic():
            done = _make(item_id)
        if done and not SignedPdf.objects.filter(pk=item_id, late=True).exists():
            from c4rsys.documents import signed_pdf_links

            signed_pdf_links.send_to_clients(item_id)
        return done
    except seal.NotConfigured:
        # Not an error of the document: it is made once the key is set, however long it takes.
        logger.warning("No key of the seal (C4R_SEAL_KEY): signed document %s waits", item_id)
        SignedPdf.objects.filter(pk=item_id).update(
            state=SignedPdf.State.FAILED, last_error=NOT_CONFIGURED
        )
    except Exception as exc:
        logger.exception("The PDF of signed document %s was not made", item_id)
        SignedPdf.objects.filter(pk=item_id).update(
            state=SignedPdf.State.FAILED,
            attempts=F("attempts") + 1,
            last_error=type(exc).__name__[:100],
        )
    return False


def _sealed(item: SignedPdf) -> tuple[seal.Sealed, str, bool]:
    """The sealed file, the fingerprint of what was signed and whether it is the record alone."""
    version = item.document_version
    if version.file is None:
        digest = hashlib.sha256(version.content.encode()).hexdigest()
        return seal.seal(pdf(page(item, digest))), digest, False
    original = files.content(version.file)
    digest = hashlib.sha256(original).hexdigest()
    if digest != version.file.sha256:
        raise ValueError("The stored file is not the one that was signed")
    if version.file.content_type == "application/pdf":
        try:
            whole = seal.seal(seal.append(original, pdf(page(item, digest))))
            if seal.state_of(whole.content) == "whole":
                return whole, digest, False
        except seal.NotConfigured:
            raise
        except Exception as exc:  # whatever is wrong in a PDF made elsewhere ends here
            logger.info("Document %s takes no pages: %s", item.document_id, type(exc).__name__)
    return seal.seal(pdf(page(item, digest, separate=True))), digest, True


def _make(item_id: UUID) -> bool:
    item = (
        SignedPdf.objects.select_for_update(skip_locked=True, of=("self",))
        .select_related("company", "document", "document__template", "document_version__file")
        .exclude(state=SignedPdf.State.READY)
        .filter(pk=item_id)
        .first()
    )
    if item is None:
        return False
    sealed, digest, item.separate = _sealed(item)
    stored = files.store(
        purpose=files.SIGNED_DOCUMENT,
        uploaded_by=files.SYSTEM,
        content=sealed.content,
        content_type="application/pdf",
    )
    files.checked(stored)
    files.attach_to_company(stored.id, item.company_id)
    item.file = stored
    item.state = SignedPdf.State.READY
    item.content_sha256 = digest
    item.certificate = sealed.certificate
    item.last_error = ""
    item.made_at = timezone.now()
    item.save()
    AuditEvent.objects.create(
        company_id=item.company_id,
        system_process=PROCESS,
        action="document.signed_pdf_made",
        object_type="document",
        object_id=str(item.document_id),
        after={
            "version": item.document_version.number,
            "file": str(stored.id),
            "sha256": stored.sha256,
            "certificate": sealed.certificate,
            "separate": item.separate,
        },
    )
    return True


def make_pending() -> int:
    """The files that were not made at once (`manage.py seal_documents`, on the schedule)."""
    waiting = (
        SignedPdf.objects.exclude(state=SignedPdf.State.READY)
        .filter(attempts__lt=MAX_ATTEMPTS, created_at__lt=timezone.now() - SETTLE)
        .order_by("created_at")
        .values_list("id", flat=True)
    )
    return sum(
        jobs.isolated(PROCESS, item_id, lambda item_id=item_id: int(make(item_id)))  # type: ignore[misc]
        for item_id in list(waiting)
    )


# --- The page ------------------------------------------------------------------------------------


def _moment(value: datetime, zone: str) -> str:
    local = timezone.localtime(value, ZoneInfo(zone or "UTC"))
    offset = local.utcoffset() or timedelta()
    minutes = int(offset.total_seconds()) // 60
    hours, rest = divmod(abs(minutes), 60)
    shift = f"{'-' if minutes < 0 else '+'}{hours}" + (f":{rest:02d}" if rest else "")
    return f"{local:%d.%m.%Y %H:%M} (UTC{shift if minutes else ''})"


def _row(signer: DocumentSigner, t: dict[str, str], zone: str) -> str:
    from c4rsys.documents import signing

    when = _moment(signer.decided_at, zone) if signer.decided_at else ""
    if signer.paper_signed_on is not None:
        when = f"{signer.paper_signed_on:%d.%m.%Y}<br>{t['entered']}: {when}"
    who = f"<p>{escape(signer.name)}</p>"
    if signer.comment:
        who += f"<p>{t['comment']}: {escape(signer.comment)}</p>"
    way = t[signer.method]
    if signer.signature_file is not None:
        image = base64.b64encode(files.content(signer.signature_file)).decode()
        way += f'<br><img class="drawn" alt="{t["signature"]}" src="data:image/png;base64,{image}">'
    contact = escape(signing.masked(signer.confirmed_contact)) if signer.confirmed_contact else "—"
    return (
        f"<tr><td>{t[f'role_{signer.role}']}</td><td>{who}</td><td>{t['signed']}<br>{when}</td>"
        f"<td>{way}</td><td>{contact}</td></tr>"
    )


def _language(item: SignedPdf) -> str:
    """PROPOSAL: a file sent before the language was kept takes the main one of the company, then
    that of the sender's profile."""
    from c4rsys.documents import signing

    d, version = item.document, item.document_version
    if version.file_id is None:
        found = d.template.language if d.template is not None else ""
    else:
        signer = DocumentSigner.objects.filter(document_version=version).order_by("id").first()
        found = signer.sent_language if signer is not None else ""
        found = found or signing.setting_of(item.company_id).record_language
        if not found and signer is not None:
            sender = accounts.get_user(signer.created_by_user_id)
            found = sender.language if sender is not None else ""
    return found if found in TEXTS else "en"


def check_url() -> str:
    """The page where anybody checks the file (П-9). PROPOSAL: printed in the record, so whoever
    holds the file knows where to go."""
    return f"{settings.C4R_PUBLIC_URL.rstrip('/')}/check"


def page(item: SignedPdf, digest: str, *, separate: bool = False) -> str:
    """The content of the signed version, already safe HTML (`templates.render`), and the signing
    record in the language of the template; of an uploaded file — the record alone."""
    d, version = item.document, item.document_version
    language = _language(item)
    t, zone = TEXTS[language], item.company.timezone
    signers = list(
        DocumentSigner.objects.filter(document_version=version)
        .select_related("signature_file")
        .order_by("created_at", "id")
    )
    answers = [x.decided_at for x in signers if x.decided_at is not None]
    title = f"{escape(d.title)} · № {d.number} · {t['version']} {version.number}"
    uploaded = ""
    if version.file_id is not None:
        name = f"<br>{t['file']}: {escape(version.file_name)}" if version.file_name else ""
        uploaded = f"{name}</p><p>{t['apart' if separate else 'within']}"
    # The widths are given: a long word of a name or a comment does not squeeze the other columns.
    columns = (("", 14), (t["who"], 22), (t["when"], 20), (t["way"], 23), (t["contact"], 21))
    head = "".join(f'<th style="width: {width}%">{name}</th>' for name, width in columns)
    return (
        f'<html lang="{language}"><head><title>{escape(d.title)} № {d.number}</title>'
        f'<style>{CSS}</style></head><body><div class="foot">{title}</div>{version.content}'
        f'<section class="record"><h1>{t["title"]}</h1>'
        f"<p>{t['company']}: {escape(item.company.display_name)}<br>{t['document']}: {title}"
        f"{uploaded}</p>"
        f"<p>{t['sent']}: {_moment(min(x.created_at for x in signers), zone)}<br>"
        f"{t['done']}: {_moment(max(answers), zone)}<br>"
        f"{t['made']}: {_moment(timezone.now(), zone)}</p>"
        f"<table><thead><tr>{head}</tr></thead><tbody>"
        + "".join(_row(x, t, zone) for x in signers)
        + f"</tbody></table><p>{t['file_hash' if version.file_id else 'hash']}:<br>"
        f'<span class="hash">{digest}</span></p>'
        f'<p class="note">{t["note"]}</p>'
        f'<p class="note">{t["check"]}: {escape(check_url())}</p></section></body></html>'
    )


def pdf(html: str) -> bytes:
    """Nothing outside the page is read: only the drawn signatures held in it as data."""
    from weasyprint import HTML
    from weasyprint.urls import URLFetcher

    fetcher = URLFetcher(allowed_protocols=("data",), allow_redirects=False)
    result: bytes = HTML(string=html, url_fetcher=fetcher).write_pdf()
    return result


# --- Reading and checking ------------------------------------------------------------------------


def of_versions(d: Document) -> dict[UUID, SignedPdf]:
    return {x.document_version_id: x for x in SignedPdf.objects.filter(document=d)}


def not_asked(d: Document, made: dict[UUID, SignedPdf]) -> set[UUID]:
    """The versions signed by everyone that have no file and get it by the button (П-10)."""
    states: dict[UUID, set[str]] = {}
    for version, state in DocumentSigner.objects.filter(document=d).values_list(
        "document_version_id", "state"
    ):
        states.setdefault(version, set()).add(state)
    return {v for v, x in states.items() if x == {DocumentSigner.State.SIGNED} and v not in made}


def payload(item: SignedPdf | None) -> dict[str, Any] | None:
    if item is None:
        return None
    return {
        "state": item.state,
        "file_id": str(item.file_id) if item.file_id else None,
        "separate": item.separate,
        "made_at": item.made_at.isoformat() if item.made_at else None,
    }


def check(company_id: UUID | None, content: bytes) -> tuple[str, DocumentVersion | None]:
    """What a file someone holds is: `same` — exactly the file made here, with its version;
    `original` — exactly the uploaded file that was signed: the fingerprint of the record is its;
    `changed` — it was sealed and then changed; `foreign` — sealed and whole, but not made in this
    company; `not_sealed` — no seal at all. Without a company — in the whole system. The file is
    not kept."""
    made = SignedPdf.objects.filter(state=SignedPdf.State.READY)
    if company_id is not None:
        made = made.filter(company_id=company_id)
    digest = hashlib.sha256(content).hexdigest()
    found = (
        made.select_related("document_version", "document_version__document")
        .filter(file__sha256=digest)
        .first()
    )
    if found is not None:
        return "same", found.document_version
    signed = (
        made.select_related("document_version", "document_version__document")
        .filter(document_version__file__isnull=False, content_sha256=digest)
        .order_by("-made_at")
        .first()
    )
    if signed is not None:
        return "original", signed.document_version
    return {"none": "not_sealed", "broken": "changed", "whole": "foreign"}[
        seal.state_of(content)
    ], None


def check_by_anybody(content: bytes) -> dict[str, Any]:
    """The public check (decision П-9 of 24.12.2026): the person has no account.
    TODO(spec): what the page tells besides the result is not said. PROPOSAL: of the signed file —
    the company, the number, the version and the date, all printed in the file itself. Of an
    uploaded original — nothing: anybody may hold a blank form, and who signed it is not told."""
    result, version = check(None, content)
    if result != "same" or version is None:
        return {"result": result, "document": None}
    item = SignedPdf.objects.select_related("company", "document").get(document_version=version)
    return {
        "result": result,
        "document": {
            "company": item.company.display_name,
            "number": item.document.number,
            "version": version.number,
            "made_at": item.made_at.isoformat() if item.made_at else None,
        },
    }
