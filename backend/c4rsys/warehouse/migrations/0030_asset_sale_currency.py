"""The own selling price of a unit gets a currency of its own (customer's decision of
30.12.2026): until now it shared the currency of the purchase cost. The prices set before stay
in the currency they were in — that of the unit; no amount changes."""

from django.db import migrations, models
from django.db.models import F


def keep_currency(apps, schema_editor):
    asset = apps.get_model("warehouse", "Asset")
    asset.objects.filter(sale_price__isnull=False).update(sale_currency=F("currency"))


class Migration(migrations.Migration):
    dependencies = [
        ("warehouse", "0029_receipt_document_number"),
    ]

    operations = [
        migrations.AddField(
            model_name="asset",
            name="sale_currency",
            field=models.CharField(blank=True, default="", max_length=3),
        ),
        migrations.RunPython(keep_currency, migrations.RunPython.noop),
    ]
