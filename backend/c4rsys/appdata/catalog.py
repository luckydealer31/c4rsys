"""The codes of the data an application may read (ТЗ § 25.7.5; customer's decisions of
28.12.2026): one list for the answers and for the reference of developers, so the two cannot part.

A code is `object.field`. Where a template of a document has the same value (c4rsys.documents
.fields, § 18.2), the code is the same. An answer is machine-readable: a moment is ISO 8601 in
UTC, money is an amount with its currency, a value of a fixed set is its word. The examples are
invented. PROPOSAL (agent): the sections, the codes beyond those of the templates, the types.
"""

from dataclasses import dataclass
from typing import Any

from c4rsys.companies.models import CompanyApp
from c4rsys.fleet.models import VehicleCard
from c4rsys.orders.models import Order
from c4rsys.parties.extended import ID_DOCUMENT_TYPES
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.rentals.models import Rental
from c4rsys.service.models import ServiceOperation
from c4rsys.warehouse.models import Item

Data = CompanyApp.Data

ID = "id"
TEXT = "text"
NUMBER = "number"
# A number with a fraction, as text: a float would lose its last digits.
DECIMAL = "decimal"
DATE = "date"
MOMENT = "moment"
CHOICE = "choice"
MONEY = "money"
LIST = "list"
TYPES = (ID, TEXT, NUMBER, DECIMAL, DATE, MOMENT, CHOICE, MONEY, LIST)


@dataclass(frozen=True)
class Code:
    code: str
    type: str
    example: Any
    # The words of a choice.
    values: tuple[str, ...] = ()


@dataclass(frozen=True)
class Section:
    # The address: /api/v1/<name>.
    name: str
    # What the company must let the application read.
    data: str
    codes: tuple[Code, ...]
    # The states a list may be asked for.
    states: tuple[str, ...] = ()

    @property
    def id_code(self) -> str:
        return self.codes[0].code

    @property
    def names(self) -> tuple[str, ...]:
        return tuple(c.code for c in self.codes)


def _id(code: str, last: int) -> Code:
    return Code(code, ID, f"01975f3a-7c10-7d42-9a55-0000000000{last:02d}")


def _money(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "THB"}


CREATED = "2026-12-20T03:15:00+00:00"
CHANGED = "2026-12-28T04:40:00+00:00"

# A proposal of a preliminary order is not a booking yet (decision З2).
RENTAL_STATES = tuple(x for x in Rental.State.values if x != Rental.State.PROPOSED)
# «Ready to close» is an open order whose operations are finished (§ 12.2.3).
ORDER_STATES = (*Order.State.values, "ready_to_close")

SECTIONS: tuple[Section, ...] = (
    Section(
        "clients",
        Data.CLIENTS,
        (
            _id("client.id", 1),
            Code("client.kind", CHOICE, "person", tuple(ClientCard.Kind.values)),
            Code("client.full_name", TEXT, "Petrova Anna"),
            Code("client.last_name", TEXT, "Petrova"),
            Code("client.first_name", TEXT, "Anna"),
            Code("client.middle_name", TEXT, ""),
            Code("client.phone", TEXT, "+66812345678"),
            Code("client.email", TEXT, "anna@example.com"),
            Code("client.address", TEXT, "Phuket, Patong, 12/3"),
            Code("client.state", CHOICE, "active", tuple(ClientCard.State.values)),
            Code("client.merged_into", ID, None),
            Code("client.created_at", MOMENT, CREATED),
            Code("client.updated_at", MOMENT, CHANGED),
        ),
        tuple(ClientCard.State.values),
    ),
    Section(
        "client-documents",
        Data.CLIENT_DOCUMENTS,
        (
            _id("client.id", 1),
            Code("client.birth_date", DATE, "1990-05-17"),
            Code("client.id_document.type", CHOICE, "passport", ID_DOCUMENT_TYPES),
            Code("client.id_document.number", TEXT, "AB1234567"),
            Code("client.id_document.issued_on", DATE, "2021-03-02"),
            Code("client.id_document.expires_on", DATE, "2031-03-02"),
            Code("client.id_document.issued_by", TEXT, "MOI"),
            Code("client.driver_license.number", TEXT, "77 01 123456"),
            Code("client.driver_license.categories", LIST, ["A", "B"]),
            Code("client.driver_license.issued_on", DATE, "2019-08-11"),
            Code("client.driver_license.expires_on", DATE, "2029-08-11"),
            Code("client.driver_license.issued_by", TEXT, "GIBDD 7701"),
            Code("client.registration_number", TEXT, ""),
            Code("client.tax_number", TEXT, ""),
            Code("client.updated_at", MOMENT, CHANGED),
        ),
        tuple(ClientCard.State.values),
    ),
    Section(
        "counterparties",
        Data.COUNTERPARTIES,
        (
            _id("counterparty.id", 2),
            Code("counterparty.kind", CHOICE, "company", tuple(Counterparty.Kind.values)),
            Code("counterparty.full_name", TEXT, "Andaman Parts Co., Ltd."),
            Code("counterparty.phone", TEXT, "+6676123456"),
            Code("counterparty.email", TEXT, "sales@example.com"),
            Code("counterparty.address", TEXT, "Phuket, Kathu, 88"),
            Code("counterparty.registration", TEXT, "0835560000000"),
            Code("counterparty.category", TEXT, "Parts"),
            Code("counterparty.state", CHOICE, "active", tuple(Counterparty.State.values)),
            Code("counterparty.merged_into", ID, None),
            Code("counterparty.created_at", MOMENT, CREATED),
            Code("counterparty.updated_at", MOMENT, CHANGED),
        ),
        tuple(Counterparty.State.values),
    ),
    Section(
        "vehicles",
        Data.VEHICLES,
        (
            _id("vehicle.id", 3),
            Code("vehicle.name", TEXT, "Honda Click 125"),
            Code("vehicle.make", TEXT, "Honda"),
            Code("vehicle.model", TEXT, "Click"),
            Code("vehicle.year", NUMBER, 2024),
            Code("vehicle.vin", TEXT, "MLHJF5810R5000001"),
            Code("vehicle.plate", TEXT, "1กก 1234"),
            Code("vehicle.color", TEXT, "red"),
            Code("vehicle.odometer", DECIMAL, "12450"),
            Code("vehicle.odometer_unit", CHOICE, "km", tuple(VehicleCard.OdometerUnit.values)),
            Code("vehicle.location", TEXT, "Phuket"),
            Code("vehicle.state", CHOICE, "active", tuple(VehicleCard.State.values)),
            Code("vehicle.merged_into", ID, None),
            Code("vehicle.created_at", MOMENT, CREATED),
            Code("vehicle.updated_at", MOMENT, CHANGED),
        ),
        tuple(VehicleCard.State.values),
    ),
    Section(
        "rentals",
        Data.RENTALS,
        (
            _id("rental.id", 4),
            Code("rental.number", NUMBER, 128),
            Code("rental.booking_number", NUMBER, 57),
            Code("rental.state", CHOICE, "active", RENTAL_STATES),
            Code("rental.start", MOMENT, "2026-12-28T03:00:00+00:00"),
            Code("rental.planned_end", MOMENT, "2027-01-04T03:00:00+00:00"),
            Code("rental.end", MOMENT, None),
            Code("rental.tariff", TEXT, "Daily"),
            Code("rental.cost", MONEY, _money("2100.00")),
            Code("rental.deposit", MONEY, _money("3000.00")),
            Code("rental.issue_place", TEXT, "Phuket"),
            Code("rental.return_place", TEXT, ""),
            Code("rental.planned_return_place", TEXT, "Phuket"),
            _id("client.id", 1),
            _id("vehicle.id", 3),
            _id("order.id", 5),
            Code("rental.created_at", MOMENT, CREATED),
            Code("rental.updated_at", MOMENT, CHANGED),
        ),
        RENTAL_STATES,
    ),
    Section(
        "orders",
        Data.ORDERS,
        (
            _id("order.id", 5),
            Code("order.number", NUMBER, 341),
            Code("order.state", CHOICE, "open", ORDER_STATES),
            # An order may have amounts in several currencies.
            Code("order.charged", LIST, [_money("2100.00")]),
            Code("order.paid", LIST, [_money("600.00")]),
            Code("order.balance", LIST, [_money("1500.00")]),
            Code("order.payment_due_on", DATE, "2027-01-04"),
            Code("order.closed_at", MOMENT, None),
            _id("client.id", 1),
            Code("order.created_at", MOMENT, CREATED),
            Code("order.updated_at", MOMENT, CHANGED),
        ),
        tuple(Order.State.values),
    ),
    Section(
        "service",
        Data.SERVICE,
        (
            _id("service.id", 6),
            Code("service.number", NUMBER, 42),
            Code("service.state", CHOICE, "in_progress", tuple(ServiceOperation.State.values)),
            Code("service.reason", TEXT, "Brakes squeak"),
            Code("service.planned_start", MOMENT, "2026-12-28T02:00:00+00:00"),
            Code("service.planned_end", MOMENT, "2026-12-28T09:00:00+00:00"),
            Code("service.accepted_at", MOMENT, "2026-12-28T02:10:00+00:00"),
            Code("service.finished_at", MOMENT, None),
            Code(
                "service.works",
                LIST,
                [{"name": "Brake pads", "state": "done", "price": _money("500.00")}],
            ),
            Code(
                "service.materials",
                LIST,
                [{"name": "Pads, front", "quantity": "1", "amount": _money("350.00")}],
            ),
            Code("service.total", MONEY, _money("850.00")),
            Code("service.location", TEXT, "Phuket"),
            _id("vehicle.id", 3),
            _id("order.id", 5),
            Code("service.created_at", MOMENT, CREATED),
            Code("service.updated_at", MOMENT, CHANGED),
        ),
        tuple(ServiceOperation.State.values),
    ),
    Section(
        "warehouse",
        Data.WAREHOUSE,
        (
            _id("item.id", 7),
            Code("item.name", TEXT, "Brake pads, front"),
            Code("item.article", TEXT, "BP-125F"),
            Code("item.manufacturer", TEXT, "Brembo"),
            Code("item.barcodes", LIST, ["4006381333931"]),
            Code("item.unit", CHOICE, "piece", tuple(Item.Unit.values)),
            Code("item.price", MONEY, _money("350.00")),
            Code("item.quantity", DECIMAL, "14"),
            Code("item.stock", LIST, [{"location": "Phuket", "quantity": "14"}]),
            Code("item.state", CHOICE, "active", tuple(Item.State.values)),
            Code("item.created_at", MOMENT, CREATED),
            Code("item.updated_at", MOMENT, CHANGED),
        ),
        tuple(Item.State.values),
    ),
)
BY_NAME = {s.name: s for s in SECTIONS}


def reference() -> list[dict[str, Any]]:
    """The sections as the page for developers shows them; the names of the codes in the language
    of the reader belong to the interface."""
    return [
        {
            "name": s.name,
            "data": s.data,
            "states": list(s.states),
            "codes": [
                {
                    "code": c.code,
                    "type": c.type,
                    "example": c.example,
                    "values": list(c.values),
                }
                for c in s.codes
            ],
        }
        for s in SECTIONS
    ]
