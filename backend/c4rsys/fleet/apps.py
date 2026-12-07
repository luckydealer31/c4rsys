from django.apps import AppConfig


class FleetConfig(AppConfig):
    """Vehicles: global identity, company cards and odometer history (ТЗ гл. 8)."""

    name = "c4rsys.fleet"
    label = "fleet"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        # What was done with a vehicle: a card with nothing of it may be taken away as created
        # by mistake (customer's decision of 07.12.2026).
        from c4rsys.fleet import services as vehicle_cards
        from c4rsys.fleet.models import (
            VehicleCardMerge,
            VehicleDisposal,
            VehicleMove,
            VehicleTransferReversal,
        )

        vehicle_cards.register_card_records(
            lambda ids: VehicleMove.objects.filter(vehicle_card_id__in=ids).values_list(
                "vehicle_card_id", flat=True
            )
        )
        vehicle_cards.register_card_records(
            lambda ids: VehicleDisposal.objects.filter(vehicle_card_id__in=ids).values_list(
                "vehicle_card_id", flat=True
            )
        )
        vehicle_cards.register_card_records(
            lambda ids: VehicleCardMerge.objects.filter(primary_id__in=ids).values_list(
                "primary_id", flat=True
            )
        )
        vehicle_cards.register_card_records(
            lambda ids: VehicleTransferReversal.objects.filter(vehicle_card_id__in=ids).values_list(
                "vehicle_card_id", flat=True
            )
        )
        # A vehicle on a warehouse was moved there, and a card with more than one period has
        # changed its relation or was restored.
        from django.db.models import Count

        from c4rsys.fleet.models import VehicleCard, VehicleCardPeriod

        vehicle_cards.register_card_records(
            lambda ids: VehicleCard.objects.filter(
                pk__in=ids, storage_context__isnull=False
            ).values_list("pk", flat=True)
        )
        vehicle_cards.register_card_records(
            lambda ids: (
                VehicleCardPeriod.objects.filter(vehicle_card_id__in=ids)
                .values("vehicle_card_id")
                .annotate(n=Count("pk"))
                .filter(n__gt=1)
                .values_list("vehicle_card_id", flat=True)
            )
        )
        # § 2.8.2: the records of the module in the single search line.
        from c4rsys.fleet import search as fleet_search
        from c4rsys.platform import search as platform_search

        platform_search.register("vehicle", fleet_search.provider)
        from c4rsys.companies import locations
        from c4rsys.fleet import moves, services
        from c4rsys.orders import services as orders

        locations.register_blockers(services.location_blockers)
        # § 20.3.4: requests to the owner of a vehicle and the answers are mandatory.
        from c4rsys.fleet import owner_notices
        from c4rsys.notifications import rules
        from c4rsys.notifications import services as notifications

        notifications.register_check(owner_notices.requests)
        # § 8.8.3, § 8.8.7: restrictions that began or ended meanwhile.
        from c4rsys.fleet import restrictions

        notifications.register_check(restrictions.run)
        # § 20.3.4 (block 16 B): open conflicts of identifiers of the company's cards.
        from c4rsys.fleet import identity

        notifications.register_check(identity.notify_open)
        # § 8.2.3: the files of the global documents are read by the owner.
        from c4rsys.files import services as files
        from c4rsys.fleet import vehicle_documents

        files.register_reader(vehicle_documents.PURPOSE, vehicle_documents.file_reader)
        # § 8.3.15: the readings of the odometer in the category «mileage and fuel».
        from c4rsys.fleet import disclosure

        disclosure.register_provider("mileage_fuel", disclosure.readings_for_owner)
        rules.on_journal("vehicle.owner_answered", owner_notices.on_answer)
        rules.on_journal("vehicle.management_withdrawn", owner_notices.on_withdrawn)
        # The link of an investor with a profile is broken: nothing is passed to the owner.
        from c4rsys.fleet import owner_requests
        from c4rsys.parties import links as profile_links

        profile_links.register_on_break(owner_requests.on_link_broken)
        orders.register_operations(moves.operations_for_order, moves.operations_for_orders)
        orders.register_history(moves.history_for_order)
        orders.register_on_cancel(moves.on_order_cancel)
        # § 24.1.8: the ownership of vehicles moves with the merge of accounts.
        from c4rsys.fleet.userlinks import VehicleLinks
        from c4rsys.platform import userlinks

        userlinks.register(VehicleLinks())
        # § 8.1.2: the client vehicles in the client card.
        from c4rsys.fleet import owners
        from c4rsys.parties import history as client_history

        client_history.register_owned_vehicles(owners.vehicles_of_clients)
        # The papers of vehicles are read by the service that reads the documents of suppliers
        # (customer's decision of 22.11.2026).
        from c4rsys.fleet import recognition
        from c4rsys.warehouse import recognition_anthropic as outer

        if outer.available():
            recognition.register(
                outer.NAME,
                lambda content, kind: outer.ask(
                    content, kind, recognition.INSTRUCTION, recognition.SCHEMA
                ),
            )
