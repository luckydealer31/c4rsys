"""The data of a company under the codes of the catalog (ТЗ § 25.7.5), a page of records at a
time: every source is read once for the page. Money no client is told — purchase costs, pay of
contractors — is not given, nor are notes of employees (PROPOSAL)."""

from collections import defaultdict
from collections.abc import Callable, Collection
from datetime import UTC, date, datetime
from decimal import Decimal
from functools import lru_cache
from typing import Any
from uuid import UUID

from django.db.models import QuerySet

from c4rsys.companies import locations
from c4rsys.finance import settlements
from c4rsys.fleet import listing, shared
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard
from c4rsys.orders import services as orders
from c4rsys.orders.models import Order
from c4rsys.parties import counterparties
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.platform.models import Currency
from c4rsys.platform.money import round_money
from c4rsys.rentals import billing, rentals
from c4rsys.rentals.models import Rental
from c4rsys.service import materials, operations
from c4rsys.service.models import ServiceJob, ServiceOperation
from c4rsys.tyres import visits
from c4rsys.tyres.models import TyreVisit
from c4rsys.warehouse import catalog as items
from c4rsys.warehouse import stock
from c4rsys.warehouse.models import Item, SalePrice

Record = dict[str, Any]
# The codes the answer needs: what costs much is counted only when it is asked for.
Codes = Collection[str]


@lru_cache(maxsize=256)
def _minor_units(currency: str) -> int:
    """A currency of the system reference never changes its minor units (audit item 14)."""
    return Currency.objects.get(code=currency).minor_units


def _money(amount: Decimal | None, currency: str | None) -> dict[str, str] | None:
    if amount is None or not currency:
        return None
    return {"amount": str(round_money(amount, _minor_units(currency))), "currency": currency}


def _day(value: date | None) -> str | None:
    return value.isoformat() if value else None


def _moment(value: datetime | None) -> str | None:
    return value.astimezone(UTC).isoformat() if value else None


def _id(value: UUID | None) -> str | None:
    return str(value) if value else None


def _number(value: Decimal | None) -> str | None:
    return None if value is None else f"{value.normalize():f}"


def _amounts(found: dict[str, Decimal]) -> list[dict[str, str] | None]:
    """An amount of each currency; a currency nothing is left in is not told of."""
    return [_money(amount, currency) for currency, amount in sorted(found.items()) if amount]


def _contacts(card: ClientCard | Counterparty) -> dict[str, str]:
    """The first phone and the first email of a card, as documents take them."""
    found: dict[str, str] = {}
    for contact in card.contacts.all():
        found.setdefault(contact.kind, contact.value)
    return found


# --- Clients and counterparties -----------------------------------------------------------------


def _clients(company_id: UUID) -> QuerySet[Any]:
    return ClientCard.objects.filter(company_id=company_id).prefetch_related("contacts")


def _address(card: ClientCard) -> str:
    if card.kind == ClientCard.Kind.COMPANY:
        return card.legal_address or card.actual_address or card.address
    return card.registration_address or card.residence_address or card.address


def _full_name(card: ClientCard) -> str:
    """As the documents name a client by the same code: the surname first (§ 18.2.5)."""
    return card.company_name or " ".join(
        x for x in (card.last_name, card.first_name, card.middle_name) if x
    )


def _client_records(company_id: UUID, cards: list[ClientCard], codes: Codes) -> list[Record]:
    figures = (
        settlements.figures_of_clients(company_id, [card.id for card in cards])
        if {"client.debt", "client.balance"} & set(codes)
        else {}
    )
    result = []
    for card in cards:
        contacts = _contacts(card)
        money = figures.get(card.id) or settlements.ClientFigures()
        result.append(
            {
                "client.id": str(card.id),
                "client.kind": card.kind,
                "client.full_name": _full_name(card),
                "client.last_name": card.last_name,
                "client.first_name": card.first_name,
                "client.middle_name": card.middle_name,
                "client.phone": contacts.get("phone", ""),
                "client.email": contacts.get("email", ""),
                "client.address": _address(card),
                "client.debt": _amounts(money.unpaid),
                "client.balance": _amounts(money.balance),
                "client.state": card.state,
                "client.merged_into": _id(card.merged_into_id),
                "client.created_at": _moment(card.created_at),
                "client.updated_at": _moment(card.updated_at),
            }
        )
    return result


def _paper(prefix: str, paper: dict[str, Any] | None, names: tuple[str, ...]) -> Record:
    """A document of a card kept as an object; its dates are ISO texts already."""
    held = paper or {}
    return {f"{prefix}.{name}": held.get(name) or None for name in names}


def _client_document_records(
    company_id: UUID, cards: list[ClientCard], codes: Codes
) -> list[Record]:
    return [
        {
            "client.id": str(card.id),
            "client.birth_date": _day(card.birth_date),
            **_paper(
                "client.id_document",
                card.id_document,
                ("type", "number", "issued_on", "expires_on", "issued_by"),
            ),
            **_paper(
                "client.driver_license",
                card.driver_license,
                ("number", "categories", "issued_on", "expires_on", "issued_by"),
            ),
            "client.registration_number": card.registration_number,
            "client.tax_number": card.tax_number,
            "client.updated_at": _moment(card.updated_at),
        }
        for card in cards
    ]


def _counterparties(company_id: UUID) -> QuerySet[Any]:
    """Without the investors: they are of another role, and no choice of the company names them."""
    return counterparties.of_company(company_id, Counterparty.Role.COUNTERPARTY).prefetch_related(
        "contacts"
    )


def _counterparty_records(
    company_id: UUID, cards: list[Counterparty], codes: Codes
) -> list[Record]:
    owed = (
        settlements.payables_of(company_id, [card.id for card in cards])
        if {"counterparty.debt", "counterparty.debt_incomplete"} & set(codes)
        else {}
    )
    result = []
    for card in cards:
        contacts = _contacts(card)
        debt = owed.get(card.id) or settlements.Payable()
        result.append(
            {
                "counterparty.id": str(card.id),
                "counterparty.kind": card.kind,
                "counterparty.full_name": counterparties.display_name(card),
                "counterparty.phone": contacts.get("phone", ""),
                "counterparty.email": contacts.get("email", ""),
                "counterparty.address": card.address,
                "counterparty.registration": card.registration,
                "counterparty.category": card.category,
                "counterparty.debt": _amounts(debt.amounts),
                "counterparty.debt_incomplete": debt.incomplete,
                "counterparty.state": card.state,
                "counterparty.merged_into": _id(card.merged_into_id),
                "counterparty.created_at": _moment(card.created_at),
                "counterparty.updated_at": _moment(card.updated_at),
            }
        )
    return result


# --- Vehicles and rentals -----------------------------------------------------------------------


def _places(company_id: UUID) -> dict[UUID | None, str]:
    return dict(locations.locations_of(company_id).values_list("id", "name"))


def _vehicles(company_id: UUID) -> QuerySet[Any]:
    return fleet.cards_of(company_id, include_merged=True)


def _vehicle_records(company_id: UUID, cards: list[VehicleCard], codes: Codes) -> list[Record]:
    batch = listing.Batch(cards)
    described = shared.cards_values(cards, batch)
    places = _places(company_id)
    result = []
    for card in cards:
        values = described[card.id]
        reading = batch.readings.get(card.id)
        result.append(
            {
                "vehicle.id": str(card.id),
                "vehicle.name": card.name,
                "vehicle.make": values.get("make_name") or "",
                "vehicle.model": values.get("model_name") or "",
                "vehicle.year": values.get("year"),
                "vehicle.vin": values.get("vin") or "",
                "vehicle.plate": values.get("plate") or "",
                "vehicle.color": values.get("color") or "",
                "vehicle.odometer": _number(reading.value) if reading else None,
                "vehicle.odometer_unit": reading.unit if reading else card.odometer_unit,
                "vehicle.location": places.get(card.accounting_location_id, ""),
                "vehicle.state": card.state,
                "vehicle.merged_into": _id(card.merged_into_id),
                "vehicle.created_at": _moment(card.created_at),
                "vehicle.updated_at": _moment(card.updated_at),
            }
        )
    return result


def _rentals(company_id: UUID) -> QuerySet[Any]:
    return rentals.rentals_of(company_id).exclude(state=Rental.State.PROPOSED)


def _rental_records(company_id: UUID, found: list[Rental], codes: Codes) -> list[Record]:
    places = _places(company_id)
    result = []
    for rental in found:
        snapshot = rental.tariff_snapshot or {}
        base = billing.base_calculation(rental) if "rental.cost" in codes else None
        deposit = (snapshot.get("vehicle_terms") or {}).get("deposit") or {}
        result.append(
            {
                "rental.id": str(rental.id),
                "rental.number": rental.number,
                "rental.booking_number": rental.booking_number,
                "rental.state": rental.state,
                "rental.start": _moment(rental.actual_start or rental.planned_start),
                "rental.planned_end": _moment(rental.planned_end),
                "rental.end": _moment(rental.actual_end),
                "rental.tariff": snapshot.get("name") or "",
                "rental.cost": _money(base[1].base_amount, base[1].currency) if base else None,
                "rental.deposit": _money(
                    Decimal(str(deposit.get("amount"))), snapshot.get("currency")
                )
                if deposit.get("required")
                else None,
                "rental.issue_place": rental.issue_place_note
                or rental.issue_place_address
                or places.get(rental.issue_location_id, ""),
                "rental.return_place": rental.return_place_note
                or places.get(rental.return_location_id, ""),
                "rental.planned_return_place": places.get(rental.planned_return_location_id, ""),
                "client.id": _id(rental.client_id),
                "vehicle.id": str(rental.vehicle_card_id),
                "order.id": str(rental.order_id),
                "rental.created_at": _moment(rental.created_at),
                "rental.updated_at": _moment(rental.updated_at),
            }
        )
    return result


# --- Orders and the service ---------------------------------------------------------------------


def _orders(company_id: UUID) -> QuerySet[Any]:
    return orders.orders_of(company_id)


def _order_records(company_id: UUID, found: list[Order], codes: Codes) -> list[Record]:
    ids = [order.id for order in found]
    amounts = orders.amounts_of_orders(company_id, ids)
    done = orders.operations_of_orders(company_id, ids)
    result = []
    for order in found:
        money = sorted(amounts[order.id].items())
        result.append(
            {
                "order.id": str(order.id),
                "order.number": order.number,
                "order.state": orders.display_state(order, done[order.id]),
                "order.charged": [_money(m.charged, currency) for currency, m in money],
                "order.paid": [_money(m.paid, currency) for currency, m in money],
                "order.balance": [_money(m.balance, currency) for currency, m in money],
                "order.payment_due_on": _day(order.payment_due_on),
                "order.closed_at": _moment(order.closed_at),
                "client.id": _id(order.client_id),
                "order.created_at": _moment(order.created_at),
                "order.updated_at": _moment(order.updated_at),
            }
        )
    return result


def _service(company_id: UUID) -> QuerySet[Any]:
    return operations.operations_of(company_id)


def _service_records(company_id: UUID, found: list[ServiceOperation], codes: Codes) -> list[Record]:
    places = _places(company_id)
    jobs: dict[UUID, list[ServiceJob]] = defaultdict(list)
    owner: dict[UUID, UUID] = {}
    for job in ServiceJob.objects.filter(operation_id__in=[op.id for op in found]).order_by(
        "created_at", "id"
    ):
        jobs[job.operation_id].append(job)
        owner[job.id] = job.operation_id
    parts: dict[UUID, list[tuple[Record, Decimal | None, str]]] = defaultdict(list)
    for state in materials.states_of(materials.of_jobs(list(owner))):
        if state.consumed <= 0:
            continue
        used_in = state.material.currency_id
        amount = materials.amount_of(state)
        parts[owner[state.material.job_id]].append(
            (
                {
                    "name": state.material.item_name,
                    "quantity": _number(state.consumed),
                    "amount": _money(amount, used_in),
                },
                amount,
                used_in,
            )
        )
    result = []
    for op in found:
        # The total as in the documents: the works done and the parts used (§ 18.2).
        works = jobs[op.id]
        total = sum(
            (j.price or Decimal(0) for j in works if j.state in ("done", "terminated")), Decimal(0)
        ) + sum((amount or Decimal(0) for _, amount, _ in parts[op.id]), Decimal(0))
        currency = next(
            (x for x in (*(j.currency_id for j in works), *(c for _, _, c in parts[op.id])) if x),
            None,
        )
        result.append(
            {
                "service.id": str(op.id),
                "service.number": op.number,
                "service.state": op.state,
                "service.reason": op.reason,
                "service.planned_start": _moment(op.planned_start),
                "service.planned_end": _moment(op.planned_end),
                "service.accepted_at": _moment(op.accepted_at),
                "service.finished_at": _moment(op.finished_at),
                "service.works": [
                    {
                        "name": str(j.snapshot.get("name", "")),
                        "state": j.state,
                        "price": _money(j.price, j.currency_id),
                    }
                    for j in works
                    if j.state != ServiceJob.State.CANCELLED
                ],
                "service.materials": [row for row, _, _ in parts[op.id]],
                "service.total": _money(total, currency),
                "service.location": places.get(op.location_id, ""),
                "vehicle.id": str(op.vehicle_card_id),
                "order.id": str(op.order_id),
                "service.created_at": _moment(op.created_at),
                "service.updated_at": _moment(op.updated_at),
            }
        )
    return result


# --- The tyre fitting ---------------------------------------------------------------------------


def _visits(company_id: UUID) -> QuerySet[Any]:
    return visits.visits_of(company_id).select_related("vehicle_type")


def _visit_records(company_id: UUID, found: list[TyreVisit], codes: Codes) -> list[Record]:
    places = _places(company_id)
    jobs = visits.jobs_of([visit.id for visit in found])
    result = []
    for visit in found:
        works = jobs.get(visit.id, [])
        # The total as in the window of the visit: every work that is not cancelled.
        total: dict[str, Decimal] = defaultdict(Decimal)
        for job in works:
            total[job.currency_id] += job.price or Decimal(0)
        result.append(
            {
                "tyres.id": str(visit.id),
                "tyres.number": visit.number,
                "tyres.state": visit.state,
                "tyres.vehicle_type": visit.vehicle_type.name if visit.vehicle_type else "",
                "tyres.radius": _number(visit.radius),
                "tyres.rear_radius": _number(visit.rear_radius),
                "tyres.special": [str(mark["name"]) for mark in visit.surcharges],
                "tyres.planned_start": _moment(visit.planned_start),
                "tyres.planned_end": _moment(visit.planned_end),
                "tyres.arrived_at": _moment(visit.arrived_at),
                "tyres.started_at": _moment(visit.started_at),
                "tyres.finished_at": _moment(visit.finished_at),
                "tyres.works": [
                    {
                        "name": str(job.snapshot.get("name", "")),
                        "radius": _number(job.radius),
                        "quantity": job.quantity,
                        "state": job.state,
                        "price": _money(job.price, job.currency_id),
                    }
                    for job in works
                ],
                "tyres.total": _amounts(total),
                "tyres.location": places.get(visit.location_id, ""),
                "vehicle.id": str(visit.vehicle_card_id),
                "order.id": str(visit.order_id),
                "tyres.created_at": _moment(visit.created_at),
                "tyres.updated_at": _moment(visit.updated_at),
            }
        )
    return result


# --- The warehouse ------------------------------------------------------------------------------


def _items(company_id: UUID) -> QuerySet[Any]:
    return items.items_of(company_id)


def _item_records(company_id: UUID, found: list[Item], codes: Codes) -> list[Record]:
    warehouses = {c.id: c.location.name for c in locations.storage_contexts(company_id)}
    held = stock.totals(company_id, set(warehouses))
    prices = {
        price.item_id: price
        for price in SalePrice.objects.filter(
            company_id=company_id,
            item_id__in=[item.id for item in found],
            lot__isnull=True,
            packaging__isnull=True,
        )
    }
    result = []
    for item in found:
        price = prices.get(item.id)
        # Two warehouses of one location are one line: the program is told of locations.
        places: dict[str, Decimal] = defaultdict(Decimal)
        for context_id, cell in held.get(item.id, {}).items():
            places[warehouses[context_id]] += cell["quantity"]
        result.append(
            {
                "item.id": str(item.id),
                "item.name": item.name,
                "item.article": item.article,
                "item.manufacturer": item.manufacturer.name
                if item.manufacturer
                else item.manufacturer_other,
                "item.barcodes": sorted(b.code for b in item.barcodes.all()),
                "item.unit": item.unit,
                "item.price": _money(price.amount, price.currency) if price else None,
                "item.quantity": _number(sum(places.values(), Decimal(0))),
                "item.stock": [
                    {"location": name, "quantity": _number(quantity)}
                    for name, quantity in sorted(places.items())
                ],
                "item.state": item.state,
                "item.created_at": _moment(item.created_at),
                "item.updated_at": _moment(item.updated_at),
            }
        )
    return result


# The section of the catalog → its records in the database and how they are written out.
READERS: dict[str, tuple[Callable[[UUID], QuerySet[Any]], Callable[..., list[Record]]]] = {
    "clients": (_clients, _client_records),
    "client-documents": (_clients, _client_document_records),
    "counterparties": (_counterparties, _counterparty_records),
    "vehicles": (_vehicles, _vehicle_records),
    "rentals": (_rentals, _rental_records),
    "orders": (_orders, _order_records),
    "service": (_service, _service_records),
    "tyres": (_visits, _visit_records),
    "warehouse": (_items, _item_records),
}
