"""The right to see the prices of works and parts in the service (customer's decision of
26.12.2026): the mechanic works without them.

In the starting set «Service manager» and in «Company administrator». The rights of the employees
who hold these sets already are not changed: the updated set is applied to them by a separate
action (§ 23.1.3, § 23.1.15). They go on seeing the prices all the same: both sets have «Change
prices of works in orders», and whoever changes the prices sees them."""

from typing import Any

from django.db import migrations

CODE = "service.price.view"


def forward(apps: Any, schema_editor: Any) -> None:
    permission = apps.get_model("companies", "Permission")
    item = apps.get_model("companies", "PermissionSetItem")
    sets = apps.get_model("companies", "PermissionSet")
    permission.objects.get_or_create(code=CODE, defaults={"section": "service"})
    for code in ("company_admin", "service_manager"):
        holder = sets.objects.get(code=code, is_system=True)
        item.objects.get_or_create(permission_set=holder, permission_id=CODE)


def backward(apps: Any, schema_editor: Any) -> None:
    apps.get_model("companies", "PermissionSetItem").objects.filter(permission_id=CODE).delete()
    apps.get_model("companies", "Permission").objects.filter(code=CODE).delete()


class Migration(migrations.Migration):
    dependencies = [("companies", "0045_client_vehicle_at_intake_permission")]

    operations = [migrations.RunPython(forward, backward)]
