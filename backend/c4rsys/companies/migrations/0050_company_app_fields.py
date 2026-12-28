"""The choice of data becomes a choice of fields (§ 25.7.5; customer's decision of 28.12.2026):
`["clients"]` → `{"clients": ["client.full_name", …]}`. An application keeps exactly what it could
read before: the codes each mark opened then are written out here."""

from django.db import migrations, models

OPENED = {
    "clients": [
        "client.kind",
        "client.full_name",
        "client.last_name",
        "client.first_name",
        "client.middle_name",
        "client.phone",
        "client.email",
        "client.address",
        "client.state",
        "client.merged_into",
        "client.created_at",
        "client.updated_at",
    ],
    "client_documents": [
        "client.birth_date",
        "client.id_document.type",
        "client.id_document.number",
        "client.id_document.issued_on",
        "client.id_document.expires_on",
        "client.id_document.issued_by",
        "client.driver_license.number",
        "client.driver_license.categories",
        "client.driver_license.issued_on",
        "client.driver_license.expires_on",
        "client.driver_license.issued_by",
        "client.registration_number",
        "client.tax_number",
    ],
    "counterparties": [
        "counterparty.kind",
        "counterparty.full_name",
        "counterparty.phone",
        "counterparty.email",
        "counterparty.address",
        "counterparty.registration",
        "counterparty.category",
        "counterparty.state",
        "counterparty.merged_into",
        "counterparty.created_at",
        "counterparty.updated_at",
    ],
    "vehicles": [
        "vehicle.name",
        "vehicle.make",
        "vehicle.model",
        "vehicle.year",
        "vehicle.vin",
        "vehicle.plate",
        "vehicle.color",
        "vehicle.odometer",
        "vehicle.odometer_unit",
        "vehicle.location",
        "vehicle.state",
        "vehicle.merged_into",
        "vehicle.created_at",
        "vehicle.updated_at",
    ],
    "rentals": [
        "rental.number",
        "rental.booking_number",
        "rental.state",
        "rental.start",
        "rental.planned_end",
        "rental.end",
        "rental.tariff",
        "rental.cost",
        "rental.deposit",
        "rental.issue_place",
        "rental.return_place",
        "rental.planned_return_place",
        "client.id",
        "vehicle.id",
        "order.id",
        "rental.created_at",
        "rental.updated_at",
    ],
    "orders": [
        "order.number",
        "order.state",
        "order.charged",
        "order.paid",
        "order.balance",
        "order.payment_due_on",
        "order.closed_at",
        "client.id",
        "order.created_at",
        "order.updated_at",
    ],
    "service": [
        "service.number",
        "service.state",
        "service.reason",
        "service.planned_start",
        "service.planned_end",
        "service.accepted_at",
        "service.finished_at",
        "service.works",
        "service.works.price",
        "service.materials",
        "service.materials.amount",
        "service.total",
        "service.location",
        "vehicle.id",
        "order.id",
        "service.created_at",
        "service.updated_at",
    ],
    "warehouse": [
        "item.name",
        "item.article",
        "item.manufacturer",
        "item.barcodes",
        "item.unit",
        "item.price",
        "item.quantity",
        "item.stock",
        "item.state",
        "item.created_at",
        "item.updated_at",
    ],
}


def to_fields(apps, schema_editor):
    for app in apps.get_model("companies", "CompanyApp").objects.all():
        app.data_access = {kind: OPENED[kind] for kind in app.data_access}
        app.save(update_fields=["data_access"])


def to_kinds(apps, schema_editor):
    for app in apps.get_model("companies", "CompanyApp").objects.all():
        app.data_access = [kind for kind in OPENED if kind in app.data_access]
        app.save(update_fields=["data_access"])


class Migration(migrations.Migration):
    dependencies = [("companies", "0049_company_app_keys")]

    operations = [
        migrations.AlterField(
            model_name="companyapp",
            name="data_access",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.RunPython(to_fields, to_kinds),
    ]
