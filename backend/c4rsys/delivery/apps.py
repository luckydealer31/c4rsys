from django.apps import AppConfig


class DeliveryConfig(AppConfig):
    """Delivery and internal move of vehicles (ТЗ гл. 15)."""

    name = "c4rsys.delivery"
    label = "delivery"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        # What was done with a vehicle: a card with nothing of it may be taken away as created
        # by mistake (customer's decision of 07.12.2026).
        from c4rsys.delivery.models import Delivery
        from c4rsys.fleet import services as vehicle_cards

        vehicle_cards.register_card_records(
            lambda ids: Delivery.objects.filter(vehicle_card_id__in=ids).values_list(
                "vehicle_card_id", flat=True
            )
        )
        # § 17.3.1 (block 16): a charged delivery belongs to its start location.
        from c4rsys.delivery import finance_links
        from c4rsys.finance import attribution

        attribution.register_source("delivery", finance_links.deliveries)
        # § 2.8.2: the records of the module in the single search line.
        from c4rsys.delivery import search as delivery_search
        from c4rsys.platform import search as platform_search

        platform_search.register("trip", delivery_search.provider)
        from c4rsys.companies import locations
        from c4rsys.delivery import money, services
        from c4rsys.fleet import moves
        from c4rsys.fleet import services as fleet
        from c4rsys.orders import services as orders

        orders.register_operations(services.operations_for_order, services.operations_for_orders)
        orders.register_history(services.history_for_order)
        orders.register_on_cancel(services.on_order_cancel)
        # § 15.2.2 (decision Д-4): a client delivery is charged; estimated without a client.
        orders.register_on_client_assigned(money.on_client_assigned)
        orders.register_estimated(money.estimated_for_order, money.estimated_for_orders)
        locations.register_blockers(services.location_blockers)
        # Decision Д-3: a vehicle in transit is held for issues, moves and the service.
        moves.register_busy(services.vehicle_busy)
        fleet.register_occupancy(services.occupancy)
        fleet.register_schedule("delivery", services.schedule)
        fleet.register_later_operations(services.started_after)
        # § 8.6.5: deliveries made after a merge of cards are assigned at its split.
        from c4rsys.delivery import card_records
        from c4rsys.fleet import merges

        merges.register_card_records(card_records.PROVIDER)
        # Block 12, part Б: unfinished deliveries stop an archive (§ 8.7.5).
        fleet.register_pending(services.pending)
