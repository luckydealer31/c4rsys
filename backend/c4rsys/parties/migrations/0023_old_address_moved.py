from django.db import migrations

PROCESS = "migration:parties.0023_old_address_moved"


def move(apps, schema_editor):
    """The single address of the old form is no more (customer's decision of 03.12.2026): it goes
    to the registration address of a person or the legal address of a company when that is
    empty; when another address stands there, the old one is kept as a line of the comment, so
    that nothing is lost."""
    Audit = apps.get_model("platform", "AuditEvent")
    for name, kind_of in (("ClientCard", lambda c: "client_card"), ("Counterparty", lambda c: c.role)):
        model = apps.get_model("parties", name)
        for card in model.objects.exclude(address="").order_by("id"):
            old = card.address.strip()
            target = "registration_address" if card.kind == "person" else "legal_address"
            held = (getattr(card, target) or "").strip()
            after = {"address": ""}
            if old and not held:
                setattr(card, target, old[:500])
                after[target] = old[:500]
            elif old and held.casefold() != old.casefold():
                card.comment = f"{card.comment}\n{old}" if card.comment else old
                after["comment"] = card.comment
            card.address = ""
            card.version += 1
            card.save()
            Audit.objects.create(
                company_id=card.company_id,
                system_process=PROCESS,
                action="card.old_address_moved",
                object_type=kind_of(card),
                object_id=str(card.id),
                before={"address": old},
                after=after,
            )


class Migration(migrations.Migration):
    dependencies = [
        ("parties", "0022_level_party_data"),
        ("platform", "0007_retention_indexes"),
    ]

    operations = [migrations.RunPython(move, migrations.RunPython.noop)]
