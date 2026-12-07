from django.apps import AppConfig


class FinanceConfig(AppConfig):
    """Money of the company: accounts, articles, accruals and money records (ТЗ гл. 17)."""

    name = "c4rsys.finance"
    label = "finance"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        # What was done with a vehicle: a card with nothing of it may be taken away as created
        # by mistake (customer's decision of 07.12.2026).
        from c4rsys.finance.models import ExpenseShare, MoneyMovement
        from c4rsys.fleet import services as vehicle_cards

        vehicle_cards.register_card_records(
            lambda ids: MoneyMovement.objects.filter(vehicle_id__in=ids).values_list(
                "vehicle_id", flat=True
            )
        )
        vehicle_cards.register_card_records(
            lambda ids: ExpenseShare.objects.filter(vehicle_id__in=ids).values_list(
                "vehicle_id", flat=True
            )
        )
        # § 2.8.2: the records of the module in the single search line.
        from c4rsys.finance import search as finance_search
        from c4rsys.platform import search as platform_search

        platform_search.register("payment", finance_search.provider)
        # Receipts of expenses are read by the service that reads the other documents (customer's
        # decision of 23.11.2026).
        from c4rsys.files import services as files
        from c4rsys.finance import expense_drafts
        from c4rsys.warehouse import recognition_anthropic as outer

        files.register_reader("expense_receipt", expense_drafts.file_reader)
        if outer.available():
            expense_drafts.register(
                outer.NAME,
                lambda content, kind: outer.ask(
                    content, kind, expense_drafts.INSTRUCTION, expense_drafts.SCHEMA
                ),
            )
        from c4rsys.companies import services as companies
        from c4rsys.finance import articles, charges, deposits, offsets, payments
        from c4rsys.orders import services as orders

        companies.register_created(articles.create_starting)
        orders.register_charged(charges.charged_for_order, charges.charged_for_orders)
        orders.register_charge_lines(charges.lines_for_order)
        orders.register_cost_changes(charges.changes_for_order)
        orders.register_paid(payments.paid_for_order, payments.paid_for_orders)
        orders.register_paid(offsets.paid_for_order, offsets.paid_for_orders)
        orders.register_paid(deposits.paid_for_order, deposits.paid_for_orders)
        orders.register_history(payments.history_for_order)
        orders.register_history(offsets.history_for_order)
        # § 6.5.2–6.5.3: settlements in the merge and the split of client cards.
        from c4rsys.finance import client_cards
        from c4rsys.parties import merges

        merges.register_check("client", client_cards.merge_check)
        merges.register_card_records(client_cards.PROVIDER)
        orders.register_on_client_moved(client_cards.on_client_moved)
