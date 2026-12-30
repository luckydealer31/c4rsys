"""A receipt may be in a currency other than the main one of the company (customer's decision
of 30.12.2026): the rate of the purchase is written into the receipt, and the costs of the
stock are kept by it. The receipts made before were all in the main currency: nothing changes
for them."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("warehouse", "0030_asset_sale_currency"),
    ]

    operations = [
        migrations.AddField(
            model_name="receipt",
            name="cost_currency",
            field=models.CharField(blank=True, default="", max_length=3),
        ),
        migrations.AddField(
            model_name="receipt",
            name="cost_rate",
            field=models.DecimalField(blank=True, decimal_places=12, max_digits=28, null=True),
        ),
    ]
