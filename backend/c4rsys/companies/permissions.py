"""Permission catalog and system permission sets of stage 1 (ТЗ гл. 23).

Codes are the technical form of the rights of chapter 23 (docs/stage1/STAGE1_COMMANDS_API.md).
The lists seed the `permission`, `permission_set` and `permission_set_item` tables; changes are
made with a new data migration. An assignment keeps its own copy of the codes, so a changed set
does not change the access of employees by itself (§ 23.1.3, § 23.1.15); since block 14 the
updated set is applied to its holders by a separate action (companies/rightsets.py). Companies
also keep their own sets in the same tables.
"""

PERMISSIONS: dict[str, str] = {
    # The company profile, the main currency and the setup wizard. Since block 14 the locations
    # and the policies of the sections have rights of their own (§ 23.3.7, § 23.5.3).
    "company.settings": "company",
    # § 6.3.8: answering another company's request to link with this company's profile. The
    # top-authority director answers without it; only in «Company administrator» (PROPOSAL).
    "company.link.answer": "company",
    # § 22.6.1 (decision Б-6): the full export of the company's data; only in «Company
    # administrator».
    "data.export": "company",
    # § 3.6.1: deactivation and restoration of the company with the owners' approval. One right
    # for both and only in «Company administrator» (PROPOSAL).
    "company.deactivate": "company",
    # § 24.3.2: the separate security right — notices of finished privileged sessions of the
    # c4rsys staff and their journal. Only in «Company administrator» (PROPOSAL).
    "company.security": "company",
    "employee.invite": "employee",
    "employee.rights.manage": "employee",
    "employee.journal.view": "employee",
    # § 24.4.5: the export of a journal is a separate right from its view; only in «Company
    # administrator» (PROPOSAL).
    "employee.journal.export": "employee",
    "employee.access.block": "employee",
    "employee.access.restore": "employee",
    # § 23.3.9, § 23.3.1 (block 10, part B): editing the employee card, managing the positions
    # handbook, terminating access and managing the organisation structure are separate rights;
    # only in «Company administrator» (PROPOSAL).
    "employee.card.edit": "employee",
    "employee.positions.manage": "employee",
    "employee.access.terminate": "employee",
    "org.manage": "org",
    # § 23.3.9 (block 14): managing the company's own permission sets; creating or changing a set
    # does not change anybody's access (§ 23.1.3). Only in «Company administrator» (PROPOSAL).
    "employee.sets.manage": "employee",
    # § 23.5.3 (block 14): creating a location, changing its data (deactivation and restoration
    # included, PROPOSAL) and managing its contexts. Viewing stays open to every employee by the
    # decision of 22.10.2026 (see BLOCK14_PLAN, OPEN).
    "location.create": "location",
    "location.edit": "location",
    "location.contexts.manage": "location",
    "finance.cash_account.manage": "finance",
    "finance.payment.receive": "finance",
    # Finance stage (§ 23.7.1, § 23.2.7): balances and records of accounts, payouts, articles.
    # `income.record` — a manual receipt without an order — is a PROPOSAL.
    "finance.account.view": "finance",
    "finance.income.record": "finance",
    "finance.payout": "finance",
    "finance.article.manage": "finance",
    # Transfers between own accounts (§ 23.2.7) and a manual exchange rate (§ 23.7.6). Who besides
    # the administrator gets the manual rate is OPEN.
    "finance.transfer": "finance",
    "finance.rate.override": "finance",
    # Settlements with parties (§ 23.2.7, § 23.7.1): initial obligations and results of returns
    # to suppliers, set-off of available funds, corrections of posted records. The split into
    # these three rights is a PROPOSAL.
    "finance.settlement.manage": "finance",
    "finance.offset": "finance",
    "finance.correct": "finance",
    # § 23.7.7 (block 14): changing the binding of a record to an order and correcting a wrongly
    # indicated client of a record are separate from the ordinary correction.
    "finance.record.relink": "finance",
    "finance.record.client": "finance",
    # Deposits (§ 14.3.3, § 14.7): one right for all but the receipt (customer's decision of
    # 26.10.2026); the receipt is in finance.payment.receive.
    "finance.deposit.manage": "finance",
    "tariff.view": "tariff",
    "tariff.create": "tariff",
    "tariff.edit": "tariff",
    "tariff.archive": "tariff",
    "vehicle.view": "vehicle",
    "vehicle.create": "vehicle",
    "vehicle.edit": "vehicle",
    "vehicle.move": "vehicle",
    # Decision of 24.10.2026: a separate right; only in «Company administrator» (PROPOSAL).
    "vehicle.transfer_to_warehouse": "vehicle",
    # § 8.6.6: merging duplicate cards — a separate right with a repeated one-time code; § 8.6.5:
    # splitting a merge — an elevated right of «Company administrator» (CONFIRMED 18.10.2026).
    # The merge only in «Company administrator» is a PROPOSAL.
    "vehicle.merge": "vehicle",
    "vehicle.split": "vehicle",
    # Block 12, part Б (companies/0034): § 23.5.5 — set, change and lift a restriction; § 23.5.6 —
    # the move of a restricted vehicle to a service; § 23.5.2 — the odometer unit; § 8.4.2 — a
    # write-off or disposal. PROPOSAL: archive and restore, relation, disclosure to the owner, the
    # request about a wrong transfer.
    "vehicle.restriction.set": "vehicle",
    "vehicle.restriction.change": "vehicle",
    "vehicle.restriction.lift": "vehicle",
    "vehicle.move_restricted_to_service": "vehicle",
    "vehicle.odometer_unit": "vehicle",
    "vehicle.dispose": "vehicle",
    "vehicle.archive": "vehicle",
    # A card created by mistake, with no operation of any kind, goes to the archive (customer's
    # decision of 07.12.2026; companies/0043).
    "vehicle.mistake": "vehicle",
    # The archive of the garage is a tab open to those with this right (customer's decision of
    # 07.12.2026; companies/0044).
    "vehicle.archive.view": "vehicle",
    "vehicle.relation": "vehicle",
    "vehicle.disclosure": "vehicle",
    "vehicle.ownership_reversal": "vehicle",
    # § 23.5.1 (block 14): the maintenance rules (intervals and warnings) and recording a done
    # work from which a new countdown starts; viewing the reminders needs vehicle.view.
    "vehicle.maintenance.rules": "vehicle",
    "vehicle.maintenance.record": "vehicle",
    # Warehouse (§ 23.7.3–23.7.5, § 23.2.6). Scope — the warehouse of a location. `catalog.manage`
    # (creating and changing items) is a PROPOSAL: the ТЗ lets an item be created at receipt.
    "warehouse.view": "warehouse",
    "warehouse.catalog.manage": "warehouse",
    "warehouse.purchase": "warehouse",
    "warehouse.receive": "warehouse",
    "warehouse.issue": "warehouse",
    "warehouse.move": "warehouse",
    "warehouse.repack": "warehouse",
    "warehouse.reserve": "warehouse",
    "warehouse.count": "warehouse",
    "warehouse.adjust.confirm": "warehouse",
    "warehouse.write_off": "warehouse",
    "warehouse.correct": "warehouse",
    "warehouse.tags.edit": "warehouse",
    "warehouse.sell": "warehouse",
    "warehouse.sale.correct": "warehouse",
    "warehouse.price.set": "warehouse",
    "warehouse.price.policy": "warehouse",
    # § 23.3.7 (block 14): the warehouse policies — reasons and the settings of expired lots.
    "warehouse.policy.manage": "warehouse",
    # Import (§ 22.5.1): running it, cancelling a posted one, seeing the history and files.
    "import.run": "import",
    "import.cancel": "import",
    "import.history.view": "import",
    "client.find": "client",
    "client.list": "client",
    "client.create": "client",
    "client.edit": "client",
    # § 23.8.2 (block 14): sending an invitation or a request to link, separately for the client
    # base and the counterparties.
    "client.link.request": "client",
    # Block 13 (companies/0035): § 6.6.4, § 23.8.2 — archiving and restoring a client card;
    # § 6.2.3 — merging duplicates; § 6.5.3, § 23.8.6 — splitting a merge, in «Company
    # administrator» (CONFIRMED); § 6.7.1, § 23.8.7 — setting and lifting the blacklist mark,
    # two separate rights (CONFIRMED). Everything but the split only in «Company administrator»
    # is a PROPOSAL.
    "client.archive": "client",
    "client.restore": "client",
    "client.merge": "client",
    "client.split": "client",
    "client.blacklist.add": "client",
    "client.blacklist.remove": "client",
    # Counterparties (§ 23.8.2), the minimal list of the warehouse stage.
    "counterparty.view": "counterparty",
    "counterparty.create": "counterparty",
    "counterparty.edit": "counterparty",
    "counterparty.link.request": "counterparty",
    "counterparty.archive": "counterparty",
    "counterparty.restore": "counterparty",
    # § 6.1.13: merging duplicate counterparties and splitting a merge (PROPOSAL: the rights of
    # the clients' merge apply, in «Company administrator» only).
    "counterparty.merge": "counterparty",
    "counterparty.split": "counterparty",
    # The investors (customer's decision of 26.11.2026): those who gave vehicles into the
    # management or put in money — a list of its own, open not to everybody. In «Company
    # administrator»; the accountant views the list (PROPOSAL for the accountant's part).
    "investor.view": "investor",
    "investor.create": "investor",
    "investor.edit": "investor",
    "investor.link.request": "investor",
    "investor.archive": "investor",
    "investor.restore": "investor",
    "investor.merge": "investor",
    "investor.split": "investor",
    # Saying that two cards — a client, an investor, a counterparty — are of one person or
    # company (customer's decision of 28.11.2026). In «Company administrator» (PROPOSAL).
    "party.join": "client",
    "rental.view": "rental",
    # § 23.3.7 (block 14): the rules of the rental — issue without payment, auto-cancel of a
    # booking and the other issue rules.
    "rental.policy.manage": "rental",
    # Bookings (§ 14.1, § 23.2.2): create, change, cancel, auto-cancel moment — one right
    # (customer's decision of 26.10.2026).
    "rental.book": "rental",
    "rental.issue": "rental",
    # § 14.3.7, § 23.4.7: permitting an issue with unmet requirements in advance and deciding on
    # an exception recorded after the transfer are separate rights (customer's decision В8).
    "rental.exception.authorize": "rental",
    "rental.exception.decide": "rental",
    "rental.accept_return": "rental",
    # § 13.5.1: fuel or another manual charge in a rental (customer's decision Т6).
    "rental.manual_charge": "rental",
    "rental.complete_formalization": "rental",
    # § 23.4.3 (customer's decision П12): extension, change of the tariff and terms, reopening.
    "rental.extend": "rental",
    "rental.change_terms": "rental",
    "rental.reopen": "rental",
    # § 12.3.7 (customer's decisions З5, З6): annulling a wrong rental, moving a rental to another
    # order of the client.
    "rental.annul": "rental",
    "rental.transfer": "rental",
    "inspection.create": "inspection",
    "inspection.conduct": "inspection",
    # § 23.4.1–23.4.2: cancelling before the start, terminating a started one and recognising a
    # saved one invalid are separate rights; § 23.3.7: the policies (and the templates with their
    # photo requirements, § 10.3.1) are managed by a right of their own.
    "inspection.cancel": "inspection",
    "inspection.terminate": "inspection",
    # TODO(spec): § 23.5.7 names a right to recognise a damage as erroneous; the function exists
    # only as a result of invalidating its inspection (inspection.invalidate). Whether a separate
    # action and right are needed is not decided (block 14, OPEN).
    "inspection.invalidate": "inspection",
    "inspection.policy.manage": "inspection",
    "order.view": "order",
    "order.create": "order",
    "order.edit": "order",
    "order.close": "order",
    "order.close_with_debt": "order",
    # § 12.2.3: cancelling the closing of an order is a separate right.
    "order.reopen": "order",
    # § 12.2.1 (customer's decision З4): cancelling a whole order.
    "order.cancel": "order",
    # § 12.5.2, § 12.5.5 (decision З12): applying discounts within the employee's limit; the
    # catalog of discounts is kept with the company settings (PROPOSAL).
    "order.discount": "order",
    # § 23.6.5 (block 14): forming an ordinary order from a preliminary one and assigning the
    # responsible; § 23.3.7: the order policies — approvals and the catalog of discounts.
    "order.form": "order",
    "order.assign_responsible": "order",
    "order.policy.manage": "order",
    # Service (§ 23.6.4; customer's decisions С-6, С-7 of 29.10.2026). `service.work` covers
    # starting and finishing one's own work and taking a free one; `service.complete` marks the
    # works of an operation done (the order then closes by «Close orders»); `service.price`
    # changes the price of a work in an order (§ 23.2.3).
    "service.view": "service",
    "service.create": "service",
    "service.cancel": "service",
    "service.accept": "service",
    # Entering a new vehicle of a client at its intake, and no own or managed one (customer's
    # decision of 25.12.2026; companies/0045). «Create vehicles» gives it too.
    "service.client_vehicle": "service",
    "service.place": "service",
    "service.assign": "service",
    "service.work": "service",
    "service.work.others": "service",
    "service.complete": "service",
    # § 16.8.2: opening a finished service or work again and correcting it; ordinary completion
    # does not give it. A separate right assigned to any employee (customer's decision of
    # 30.10.2026); of the system sets only «Company administrator» has it.
    "service.reopen": "service",
    # Seeing the prices of works and parts (customer's decision of 26.12.2026; companies/0046): the
    # mechanic does not. Whoever changes them, sees them without it.
    "service.price.view": "service",
    "service.price": "service",
    "service.catalog": "service",
    # § 23.6.4: creating a service at an external counterparty; recording the handover to the
    # contractor and the return (part С4).
    "service.external": "service",
    "service.handover": "service",
    # § 23.3.7 (block 14): the service policies — posts and the service act setting (PROPOSAL).
    "service.policy.manage": "service",
    # Tyre fitting (§ 25.8; customer's decision of 26.12.2026; companies/0047). The list of the
    # rights is a PROPOSAL (agent). `create` — appointments, the intake and the cancellation;
    # `work` — calling onto a post, the executors and «Done»; both change what is done.
    "tyres.view": "tyres",
    "tyres.create": "tyres",
    "tyres.client_vehicle": "tyres",
    "tyres.work": "tyres",
    "tyres.price.view": "tyres",
    "tyres.price": "tyres",
    "tyres.reopen": "tyres",
    "tyres.catalog": "tyres",
    "tyres.policy.manage": "tyres",
    # Delivery and internal move (§ 23.6.6; customer's decision Д-8 of 29.10.2026). `drive` —
    # the driver's own trips: seeing them and recording their start and end (§ 23.2.5).
    "delivery.view": "delivery",
    "delivery.create": "delivery",
    "delivery.edit": "delivery",
    "delivery.assign": "delivery",
    "delivery.take": "delivery",
    "delivery.start": "delivery",
    "delivery.finish": "delivery",
    "delivery.cancel": "delivery",
    "delivery.correct": "delivery",
    "delivery.drive": "delivery",
    # § 15.2.6 (decision Д-5): the catalog of delivery services; changing the substituted price.
    "delivery.catalog": "delivery",
    "delivery.price": "delivery",
    # Documents (§ 23.8.1; customer's decision Р-6 of 29.10.2026): preparing a document does not
    # give the right to sign it for the company.
    "documents.view": "documents",
    "documents.upload": "documents",
    "documents.create": "documents",
    "documents.templates": "documents",
    "documents.archive": "documents",
    "documents.sign": "documents",
    # § 23.3.7 (block 14): the requirements to documents.
    "documents.policy.manage": "documents",
    # Work tasks (§ 23.9; customer's decision З-3 of 29.10.2026).
    "tasks.own": "tasks",
    "tasks.queue": "tasks",
    "tasks.create": "tasks",
    "tasks.view_all": "tasks",
    "tasks.manage": "tasks",
    # § 23.3.7 (block 14): the task policy of the company (PROPOSAL: a section policy).
    "tasks.policy.manage": "tasks",
    # § 23.3.7 (block 14): the company's notification rules (PROPOSAL: a section policy).
    "notifications.policy.manage": "notifications",
    # Reports (§ 23.8.5; customer's decision О-1 of 29.10.2026): viewing and export are separate;
    # the data inside stays limited by the rights of each section (§ 21.1.1).
    "reports.view": "reports",
    "reports.export": "reports",
    # Tags (customer's decision of 17.11.2026): the tags of the company are created and changed
    # with this right; the other employees choose from the list. Only in «Company administrator»
    # (PROPOSAL).
    "tags.manage": "company",
    # The history of changes — who did what and when — of a trip, a rental and an order is not
    # for everyone who sees the record (customer's decision of 16.12.2026): a right of its own.
    # Only in «Company administrator» (the customer named the administrator and the head as
    # examples; the other sets are the agent's choice, not confirmed).
    "history.view": "company",
}

# Decision З-3: the managers get every task right in their area; the others work with their own
# tasks and the queue and create tasks.
TASK_ALL = ("tasks.own", "tasks.queue", "tasks.create", "tasks.view_all", "tasks.manage")
TASK_BASIC = ("tasks.own", "tasks.queue", "tasks.create")

COMPANY_ADMIN = "company_admin"
RENTAL_MANAGER = "rental_manager"
DRIVER = "driver"
ACCOUNTANT = "accountant"
STOREKEEPER = "storekeeper"
SERVICE_MANAGER = "service_manager"
MECHANIC = "mechanic"
TYRE_MANAGER = "tyre_manager"
TYRE_FITTER = "tyre_fitter"

SYSTEM_SETS: dict[str, tuple[str, ...]] = {
    # § 23.2.1: full operational access, settings and employee management.
    COMPANY_ADMIN: tuple(PERMISSIONS),
    # § 23.2.2. Whether order.close_with_debt belongs here is OPEN; until decided it does not.
    RENTAL_MANAGER: (
        "vehicle.view",
        # Decision 23.10.2026: the rental manager moves vehicles between locations.
        "vehicle.move",
        "client.find",
        "client.list",
        "client.create",
        "client.edit",
        "client.link.request",
        "rental.view",
        "rental.book",
        "rental.issue",
        "rental.accept_return",
        "rental.manual_charge",
        "rental.complete_formalization",
        # § 23.2.2. Whether rental.change_terms belongs here is OPEN; until decided it does not.
        "rental.extend",
        "inspection.create",
        "inspection.conduct",
        "order.view",
        "order.create",
        "order.edit",
        "order.form",
        "order.assign_responsible",
        "order.close",
        "order.cancel",
        "finance.payment.receive",
        "tariff.view",
        # § 23.2.2: related deliveries and the driver (decision Д-8).
        "delivery.view",
        "delivery.create",
        "delivery.edit",
        "delivery.assign",
        "delivery.cancel",
        "delivery.price",
        # § 23.2.2: documents by ready templates and attached files (decision Р-6).
        "documents.view",
        "documents.upload",
        "documents.create",
        *TASK_ALL,
        "reports.view",
    ),
    # § 23.2.5: only the trips assigned to the driver (decision Д-8).
    DRIVER: ("delivery.drive", *TASK_BASIC),
    # § 23.2.7; § 23.7.4: the accountant sets selling prices.
    ACCOUNTANT: (
        "finance.payment.receive",
        "finance.account.view",
        "finance.income.record",
        "finance.payout",
        "finance.article.manage",
        "finance.transfer",
        "finance.settlement.manage",
        "finance.offset",
        "finance.correct",
        "finance.record.relink",
        "finance.record.client",
        "finance.deposit.manage",
        "order.view",
        "rental.view",
        "client.find",
        "investor.view",
        "warehouse.price.set",
        *TASK_BASIC,
        "reports.view",
        "reports.export",
    ),
    # § 23.2.6: not purchases, confirmation of adjustments, corrections, sale or price policy.
    STOREKEEPER: (
        "warehouse.view",
        "warehouse.catalog.manage",
        "warehouse.receive",
        "warehouse.issue",
        "warehouse.move",
        "warehouse.repack",
        "warehouse.reserve",
        "warehouse.count",
        "warehouse.write_off",
        "warehouse.tags.edit",
        "warehouse.price.set",
        # PROPOSAL: a missing supplier is added right at a receipt (§ 11.2.8).
        "counterparty.view",
        "counterparty.create",
        *TASK_BASIC,
        "reports.view",
    ),
    # § 23.2.3. Entering a result for another executor is not listed there; closing the order is
    # not either (TODO(spec): whether the service manager closes orders).
    SERVICE_MANAGER: (
        "vehicle.view",
        "client.find",
        "client.list",
        "client.create",
        "client.edit",
        "client.link.request",
        "counterparty.view",
        "counterparty.create",
        "counterparty.edit",
        "counterparty.link.request",
        "order.view",
        "order.create",
        "order.edit",
        "order.form",
        "order.assign_responsible",
        "finance.payment.receive",
        # § 23.2.3: «viewing the stock and adding materials from storage to service works»; the
        # issue right is the PROPOSAL for adding them (part С3).
        "warehouse.view",
        "warehouse.issue",
        "service.view",
        "service.create",
        "service.cancel",
        "service.accept",
        "service.client_vehicle",
        "service.place",
        "service.assign",
        "service.work",
        "service.complete",
        "service.price.view",
        "service.price",
        "service.catalog",
        "service.external",
        "service.handover",
        # § 23.2.3: related deliveries and the driver (decision Д-8).
        "delivery.view",
        "delivery.create",
        "delivery.edit",
        "delivery.assign",
        "delivery.cancel",
        # § 23.2.3: documents by templates (decision Р-6).
        "documents.view",
        "documents.upload",
        "documents.create",
        *TASK_ALL,
        "reports.view",
    ),
    # § 23.2.4: own works, the post and the general zone, inspections; no prices or payments.
    MECHANIC: (
        "vehicle.view",
        "inspection.create",
        "inspection.conduct",
        "service.view",
        "service.place",
        "service.work",
        *TASK_BASIC,
    ),
    # The starting sets of the tyre fitting (§ 25.8): PROPOSAL (agent). The manager takes the
    # clients in, keeps the prices and takes the payment, as the service manager does.
    TYRE_MANAGER: (
        "vehicle.view",
        "client.find",
        "client.list",
        "client.create",
        "client.edit",
        "client.link.request",
        "order.view",
        "order.create",
        "order.edit",
        "order.form",
        "order.assign_responsible",
        "finance.payment.receive",
        "tyres.view",
        "tyres.create",
        "tyres.client_vehicle",
        "tyres.work",
        "tyres.price.view",
        "tyres.price",
        "tyres.catalog",
        "documents.view",
        "documents.upload",
        "documents.create",
        *TASK_ALL,
        "reports.view",
    ),
    # The fitter works on the posts, without prices or payments, as the mechanic does.
    TYRE_FITTER: ("vehicle.view", "tyres.view", "tyres.work", *TASK_BASIC),
}

# Especially broad authority (§ 23.3.5): full access to the company and management of employee
# rights. Block 14: an assignment is broad when it is «Company administrator» or a set or grant
# that contains a code of BROAD_PERMISSIONS (PROPOSAL). An employee's assignment of it takes
# effect after the confirmation of the top-authority director; the director's own assignment is
# confirmed by a one-time code (§ 2.1.1 «maximum administrative rights», PROPOSAL).
BROAD_SETS = frozenset({COMPANY_ADMIN})
BROAD_PERMISSIONS = frozenset({"employee.rights.manage"})

# Block 14: rights split into narrower ones (§ 23.3.7, § 23.5.1, § 23.5.3, § 23.6.5, § 23.7.7,
# § 23.8.2). The data migration adds the narrower codes to every active assignment that holds the
# broader one, so nobody gains or loses access through the split (PROPOSAL); the sets above list
# both.
SPLITS: dict[str, tuple[str, ...]] = {
    "company.settings": (
        "location.create",
        "location.edit",
        "location.contexts.manage",
        "rental.policy.manage",
        "documents.policy.manage",
        "tasks.policy.manage",
        "notifications.policy.manage",
        "order.policy.manage",
        "service.policy.manage",
        "warehouse.policy.manage",
    ),
    "vehicle.edit": ("vehicle.maintenance.rules", "vehicle.maintenance.record"),
    "client.edit": ("client.link.request",),
    "counterparty.edit": ("counterparty.link.request",),
    "order.edit": ("order.form", "order.assign_responsible"),
    "finance.correct": ("finance.record.relink", "finance.record.client"),
}

# The new rights of block 14 that are not a split: only in «Company administrator» (PROPOSAL).
BLOCK14_NEW = ("employee.sets.manage",)
