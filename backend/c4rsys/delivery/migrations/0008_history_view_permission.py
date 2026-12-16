"""The right to see the history of changes of a trip, a rental and an order (customer's decision
of 16.12.2026): who did what and when is not for everyone who sees the record.

In «Company administrator» only (the customer named the administrator and the head as examples;
that no other set has it is the agent's choice, not confirmed).

The migration stands here and not in `companies`: a new leaf of `companies` changes the order of
the whole plan so that `fleet.0020` (an exclusion constraint over a uuid) comes before
`rentals.0005`, which creates `btree_gist` — and a clean database is not built. That old
migration is not changed here; see TESTING_NOTES, section 412."""

from typing import Any

from django.db import migrations

CODE = "history.view"


def forward(apps: Any, schema_editor: Any) -> None:
    permission = apps.get_model("companies", "Permission")
    item = apps.get_model("companies", "PermissionSetItem")
    admin = apps.get_model("companies", "PermissionSet").objects.get(
        code="company_admin", is_system=True
    )
    permission.objects.get_or_create(code=CODE, defaults={"section": "company"})
    item.objects.get_or_create(permission_set=admin, permission_id=CODE)


def backward(apps: Any, schema_editor: Any) -> None:
    apps.get_model("companies", "PermissionSetItem").objects.filter(permission_id=CODE).delete()
    apps.get_model("companies", "Permission").objects.filter(code=CODE).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("companies", "0044_vehicle_archive_view_permission"),
        ("delivery", "0007_delivery_terminated_removed"),
    ]

    operations = [migrations.RunPython(forward, backward)]
