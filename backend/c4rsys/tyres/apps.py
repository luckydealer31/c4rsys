from django.apps import AppConfig


class TyresConfig(AppConfig):
    """Tyre fitting (ТЗ § 25.8): a work application with its own context in each location."""

    name = "c4rsys.tyres"
    label = "tyres"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        from c4rsys.companies import deactivation, locations, readiness
        from c4rsys.finance import attribution
        from c4rsys.fleet import merges
        from c4rsys.fleet import services as vehicle_cards
        from c4rsys.orders import services as orders
        from c4rsys.parties import history as client_history
        from c4rsys.platform import search as platform_search
        from c4rsys.tyres import catalog, links, visits
        from c4rsys.tyres.models import TyreVisit

        # The context in a location: its condition and what keeps it (§ 4.3.1, § 4.4.1).
        readiness.register(catalog.CONTEXT, catalog.has_active_work)
        locations.register_blockers(links.location_blockers)
        deactivation.register_blocker(links.company_blockers)
        # The order holds the visits: their state, cost, cancellation and history (§ 12.1.9).
        orders.register_operations(links.operations_for_order, links.operations_for_orders)
        orders.register_estimated(links.estimated_for_order, links.estimated_for_orders)
        orders.register_client_view(links.client_view_for_order)
        orders.register_on_client_assigned(visits.on_client_assigned)
        orders.register_on_cancel(visits.on_order_cancel)
        orders.register_history(links.history_for_order)
        attribution.register_source("tyre_job", links.places)
        # The common cards of the vehicles and of the clients (§ 8.6.5, § 6.1.14).
        vehicle_cards.register_card_records(
            lambda ids: TyreVisit.objects.filter(vehicle_card_id__in=ids).values_list(
                "vehicle_card_id", flat=True
            )
        )
        merges.register_card_records(links.CARD_RECORDS)
        client_history.register_order_vehicles(links.order_vehicles)
        platform_search.register(links.KIND, links.search)
