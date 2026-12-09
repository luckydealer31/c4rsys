"""A sold vehicle taken into the management before this fix got its buyer declared by the
profile alone: the card of the vehicle showed no owner. The buyer is an investor now (customer's
decision of 09.12.2026): where the being of the buyer's client card has a card of an investor
already, that card is declared — by a new declaration, as every change of the declared owner
(§ 8.3.13); the request to the owner and its answers stay his: the profile is the same. A buyer
without such a card is left as he is: a migration makes no cards."""

from django.db import migrations


def forwards(apps, schema_editor):
    Claim = apps.get_model("fleet", "VehicleOwnerClaim")
    Offer = apps.get_model("fleet", "VehicleSaleOffer")
    Client = apps.get_model("parties", "ClientCard")
    Counterparty = apps.get_model("parties", "Counterparty")
    for claim in Claim.objects.filter(source="sale", kind="profile", counterparty__isnull=True):
        latest = (
            Claim.objects.filter(vehicle_card_id=claim.vehicle_card_id)
            .order_by("-created_at")
            .first()
        )
        if latest is None or latest.pk != claim.pk:
            continue
        offer = (
            Offer.objects.filter(vehicle_card_id=claim.vehicle_card_id, state="accepted")
            .order_by("-created_at")
            .first()
        )
        client = Client.objects.filter(pk=offer.buyer_client_id).first() if offer else None
        while client is not None and client.merged_into_id is not None:
            client = Client.objects.filter(pk=client.merged_into_id).first()
        if client is None or client.party_id is None:
            continue
        investor = Counterparty.objects.filter(
            company_id=claim.company_id, party_id=client.party_id, role="investor", state="active"
        ).first()
        if investor is None:
            continue
        name = investor.company_name or " ".join(
            x for x in (investor.last_name, investor.first_name, investor.middle_name) if x
        )
        Claim.objects.create(
            company_id=claim.company_id,
            vehicle_card_id=claim.vehicle_card_id,
            kind="counterparty",
            owner_user_id=claim.owner_user_id,
            counterparty=investor,
            manual_name=name,
            source="sale",
            created_by_user_id=claim.created_by_user_id,
        )


class Migration(migrations.Migration):
    dependencies = [("fleet", "0036_sale_offer"), ("parties", "0023_old_address_moved")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
