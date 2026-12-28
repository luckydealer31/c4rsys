"""What the reading of documents by an outer service costs, and what was read (ТЗ § 25.9)."""

from django.core.serializers.json import DjangoJSONEncoder
from django.db import models
from django.utils import timezone

from c4rsys.platform.ids import uuid7


class Reading(models.Model):
    """One request to read a document: who asked, how it ended and what it cost. No data of the
    document is here. Companies and users are plain UUIDs: the record outlives them."""

    class Outcome(models.TextChoices):
        STARTED = "started"
        READ = "read"
        # The same file was read before: the kept answer was given, nothing was paid.
        KEPT = "kept"
        # The service answered with nothing usable; it is paid all the same.
        UNREADABLE = "unreadable"
        # The file does not suit the service.
        FILE = "file"
        # The service is overloaded or silent: a later try may do.
        BUSY = "busy"
        # The key, the balance or the settings: only the team can help.
        UNAVAILABLE = "unavailable"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company_id = models.UUIDField()
    user_id = models.UUIDField()
    kind = models.CharField(max_length=30)
    outcome = models.CharField(max_length=12, choices=Outcome.choices, default=Outcome.STARTED)
    model = models.CharField(max_length=60, blank=True, default="")
    input_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    # Empty — the price of the model is not known.
    cost_usd = models.DecimalField(max_digits=12, decimal_places=6, null=True, blank=True)
    duration_ms = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "recognition_reading"
        indexes = [
            models.Index(fields=["created_at", "company_id"], name="recognition_reading_time_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.kind}:{self.outcome}"


class KeptAnswer(models.Model):
    """The answer of the service for a file, so that the same file of the same company is not paid
    for twice. It holds the data of the document, as the file itself does.

    TODO(spec): how long files and what was read from them are kept is OPEN (§ 25.9.5). Whoever
    adds a retention period of the files removes these answers with them (by `sha256`)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company_id = models.UUIDField()
    kind = models.CharField(max_length=30)
    sha256 = models.CharField(max_length=64)
    # What the service was asked for: a changed question is asked anew.
    version = models.CharField(max_length=16)
    answer = models.JSONField(encoder=DjangoJSONEncoder)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "recognition_kept_answer"
        constraints = [
            models.UniqueConstraint(
                fields=["company_id", "kind", "sha256", "version"], name="recognition_kept_uniq"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.kind}:{self.sha256[:8]}"
