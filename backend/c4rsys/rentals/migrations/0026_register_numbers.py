"""The registers of numbers (customer's decision of 11.12.2026): one of the rentals and the
bookings of a company, one of its ordered services. The records made before are numbered by the
date they were made; the number of a booking becomes the number of the register."""

from django.db import migrations, models
from django.db.models import Q


def number_all(apps, schema_editor):
    Rental = apps.get_model("rentals", "Rental")
    Line = apps.get_model("rentals", "ExtraServiceLine")
    Counter = apps.get_model("platform", "CompanyCounter")

    def keep(company_id, kind, last):
        Counter.objects.update_or_create(
            company_id=company_id, kind=kind, defaults={"last_value": last}
        )

    booked = set(
        Rental.objects.exclude(booking_number__isnull=True).values_list("id", flat=True)
    )
    Rental.objects.exclude(booking_number__isnull=True).update(booking_number=None)
    last: dict = {}
    for pk, company_id in Rental.objects.order_by("created_at", "id").values_list(
        "id", "company_id"
    ):
        last[company_id] = last.get(company_id, 0) + 1
        fields = {"number": last[company_id]}
        if pk in booked:
            fields["booking_number"] = last[company_id]
        Rental.objects.filter(pk=pk).update(**fields)
    for company_id, value in last.items():
        keep(company_id, "rental", value)

    last = {}
    for pk, company_id in Line.objects.order_by("created_at", "id").values_list(
        "id", "company_id"
    ):
        last[company_id] = last.get(company_id, 0) + 1
        Line.objects.filter(pk=pk).update(number=last[company_id])
    for company_id, value in last.items():
        keep(company_id, "service_line", value)


class Migration(migrations.Migration):
    dependencies = [
        ("rentals", "0025_rental_direct"),
        ("platform", "0007_retention_indexes"),
    ]

    operations = [
        migrations.AddField(
            model_name="rental",
            name="number",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="extraserviceline",
            name="number",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.RunPython(number_all, migrations.RunPython.noop),
        # A booking is updated twice above, which leaves deferred checks of its foreign keys
        # pending; PostgreSQL builds no index on a table with pending checks, so they run here.
        migrations.RunSQL("SET CONSTRAINTS ALL IMMEDIATE", migrations.RunSQL.noop),
        migrations.AddConstraint(
            model_name="rental",
            constraint=models.UniqueConstraint(
                condition=Q(number__isnull=False),
                fields=("company", "number"),
                name="rental_number_uniq",
            ),
        ),
        migrations.AddConstraint(
            model_name="extraserviceline",
            constraint=models.UniqueConstraint(
                condition=Q(number__isnull=False),
                fields=("company", "number"),
                name="rental_extra_service_line_number_uniq",
            ),
        ),
    ]
