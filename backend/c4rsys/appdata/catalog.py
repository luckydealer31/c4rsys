"""The codes of the data an application may read (ТЗ § 25.7.5; customer's decisions of
28.12.2026): one list for the answers and for the reference of developers, so the two cannot part.

A code is `object.field`. Where a template of a document has the same value (c4rsys.documents
.fields, § 18.2), the code is the same. An answer is machine-readable: a moment is ISO 8601 in
UTC, money is an amount with its currency, a value of a fixed set is its word. The examples are
invented. PROPOSAL (agent): the sections, the codes beyond those of the templates, the types.

The company chooses first the kinds of data and then, under «More», every field by itself
(customer's decision of 28.12.2026): `group` tells which fields a kind is chosen with — the main
ones and the contacts — and which wait for a mark of their own: documents and money (PROPOSAL).
A module of c4rsys brings its own section with `module`; a test does not let a module be without
one.
"""

from dataclasses import dataclass
from typing import Any

from c4rsys.companies.models import ActivityContext, CompanyApp
from c4rsys.fleet.models import VehicleCard
from c4rsys.orders.models import Order
from c4rsys.parties.extended import ID_DOCUMENT_TYPES
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.rentals.models import Rental
from c4rsys.service.models import ServiceOperation
from c4rsys.tyres.models import TyreVisit
from c4rsys.warehouse.models import Item

Data = CompanyApp.Data
Module = ActivityContext.Type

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
BOOLEAN = "boolean"
TYPES = (ID, TEXT, NUMBER, DECIMAL, DATE, MOMENT, CHOICE, MONEY, LIST, BOOLEAN)

# Comes with every record of an opened section and is not chosen: without it the records could not
# be told apart.
ALWAYS = "always"
MAIN = "main"
CONTACTS = "contacts"
DOCUMENTS = "documents"
MONEY_OF = "money"
GROUPS = (ALWAYS, MAIN, CONTACTS, DOCUMENTS, MONEY_OF)


@dataclass(frozen=True)
class Code:
    code: str
    type: str
    example: Any
    # The words of a choice.
    values: tuple[str, ...] = ()
    group: str = MAIN
    # The list whose lines have this value: `service.works.price` is the `price` of a line of
    # `service.works`, there only when it is opened too.
    within: str = ""


@dataclass(frozen=True)
class Section:
    # The address: /api/v1/<name>.
    name: str
    # What the company must let the application read.
    data: str
    codes: tuple[Code, ...]
    # The states a list may be asked for.
    states: tuple[str, ...] = ()
    # The application of c4rsys the data belong to: a company that has it not is not offered them.
    module: str = ""

    @property
    def id_code(self) -> str:
        return self.codes[0].code

    @property
    def names(self) -> tuple[str, ...]:
        return tuple(c.code for c in self.codes)

    @property
    def always(self) -> tuple[str, ...]:
        return tuple(c.code for c in self.codes if c.group == ALWAYS)

    @property
    def nested(self) -> dict[str, str]:
        """The value of a line of a list → the list."""
        return {c.code: c.within for c in self.codes if c.within}

    @property
    def state_code(self) -> str:
        return self.id_code.removesuffix(".id") + ".state"

    @property
    def changed_code(self) -> str:
        return self.id_code.removesuffix(".id") + ".updated_at"


def _id(code: str, last: int, group: str = MAIN) -> Code:
    return Code(code, ID, f"01975f3a-7c10-7d42-9a55-0000000000{last:02d}", group=group)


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
            _id("client.id", 1, ALWAYS),
            Code("client.kind", CHOICE, "person", tuple(ClientCard.Kind.values)),
            Code("client.full_name", TEXT, "Petrova Anna"),
            Code("client.last_name", TEXT, "Petrova"),
            Code("client.first_name", TEXT, "Anna"),
            Code("client.middle_name", TEXT, ""),
            Code("client.phone", TEXT, "+66812345678", group=CONTACTS),
            Code("client.email", TEXT, "anna@example.com", group=CONTACTS),
            Code("client.address", TEXT, "Phuket, Patong, 12/3", group=CONTACTS),
            # What is not paid yet, and the balance as in the card of the client (§ 17.2.13).
            Code("client.debt", LIST, [_money("1500.00")], group=MONEY_OF),
            Code("client.balance", LIST, [_money("-1500.00")], group=MONEY_OF),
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
            _id("client.id", 1, ALWAYS),
            Code("client.birth_date", DATE, "1990-05-17", group=DOCUMENTS),
            Code("client.id_document.type", CHOICE, "passport", ID_DOCUMENT_TYPES, group=DOCUMENTS),
            Code("client.id_document.number", TEXT, "AB1234567", group=DOCUMENTS),
            Code("client.id_document.issued_on", DATE, "2021-03-02", group=DOCUMENTS),
            Code("client.id_document.expires_on", DATE, "2031-03-02", group=DOCUMENTS),
            Code("client.id_document.issued_by", TEXT, "MOI", group=DOCUMENTS),
            Code("client.driver_license.number", TEXT, "77 01 123456", group=DOCUMENTS),
            Code("client.driver_license.categories", LIST, ["A", "B"], group=DOCUMENTS),
            Code("client.driver_license.issued_on", DATE, "2019-08-11", group=DOCUMENTS),
            Code("client.driver_license.expires_on", DATE, "2029-08-11", group=DOCUMENTS),
            Code("client.driver_license.issued_by", TEXT, "GIBDD 7701", group=DOCUMENTS),
            Code("client.registration_number", TEXT, "", group=DOCUMENTS),
            Code("client.tax_number", TEXT, "", group=DOCUMENTS),
            Code("client.updated_at", MOMENT, CHANGED, group=ALWAYS),
        ),
    ),
    Section(
        "counterparties",
        Data.COUNTERPARTIES,
        (
            _id("counterparty.id", 2, ALWAYS),
            Code("counterparty.kind", CHOICE, "company", tuple(Counterparty.Kind.values)),
            Code("counterparty.full_name", TEXT, "Andaman Parts Co., Ltd."),
            Code("counterparty.phone", TEXT, "+6676123456", group=CONTACTS),
            Code("counterparty.email", TEXT, "sales@example.com", group=CONTACTS),
            Code("counterparty.address", TEXT, "Phuket, Kathu, 88", group=CONTACTS),
            Code("counterparty.registration", TEXT, "0835560000000", group=DOCUMENTS),
            Code("counterparty.category", TEXT, "Parts"),
            # What the company owes; «incomplete» — some goods have come without a known cost.
            Code("counterparty.debt", LIST, [_money("9800.00")], group=MONEY_OF),
            Code("counterparty.debt_incomplete", BOOLEAN, False, group=MONEY_OF),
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
            _id("vehicle.id", 3, ALWAYS),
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
            _id("rental.id", 4, ALWAYS),
            Code("rental.number", NUMBER, 128),
            Code("rental.booking_number", NUMBER, 57),
            Code("rental.state", CHOICE, "active", RENTAL_STATES),
            Code("rental.start", MOMENT, "2026-12-28T03:00:00+00:00"),
            Code("rental.planned_end", MOMENT, "2027-01-04T03:00:00+00:00"),
            Code("rental.end", MOMENT, None),
            Code("rental.tariff", TEXT, "Daily"),
            Code("rental.cost", MONEY, _money("2100.00"), group=MONEY_OF),
            Code("rental.deposit", MONEY, _money("3000.00"), group=MONEY_OF),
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
        module=Module.RENTAL,
    ),
    Section(
        "orders",
        Data.ORDERS,
        (
            _id("order.id", 5, ALWAYS),
            Code("order.number", NUMBER, 341),
            Code("order.state", CHOICE, "open", ORDER_STATES),
            # An order may have amounts in several currencies.
            Code("order.charged", LIST, [_money("2100.00")], group=MONEY_OF),
            Code("order.paid", LIST, [_money("600.00")], group=MONEY_OF),
            Code("order.balance", LIST, [_money("1500.00")], group=MONEY_OF),
            Code("order.payment_due_on", DATE, "2027-01-04", group=MONEY_OF),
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
            _id("service.id", 6, ALWAYS),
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
                [{"name": "Brake pads", "state": "done"}],
            ),
            Code(
                "service.works.price",
                MONEY,
                _money("500.00"),
                group=MONEY_OF,
                within="service.works",
            ),
            Code(
                "service.materials",
                LIST,
                [{"name": "Pads, front", "quantity": "1"}],
            ),
            Code(
                "service.materials.amount",
                MONEY,
                _money("350.00"),
                group=MONEY_OF,
                within="service.materials",
            ),
            Code("service.total", MONEY, _money("850.00"), group=MONEY_OF),
            Code("service.location", TEXT, "Phuket"),
            _id("vehicle.id", 3),
            _id("order.id", 5),
            Code("service.created_at", MOMENT, CREATED),
            Code("service.updated_at", MOMENT, CHANGED),
        ),
        tuple(ServiceOperation.State.values),
        module=Module.SERVICE,
    ),
    Section(
        "tyres",
        Data.TYRES,
        (
            _id("tyres.id", 8, ALWAYS),
            Code("tyres.number", NUMBER, 17),
            Code("tyres.state", CHOICE, "done", tuple(TyreVisit.State.values)),
            Code("tyres.vehicle_type", TEXT, "Sedan"),
            Code("tyres.radius", DECIMAL, "16"),
            Code("tyres.rear_radius", DECIMAL, None),
            Code("tyres.special", LIST, ["RunFlat"]),
            Code("tyres.planned_start", MOMENT, "2026-12-28T04:00:00+00:00"),
            Code("tyres.planned_end", MOMENT, "2026-12-28T05:00:00+00:00"),
            Code("tyres.arrived_at", MOMENT, "2026-12-28T03:50:00+00:00"),
            Code("tyres.started_at", MOMENT, "2026-12-28T04:05:00+00:00"),
            Code("tyres.finished_at", MOMENT, "2026-12-28T04:45:00+00:00"),
            Code(
                "tyres.works",
                LIST,
                [{"name": "Balancing", "radius": "16", "quantity": 4, "state": "done"}],
            ),
            Code(
                "tyres.works.price",
                MONEY,
                _money("400.00"),
                group=MONEY_OF,
                within="tyres.works",
            ),
            Code("tyres.total", LIST, [_money("400.00")], group=MONEY_OF),
            Code("tyres.location", TEXT, "Phuket"),
            _id("vehicle.id", 3),
            _id("order.id", 5),
            Code("tyres.created_at", MOMENT, CREATED),
            Code("tyres.updated_at", MOMENT, CHANGED),
        ),
        tuple(TyreVisit.State.values),
        module=Module.TYRES,
    ),
    Section(
        "warehouse",
        Data.WAREHOUSE,
        (
            _id("item.id", 7, ALWAYS),
            Code("item.name", TEXT, "Brake pads, front"),
            Code("item.article", TEXT, "BP-125F"),
            Code("item.manufacturer", TEXT, "Brembo"),
            Code("item.barcodes", LIST, ["4006381333931"]),
            Code("item.unit", CHOICE, "piece", tuple(Item.Unit.values)),
            Code("item.price", MONEY, _money("350.00"), group=MONEY_OF),
            Code("item.quantity", DECIMAL, "14"),
            Code("item.stock", LIST, [{"location": "Phuket", "quantity": "14"}]),
            Code("item.state", CHOICE, "active", tuple(Item.State.values)),
            Code("item.created_at", MOMENT, CREATED),
            Code("item.updated_at", MOMENT, CHANGED),
        ),
        tuple(Item.State.values),
        module=Module.WAREHOUSE,
    ),
)
BY_NAME = {s.name: s for s in SECTIONS}
BY_DATA = {s.data: s for s in SECTIONS}


def reference() -> list[dict[str, Any]]:
    """The sections as the page for developers shows them; the names of the codes in the language
    of the reader belong to the interface."""
    return [
        {
            "name": s.name,
            "data": s.data,
            "module": s.module or None,
            "states": list(s.states),
            "codes": [
                {
                    "code": c.code,
                    "type": c.type,
                    "example": c.example,
                    "values": list(c.values),
                    "group": c.group,
                    "within": c.within or None,
                }
                for c in s.codes
            ],
        }
        for s in SECTIONS
    ]
