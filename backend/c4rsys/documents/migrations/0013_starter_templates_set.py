"""The full set of starting templates: fifteen, in English, Russian and Thai (ТЗ § 18.1.5–18.1.6,
§ 18.1.11, § 12.1.6; customer's request of 23.12.2026). The former eight get new texts and their
next version; made documents and the templates of companies stay as they are."""

from typing import Any

from django.db import migrations

from c4rsys.documents import starters


def add(apps: Any, schema_editor: Any) -> None:
    starters.apply(apps)


class Migration(migrations.Migration):
    dependencies = [("documents", "0012_vehicle_abbreviation")]

    operations = [migrations.RunPython(add, migrations.RunPython.noop)]
