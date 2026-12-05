from django.db import migrations, models


def split_look(apps, schema_editor):
    """The look of the tags of a group is three choices now (customer's decision of 06.12.2026):
    the shape, the outline and the filling. What was chosen before is kept."""
    groups = apps.get_model("tags", "TagGroup").objects
    groups.filter(outlined=True).update(border="solid")
    groups.filter(style="square").update(shape="square", style="fill")


class Migration(migrations.Migration):
    dependencies = [
        ("tags", "0007_group_outlined"),
    ]

    operations = [
        migrations.AddField(
            model_name="taggroup",
            name="shape",
            field=models.CharField(default="round", max_length=20),
        ),
        migrations.AddField(
            model_name="taggroup",
            name="border",
            field=models.CharField(default="none", max_length=20),
        ),
        migrations.RunPython(split_look, migrations.RunPython.noop),
    ]
