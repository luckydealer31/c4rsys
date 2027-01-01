import secrets

from django.db import migrations


def ids_of_identifiers(apps, schema_editor):
    """Every detail of a company gets an ID and is put into the public card by itself (customer's
    decision of 01.01.2027); where all of them stood in the card together, each one stands."""
    Company = apps.get_model("companies", "Company")
    for company in Company.objects.all().iterator():
        details = [
            item if item.get("id") else {"id": secrets.token_hex(4), **item}
            for item in company.identifiers or []
        ]
        public = []
        for key in company.public_fields:
            if key == "identifiers":
                public.extend(f"identifier:{item['id']}" for item in details)
            else:
                public.append(key)
        if details != list(company.identifiers or []) or public != list(company.public_fields):
            company.identifiers = details
            company.public_fields = public
            company.save(update_fields=["identifiers", "public_fields"])


class Migration(migrations.Migration):
    dependencies = [
        ("companies", "0053_company_contacts"),
    ]

    operations = [
        migrations.RunPython(ids_of_identifiers, migrations.RunPython.noop),
    ]
