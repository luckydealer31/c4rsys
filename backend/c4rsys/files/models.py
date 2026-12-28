"""Details of an uploaded file (A10). The content lives outside PostgreSQL under its id."""

from django.db import models
from django.db.models import Q
from django.utils import timezone

from c4rsys.platform.ids import uuid7


class StoredFile(models.Model):
    """A file is closed by default (A10): who may read it is decided by its purpose.

    Uploader and company are plain UUIDs: the module does not own accounts or companies.
    """

    class Purpose(models.TextChoices):
        AVATAR = "avatar"  # profile photo (§ 2.1.5)
        COMPANY_LOGO = "company_logo"  # § 3.1.1, § 3.1.5
        ITEM_PHOTO = "item_photo"  # photo of a catalog item (§ 22.4.1)
        IMPORT_FILE = "import_file"  # source file of an import (§ 22.2.4)
        # Invoice, receipt or another document of a warehouse receipt (§ 11.2.8).
        WAREHOUSE_DOCUMENT = "warehouse_document"
        # A file of a company document or of its version (§ 18.1.3).
        COMPANY_DOCUMENT = "company_document"
        # An attachment of a work task (§ 19.1.8; decision З-10).
        TASK_ATTACHMENT = "task_attachment"
        # Photos and videos of an inspection (§ 10.4.2).
        INSPECTION_PHOTO = "inspection_photo"
        INSPECTION_VIDEO = "inspection_video"
        # A signature drawn on the screen of an employee's device (§ 10.2.2, § 18.4.2).
        DOCUMENT_SIGNATURE = "document_signature"
        # The sealed PDF of a signed version of a document, made by the system (decision П-1).
        SIGNED_DOCUMENT = "signed_document"
        # A version of a global document of a vehicle, uploaded by its owner (§ 8.2.3).
        VEHICLE_DOCUMENT = "vehicle_document"
        # A photo or a PDF of a paper of a vehicle, read to fill the card of a new vehicle
        # (customer's decision of 22.11.2026).
        VEHICLE_PAPER = "vehicle_paper"
        # A photo of a receipt of an expense, kept with its draft (customer's decision of
        # 23.11.2026).
        EXPENSE_RECEIPT = "expense_receipt"
        # A slip of a bank transfer that waits to be compared with the account.
        BANK_TRANSFER = "bank_transfer"
        # A document uploaded without saying what it is (§ 25.9.4, stage 5): what is done with it
        # takes a copy of its own.
        INBOX = "inbox"
        # A photo or a PDF of a document of a client, an investor or a counterparty, read to
        # fill a new card and kept with it (customer's decision of 28.11.2026).
        PARTY_PAPER = "party_paper"
        # A photo of a finding of a mechanic (customer's decision of 26.12.2026).
        FINDING_PHOTO = "finding_photo"
        # A photo of a done work of the service (§ 23.2.4; customer's decision of 26.12.2026).
        WORK_PHOTO = "work_photo"

    class State(models.TextChoices):
        """Decision В-8.1: an inspection video is compressed on the server after its upload; until
        then only its original is kept (`processing`). A failed compression keeps the original."""

        READY = "ready"
        PROCESSING = "processing"
        FAILED = "failed"
        # § 24.4.4: a new file is checked before anyone else may read it; a dangerous or
        # unsupported one is blocked: its content is not kept and it is never attached.
        CHECKING = "checking"
        BLOCKED = "blocked"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    purpose = models.CharField(max_length=30, choices=Purpose.choices)
    uploaded_by = models.UUIDField()
    company_id = models.UUIDField(null=True, blank=True)
    content_type = models.CharField(max_length=100)
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)
    created_at = models.DateTimeField(default=timezone.now)
    # The content was removed by its retention period (§ 22.2.4); the details stay.
    removed_at = models.DateTimeField(null=True, blank=True)
    state = models.CharField(max_length=12, choices=State.choices, default=State.READY)
    # When a worker took the compression; a stale moment lets another worker take it again.
    processing_started_at = models.DateTimeField(null=True, blank=True)
    # Duration of a video in seconds, measured at the upload (§ 10.4.2).
    duration_seconds = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    # § 24.4.4: why the check blocked the file (a code of `files.checks`).
    blocked_reason = models.CharField(max_length=40, blank=True, default="")
    checked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "stored_file"
        constraints = [
            models.CheckConstraint(condition=Q(size__gt=0), name="stored_file_size_positive"),
        ]

    def __str__(self) -> str:
        return f"{self.purpose}:{self.id}"
