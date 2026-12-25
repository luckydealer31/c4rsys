"""Documents of a company (ТЗ гл. 18; customer's decisions Р-1…Р-11 of 29.10.2026).

* A document belongs to the company and has a title, a kind, a date, a number, an author and the
  state of signing; it may be linked to several objects and seen from each without copies, or
  have no links and live in the registry only (§ 18.1.9–18.1.10).
* The scope of access is set on the document: the whole company or chosen locations and contexts;
  links do not widen it (§ 18.5.3–18.5.4).
* Each change of the content is a new version; the former versions stay (§ 18.1.14, § 18.3.5).
* A term of validity gives one lasting warning some days before the end, until the cause is
  removed: a new version or the archive (§ 18.1.13–18.1.14).
"""

from django.db import models
from django.db.models import F, Q
from django.utils.timezone import now

from c4rsys.companies.models import Company, Location
from c4rsys.platform.ids import uuid7


class DocumentKind(models.Model):
    """A kind of document: a starting one of the system (no company, a code) or the company's
    own (§ 18.1.11)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(
        Company, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    code = models.CharField(max_length=30, blank=True, default="")
    name = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "document_kind"
        constraints = [
            models.CheckConstraint(
                condition=Q(company__isnull=True, name="") & ~Q(code="")
                | Q(company__isnull=False, code="") & ~Q(name=""),
                name="document_kind_system_or_own",
            ),
            models.UniqueConstraint(
                fields=["code"], condition=Q(company__isnull=True), name="document_kind_code_uniq"
            ),
        ]

    def __str__(self) -> str:
        return self.code or self.name


class Document(models.Model):
    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    number = models.PositiveIntegerField()
    title = models.CharField(max_length=300)
    kind = models.ForeignKey(DocumentKind, on_delete=models.PROTECT, related_name="+")
    document_date = models.DateField()
    author_user_id = models.UUIDField()
    # The scope (§ 18.5.4): the whole company, or the listed locations and contexts.
    all_locations = models.BooleanField(default=True)
    valid_until = models.DateField(null=True, blank=True)
    warn_days = models.PositiveIntegerField(null=True, blank=True)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    archive_reason = models.CharField(max_length=1000, blank=True, default="")
    archived_at = models.DateTimeField(null=True, blank=True)
    # «Show to the client»: a document linked to the client's card or operations appears in the
    # personal cabinet (decision Б-2). A document the client signs is shown without it.
    show_to_client = models.BooleanField(default=False)
    # Made by a template: which one and which version of it (§ 18.5.2).
    template = models.ForeignKey(
        "documents.DocumentTemplate",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    template_version = models.PositiveIntegerField(null=True, blank=True)
    # The object the template's data came from, to make the document again (§ 18.5.2).
    source_type = models.CharField(max_length=20, blank=True, default="")
    source_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "document"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="document_company_id_uniq"),
            models.UniqueConstraint(fields=["company", "number"], name="document_number_uniq"),
            models.CheckConstraint(condition=~Q(title=""), name="document_title_not_empty"),
            models.CheckConstraint(
                condition=Q(warn_days__isnull=True) | Q(valid_until__isnull=False),
                name="document_warning_needs_term",
            ),
            models.CheckConstraint(
                condition=Q(state="active") | ~Q(archive_reason=""),
                name="document_archived_has_reason",
            ),
        ]

    def __str__(self) -> str:
        return f"document {self.number}"


class DocumentLocation(models.Model):
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="locations")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")

    class Meta:
        db_table = "document_location"
        constraints = [
            models.UniqueConstraint(fields=["document", "location"], name="document_location_uniq"),
        ]

    def __str__(self) -> str:
        return f"{self.document_id}@{self.location_id}"


class DocumentContext(models.Model):
    """A context of a location chosen as the scope of the document (§ 18.5.4, block 16 B): the
    employee needs the right in that context. A location chosen as a whole stays in
    `DocumentLocation`."""

    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="contexts")
    context = models.ForeignKey(
        "companies.ActivityContext", on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        db_table = "document_context"
        constraints = [
            models.UniqueConstraint(fields=["document", "context"], name="document_context_uniq"),
        ]

    def __str__(self) -> str:
        return f"{self.document_id}@{self.context_id}"


class DocumentVersion(models.Model):
    """One version of the content: an uploaded file or, later, content made by a template
    (§ 18.1.3–18.1.4). Versions are not changed; a change is a new version."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    document = models.ForeignKey(Document, on_delete=models.PROTECT, related_name="versions")
    number = models.PositiveIntegerField()
    file = models.ForeignKey(
        "files.StoredFile", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    file_name = models.CharField(max_length=255, blank=True, default="")
    content = models.TextField(blank=True, default="")
    valid_until = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=1000, blank=True, default="")
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "document_version"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="document_version_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["document", "number"], name="document_version_number_uniq"
            ),
            models.CheckConstraint(
                condition=Q(file__isnull=False) | ~Q(content=""),
                name="document_version_has_content",
            ),
            models.CheckConstraint(
                condition=Q(number__gte=1), name="document_version_number_gte_1"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.document_id} v{self.number}"


class DocumentLink(models.Model):
    """A link of a document to an object of the company (§ 18.1.9)."""

    class ObjectType(models.TextChoices):
        CLIENT = "client"
        COUNTERPARTY = "counterparty"
        VEHICLE = "vehicle"
        ORDER = "order"
        RENTAL = "rental"
        SERVICE_OPERATION = "service_operation"
        DELIVERY = "delivery"
        INSPECTION = "inspection"  # an act of inspection (decision В-8.3)

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    document = models.ForeignKey(Document, on_delete=models.PROTECT, related_name="links")
    object_type = models.CharField(max_length=20, choices=ObjectType.choices)
    object_id = models.UUIDField()
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    removed_at = models.DateTimeField(null=True, blank=True)
    removed_by_user_id = models.UUIDField(null=True, blank=True)

    class Meta:
        db_table = "document_link"
        constraints = [
            models.UniqueConstraint(
                fields=["document", "object_type", "object_id"],
                condition=Q(removed_at__isnull=True),
                name="document_link_active_uniq",
            ),
            models.CheckConstraint(
                condition=Q(removed_at__isnull=True) | Q(removed_at__gte=F("created_at")),
                name="document_link_removed_after",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "object_type", "object_id"], name="document_link_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.document_id}->{self.object_type}:{self.object_id}"


class DocumentTemplate(models.Model):
    """A template: a starting one of the system in its language, or the company's own (§ 18.1.5).
    The content is text with simple formatting and fields `{{source.field}}` and tables
    `{{table:source.collection}}` (§ 18.2.2; decision Р-1). A change makes a new version of the
    template; made documents keep theirs (§ 18.5.2)."""

    class Source(models.TextChoices):
        RENTAL = "rental"
        ORDER = "order"
        SERVICE_OPERATION = "service_operation"
        DELIVERY = "delivery"
        CLIENT = "client"
        VEHICLE = "vehicle"
        INSPECTION = "inspection"  # a saved inspection: the act of inspection (decision В-8.3)
        COUNTERPARTY = "counterparty"  # § 18.1.1, § 18.1.6 (block 16 B)
        PAYMENT = "payment"  # a settlement record of finance (§ 18.1.6, decision Р-3)
        NONE = "none"

    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(
        Company, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    code = models.CharField(max_length=40, blank=True, default="")
    language = models.CharField(max_length=5, blank=True, default="")
    title = models.CharField(max_length=300)
    kind = models.ForeignKey(DocumentKind, on_delete=models.PROTECT, related_name="+")
    source = models.CharField(max_length=20, choices=Source.choices)
    content = models.TextField()
    required_fields = models.JSONField(default=list, blank=True)
    # Who signs a document of this template: the company, the client, a counterparty (§ 18.3.3).
    signers = models.JSONField(default=dict, blank=True)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    template_version = models.PositiveIntegerField(default=1)
    created_by_user_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "document_template"
        constraints = [
            models.CheckConstraint(
                condition=~Q(title=""), name="document_template_title_not_empty"
            ),
            models.CheckConstraint(
                condition=Q(company__isnull=True) & ~Q(code="") | Q(company__isnull=False),
                name="document_template_system_has_code",
            ),
            models.UniqueConstraint(
                fields=["code", "language"],
                condition=Q(company__isnull=True),
                name="document_template_system_uniq",
            ),
        ]

    def __str__(self) -> str:
        return self.title


class DocumentSigner(models.Model):
    """A required signer of one version of a document: the company's representative, the client
    or a counterparty, with their own answer and time (§ 18.3.3, § 18.3.6). Signatures belong to
    the version; a new version does not inherit them (§ 18.3.5)."""

    class Role(models.TextChoices):
        COMPANY = "company"
        CLIENT = "client"
        COUNTERPARTY = "counterparty"

    class State(models.TextChoices):
        PENDING = "pending"
        SIGNED = "signed"
        DECLINED = "declined"

    class Method(models.TextChoices):
        IN_APP = "in_app"  # a signer with an account inside c4rsys, confirmed by a code
        LINK = "link"  # a personal link, confirmed by a code to the same contact (§ 18.3.9)
        PAPER = "paper"  # a scan of the paper signature entered by an employee (§ 18.3.7)
        # The client signs by a finger on the screen of the employee's device: an act of
        # inspection only (§ 10.2.2, § 18.4.2; decision В-8.3).
        ON_SCREEN = "on_screen"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    document = models.ForeignKey(Document, on_delete=models.PROTECT, related_name="signers")
    document_version = models.ForeignKey(
        DocumentVersion, on_delete=models.PROTECT, related_name="signers"
    )
    role = models.CharField(max_length=15, choices=Role.choices)
    employment = models.ForeignKey(
        "companies.Employment", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    client = models.ForeignKey(
        "parties.ClientCard", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    counterparty = models.ForeignKey(
        "parties.Counterparty", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    name = models.CharField(max_length=300)
    state = models.CharField(max_length=10, choices=State.choices, default=State.PENDING)
    method = models.CharField(max_length=10, choices=Method.choices, blank=True, default="")
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by_user_id = models.UUIDField(null=True, blank=True)
    confirmed_contact = models.CharField(max_length=254, blank=True, default="")
    comment = models.CharField(max_length=2000, blank=True, default="")
    paper_file = models.ForeignKey(
        "files.StoredFile", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    paper_signed_on = models.DateField(null=True, blank=True)
    # A paper signature: who entered it and when. On the screen: who presented the device and
    # when the answer was given there, with the session of that device (§ 10.2.2).
    entered_by_user_id = models.UUIDField(null=True, blank=True)
    entered_at = models.DateTimeField(null=True, blank=True)
    presented_session_id = models.UUIDField(null=True, blank=True)
    # The image of a signature drawn on the screen (PNG).
    signature_file = models.ForeignKey(
        "files.StoredFile", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    code_hash = models.CharField(max_length=128, blank=True, default="")
    code_expires_at = models.DateTimeField(null=True, blank=True)
    code_attempts = models.PositiveSmallIntegerField(default=0)
    created_by_user_id = models.UUIDField()
    # The language of the signing record of an uploaded file, chosen when it was sent for signing
    # (customer's decision of 25.12.2026).
    sent_language = models.CharField(max_length=5, blank=True, default="")
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "document_signer"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="document_signer_company_id_uniq"
            ),
            models.CheckConstraint(
                condition=Q(
                    role="company",
                    employment__isnull=False,
                    client__isnull=True,
                    counterparty__isnull=True,
                )
                | Q(
                    role="client",
                    client__isnull=False,
                    employment__isnull=True,
                    counterparty__isnull=True,
                )
                | Q(
                    role="counterparty",
                    counterparty__isnull=False,
                    employment__isnull=True,
                    client__isnull=True,
                ),
                name="document_signer_person_of_role",
            ),
            models.CheckConstraint(
                condition=Q(state="pending") | (Q(decided_at__isnull=False) & ~Q(method="")),
                name="document_signer_decided_has_method",
            ),
            models.CheckConstraint(
                condition=~Q(method="paper")
                | Q(paper_file__isnull=False, paper_signed_on__isnull=False),
                name="document_signer_paper_has_scan",
            ),
            models.CheckConstraint(
                condition=~Q(method="on_screen")
                | Q(entered_by_user_id__isnull=False, entered_at__isnull=False)
                & (Q(state="declined") | Q(signature_file__isnull=False)),
                name="document_signer_on_screen_has_image",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.role} {self.name}"


class SignedPdf(models.Model):
    """The sealed PDF of a version signed by everyone: the content, the signing record and the
    electronic seal (decisions П-1, П-2 of 24.12.2026). One per version; made after the last
    signature is saved, so a failure here never undoes a signature. A made file is not changed."""

    class State(models.TextChoices):
        MAKING = "making"
        READY = "ready"
        FAILED = "failed"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    document = models.ForeignKey(Document, on_delete=models.PROTECT, related_name="signed_pdfs")
    document_version = models.OneToOneField(
        DocumentVersion, on_delete=models.PROTECT, related_name="signed_pdf"
    )
    state = models.CharField(max_length=10, choices=State.choices, default=State.MAKING)
    file = models.ForeignKey(
        "files.StoredFile", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    # The file is the signing record alone: the signed file could not take it in (П-8).
    separate = models.BooleanField(default=False)
    # Asked for by an employee for a document signed before (П-10): no letter goes by itself.
    late = models.BooleanField(default=False)
    # SHA-256 of the signed content or of the uploaded file, printed in the signing record.
    content_sha256 = models.CharField(max_length=64, blank=True, default="")
    # SHA-256 of the certificate of the seal: a replaced key does not hide what sealed the file.
    certificate = models.CharField(max_length=64, blank=True, default="")
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=100, blank=True, default="")
    created_at = models.DateTimeField(default=now)
    made_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "document_signed_pdf"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="document_signed_pdf_company_id_uniq"
            ),
            models.CheckConstraint(
                condition=~Q(state="ready")
                | Q(file__isnull=False, made_at__isnull=False)
                & ~Q(content_sha256="")
                & ~Q(certificate=""),
                name="document_signed_pdf_ready_has_file",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.document_version_id}: {self.state}"


class SigningInvitation(models.Model):
    """A personal link to sign one version, to the email of the signer's working card; it has a
    term, may be revoked and is used once (§ 18.3.8–18.3.10). Only the hash of the token is kept."""

    class State(models.TextChoices):
        ACTIVE = "active"
        USED = "used"
        REVOKED = "revoked"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    signer = models.ForeignKey(DocumentSigner, on_delete=models.PROTECT, related_name="invitations")
    token_hash = models.CharField(max_length=128, unique=True)
    email = models.CharField(max_length=254)
    expires_at = models.DateTimeField()
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    revoked_at = models.DateTimeField(null=True, blank=True)
    code_hash = models.CharField(max_length=128, blank=True, default="")
    code_expires_at = models.DateTimeField(null=True, blank=True)
    code_attempts = models.PositiveSmallIntegerField(default=0)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "document_signing_invitation"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="document_signing_invitation_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["signer"],
                condition=Q(state="active"),
                name="document_signing_one_active_link",
            ),
        ]

    def __str__(self) -> str:
        return f"invitation {self.id}"


class SignedPdfLink(models.Model):
    """A link to download the sealed PDF, sent to a signer (decisions П-3, П-4 of 24.12.2026). It
    is used any number of times within its term. Only the hash of the token is kept."""

    class State(models.TextChoices):
        ACTIVE = "active"
        REVOKED = "revoked"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    signed_pdf = models.ForeignKey(SignedPdf, on_delete=models.PROTECT, related_name="links")
    signer = models.ForeignKey(DocumentSigner, on_delete=models.PROTECT, related_name="pdf_links")
    token_hash = models.CharField(max_length=128, unique=True)
    email = models.CharField(max_length=254)
    expires_at = models.DateTimeField()
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    revoked_at = models.DateTimeField(null=True, blank=True)
    # Empty: the letter has not left.
    mailed_at = models.DateTimeField(null=True, blank=True)
    # Empty: sent by the system when the file was made.
    created_by_user_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "document_signed_pdf_link"
        constraints = [
            models.UniqueConstraint(
                fields=["signer"],
                condition=Q(state="active"),
                name="document_signed_pdf_one_active_link",
            ),
        ]

    def __str__(self) -> str:
        return f"link {self.id}"


class KindSigning(models.Model):
    """Allowed ways of signing of a kind of document in a company (§ 18.4.2); none — both.
    `on_screen`: the signing by the client on the screen of the employee's device, which applies
    to an act of inspection only (§ 18.4.2, decision В-8.3).
    TODO(spec): whether it is allowed when nothing is set is not stated. PROPOSAL: allowed."""

    class Methods(models.TextChoices):
        IN_APP = "in_app"
        PAPER = "paper"
        BOTH = "both"

    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    kind = models.ForeignKey(DocumentKind, on_delete=models.PROTECT, related_name="+")
    methods = models.CharField(max_length=10, choices=Methods.choices, default=Methods.BOTH)
    on_screen = models.BooleanField(default=True)

    class Meta:
        db_table = "document_kind_signing"
        constraints = [
            models.UniqueConstraint(fields=["company", "kind"], name="document_kind_signing_uniq"),
        ]

    def __str__(self) -> str:
        return f"{self.kind_id}: {self.methods}"


class SigningSetting(models.Model):
    """The main language of the signing record of uploaded files in a company (customer's decision
    of 25.12.2026); empty — the language of the employee who sends the file for signing."""

    company = models.OneToOneField(Company, on_delete=models.PROTECT, related_name="+")
    record_language = models.CharField(max_length=5, blank=True, default="")
    updated_by_user_id = models.UUIDField()
    updated_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "document_signing_setting"

    def __str__(self) -> str:
        return f"signing record: {self.record_language or 'of the sender'}"


class DocumentRequirement(models.Model):
    """A document required at a stage of the company's rentals: before the issue, at the issue
    or at the return, present or signed (§ 18.4.1; decision Р-8). It is named by a template or by
    a kind; a document counts when it is linked to the rental."""

    class Stage(models.TextChoices):
        BEFORE_ISSUE = "before_issue"
        AT_ISSUE = "at_issue"
        AT_RETURN = "at_return"

    class Need(models.TextChoices):
        PRESENT = "present"
        SIGNED = "signed"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    stage = models.CharField(max_length=15, choices=Stage.choices)
    template = models.ForeignKey(
        DocumentTemplate, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    kind = models.ForeignKey(
        DocumentKind, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    need = models.CharField(max_length=10, choices=Need.choices)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "document_requirement"
        constraints = [
            models.CheckConstraint(
                condition=Q(template__isnull=False, kind__isnull=True)
                | Q(template__isnull=True, kind__isnull=False),
                name="document_requirement_template_or_kind",
            ),
            models.UniqueConstraint(
                fields=["company", "stage", "template"],
                condition=Q(template__isnull=False),
                name="document_requirement_template_uniq",
            ),
            models.UniqueConstraint(
                fields=["company", "stage", "kind"],
                condition=Q(kind__isnull=False),
                name="document_requirement_kind_uniq",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.stage}: {self.template_id or self.kind_id}"


class ServiceActSetting(models.Model):
    """The act of completed works of a client's service (§ 16.7.6; decision Р-9): required and
    signed by the client; both off by default. An internal order needs no act (§ 16.6.4)."""

    company = models.OneToOneField(Company, on_delete=models.PROTECT, related_name="+")
    act_required = models.BooleanField(default=False)
    act_signed = models.BooleanField(default=False)
    updated_by_user_id = models.UUIDField()
    updated_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "document_service_act_setting"
        constraints = [
            models.CheckConstraint(
                condition=Q(act_signed=False) | Q(act_required=True),
                name="document_service_act_signed_needs_required",
            ),
        ]

    def __str__(self) -> str:
        return f"service act: {self.act_required}/{self.act_signed}"
