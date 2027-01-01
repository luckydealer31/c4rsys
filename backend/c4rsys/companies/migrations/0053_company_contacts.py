import secrets

from django.db import migrations, models


def contacts_of_fields(apps, schema_editor):
    """The phones and the email of every company become its contacts (customer's decision of
    01.01.2027); where the phone or the email stood in the public card, the contact stands."""
    Company = apps.get_model("companies", "Company")
    for company in Company.objects.all().iterator():
        contacts = []
        phone = email = None
        if company.phone:
            phone = secrets.token_hex(4)
            contacts.append(
                {"id": phone, "kind": "phone", "value": company.phone, "label": company.phone_label}
            )
        for item in company.extra_phones or []:
            if item.get("number"):
                contacts.append(
                    {
                        "id": secrets.token_hex(4),
                        "kind": "phone",
                        "value": item["number"],
                        "label": item.get("label", ""),
                    }
                )
        if company.email:
            email = secrets.token_hex(4)
            contacts.append({"id": email, "kind": "email", "value": company.email, "label": ""})
        public = []
        for key in company.public_fields:
            if key == "phone":
                if phone:
                    public.append(f"contact:{phone}")
            elif key == "email":
                if email:
                    public.append(f"contact:{email}")
            else:
                public.append(key)
        if contacts or public != list(company.public_fields):
            company.contacts = contacts
            company.public_fields = public
            company.save(update_fields=["contacts", "public_fields"])


class Migration(migrations.Migration):
    dependencies = [
        ("companies", "0052_company_public_split"),
    ]

    operations = [
        migrations.AddField(
            model_name="company",
            name="contacts",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.RunPython(contacts_of_fields, migrations.RunPython.noop),
    ]
