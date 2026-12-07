"""The right to take away a vehicle card created by mistake (customer's decision of 07.12.2026):
a card with no operation of any kind goes to the archive in one action.

In «Company administrator» only (PROPOSAL of the agent: the customer said «those with the full
rights, the director»)."""

from typing import Any

from django.db import migrations

CODE = "vehicle.mistake"


def forward(apps: Any, schema_editor: Any) -> None:
    permission = apps.get_model("companies", "Permission")
    item = apps.get_model("companies", "PermissionSetItem")
    admin = apps.get_model("companies", "PermissionSet").objects.get(
        code="company_admin", is_system=True
    )
    permission.objects.get_or_create(code=CODE, defaults={"section": "vehicle"})
    item.objects.get_or_create(permission_set=admin, permission_id=CODE)


def backward(apps: Any, schema_editor: Any) -> None:
    apps.get_model("companies", "PermissionSetItem").objects.filter(permission_id=CODE).delete()
    apps.get_model("companies", "Permission").objects.filter(code=CODE).delete()


class Migration(migrations.Migration):
    dependencies = [("companies", "0042_party_join_permission")]

    operations = [migrations.RunPython(forward, backward)]
