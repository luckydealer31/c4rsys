import json

from django.db import migrations

PROCESS = "migration:parties.0022_level_party_data"
# The data that are the same in every role of a being (persons.COMMON on 03.12.2026).
SINGLE = (
    "first_name",
    "last_name",
    "middle_name",
    "birth_date",
    "company_name",
    "address",
    "id_document",
    "driver_license",
    "driving_since",
    "registration_address",
    "residence_address",
    "country",
    "legal_form",
    "registration_number",
    "tax_number",
    "legal_address",
    "actual_address",
    "director_name",
    "contact_person",
    "bank_details",
    "signatory_name",
    "signatory_basis",
)
# Lists: what every card holds is put together.
LISTS = {"other_documents": "number", "papers": "file_id"}


def _empty(value):
    return value in (None, "", [], {})


def _bare(value):
    return "".join(ch for ch in str(value or "") if ch.isalnum()).casefold()


def _plain(value):
    return json.loads(json.dumps(value, default=str))


def level(apps, schema_editor):
    """The cards joined into one being by 0021 kept their own data, so the roles of one person
    showed different contacts. They are made the same at once (customer's decision of
    03.12.2026): the contacts and the lists of documents are put together, so that nothing is
    lost; of the other data the filled value is taken, and of two different ones — that of the
    card changed last."""
    Party = apps.get_model("parties", "Party")
    Client = apps.get_model("parties", "ClientCard")
    Counterparty = apps.get_model("parties", "Counterparty")
    ClientContact = apps.get_model("parties", "ClientContact")
    CounterpartyContact = apps.get_model("parties", "CounterpartyContact")
    Audit = apps.get_model("platform", "AuditEvent")

    for party in Party.objects.order_by("id"):
        cards = [
            *Client.objects.filter(party_id=party.id).exclude(state="merged"),
            *Counterparty.objects.filter(party_id=party.id).exclude(state="merged"),
        ]
        if len(cards) < 2:
            continue
        # The card changed last comes last: its value wins among different ones.
        cards.sort(key=lambda c: (c.updated_at, str(c.id)))
        values = {}
        for name in SINGLE:
            filled = [getattr(c, name) for c in cards if not _empty(getattr(c, name))]
            if filled:
                values[name] = filled[-1]
        for name, key in LISTS.items():
            merged, seen = [], set()
            for card in reversed(cards):
                for item in getattr(card, name) or []:
                    mark = _bare(item.get(key)) if isinstance(item, dict) else json.dumps(item)
                    if mark not in seen:
                        seen.add(mark)
                        merged.append(item)
            values[name] = merged
        contacts = {}
        for card in cards:
            for c in card.contacts.order_by("kind", "value"):
                contacts.setdefault((c.kind, c.messenger, c.value_normalized), c)

        for card in cards:
            client = isinstance(card, Client)
            changed = {}
            for name, value in values.items():
                if _plain(getattr(card, name)) != _plain(value):
                    changed[name] = value
            held = {(c.kind, c.messenger, c.value_normalized) for c in card.contacts.all()}
            missing = [c for mark, c in contacts.items() if mark not in held]
            if not changed and not missing:
                continue
            before = {name: _plain(getattr(card, name)) for name in changed}
            for name, value in changed.items():
                setattr(card, name, value)
            card.version += 1
            card.save()
            model = ClientContact if client else CounterpartyContact
            owner = "client" if client else "counterparty"
            for c in missing:
                model.objects.create(
                    company_id=card.company_id,
                    kind=c.kind,
                    value=c.value,
                    value_normalized=c.value_normalized,
                    messenger=c.messenger,
                    **{owner: card},
                )
            Audit.objects.create(
                company_id=card.company_id,
                system_process=PROCESS,
                action="card.common_data_levelled",
                object_type="client_card" if client else card.role,
                object_id=str(card.id),
                before=before,
                after={
                    **{name: _plain(value) for name, value in changed.items()},
                    "contacts_added": [f"{c.kind}:{c.value}" for c in missing],
                },
            )


class Migration(migrations.Migration):
    dependencies = [
        ("parties", "0021_party"),
        ("platform", "0007_retention_indexes"),
    ]

    operations = [migrations.RunPython(level, migrations.RunPython.noop)]
