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


class Job(models.Model):
    """A document put into the queue to be read for a card or an inspection that exists already
    (ТЗ § 25.9.4, stage 3). What was read waits here until the employee who asked checks it, and is
    cleared once it is applied or given up.

    TODO(spec): how long an unchecked reading waits is OPEN (§ 25.9.5)."""

    class State(models.TextChoices):
        QUEUED = "queued"
        READING = "reading"
        # Read, waits for the employee.
        READY = "ready"
        FAILED = "failed"
        APPLIED = "applied"
        CANCELLED = "cancelled"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company_id = models.UUIDField()
    user_id = models.UUIDField()
    # The task registered by a module (recognition/queue.py) and what the reading is for.
    task = models.CharField(max_length=30)
    target_type = models.CharField(max_length=20)
    target_id = models.UUIDField()
    file_id = models.UUIDField()
    file_name = models.CharField(max_length=255, blank=True, default="")
    state = models.CharField(max_length=10, choices=State.choices, default=State.QUEUED)
    result = models.JSONField(null=True, blank=True, encoder=DjangoJSONEncoder)
    # Why it failed: a code of an error for the employee.
    error = models.CharField(max_length=60, blank=True, default="")
    attempts = models.PositiveSmallIntegerField(default=0)
    # A later try after an overload of the service is not made before this moment.
    not_before = models.DateTimeField(default=timezone.now)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "recognition_job"
        indexes = [
            models.Index(
                fields=["not_before"],
                name="recognition_job_queue_idx",
                condition=models.Q(state__in=["queued", "reading"]),
            ),
            models.Index(
                fields=["company_id", "target_type", "target_id"], name="recognition_job_target_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.task}:{self.state}"


class Step(models.Model):
    """What was begun with a document uploaded without a place (recognition/inbox.py): one action
    for one record. Whether it is done is told by the reading or by the record made of the file."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    document = models.ForeignKey(Job, on_delete=models.PROTECT, related_name="steps")
    action = models.CharField(max_length=30)
    target_type = models.CharField(max_length=20, blank=True, default="")
    target_id = models.UUIDField(null=True, blank=True)
    # The copy of the file given to the module.
    file_id = models.UUIDField()
    # The reading into the record, for an action that reads.
    reading = models.ForeignKey(
        Job, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "recognition_step"
        constraints = [
            models.UniqueConstraint(
                fields=["document", "action", "target_type", "target_id"],
                name="recognition_step_once",
                nulls_distinct=False,
            ),
        ]

    def __str__(self) -> str:
        return f"{self.action}:{self.document_id}"
