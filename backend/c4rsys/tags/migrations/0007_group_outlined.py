from django.db import migrations, models


def outline_to_flag(apps, schema_editor):
    """The look «outline» is no more (customer's decision of 05.12.2026): the tags of a group are
    always filled, and the outline is a mark of its own."""
    apps.get_model("tags", "TagGroup").objects.filter(style="outline").update(
        style="fill", outlined=True
    )


class Migration(migrations.Migration):
    dependencies = [
        ("tags", "0006_group_style"),
    ]

    operations = [
        migrations.AddField(
            model_name="taggroup",
            name="outlined",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(outline_to_flag, migrations.RunPython.noop),
    ]
