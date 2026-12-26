"""Service works (ТЗ гл. 16; customer's decisions С-1…С-7 of 29.10.2026).

* `SystemWork` — the base extensible reference of works, shared by all companies (§ 16.1.1,
  § 9.1.5). It grows by new migrations (decision С-1).
* `ServiceWork` — a work of the company catalog: chosen from the reference or its own; a fixed
  price or norm hours × the hourly rate; price and hours may be filled later (§ 16.1.1–16.1.5).
  Prices are in the main currency of the company (decision С-2).
* `ServiceWorkGroup`, `ServiceWorkSet` — the groups of the catalog and the sets of works with
  their parts (customer's decision of 25.12.2026).
* `ServiceFit` — what suits a model of vehicles: the oil and its amount, the filters, the pads,
  with the items of the warehouse (customer's decision of 25.12.2026).
* `ServiceFinding` — what is wrong with a vehicle, noticed in the service or in its card: words,
  photos, the urgency (customer's decision of 26.12.2026).
* `ServiceRate` — the hourly rate of the company (no location) or of a service location; a work
  may have its own (§ 16.1.2).
* `ServicePost` — an optional post of a service location; the general zone of the location is
  not a row: an operation placed without a post is in it (§ 16.3).
* `ServiceOperation` — the works on one vehicle in an order (§ 16.1.6, § 16.4.8).
* `ServiceOperationWait` — what an operation waits for: a mark, not a state.
* `ServiceJob` — one work of an operation with its executor, snapshot of the price and result
  (§ 16.1.3, § 16.4).
"""

from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateTimeRangeField, RangeOperators
from django.db import models
from django.db.models import F, Q
from django.utils.timezone import now

from c4rsys.companies.models import Company, Employment, Location
from c4rsys.platform.ids import uuid7
from c4rsys.platform.models import Currency


class SystemWork(models.Model):
    code = models.CharField(max_length=60, primary_key=True)
    names = models.JSONField()  # {"en": ..., "ru": ..., "th": ...}
    sort = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "service_system_work"

    def __str__(self) -> str:
        return self.code


class ServiceWorkGroup(models.Model):
    """A group of the works of the catalog, by the company's own names: running gear, brakes, body
    (customer's decision of 25.12.2026). A work is in one group or in none."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=100)
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_work_group"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_work_group_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["company", "name"], name="service_work_group_name_uniq"
            ),
            models.CheckConstraint(condition=~Q(name=""), name="service_work_group_name_not_empty"),
        ]

    def __str__(self) -> str:
        return self.name


class ServiceWork(models.Model):
    class Pricing(models.TextChoices):
        FIXED = "fixed"
        HOURS = "hours"

    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=200)
    group = models.ForeignKey(
        ServiceWorkGroup, on_delete=models.PROTECT, null=True, blank=True, related_name="works"
    )
    system_work = models.ForeignKey(
        SystemWork, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    pricing = models.CharField(max_length=10, choices=Pricing.choices)
    price = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    hours = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    rate = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_work"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="service_work_company_id_uniq"),
            models.CheckConstraint(condition=~Q(name=""), name="service_work_name_not_empty"),
            models.CheckConstraint(
                condition=Q(price__isnull=True) | Q(price__gte=0), name="service_work_price_gte_0"
            ),
            models.CheckConstraint(
                condition=Q(hours__isnull=True) | Q(hours__gt=0), name="service_work_hours_gt_0"
            ),
            models.CheckConstraint(
                condition=Q(rate__isnull=True) | Q(rate__gt=0), name="service_work_rate_gt_0"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class ServiceWorkSet(models.Model):
    """Works usually done together, with their parts, added by one button (customer's decision of
    25.12.2026). It has no price of its own: the works and the parts are priced apart (§ 16.5.1).
    What was added by a set does not change with it (§ 16.1.3)."""

    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=200)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_work_set"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_work_set_company_id_uniq"
            ),
            models.CheckConstraint(condition=~Q(name=""), name="service_work_set_name_not_empty"),
        ]

    def __str__(self) -> str:
        return self.name


class ServiceWorkSetLine(models.Model):
    """A work of a set."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    work_set = models.ForeignKey(ServiceWorkSet, on_delete=models.CASCADE, related_name="lines")
    work = models.ForeignKey(ServiceWork, on_delete=models.PROTECT, related_name="+")
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_work_set_line"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_work_set_line_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["work_set", "work"], name="service_work_set_line_work_uniq"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.work_id} of {self.work_set_id}"


class ServiceWorkSetPart(models.Model):
    """A part or a material a work of a set usually takes: an item of the warehouse catalog and
    its usual quantity in the base unit. It is not a stock record and reserves nothing: only what
    is in the warehouse is added to a work (§ 11.8.3)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    line = models.ForeignKey(ServiceWorkSetLine, on_delete=models.CASCADE, related_name="parts")
    item = models.ForeignKey("warehouse.Item", on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_work_set_part"
        constraints = [
            models.UniqueConstraint(
                fields=["line", "item"], name="service_work_set_part_item_uniq"
            ),
            models.CheckConstraint(
                condition=Q(quantity__gt=0), name="service_work_set_part_qty_gt_0"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.item_id} for {self.line_id}"


class ServiceFit(models.Model):
    """What suits a model of vehicles, by the company's own data (customer's decision of
    25.12.2026). The make and the model are names: the system catalog has no motorcycles yet, and
    a name goes on suiting a vehicle whose text is later linked with the catalog. The years and
    the engine are for a model that takes different things in different versions."""

    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    vehicle_type = models.CharField(max_length=30, blank=True, default="")
    make = models.CharField(max_length=100)
    model = models.CharField(max_length=150)
    # The names as they are compared: without the case, spaces and signs.
    make_key = models.CharField(max_length=100)
    model_key = models.CharField(max_length=150)
    year_from = models.PositiveSmallIntegerField(null=True, blank=True)
    year_to = models.PositiveSmallIntegerField(null=True, blank=True)
    engine_volume_cc = models.PositiveIntegerField(null=True, blank=True)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_fit"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="service_fit_company_id_uniq"),
            models.UniqueConstraint(
                fields=[
                    "company",
                    "vehicle_type",
                    "make_key",
                    "model_key",
                    "year_from",
                    "year_to",
                    "engine_volume_cc",
                ],
                condition=Q(state="active"),
                nulls_distinct=False,
                name="service_fit_one_active",
            ),
            models.CheckConstraint(
                condition=~Q(make_key="") & ~Q(model_key=""), name="service_fit_named"
            ),
            models.CheckConstraint(
                condition=Q(year_from__isnull=True)
                | Q(year_to__isnull=True)
                | Q(year_from__lte=F("year_to")),
                name="service_fit_years",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.make} {self.model}"


class ServiceFitLine(models.Model):
    """One thing of a model: `kind` — of the known ones (`fits.KINDS`), or a name of the company;
    `note` — in words: the viscosity, the amount, the size, the pressure."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    fit = models.ForeignKey(ServiceFit, on_delete=models.CASCADE, related_name="lines")
    kind = models.CharField(max_length=30, blank=True, default="")
    name = models.CharField(max_length=100, blank=True, default="")
    note = models.CharField(max_length=200, blank=True, default="")
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_fit_line"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_fit_line_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["fit", "kind"], condition=~Q(kind=""), name="service_fit_line_kind_uniq"
            ),
            models.CheckConstraint(
                condition=(Q(kind="") & ~Q(name="")) | (~Q(kind="") & Q(name="")),
                name="service_fit_line_kind_or_name",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.kind or self.name} of {self.fit_id}"


class ServiceFitItem(models.Model):
    """An item of the warehouse catalog that suits, with its amount for one vehicle in the base
    unit; several items of a line replace each other, the first is the usual one."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    line = models.ForeignKey(ServiceFitLine, on_delete=models.CASCADE, related_name="items")
    item = models.ForeignKey("warehouse.Item", on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_fit_item"
        constraints = [
            models.UniqueConstraint(fields=["line", "item"], name="service_fit_item_uniq"),
            models.CheckConstraint(condition=Q(quantity__gt=0), name="service_fit_item_qty_gt_0"),
        ]

    def __str__(self) -> str:
        return f"{self.item_id} for {self.line_id}"


class ServiceRate(models.Model):
    """The hourly rate of the company (`location` empty) or of one service location."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    location = models.ForeignKey(
        Location, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    rate = models.DecimalField(max_digits=20, decimal_places=4)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    updated_by_user_id = models.UUIDField()
    updated_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_rate"
        constraints = [
            models.UniqueConstraint(
                fields=["company"],
                condition=Q(location__isnull=True),
                name="service_rate_company_uniq",
            ),
            models.UniqueConstraint(
                fields=["company", "location"],
                condition=Q(location__isnull=False),
                name="service_rate_location_uniq",
            ),
            models.CheckConstraint(condition=Q(rate__gt=0), name="service_rate_gt_0"),
        ]

    def __str__(self) -> str:
        return f"rate {self.location_id or 'company'}"


class ServicePost(models.Model):
    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=100)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_post"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="service_post_company_id_uniq"),
            models.CheckConstraint(condition=~Q(name=""), name="service_post_name_not_empty"),
            models.UniqueConstraint(
                fields=["location", "name"],
                condition=Q(state="active"),
                name="service_post_active_name_uniq",
            ),
        ]

    def __str__(self) -> str:
        return self.name


# States in which an operation holds its planned post interval and, once the vehicle is accepted,
# the vehicle itself.
OPEN_STATES = ("planned", "accepted", "in_progress")


class ServiceOperation(models.Model):
    class State(models.TextChoices):
        PLANNED = "planned"
        ACCEPTED = "accepted"  # the vehicle is in the general zone or on a post, waiting for works
        IN_PROGRESS = "in_progress"
        WORKS_DONE = "works_done"
        CANCELLED = "cancelled"
        TERMINATED = "terminated"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    number = models.PositiveIntegerField()
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    vehicle_card = models.ForeignKey(
        "fleet.VehicleCard", on_delete=models.PROTECT, related_name="+"
    )
    # Empty for a service only at an external counterparty (§ 16.6.1).
    location = models.ForeignKey(
        Location, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    # The external counterparty of the operation; its works go to them by default (§ 16.6.1).
    counterparty = models.ForeignKey(
        "parties.Counterparty", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    reason = models.CharField(max_length=2000)
    planned_start = models.DateTimeField(null=True, blank=True)
    planned_end = models.DateTimeField(null=True, blank=True)
    planned_period = DateTimeRangeField(null=True, blank=True)
    post = models.ForeignKey(
        ServicePost, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    accepted_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    # § 16.3.5 (block 16): every work has its final result — the post is free from this moment,
    # the operation keeps the post as the history of its occupancy.
    post_released_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=2000, blank=True, default="")
    state = models.CharField(max_length=12, choices=State.choices, default=State.PLANNED)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_operation"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_operation_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["company", "number"], name="service_operation_number_uniq"
            ),
            models.CheckConstraint(
                condition=~Q(reason=""), name="service_operation_reason_not_empty"
            ),
            # § 16.2.3: the planned start and end are entered together.
            models.CheckConstraint(
                condition=Q(
                    planned_start__isnull=True,
                    planned_end__isnull=True,
                    planned_period__isnull=True,
                )
                | Q(
                    planned_start__isnull=False,
                    planned_end__isnull=False,
                    planned_period__isnull=False,
                    planned_end__gt=F("planned_start"),
                ),
                name="service_operation_plan_complete",
            ),
            # A work of a contractor may start without the vehicle in the company's service, so
            # only «accepted» needs the moment of acceptance (part С4).
            models.CheckConstraint(
                condition=~Q(state="accepted") | Q(accepted_at__isnull=False),
                name="service_operation_accepted_has_time",
            ),
            models.CheckConstraint(
                condition=Q(location__isnull=False) | Q(counterparty__isnull=False),
                name="service_operation_place_known",
            ),
            # § 16.2.5: no overlapping records on the same post. A post freed by the last work
            # (§ 16.3.5) takes new records, though the operation goes on.
            ExclusionConstraint(
                name="service_operation_post_no_overlap",
                expressions=[
                    ("post", RangeOperators.EQUAL),
                    ("planned_period", RangeOperators.OVERLAPS),
                ],
                condition=Q(state__in=OPEN_STATES)
                & Q(post__isnull=False)
                & Q(post_released_at__isnull=True),
            ),
        ]
        indexes = [
            models.Index(fields=["company", "order"], name="service_operation_order_idx"),
            models.Index(fields=["vehicle_card", "state"], name="service_operation_vehicle_idx"),
            # Audit item 13: the warning of an overdue operation, all companies (service.notices).
            models.Index(
                fields=["planned_end"],
                condition=Q(state__in=OPEN_STATES),
                name="service_operation_open_end_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"service {self.number}"


class ServiceOperationWait(models.Model):
    """What the service of a vehicle waits for (customer's decision of 26.12.2026): a mark, not
    a state. A mark taken off keeps its row with the end."""

    class Kind(models.TextChoices):
        PARTS = "parts"
        CLIENT = "client"
        CONTRACTOR = "contractor"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    operation = models.ForeignKey(ServiceOperation, on_delete=models.PROTECT, related_name="+")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    comment = models.CharField(max_length=300, blank=True, default="")
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    ended_at = models.DateTimeField(null=True, blank=True)
    ended_by_user_id = models.UUIDField(null=True, blank=True)

    class Meta:
        db_table = "service_operation_wait"
        constraints = [
            # Serves the reading of the standing marks too.
            models.UniqueConstraint(
                fields=["operation", "kind"],
                condition=Q(ended_at__isnull=True),
                name="service_operation_wait_standing_uniq",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.kind} of {self.operation_id}"


class ServiceJob(models.Model):
    class State(models.TextChoices):
        PLANNED = "planned"
        IN_PROGRESS = "in_progress"
        DONE = "done"
        CANCELLED = "cancelled"  # before the start
        TERMINATED = "terminated"  # after the start

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    operation = models.ForeignKey(ServiceOperation, on_delete=models.PROTECT, related_name="jobs")
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    work = models.ForeignKey(ServiceWork, on_delete=models.PROTECT, related_name="+")
    # The terms at the moment of adding (§ 16.1.3): name, system work, pricing, hours, rate and
    # where the rate came from; a later catalog change does not touch them. A work added by a set
    # has its `set` too: the ID, the name and the parts the employee said are not needed.
    snapshot = models.JSONField()
    # The price for the client; empty — not known yet, which differs from zero (§ 16.1.4).
    price = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    executor = models.ForeignKey(
        Employment, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    # A work of an external contractor instead of an internal executor; its cost to the company
    # is apart from the price for the client (§ 16.6.2–16.6.3).
    contractor = models.ForeignKey(
        "parties.Counterparty", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    contractor_cost = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    contractor_currency = models.ForeignKey(
        Currency, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    state = models.CharField(max_length=12, choices=State.choices, default=State.PLANNED)
    actual_start = models.DateTimeField(null=True, blank=True)
    actual_end = models.DateTimeField(null=True, blank=True)
    odometer = models.DecimalField(max_digits=12, decimal_places=1, null=True, blank=True)
    comment = models.CharField(max_length=2000, blank=True, default="")
    end_reason = models.CharField(max_length=2000, blank=True, default="")
    # Who entered the result, apart from the executor (§ 16.4.2).
    result_by_user_id = models.UUIDField(null=True, blank=True)
    result_at = models.DateTimeField(null=True, blank=True)
    # A finished work is closed for changes; it is opened for editing by a separate right and
    # stays done meanwhile (customer's decision of 30.10.2026, § 16.8.2). Empty — closed.
    editing_since = models.DateTimeField(null=True, blank=True)
    editing_by_user_id = models.UUIDField(null=True, blank=True)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_job"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="service_job_company_id_uniq"),
            models.CheckConstraint(
                condition=Q(price__isnull=True) | Q(price__gte=0), name="service_job_price_gte_0"
            ),
            models.CheckConstraint(
                condition=~Q(state__in=["in_progress", "done", "terminated"])
                | Q(actual_start__isnull=False),
                name="service_job_started_has_start",
            ),
            models.CheckConstraint(
                condition=~Q(state__in=["done", "terminated"])
                | Q(actual_end__isnull=False, actual_end__gte=F("actual_start")),
                name="service_job_finished_has_end",
            ),
            models.CheckConstraint(
                condition=~Q(state="done")
                | Q(odometer__isnull=False)
                | Q(contractor__isnull=False),
                name="service_job_done_has_odometer",
            ),
            models.CheckConstraint(
                condition=Q(executor__isnull=True) | Q(contractor__isnull=True),
                name="service_job_executor_or_contractor",
            ),
            models.CheckConstraint(
                condition=Q(contractor_cost__isnull=True)
                | Q(contractor_cost__gte=0, contractor_currency__isnull=False),
                name="service_job_contractor_cost_currency",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "order"], name="service_job_order_idx"),
            models.Index(fields=["executor", "state"], name="service_job_executor_idx"),
        ]

    def __str__(self) -> str:
        return f"job {self.id}"


class ServiceMaterial(models.Model):
    """A part or material issued from a warehouse to one work (§ 16.5.1). The warehouse line
    keeps what was returned and consumed; this row keeps the selling price for the order. The
    price is for `price_per` base units; empty — not known yet (§ 16.1.4)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    job = models.ForeignKey(ServiceJob, on_delete=models.PROTECT, related_name="materials")
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    # Empty while the material is only added to a planned work (§ 11.7.7): `planned` keeps what
    # to take and the warehouse, `reserve` — its reserve (automatic, manual or none yet).
    warehouse_line = models.OneToOneField(
        "warehouse.OperationLine", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    planned = models.JSONField(default=dict, blank=True)
    reserve = models.ForeignKey(
        "warehouse.StockReserve", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    # A planned material taken off the work before its issue; the record stays.
    removed_at = models.DateTimeField(null=True, blank=True)
    # «Replaces the installed part» (§ 11.4.3): finishing the work removes it and installs this.
    replaces = models.ForeignKey(
        "warehouse.PartInstallation",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    item_name = models.CharField(max_length=200)
    unit = models.CharField(max_length=20)
    label = models.CharField(max_length=100, blank=True, default="")  # unit or lot ID
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    price = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    price_per = models.DecimalField(max_digits=12, decimal_places=2, default=1)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_material"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_material_company_id_uniq"
            ),
            models.CheckConstraint(condition=Q(quantity__gt=0), name="service_material_qty_gt_0"),
            models.CheckConstraint(
                condition=Q(price__isnull=True) | Q(price__gte=0),
                name="service_material_price_gte_0",
            ),
            models.CheckConstraint(
                condition=Q(price_per__gt=0), name="service_material_price_per_gt_0"
            ),
            models.CheckConstraint(
                condition=Q(warehouse_line__isnull=False) | ~Q(planned={}),
                name="service_material_issued_or_planned",
            ),
        ]

    def __str__(self) -> str:
        return f"material {self.item_name}"


class ContractorMaterial(models.Model):
    """A part or material an external service used from its own stock (§ 16.5.3): kept in the
    record of the work with its cost, without a fictitious receipt into the company's warehouse.
    The cost is empty when unknown — not zero. A wrong record is taken off with a reason; the
    record stays."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    job = models.ForeignKey(ServiceJob, on_delete=models.PROTECT, related_name="own_materials")
    name = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    unit = models.CharField(max_length=20)
    cost = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    comment = models.CharField(max_length=2000, blank=True, default="")
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    removed_at = models.DateTimeField(null=True, blank=True)
    removed_by_user_id = models.UUIDField(null=True, blank=True)
    remove_reason = models.CharField(max_length=2000, blank=True, default="")
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_contractor_material"
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gt=0), name="service_contractor_material_qty_gt_0"
            ),
            models.CheckConstraint(
                condition=Q(cost__isnull=True) | Q(cost__gte=0),
                name="service_contractor_material_cost_gte_0",
            ),
            models.CheckConstraint(condition=~Q(name=""), name="service_contractor_material_name"),
        ]

    def __str__(self) -> str:
        return f"contractor material {self.name}"


class ServiceHandover(models.Model):
    """The vehicle or a separate part handed over to an external contractor and its return; kept
    apart from the results of the works (§ 16.6.1, § 16.6.6)."""

    class Kind(models.TextChoices):
        VEHICLE = "vehicle"
        PART = "part"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    operation = models.ForeignKey(
        ServiceOperation, on_delete=models.PROTECT, related_name="handovers"
    )
    counterparty = models.ForeignKey(
        "parties.Counterparty", on_delete=models.PROTECT, related_name="+"
    )
    kind = models.CharField(max_length=10, choices=Kind.choices)
    description = models.CharField(max_length=500, blank=True, default="")
    handed_at = models.DateTimeField()
    returned_at = models.DateTimeField(null=True, blank=True)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_handover"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_handover_company_id_uniq"
            ),
            models.CheckConstraint(
                condition=Q(kind="vehicle") | ~Q(description=""),
                name="service_handover_part_described",
            ),
            models.CheckConstraint(
                condition=Q(returned_at__isnull=True) | Q(returned_at__gte=F("handed_at")),
                name="service_handover_return_after",
            ),
            # The vehicle is with one contractor at a time.
            models.UniqueConstraint(
                fields=["operation"],
                condition=Q(kind="vehicle", returned_at__isnull=True),
                name="service_handover_one_vehicle_out",
            ),
        ]

    def __str__(self) -> str:
        return f"handover {self.kind}"


class MaintenanceGroup(models.Model):
    """One maintenance schedule of several vehicles (customer's decisions of 26.12.2026): a rule
    of the group is a rule of every vehicle in it, and a change of the group changes them all —
    but for the vehicles with an own rule of the same work. Distances are in the unit of the group
    and turned into the unit of each vehicle."""

    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=200)
    name_key = models.CharField(max_length=200)
    unit = models.CharField(max_length=2, choices=[("km", "km"), ("mi", "mi")])
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_maintenance_group"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_maintenance_group_company_id_uniq"
            ),
            models.UniqueConstraint(
                fields=["company", "name_key"],
                condition=Q(state="active"),
                name="service_maintenance_group_name_uniq",
            ),
            models.CheckConstraint(
                condition=~Q(name=""), name="service_maintenance_group_name_not_empty"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class MaintenanceGroupRule(models.Model):
    """A rule of a group: the work and the periodicity, as `MaintenanceRule` has them. The base
    of the count is of each vehicle."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    group = models.ForeignKey(MaintenanceGroup, on_delete=models.CASCADE, related_name="rules")
    name = models.CharField(max_length=200)
    system_work = models.ForeignKey(
        SystemWork, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    work = models.ForeignKey(
        ServiceWork, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    interval_distance = models.PositiveIntegerField(null=True, blank=True)
    interval_days = models.PositiveIntegerField(null=True, blank=True)
    remind_distance = models.PositiveIntegerField(null=True, blank=True)
    remind_days = models.PositiveIntegerField(null=True, blank=True)
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_maintenance_group_rule"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_maintenance_group_rule_company_id_uniq"
            ),
            models.CheckConstraint(
                condition=~Q(name=""), name="service_maintenance_group_rule_name_not_empty"
            ),
            models.CheckConstraint(
                condition=Q(interval_distance__gt=0) | Q(interval_days__gt=0),
                name="service_maintenance_group_rule_has_interval",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class MaintenanceGroupVehicle(models.Model):
    """A vehicle of a group; it is in one group only (customer's decision of 26.12.2026)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    group = models.ForeignKey(MaintenanceGroup, on_delete=models.PROTECT, related_name="vehicles")
    vehicle_card = models.ForeignKey(
        "fleet.VehicleCard", on_delete=models.PROTECT, related_name="+"
    )
    added_by_user_id = models.UUIDField()
    added_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "service_maintenance_group_vehicle"
        constraints = [
            models.UniqueConstraint(
                fields=["vehicle_card"], name="service_maintenance_group_vehicle_once"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.group_id}:{self.vehicle_card_id}"


class MaintenanceRule(models.Model):
    """A periodic maintenance rule of a vehicle (ТЗ гл. 9). The work is a system one, or the
    company's own linked to its catalog for the automatic count, or only a name and a
    periodicity (§ 9.1.5). By distance and/or time; required at the first of the two (§ 9.1.9).
    Without done works the count starts from the last execution or the first coming service given
    by hand, or nothing (§ 9.1.7–9.1.8); a done work of the rule restarts it (§ 9.1.11).
    Distances are in the odometer unit of the vehicle (§ 9.1.10).

    `group_rule` — the rule is kept by the group of the vehicle (customer's decisions of
    26.12.2026); empty — it is the own rule of the vehicle."""

    class State(models.TextChoices):
        ACTIVE = "active"
        ARCHIVED = "archived"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    vehicle_card = models.ForeignKey(
        "fleet.VehicleCard", on_delete=models.PROTECT, related_name="+"
    )
    name = models.CharField(max_length=200)
    system_work = models.ForeignKey(
        SystemWork, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    work = models.ForeignKey(
        ServiceWork, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    group_rule = models.ForeignKey(
        MaintenanceGroupRule, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    interval_distance = models.PositiveIntegerField(null=True, blank=True)
    interval_days = models.PositiveIntegerField(null=True, blank=True)
    remind_distance = models.PositiveIntegerField(null=True, blank=True)
    remind_days = models.PositiveIntegerField(null=True, blank=True)
    last_done_on = models.DateField(null=True, blank=True)
    last_done_odometer = models.DecimalField(max_digits=12, decimal_places=1, null=True, blank=True)
    next_due_on = models.DateField(null=True, blank=True)
    next_due_odometer = models.DecimalField(max_digits=12, decimal_places=1, null=True, blank=True)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_maintenance_rule"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_maintenance_rule_company_id_uniq"
            ),
            models.CheckConstraint(
                condition=~Q(name=""), name="service_maintenance_rule_name_not_empty"
            ),
            models.CheckConstraint(
                condition=Q(interval_distance__gt=0) | Q(interval_days__gt=0),
                name="service_maintenance_rule_has_interval",
            ),
        ]
        indexes = [
            models.Index(fields=["vehicle_card", "state"], name="service_rule_vehicle_idx"),
        ]

    def __str__(self) -> str:
        return self.name


class ServiceOperationRule(models.Model):
    """The maintenance rules an operation was arranged by (customer's decision of 25.12.2026). A
    rule without a work of the catalog is recognized in no job (§ 9.1.14): only this link says
    that its service is arranged already."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    operation = models.ForeignKey(
        ServiceOperation, on_delete=models.PROTECT, related_name="arranged_rules"
    )
    rule = models.ForeignKey(MaintenanceRule, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(default=now)

    class Meta:
        db_table = "service_operation_rule"
        constraints = [
            models.UniqueConstraint(
                fields=["operation", "rule"], name="service_operation_rule_uniq"
            ),
        ]

    def __str__(self) -> str:
        return f"rule {self.rule_id} of {self.operation_id}"


class ServiceJobPhoto(models.Model):
    """A photo of a done work, added with its result (§ 16.4.3, § 23.2.4). Seen by the employees
    only (customer's decision of 26.12.2026)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    job = models.ForeignKey(ServiceJob, on_delete=models.PROTECT, related_name="photos")
    file = models.OneToOneField("files.StoredFile", on_delete=models.PROTECT, related_name="+")
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_job_photo"

    def __str__(self) -> str:
        return f"{self.job_id}:{self.position}"


class ServiceFinding(models.Model):
    """Something wrong with a vehicle that an employee has noticed (customer's decision of
    26.12.2026). It is not a damage: a damage is recorded by an inspection only (§ 10.5.2). While
    a work for it is waited for, done or cancelled, the state follows that work (`findings`), so
    only the decisions made without a work are kept here."""

    class Urgency(models.TextChoices):
        NOW = "now"
        SOON = "soon"
        WATCH = "watch"

    class Decision(models.TextChoices):
        DEFERRED = "deferred"
        CLOSED = "closed"  # without a work: not confirmed, or put right otherwise

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    vehicle_card = models.ForeignKey(
        "fleet.VehicleCard", on_delete=models.PROTECT, related_name="+"
    )
    # Where it was noticed; empty — recorded in the card of the vehicle.
    operation = models.ForeignKey(
        ServiceOperation, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    description = models.TextField()
    urgency = models.CharField(max_length=10, choices=Urgency.choices)
    # The last work added for it; one work may put right several findings.
    job = models.ForeignKey(
        ServiceJob, on_delete=models.PROTECT, null=True, blank=True, related_name="findings"
    )
    decision = models.CharField(max_length=10, choices=Decision.choices, blank=True, default="")
    comment = models.TextField(blank=True, default="")
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by_user_id = models.UUIDField(null=True, blank=True)
    recorded_by = models.ForeignKey(
        Employment, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "service_finding"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="service_finding_company_id_uniq"
            ),
            models.CheckConstraint(condition=~Q(description=""), name="service_finding_described"),
            models.CheckConstraint(
                condition=Q(decision="", decided_at__isnull=True)
                | ~Q(decision="") & Q(decided_at__isnull=False),
                name="service_finding_decided",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "vehicle_card"], name="service_finding_vehicle_idx"),
            models.Index(fields=["operation"], name="service_finding_operation_idx"),
        ]

    def __str__(self) -> str:
        return f"finding {self.id}"


class ServiceFindingPhoto(models.Model):
    """A photo of a finding (customer's decision of 26.12.2026)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    finding = models.ForeignKey(ServiceFinding, on_delete=models.PROTECT, related_name="photos")
    file = models.OneToOneField("files.StoredFile", on_delete=models.PROTECT, related_name="+")
    position = models.PositiveIntegerField()

    class Meta:
        db_table = "service_finding_photo"

    def __str__(self) -> str:
        return f"{self.finding_id}:{self.position}"
