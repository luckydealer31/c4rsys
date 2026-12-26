"""The tyre fitting, an application of its own (customer's decision of 26.12.2026; ТЗ § 25.8): its
type of activity context, its rights and two starting sets.

The rights go into «Company administrator» and into the new sets. The rights of the employees who
hold «Company administrator» already are not changed: the updated set is applied to them by a
separate action (§ 23.1.3, § 23.1.15)."""

from typing import Any

from django.db import migrations, models

from c4rsys.platform.ids import uuid7

RIGHTS = (
    "tyres.view",
    "tyres.create",
    "tyres.client_vehicle",
    "tyres.work",
    "tyres.price.view",
    "tyres.price",
    "tyres.reopen",
    "tyres.catalog",
    "tyres.policy.manage",
)
SETS = {
    "tyre_manager": (
        "vehicle.view",
        "client.find",
        "client.list",
        "client.create",
        "client.edit",
        "client.link.request",
        "order.view",
        "order.create",
        "order.edit",
        "order.form",
        "order.assign_responsible",
        "finance.payment.receive",
        "tyres.view",
        "tyres.create",
        "tyres.client_vehicle",
        "tyres.work",
        "tyres.price.view",
        "tyres.price",
        "tyres.catalog",
        "documents.view",
        "documents.upload",
        "documents.create",
        "tasks.own",
        "tasks.queue",
        "tasks.create",
        "tasks.view_all",
        "tasks.manage",
        "reports.view",
    ),
    "tyre_fitter": (
        "vehicle.view",
        "tyres.view",
        "tyres.work",
        "tasks.own",
        "tasks.queue",
        "tasks.create",
    ),
}


def forward(apps: Any, schema_editor: Any) -> None:
    permission = apps.get_model("companies", "Permission")
    item = apps.get_model("companies", "PermissionSetItem")
    sets = apps.get_model("companies", "PermissionSet")
    for code in RIGHTS:
        permission.objects.get_or_create(code=code, defaults={"section": "tyres"})
    admin = sets.objects.get(code="company_admin", is_system=True)
    for code in RIGHTS:
        item.objects.get_or_create(permission_set=admin, permission_id=code)
    for name, codes in SETS.items():
        holder, _ = sets.objects.get_or_create(
            code=name, is_system=True, defaults={"id": uuid7()}
        )
        for code in codes:
            item.objects.get_or_create(permission_set=holder, permission_id=code)


def backward(apps: Any, schema_editor: Any) -> None:
    item = apps.get_model("companies", "PermissionSetItem")
    sets = apps.get_model("companies", "PermissionSet")
    item.objects.filter(permission_set__code__in=SETS, permission_set__is_system=True).delete()
    sets.objects.filter(code__in=SETS, is_system=True).delete()
    item.objects.filter(permission_id__in=RIGHTS).delete()
    apps.get_model("companies", "Permission").objects.filter(code__in=RIGHTS).delete()


class Migration(migrations.Migration):
    dependencies = [("companies", "0046_service_price_view_permission")]

    operations = [
        migrations.AlterField(
            model_name="activitycontext",
            name="type",
            field=models.CharField(
                choices=[
                    ("rental", "Rental"),
                    ("service", "Service"),
                    ("warehouse", "Warehouse"),
                    ("tyres", "Tyres"),
                ],
                max_length=20,
            ),
        ),
        migrations.RunPython(forward, backward),
    ]
