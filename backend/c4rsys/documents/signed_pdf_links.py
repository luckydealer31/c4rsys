"""Sending the sealed PDF to the client (ТЗ § 18.3.11; customer's decisions П-3 and П-4 of
24.12.2026): a letter with a link to download the file, valid for 30 days; the file itself is not
in the letter. The company may send a new link, the former one of the signer then stops working.

By itself the letter goes to a client who confirmed an address when signing (a personal link or the
cabinet), to that address.
TODO(spec): a client who signed on paper or on the screen confirmed no address, and П-3 speaks of
the client only. PROPOSAL: to them and to a counterparty the company sends the link by a button.
PROPOSAL: a link may be revoked, as the link to sign (§ 18.3.8).
"""

import logging
from datetime import timedelta
from functools import partial
from typing import Any
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from c4rsys.accounts import mail, security
from c4rsys.documents import signing
from c4rsys.documents.models import Document, DocumentSigner, SignedPdf, SignedPdfLink
from c4rsys.platform import audit, errors, suspension
from c4rsys.platform.commands import CommandContext

logger = logging.getLogger(__name__)

LINK_DAYS = 30
PROCESS = "documents.signed_pdf"
State = SignedPdfLink.State
Role = DocumentSigner.Role


def _create(item: SignedPdf, signer: DocumentSigner, email: str, by: UUID | None) -> SignedPdfLink:
    """Only the hash of the token is kept, so the letter goes right after the commit."""
    token, token_hash = security.new_token()
    link = SignedPdfLink.objects.create(
        company_id=item.company_id,
        signed_pdf=item,
        signer=signer,
        token_hash=token_hash,
        email=email,
        expires_at=timezone.now() + timedelta(days=LINK_DAYS),
        created_by_user_id=by,
    )
    url = f"{settings.C4R_PUBLIC_URL.rstrip('/')}/signed/{token}"
    transaction.on_commit(
        partial(_mail, link.id, email, item.company.display_name, item.document.title, url),
        robust=True,
    )
    return link


def _mail(link_id: UUID, email: str, company: str, title: str, url: str) -> None:
    if mail.send_signed_pdf_link(email, company, title, url, LINK_DAYS):
        SignedPdfLink.objects.filter(pk=link_id).update(mailed_at=timezone.now())


def _sent(link: SignedPdfLink) -> dict[str, Any]:
    return {
        "signer": str(link.signer_id),
        "version": link.signed_pdf.document_version.number,
        "email": link.email,
        "expires_at": link.expires_at.isoformat(),
    }


def send_to_clients(item_id: UUID) -> None:
    """Called once, when the file is made. A failure leaves the file as it is: the company sees
    that nothing was sent and sends the link itself."""
    try:
        with transaction.atomic():
            item = SignedPdf.objects.select_related("company", "document", "document_version").get(
                pk=item_id
            )
            for signer in DocumentSigner.objects.filter(
                document_version=item.document_version, role=Role.CLIENT
            ).exclude(confirmed_contact=""):
                link = _create(item, signer, signer.confirmed_contact, None)
                audit.record(
                    "document.signed_pdf_link_sent",
                    object_type="document",
                    object_id=item.document_id,
                    company_id=item.company_id,
                    system_process=PROCESS,
                    after=_sent(link),
                )
    except Exception:
        logger.exception("The links to signed document %s were not sent", item_id)


# --- The company ---------------------------------------------------------------------------------


def active(signer: DocumentSigner) -> SignedPdfLink | None:
    return SignedPdfLink.objects.filter(signer=signer, state=State.ACTIVE).first()


def emails_of(d: Document, signer: DocumentSigner) -> list[str]:
    """The address confirmed when signing and those of the working card (§ 18.3.9)."""
    if signer.role == Role.COMPANY:
        return []
    found = signing.emails_of(d, signer)
    own = signer.confirmed_contact
    return [own, *(x for x in found if x != own)] if own else found


def _revoke(ctx: CommandContext, d: Document, link: SignedPdfLink, why: str) -> None:
    link.state = State.REVOKED
    link.revoked_at = timezone.now()
    link.save(update_fields=["state", "revoked_at"])
    ctx.audit(
        "document.signed_pdf_link_revoked",
        object_type="document",
        object_id=d.id,
        after={"signer": str(link.signer_id), "email": link.email, "why": why},
    )


def send(ctx: CommandContext, d: Document, signer: DocumentSigner, email: str) -> None:
    item = (
        SignedPdf.objects.select_related("company", "document", "document_version")
        .filter(document_version_id=signer.document_version_id, state=SignedPdf.State.READY)
        .first()
    )
    if item is None:
        raise errors.business_rule("SIGNED_PDF_NOT_READY")
    if signer.role == Role.COMPANY:
        raise errors.business_rule("SIGNER_SIGNS_IN_APP")
    if email not in emails_of(d, signer):
        raise errors.validation_error("email", code="SIGNER_EMAIL_NOT_IN_CARD")
    current = active(signer)
    if current is not None:
        _revoke(ctx, d, current, "sent_again")
    link = _create(item, signer, email, ctx.actor.user_id)
    ctx.audit(
        "document.signed_pdf_link_sent",
        object_type="document",
        object_id=d.id,
        after=_sent(link),
    )


def revoke(ctx: CommandContext, d: Document, signer: DocumentSigner) -> None:
    current = active(signer)
    if current is None:
        raise errors.business_rule("SIGNING_LINK_NOT_ACTIVE")
    _revoke(ctx, d, current, "revoked")


def payload(link: SignedPdfLink | None) -> dict[str, Any] | None:
    if link is None:
        return None
    return {
        "email": link.email,
        "expires_at": link.expires_at.isoformat(),
        "expired": timezone.now() > link.expires_at,
        "mailed_at": link.mailed_at.isoformat() if link.mailed_at else None,
    }


# --- The person with the link --------------------------------------------------------------------


def by_token(token: str) -> SignedPdfLink:
    """An unknown token answers as not found; a revoked or expired link says so. The links of a
    company blocked by the system are suspended (§ 24.2.2)."""
    link = (
        SignedPdfLink.objects.select_related(
            "company",
            "signed_pdf__document",
            "signed_pdf__document_version__file",
            "signed_pdf__file",
        )
        .filter(token_hash=security.token_hash(token))
        .first()
    )
    if link is None:
        raise errors.not_found()
    if link.state == State.REVOKED:
        raise errors.business_rule("SIGNING_LINK_REVOKED")
    if timezone.now() > link.expires_at:
        raise errors.business_rule("SIGNING_LINK_EXPIRED")
    if suspension.company_suspended(link.company_id):
        raise errors.business_rule("SIGNING_LINK_SUSPENDED")
    return link


def page(link: SignedPdfLink) -> dict[str, Any]:
    """Only this file: nothing of the order, the cards or other documents (§ 18.3.10). When it is
    the record alone, the signed file is given beside it (PROPOSAL: the record says nothing
    without the file it is about)."""
    item = link.signed_pdf
    return {
        "company": link.company.display_name,
        "title": item.document.title,
        "number": item.document.number,
        "version_number": item.document_version.number,
        "expires_at": link.expires_at.isoformat(),
        "timezone": link.company.timezone,
        "original": (item.document_version.file_name or None) if item.separate else None,
        "separate": item.separate,
    }


def journal_read(link: SignedPdfLink, file_id: UUID) -> None:
    """§ 24.4.1: the person has no account here, the link is the actor."""
    item = link.signed_pdf
    audit.record(
        "document.file_viewed",
        object_type="document",
        object_id=item.document_id,
        company_id=link.company_id,
        system_process="signed_pdf_link",
        after={"by": "signer", "signer": str(link.signer_id), "file": str(file_id)},
    )
