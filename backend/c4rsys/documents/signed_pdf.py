"""The sealed PDF of a signed document (decisions П-1…П-10 of 24.12.2026).

* When the last signer of a version signs, the version gets one PDF: the content exactly as it was
  signed (§ 18.3.5), the signing record and the electronic seal (`seal`).
* Only documents made by a template: an uploaded file (П-8) and documents signed before (П-10) are
  the next parts of the work.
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

from django.db import transaction
from django.db.models import F
from django.utils import timezone
from django.utils.html import escape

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


def after_answer(signer: DocumentSigner) -> None:
    """Called with every answer, inside its transaction and with the document locked."""
    if signer.state != DocumentSigner.State.SIGNED:
        return
    version = signer.document_version
    if not version.content:
        return  # TODO(П-8): an uploaded file, the next part of the work
    others = DocumentSigner.objects.filter(document_version=version)
    if others.exclude(state=DocumentSigner.State.SIGNED).exists():
        return
    item, created = SignedPdf.objects.get_or_create(
        document_version=version,
        defaults={"company_id": signer.company_id, "document_id": signer.document_id},
    )
    if created:
        transaction.on_commit(partial(make, item.id), robust=True)


def retry(ctx: CommandContext, d: Document, number: int) -> None:
    """An employee asks for a file that was not made."""
    item = (
        SignedPdf.objects.select_for_update()
        .filter(document=d, document_version__number=number)
        .first()
    )
    if item is None:
        raise errors.not_found()
    if item.state == SignedPdf.State.READY:
        raise errors.business_rule("SIGNED_PDF_READY")
    item.state = SignedPdf.State.MAKING
    item.attempts = 0
    item.save(update_fields=["state", "attempts"])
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
        if done:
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


def _make(item_id: UUID) -> bool:
    item = (
        SignedPdf.objects.select_for_update(skip_locked=True, of=("self",))
        .select_related("company", "document", "document__template", "document_version")
        .exclude(state=SignedPdf.State.READY)
        .filter(pk=item_id)
        .first()
    )
    if item is None:
        return False
    digest = hashlib.sha256(item.document_version.content.encode()).hexdigest()
    sealed = seal.seal(pdf(page(item, digest)))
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


def page(item: SignedPdf, digest: str) -> str:
    """The content of the signed version, already safe HTML (`templates.render`), and the signing
    record in the language of the template."""
    d, version = item.document, item.document_version
    language = d.template.language if d.template is not None else ""
    if language not in TEXTS:
        language = "en"
    t, zone = TEXTS[language], item.company.timezone
    signers = list(
        DocumentSigner.objects.filter(document_version=version)
        .select_related("signature_file")
        .order_by("created_at", "id")
    )
    answers = [x.decided_at for x in signers if x.decided_at is not None]
    title = f"{escape(d.title)} · № {d.number} · {t['version']} {version.number}"
    # The widths are given: a long word of a name or a comment does not squeeze the other columns.
    columns = (("", 14), (t["who"], 22), (t["when"], 20), (t["way"], 23), (t["contact"], 21))
    head = "".join(f'<th style="width: {width}%">{name}</th>' for name, width in columns)
    return (
        f'<html lang="{language}"><head><title>{escape(d.title)} № {d.number}</title>'
        f'<style>{CSS}</style></head><body><div class="foot">{title}</div>{version.content}'
        f'<section class="record"><h1>{t["title"]}</h1>'
        f"<p>{t['company']}: {escape(item.company.display_name)}<br>{t['document']}: {title}</p>"
        f"<p>{t['sent']}: {_moment(min(x.created_at for x in signers), zone)}<br>"
        f"{t['done']}: {_moment(max(answers), zone)}</p>"
        f"<table><thead><tr>{head}</tr></thead><tbody>"
        + "".join(_row(x, t, zone) for x in signers)
        + f'</tbody></table><p>{t["hash"]}:<br><span class="hash">{digest}</span></p>'
        f'<p class="note">{t["note"]}</p></section></body></html>'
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


def payload(item: SignedPdf | None) -> dict[str, Any] | None:
    if item is None:
        return None
    return {
        "state": item.state,
        "file_id": str(item.file_id) if item.file_id else None,
        "made_at": item.made_at.isoformat() if item.made_at else None,
    }


def check(company_id: UUID, content: bytes) -> tuple[str, DocumentVersion | None]:
    """What a file someone holds is: `same` — exactly the file made here, with its version;
    `changed` — it was sealed and then changed; `foreign` — sealed and whole, but not made in this
    company; `not_sealed` — no seal at all. The file is not kept."""
    found = (
        SignedPdf.objects.select_related("document_version", "document_version__document")
        .filter(company_id=company_id, file__sha256=hashlib.sha256(content).hexdigest())
        .first()
    )
    if found is not None:
        return "same", found.document_version
    return {"none": "not_sealed", "broken": "changed", "whole": "foreign"}[
        seal.state_of(content)
    ], None
