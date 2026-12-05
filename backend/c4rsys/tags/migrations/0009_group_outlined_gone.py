from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("tags", "0008_group_shape_border"),
    ]

    operations = [
        migrations.RemoveField(model_name="taggroup", name="outlined"),
    ]
