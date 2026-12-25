"""The right to enter a client vehicle at an intake to the service (customer's decision of
25.12.2026): the service manager enters a new vehicle of a client, and not an own or a managed
one, for which «Create vehicles» stays.

In the starting set «Service manager» and in «Company administrator». The rights of the employees
who hold these sets already are not changed: the updated set is applied to them by a separate
action (§ 23.1.3, § 23.1.15)."""

from typing import Any

from django.db import migrations

CODE = "service.client_vehicle"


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
    dependencies = [("companies", "0044_vehicle_archive_view_permission")]

    operations = [migrations.RunPython(forward, backward)]
