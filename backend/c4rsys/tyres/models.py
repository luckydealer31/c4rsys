"""Tyre fitting: an application of its own (customer's decision of 26.12.2026; ТЗ § 25.8).

* It has its own type of activity context and is switched on in each location, as the rental, the
  service and the warehouse are; it works without the service (§ 25.8.1).
* The price depends on the radius of the wheel, the type of the vehicle — the list is the
  company's own — and the special tyres, which add a percent; a ready complex has one price
  (§ 25.8.2, § 25.8.6–7). The prices are the company's, a location may have its own.
* A visit is an appointment or the live queue (§ 25.8.3). It belongs to an ordinary order, where it
  is paid (§ 25.8.9).
* A work may have several executors: in the tyre fitting only (§ 25.8.8), the service keeps one.
"""

from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import ArrayField, DateTimeRangeField, RangeOperators
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower
from django.utils.timezone import now

from c4rsys.companies.models import Company, Employment, Location
from c4rsys.platform.ids import uuid7
from c4rsys.platform.models import Currency


class State(models.TextChoices):
    """Of an entry of the settings: an archived one is not offered and stays in the old visits."""

    ACTIVE = "active"
    ARCHIVED = "archived"


class TyreSettings(models.Model):
    """The radii the company works with, in inches: the rows of its table of prices."""

    company = models.OneToOneField(Company, on_delete=models.PROTECT, related_name="+")
    radii = ArrayField(models.DecimalField(max_digits=4, decimal_places=1))
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "tyre_settings"

    def __str__(self) -> str:
        return f"tyre settings of {self.company_id}"


class TyrePost(models.Model):
    """A post of the tyre fitting in a location: one vehicle at a time."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=100)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "tyre_post"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="tyre_post_company_id_uniq"),
            models.UniqueConstraint("location", Lower("name"), name="tyre_post_name_uniq"),
            models.CheckConstraint(condition=~Q(name=""), name="tyre_post_name_not_empty"),
        ]

    def __str__(self) -> str:
        return self.name


class TyreVehicleType(models.Model):
    """A column of the table of prices: «car», «crossover», «truck» — as the company names them.
    `wheels` is how many wheels such a vehicle has: the number offered for a work."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=100)
    wheels = models.PositiveSmallIntegerField(default=4)
    sort = models.PositiveIntegerField(default=0)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "tyre_vehicle_type"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="tyre_vehicle_type_company_id_uniq"
            ),
            models.UniqueConstraint("company", Lower("name"), name="tyre_vehicle_type_name_uniq"),
            models.CheckConstraint(condition=~Q(name=""), name="tyre_vehicle_type_name_not_empty"),
            models.CheckConstraint(condition=Q(wheels__gt=0), name="tyre_vehicle_type_has_wheels"),
        ]

    def __str__(self) -> str:
        return self.name


class TyreSurcharge(models.Model):
    """Special tyres (run-flat, low profile) that make a work dearer by a percent (§ 25.8.6)."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=100)
    percent = models.DecimalField(max_digits=6, decimal_places=2)
    sort = models.PositiveIntegerField(default=0)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_at = models.DateTimeField(default=now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "tyre_surcharge"
        constraints = [
            models.UniqueConstraint(
                fields=["company", "id"], name="tyre_surcharge_company_id_uniq"
            ),
            models.UniqueConstraint("company", Lower("name"), name="tyre_surcharge_name_uniq"),
            models.CheckConstraint(condition=~Q(name=""), name="tyre_surcharge_name_not_empty"),
            models.CheckConstraint(condition=Q(percent__gt=0), name="tyre_surcharge_percent_gt_0"),
        ]

    def __str__(self) -> str:
        return self.name


class TyreWork(models.Model):
    """A work of the tyre fitting. A complex has one price for the whole vehicle; another work is
    counted by the wheel (§ 25.8.7)."""

    class Kind(models.TextChoices):
        COMPLEX = "complex"
        WHEEL = "wheel"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=200)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    # A valve or a patch costs the same for any wheel: one row of the table. PROPOSAL (agent).
    by_radius = models.BooleanField(default=True)
    # Whether the special tyres make it dearer: dismounting — yes, a valve — no. PROPOSAL (agent).
    surcharged = models.BooleanField(default=True)
    sort = models.PositiveIntegerField(default=0)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ACTIVE)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "tyre_work"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="tyre_work_company_id_uniq"),
            models.UniqueConstraint("company", Lower("name"), name="tyre_work_name_uniq"),
            models.CheckConstraint(condition=~Q(name=""), name="tyre_work_name_not_empty"),
        ]

    def __str__(self) -> str:
        return self.name


class TyrePrice(models.Model):
    """A cell of the table of prices (§ 25.8.2, § 25.8.6): of the company while the location is
    empty, or the location's own. The radius is empty for a work whose price does not depend on
    it."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    work = models.ForeignKey(TyreWork, on_delete=models.PROTECT, related_name="prices")
    vehicle_type = models.ForeignKey(TyreVehicleType, on_delete=models.PROTECT, related_name="+")
    radius = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    location = models.ForeignKey(
        Location, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    price = models.DecimalField(max_digits=20, decimal_places=4)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    updated_by_user_id = models.UUIDField()
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "tyre_price"
        constraints = [
            models.UniqueConstraint(
                fields=["work", "vehicle_type", "radius", "location"],
                nulls_distinct=False,
                name="tyre_price_cell_uniq",
            ),
            models.CheckConstraint(condition=Q(price__gte=0), name="tyre_price_gte_0"),
        ]
        indexes = [models.Index(fields=["company", "location"], name="tyre_price_location_idx")]

    def __str__(self) -> str:
        return f"{self.work_id} {self.radius}: {self.price}"


class TyreVisit(models.Model):
    """One vehicle that comes to the tyre fitting: by an appointment or without it (§ 25.8.3)."""

    class State(models.TextChoices):
        PLANNED = "planned"  # an appointment, the vehicle has not come yet
        WAITING = "waiting"  # it is here and waits for a post
        IN_PROGRESS = "in_progress"
        DONE = "done"
        CANCELLED = "cancelled"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    number = models.PositiveIntegerField()
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    vehicle_card = models.ForeignKey(
        "fleet.VehicleCard", on_delete=models.PROTECT, related_name="+"
    )
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    # The size may be not known yet when the client calls: it is asked with the first work.
    vehicle_type = models.ForeignKey(
        TyreVehicleType, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    radius = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    # The rear wheels when they are of another radius (§ 25.8.7).
    rear_radius = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    # The special tyres as they were chosen: [{id, name, percent}].
    surcharges = models.JSONField(default=list, blank=True)
    note = models.CharField(max_length=2000, blank=True, default="")
    planned_start = models.DateTimeField(null=True, blank=True)
    planned_end = models.DateTimeField(null=True, blank=True)
    planned_period = DateTimeRangeField(null=True, blank=True)
    # Of an appointment — the post kept for it; of a vehicle in work — the post it stands on.
    post = models.ForeignKey(
        TyrePost, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    arrived_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=2000, blank=True, default="")
    state = models.CharField(max_length=12, choices=State.choices, default=State.PLANNED)
    created_by_user_id = models.UUIDField()
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "tyre_visit"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="tyre_visit_company_id_uniq"),
            models.UniqueConstraint(fields=["company", "number"], name="tyre_visit_number_uniq"),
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
                name="tyre_visit_plan_complete",
            ),
            models.CheckConstraint(
                condition=~Q(state="planned") | Q(planned_start__isnull=False),
                name="tyre_visit_planned_has_time",
            ),
            models.CheckConstraint(
                condition=~Q(state__in=["waiting", "in_progress", "done"])
                | Q(arrived_at__isnull=False),
                name="tyre_visit_came_has_time",
            ),
            models.CheckConstraint(
                condition=~Q(state__in=["in_progress", "done"]) | Q(started_at__isnull=False),
                name="tyre_visit_started_has_time",
            ),
            models.CheckConstraint(
                condition=~Q(state__in=["done", "cancelled"]) | Q(finished_at__isnull=False),
                name="tyre_visit_finished_has_time",
            ),
            # One vehicle on a post at a time.
            models.UniqueConstraint(
                fields=["post"], condition=Q(state="in_progress"), name="tyre_visit_post_taken_uniq"
            ),
            # A vehicle is here once.
            models.UniqueConstraint(
                fields=["vehicle_card"],
                condition=Q(state__in=["waiting", "in_progress"]),
                name="tyre_visit_vehicle_here_uniq",
            ),
            # Two appointments do not take one post at the same time.
            ExclusionConstraint(
                name="tyre_visit_post_no_overlap",
                expressions=[
                    ("post", RangeOperators.EQUAL),
                    ("planned_period", RangeOperators.OVERLAPS),
                ],
                condition=Q(state__in=["planned", "waiting"]) & Q(post__isnull=False),
            ),
        ]
        indexes = [
            models.Index(fields=["company", "order"], name="tyre_visit_order_idx"),
            models.Index(fields=["location", "state"], name="tyre_visit_location_idx"),
            models.Index(fields=["vehicle_card", "state"], name="tyre_visit_vehicle_idx"),
        ]

    def __str__(self) -> str:
        return f"№ {self.number}"


class TyreJob(models.Model):
    """A work of a visit: a complex, or a number of wheels of one radius. What it was made of —
    the name, the price of the table, the percent of the special tyres — is kept as it was."""

    class State(models.TextChoices):
        PLANNED = "planned"
        DONE = "done"
        CANCELLED = "cancelled"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    visit = models.ForeignKey(TyreVisit, on_delete=models.PROTECT, related_name="jobs")
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    work = models.ForeignKey(TyreWork, on_delete=models.PROTECT, related_name="+")
    radius = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    quantity = models.PositiveSmallIntegerField(default=1)
    snapshot = models.JSONField()
    # Of the whole line; empty while the table has no price for it.
    price = models.DecimalField(max_digits=20, decimal_places=4, null=True, blank=True)
    # Put by hand instead of the price of the table.
    manual_price = models.BooleanField(default=False)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    sort = models.PositiveIntegerField(default=0)
    state = models.CharField(max_length=10, choices=State.choices, default=State.PLANNED)
    done_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "tyre_job"
        constraints = [
            models.UniqueConstraint(fields=["company", "id"], name="tyre_job_company_id_uniq"),
            models.UniqueConstraint(
                fields=["visit", "work", "radius"],
                condition=~Q(state="cancelled"),
                nulls_distinct=False,
                name="tyre_job_line_uniq",
            ),
            models.CheckConstraint(condition=Q(quantity__gt=0), name="tyre_job_quantity_gt_0"),
            models.CheckConstraint(
                condition=Q(price__isnull=True) | Q(price__gte=0), name="tyre_job_price_gte_0"
            ),
            models.CheckConstraint(
                condition=~Q(state="done") | Q(done_at__isnull=False), name="tyre_job_done_has_time"
            ),
        ]
        indexes = [models.Index(fields=["company", "order"], name="tyre_job_order_idx")]

    def __str__(self) -> str:
        return str(self.snapshot.get("name", ""))


class TyreJobExecutor(models.Model):
    """Who does the work: one or several employees (§ 25.8.8)."""

    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")
    job = models.ForeignKey(TyreJob, on_delete=models.PROTECT, related_name="executors")
    employment = models.ForeignKey(Employment, on_delete=models.PROTECT, related_name="+")

    class Meta:
        db_table = "tyre_job_executor"
        constraints = [
            models.UniqueConstraint(fields=["job", "employment"], name="tyre_job_executor_uniq"),
        ]
        indexes = [models.Index(fields=["employment"], name="tyre_job_executor_who_idx")]

    def __str__(self) -> str:
        return f"{self.employment_id} on {self.job_id}"
