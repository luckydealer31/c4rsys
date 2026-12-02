"""The contacts are one kind for a group of tags (customer's decision of 02.12.2026): a group made
for clients, counterparties or investors becomes a group for the contacts."""

from typing import Any

from django.db import migrations

OLD = ("client", "counterparty", "investor")


def forward(apps: Any, schema_editor: Any) -> None:
    group = apps.get_model("tags", "TagGroup")
    for row in group.objects.all():
        kinds = list(row.kinds or [])
        if not any(kind in OLD for kind in kinds):
            continue
        row.kinds = ["contact", *(kind for kind in kinds if kind not in OLD)]
        row.save(update_fields=["kinds"])


class Migration(migrations.Migration):
    dependencies = [("tags", "0004_group_code")]

    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
