"""The order of an outer service read into the record of the service or into the card of the
vehicle (ТЗ § 25.9.4, stage 4). One document gives several offers, each accepted apart: the works,
the parts, the mileage, the maintenance and the document itself. Every one is written by the
function that writes the same thing entered by hand.

* In a service record: its works with what they cost the company (§ 16.6.3) and the parts the
  contractor used from its own stock (§ 16.5.3). The stock of the company does not change, no work
  is marked as done and nothing is paid.
* In the card of a vehicle, for a company without the application «Service» too: when the works of
  its maintenance rules were done last (§ 9.1.7).

PROPOSAL (агент, не подтверждено) as the rest of the stage."""

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.utils import timezone

from c4rsys.companies import access
from c4rsys.companies.models import Company
from c4rsys.files.models import StoredFile
from c4rsys.fleet import odometer, paper_jobs
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import OdometerReading, VehicleCard
from c4rsys.parties import counterparties
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.recognition import queue
from c4rsys.recognition.models import Job
from c4rsys.recognition.queue import Checked, Group, Review, Task, field_read
from c4rsys.service import catalog, maintenance, materials, operations
from c4rsys.service.models import (
    MaintenanceRule,
    ServiceHandover,
    ServiceJob,
    ServiceOperation,
    ServiceWork,
)
from c4rsys.service.order_reading import KIND

OPERATION = "service_operation"
VEHICLE = "vehicle_card"
RULES = "vehicle.maintenance.rules"
RECORD = "vehicle.maintenance.record"
NEW = "new"
KEPT_RELATIONS = (VehicleCard.Relation.OWN, VehicleCard.Relation.MANAGED)


# --- Who may --------------------------------------------------------------------------------------


def _may(actor: Actor, op: ServiceOperation, permission: str) -> bool:
    from c4rsys.service.views import _can

    return _can(actor, permission, op.location_id)


def _has(actor: Actor, permission: str) -> bool:
    return access.RightsResolver().has_permission(actor, permission)


def _may_document(actor: Actor, card: VehicleCard) -> bool:
    return access.RightsResolver().has_permission(
        actor, "vehicle.edit", location_id=card.accounting_location_id
    )


def allow(actor: Actor, company_id: UUID, target_type: str, target_id: UUID) -> None:
    if target_type == VEHICLE:
        return paper_jobs.allow(actor, company_id, target_type, target_id)
    op = operations.get_operation(company_id, target_id)
    if not _may(actor, op, "service.view"):
        raise errors.not_found()
    if not _may(actor, op, "service.create"):
        raise errors.permission_denied("service.create")
    return None


# --- What is offered ------------------------------------------------------------------------------


def _names(own: str, system: Any) -> set[str]:
    names = {own, *(system.names.values() if system is not None else ())}
    return {catalog_name for n in names if (catalog_name := maintenance.norm(n))}


def _moment(day: str, zone: str) -> datetime | None:
    """The day of the document as a moment: its noon in the zone of the company, today — now."""
    try:
        tz = ZoneInfo(zone) if zone else UTC
        wanted = date.fromisoformat(day)
    except (ValueError, KeyError):
        return None
    now = timezone.now()
    if wanted == now.astimezone(tz).date():
        return now
    return datetime.combine(wanted, time(12), tzinfo=tz)


def _shown(value: Decimal | None) -> str:
    return f"{value.normalize():f}" if value is not None else ""


def _money(line: dict[str, str]) -> str:
    """The sum of a line, or its price by its quantity."""
    if line["total"] or not line.get("unit_cost") or not line["quantity"]:
        return line["total"]
    return _shown(
        (Decimal(line["unit_cost"]) * Decimal(line["quantity"])).quantize(Decimal("0.01"))
    )


def _total_differs(read: dict[str, Any]) -> str:
    """How far the lines are from the final amount; empty — they agree or it is not known."""
    sums = [_money(line) for line in (*read["works"], *read["parts"])]
    if not read["total"] or not sums or not all(sums):
        return ""
    lines = sum((Decimal(s) for s in sums), Decimal(0))
    discount, tax = (Decimal(read[k] or 0) for k in ("discount", "tax"))
    total = Decimal(read["total"])
    # Whether the prices have the tax and the discount in them the document rarely says.
    ways = [lines, lines + tax, lines - discount, lines - discount + tax]
    nearest = min(ways, key=lambda way: abs(way - total))
    allowed = Decimal("0.01") * (len(sums) + 1)
    return "" if abs(total - nearest) <= allowed else _shown(total - nearest)


def _contractor(op: ServiceOperation, read: dict[str, Any]) -> UUID | None:
    """Whose works they are: the contractor of the record, the only one of its works and
    handovers, else the counterparty the document is from."""
    if op.counterparty_id:
        return op.counterparty_id
    known = {
        *ServiceJob.objects.filter(operation=op, contractor__isnull=False).values_list(
            "contractor_id", flat=True
        ),
        *ServiceHandover.objects.filter(operation=op).values_list("counterparty_id", flat=True),
    }
    if len(known) == 1:
        return known.pop()
    found = _of_document(op.company_id, read)
    return found if not known or found in known else None


def _of_document(company_id: UUID, read: dict[str, Any]) -> UUID | None:
    return counterparties.of_document(company_id, read["service_tax_number"], read["service_name"])


def _open_jobs(op: ServiceOperation, contractor_id: UUID) -> list[ServiceJob]:
    """The works of the contractor in the record that the document may be about."""
    return list(
        ServiceJob.objects.filter(operation=op, contractor_id=contractor_id)
        .exclude(state__in=(ServiceJob.State.CANCELLED, ServiceJob.State.TERMINATED))
        .select_related("work__system_work")
        .order_by("created_at", "id")
    )


def _works(company_id: UUID) -> list[ServiceWork]:
    return list(
        ServiceWork.objects.filter(company_id=company_id, state=ServiceWork.State.ACTIVE)
        .select_related("system_work")
        .order_by("name", "id")
    )


def _work_groups(
    actor: Actor, op: ServiceOperation, read: dict[str, Any], contractor_id: UUID, own_money: bool
) -> tuple[list[Group], dict[str, list[tuple[str, str]]]]:
    jobs = _open_jobs(op, contractor_id)
    works = _works(op.company_id)
    to_job = {f"job:{j.id}": (str(j.snapshot.get("name", "")), j) for j in jobs}
    options = [(code, name) for code, (name, _) in to_job.items()]
    options += [(f"work:{w.id}", w.name) for w in works]
    if _may(actor, op, "service.catalog"):
        options.append((NEW, ""))
    named: list[tuple[str, set[str]]] = [
        (code, _names(name, j.work.system_work)) for code, (name, j) in to_job.items()
    ]
    named += [(f"work:{w.id}", _names(w.name, w.system_work)) for w in works]

    groups: list[Group] = []
    taken: set[str] = set()
    for n, line in enumerate(read["works"], 1):
        name = maintenance.norm(line["name"])
        same = [code for code, names in named if name in names and code not in taken]
        # A work planned in the record comes before the catalog it was taken from.
        planned = [code for code in same if code.startswith("job:")]
        found = (planned or same)[:1] if len(planned or same) == 1 else []
        taken.update(code for code in found if code.startswith("job:"))
        fields = [
            field_read("work", found[0] if found else ""),
            field_read("name", line["name"]),
        ]
        if _may(actor, op, "service.external"):
            fields.append(field_read("contractor_cost", _money(line) if own_money else ""))
        groups.append(Group(f"work_{n}", fields, True, bool(found), line["name"]))

    # A part belongs to a work of the record (§ 16.5.3); the document rarely says to which.
    targets = [(f"line:{n}", line["name"]) for n, line in enumerate(read["works"], 1)]
    targets += [(code, name) for code, (name, _) in to_job.items()]
    first = next(
        (f"line:{n}" for n, g in enumerate(groups, 1) if g.chosen), targets[0][0] if targets else ""
    )
    ready = first.startswith("job:") or any(g.chosen for g in groups)
    for n, line in enumerate(read["parts"], 1):
        name = " ".join(filter(None, [line["name"], line["article"]]))[:200]
        fields = [
            field_read("name", name),
            field_read("quantity", line["quantity"]),
            field_read("unit", line["unit"]),
            field_read("cost", _money(line) if own_money else ""),
            field_read("for_work", first),
        ]
        whole = bool(line["quantity"] and line["unit"] and ready)
        groups.append(Group(f"part_{n}", fields, True, whole, line["name"]))
    return groups, {"work": options, "for_work": targets}


def _mileage(
    card: VehicleCard, read: dict[str, Any], zone: str, warnings: list[tuple[str, str]]
) -> Group:
    value, day = read["odometer"], read["document_date"]
    at = _moment(day, zone)
    wrong = ""
    if value and read["odometer_unit"] and read["odometer_unit"] != card.odometer_unit:
        warnings.append(("unit_other", read["odometer_unit"]))
        wrong = "unit_other"
    elif value and at and (held := odometer.conflict_with(card, at, Decimal(value))):
        warnings.append(("odometer_conflict", held))
        wrong = "odometer_conflict"
    now = fleet.current_reading(card.id)
    fields = [
        field_read("odometer", value, _shown(now.value) if now else "", error=wrong),
        field_read("measured_on", day),
    ]
    # The same document may be read into the record and into the card: the mileage is taken once.
    known = (
        bool(value)
        and at is not None
        and OdometerReading.objects.filter(
            vehicle_card=card,
            value=Decimal(value),
            measured_at__range=(at - timedelta(days=1), at + timedelta(days=1)),
            replaced_by__isnull=True,
        ).exists()
    )
    return Group("mileage", fields, True, bool(value and at and not wrong and not known))


def _done_groups(
    rules: list[MaintenanceRule], read: dict[str, Any], mileage_wrong: bool
) -> list[Group]:
    """The rules whose works the document names: their countdown starts from it."""
    groups: list[Group] = []
    day = read["document_date"]
    for rule in rules:
        names = _names(rule.name, rule.system_work)
        if rule.work is not None:
            names |= _names(rule.work.name, rule.work.system_work)
        lines = [maintenance.norm(line["name"]) for line in read["works"]]
        exact = any(line in names for line in lines)
        alike = any(name in line or line in name for name in names for line in lines)
        if not (exact or alike):
            continue
        older = bool(day and rule.last_done_on and rule.last_done_on.isoformat() > day)
        held = rule.last_done_on.isoformat() if rule.last_done_on else ""
        fields = [
            field_read("rule", str(rule.id)),
            field_read("done_on", day, held, error="older" if older else ""),
            field_read(
                "done_odometer",
                "" if mileage_wrong else read["odometer"],
                _shown(rule.last_done_odometer),
            ),
        ]
        chosen = exact and bool(day) and not older
        groups.append(Group(f"done_{len(groups) + 1}", fields, True, chosen, rule.name))
    return groups


def _next_group(read: dict[str, Any], has_rules: bool) -> Group | None:
    day, value = read["next_service_on"], read["next_service_odometer"]
    if not day and not value:
        return None
    # An interval is needed by the rule (§ 9.1.9): what lies between this service and the next.
    days = distance = ""
    if day and read["document_date"]:
        gap = (date.fromisoformat(day) - date.fromisoformat(read["document_date"])).days
        days = str(gap) if gap > 0 else ""
    if value and read["odometer"]:
        way = int(Decimal(value) - Decimal(read["odometer"]))
        distance = str(way) if way > 0 else ""
    fields = [
        field_read("name", read["next_service_name"]),
        field_read("next_due_on", day),
        field_read("next_due_odometer", value),
        field_read("interval_days", days),
        field_read("interval_distance", distance),
    ]
    whole = bool(read["next_service_name"] and (days or distance))
    return Group("next", fields, True, whole and not has_rules)


def review(job: Job, actor: Actor) -> Review:
    read = job.result or KIND.parse({})
    op = None
    if job.target_type == OPERATION:
        op = operations.get_operation(job.company_id, job.target_id)
    card = fleet.get_card(job.company_id, op.vehicle_card_id if op else job.target_id)
    company = Company.objects.get(pk=job.company_id)
    warnings = paper_jobs.other_vehicle(paper_jobs.values_of(card), read["vin"], read["plate"])
    own_money = read["currency"] in ("", company.main_currency_id)
    if not own_money:
        warnings.append(("currency_other", read["currency"]))
    differs = _total_differs(read)
    if differs:
        warnings.append(("total_differs", differs))

    groups: list[Group] = []
    options: dict[str, list[tuple[str, str]]] = {}
    if op is not None:
        contractor_id = _contractor(op, read)
        if contractor_id is None:
            warnings.append(("contractor_unknown", read["service_name"]))
        else:
            named = _of_document(job.company_id, read)
            if named and named != contractor_id:
                warnings.append(("contractor_other", read["service_name"]))
            groups, options = _work_groups(actor, op, read, contractor_id, own_money)
    mileage = _mileage(card, read, company.timezone, warnings)
    if read["odometer"]:
        groups.append(mileage)
    if card.relation in KEPT_RELATIONS:
        rules = maintenance.rules_of(job.company_id, card.id)
        if op is None and _has(actor, RECORD):
            wrong = any(f.status == "error" for f in mileage.fields)
            groups += _done_groups(rules, read, wrong)
            options["rule"] = [(str(r.id), r.name) for r in rules]
        following = _next_group(read, bool(rules)) if _has(actor, RULES) else None
        if following is not None:
            groups.append(following)
            if rules:
                warnings.append(("rules_known", ", ".join(r.name for r in rules[:5])))
    if _may_document(actor, card):
        paper = {
            "name": read["document_name"],
            "number": read["number"],
            "issued_by": read["service_name"],
            "valid_from": read["document_date"],
            "valid_until": "",
        }
        groups.append(paper_jobs.document_group("order", card, paper, warnings))
    notes = [
        (code, read[code])
        for code in ("total", "discount", "tax", "recommendations", "warranty")
        if read[code]
    ]
    version = op.version if op else card.version
    keep = _may_document(actor, card) and paper_jobs.keepable(job)
    return Review(groups, warnings, version, keep, options, notes)


# --- What is written ------------------------------------------------------------------------------


def _need(ok: bool, permission: str) -> None:
    if not ok:
        raise errors.permission_denied(permission)


def _number(
    given: dict[str, str], key: str, *, places: int, required: bool = False
) -> Decimal | None:
    text = "".join(given.get(key, "").split()).replace(",", ".")
    if not text:
        if required:
            raise errors.validation_error(key, code="FIELD_REQUIRED")
        return None
    try:
        value = Decimal(text)
    except InvalidOperation as exc:
        raise errors.validation_error(key, code="AMOUNT_INVALID") from exc
    exponent = value.as_tuple().exponent
    if (
        not value.is_finite()
        or not 0 <= value < Decimal(10) ** 10
        or not isinstance(exponent, int)
        or -exponent > places
    ):
        raise errors.validation_error(key, code="AMOUNT_INVALID")
    return value


def _whole_number(given: dict[str, str], key: str) -> int | None:
    value = _number(given, key, places=0)
    if value == 0:
        raise errors.validation_error(key, code="NUMBER_INVALID")
    return int(value) if value is not None else None


def _day(given: dict[str, str], key: str, *, required: bool = False) -> date | None:
    if not given.get(key):
        if required:
            raise errors.validation_error(key, code="FIELD_REQUIRED")
        return None
    try:
        return date.fromisoformat(given[key])
    except ValueError as exc:
        raise errors.validation_error(key, code="DATE_INVALID") from exc


def _text(given: dict[str, str], key: str, limit: int) -> str:
    value = given.get(key, "")
    if not value:
        raise errors.validation_error(key, code="FIELD_REQUIRED")
    if len(value) > limit:
        raise errors.validation_error(key, code="TOO_LONG", max_length=limit)
    return value


def _numbered(checked: Checked, kind: str) -> list[tuple[str, dict[str, str]]]:
    found = [(k, v) for k, v in checked.groups.items() if k.startswith(f"{kind}_")]
    return sorted(found, key=lambda pair: int(pair[0].rpartition("_")[2]))


def _apply_works(
    ctx: CommandContext, company: Company, job: Job, op: ServiceOperation, checked: Checked
) -> None:
    works, parts = _numbered(checked, "work"), _numbered(checked, "part")
    if not works and not parts:
        return
    contractor_id = _contractor(op, job.result or KIND.parse({}))
    if contractor_id is None:
        raise errors.business_rule("SERVICE_NOT_EXTERNAL")
    may_external = _may(ctx.actor, op, "service.external")
    made: dict[str, ServiceJob] = {}
    for name, given in works:
        chosen = given.get("work", "")
        kind, _, raw = chosen.partition(":")
        if kind == "job":
            work = _job_of(op, contractor_id, raw, "work")
        else:
            _need(may_external, "service.external")
            work = operations.add_job(
                ctx, op, _work_of(ctx, company, op, chosen, given), None, contractor_id
            )
        cost = _number(given, "contractor_cost", places=2)
        if cost is not None and cost != work.contractor_cost:
            _need(may_external, "service.external")
            locked = operations.locked_job(op.company_id, work.id, work.version)
            work = operations.set_contractor_cost(ctx, locked, cost)
        made[f"line:{name.rpartition('_')[2]}"] = work
    for _, given in parts:
        target = given.get("for_work", "")
        if target.startswith("job:"):
            work = _job_of(op, contractor_id, target[4:], "for_work")
        elif target in made:
            work = made[target]
        else:
            raise errors.validation_error("for_work", code="SERVICE_READ_WORK_NOT_TAKEN")
        quantity = _number(given, "quantity", places=2, required=True)
        if not quantity:
            raise errors.validation_error("quantity", code="AMOUNT_INVALID")
        materials.add_own(
            ctx,
            work,
            name=_text(given, "name", 200),
            quantity=quantity,
            unit=_text(given, "unit", 20),
            cost=_number(given, "cost", places=2),
            currency=work.currency_id,
            comment="",
        )


def _job_of(op: ServiceOperation, contractor_id: UUID, raw: str, key: str) -> ServiceJob:
    found = next((j for j in _open_jobs(op, contractor_id) if str(j.id) == raw), None)
    if found is None:
        raise errors.validation_error(key, code="VALUE_UNKNOWN")
    return found


def _work_of(
    ctx: CommandContext, company: Company, op: ServiceOperation, chosen: str, given: dict[str, str]
) -> UUID:
    if chosen == NEW:
        _need(_may(ctx.actor, op, "service.catalog"), "service.catalog")
        # The price for a client is not known from the bill of a contractor (§ 16.6.3).
        data = catalog.WorkData(
            name=_text(given, "name", 200),
            system_work=None,
            pricing=ServiceWork.Pricing.FIXED,
            price=None,
            hours=None,
            rate=None,
        )
        return catalog.create_work(ctx, company, data).id
    if not chosen:
        raise errors.validation_error("work", code="FIELD_REQUIRED")
    try:
        return UUID(chosen.removeprefix("work:"))
    except ValueError as exc:
        raise errors.validation_error("work", code="VALUE_UNKNOWN") from exc


def _apply_mileage(
    ctx: CommandContext, company: Company, job: Job, card: VehicleCard, given: dict[str, str]
) -> None:
    value = _number(given, "odometer", places=1, required=True)
    day = _day(given, "measured_on", required=True)
    at = _moment(day.isoformat(), company.timezone) if day else None
    if value is None or at is None or at > timezone.now():
        raise errors.validation_error("measured_on", code="DATE_INVALID")
    fleet.record_reading(
        ctx, card, measured_at=at, value=value, source_type="service_order", source_id=job.id
    )


def _accumulated(card: VehicleCard, company: Company, value: Decimal | None) -> Decimal | None:
    """Values of a rule count by the accumulated mileage (§ 8.2.13), a document has those of the
    dashboard."""
    return odometer.accumulated_value(card.id, value, timezone.now()) if value is not None else None


def _apply_rules(
    ctx: CommandContext, company: Company, card: VehicleCard, checked: Checked
) -> None:
    done = _numbered(checked, "done")
    if done:
        _need(_has(ctx.actor, RECORD), RECORD)
        rules = {str(r.id): r for r in maintenance.rules_of(company.id, card.id)}
        rows = []
        for _, given in done:
            rule = rules.pop(given.get("rule", ""), None)
            if rule is None:  # unknown, or named twice
                raise errors.validation_error("rule", code="VALUE_UNKNOWN")
            day = _day(given, "done_on")
            value = _number(given, "done_odometer", places=1)
            if day is None and value is None:
                raise errors.validation_error("done_on", code="FIELD_REQUIRED")
            if day is not None and day > timezone.localdate() + timedelta(days=1):
                raise errors.validation_error("done_on", code="DATE_INVALID")
            rows.append((rule.id, rule.version, day, _accumulated(card, company, value)))
        maintenance.record_last_done(ctx, company.id, card.id, rows)
    if "next" in checked.groups:
        _need(_has(ctx.actor, RULES), RULES)
        given = checked.groups["next"]
        value = _number(given, "next_due_odometer", places=1)
        maintenance.create_rule(
            ctx,
            company.id,
            card.id,
            maintenance.RuleData(
                name=_text(given, "name", 200),
                system_work=None,
                work_id=None,
                interval_distance=_whole_number(given, "interval_distance"),
                interval_days=_whole_number(given, "interval_days"),
                remind_distance=None,
                remind_days=None,
                last_done_on=None,
                last_done_odometer=None,
                next_due_on=_day(given, "next_due_on"),
                next_due_odometer=_accumulated(card, company, value),
            ),
        )


def apply(ctx: CommandContext, company: Company, job: Job, checked: Checked) -> None:
    kinds = {"mileage", "next", "order"}
    numbered = ("work_", "part_") if job.target_type == OPERATION else ("done_",)
    if not checked.groups or any(
        name not in kinds and not (name.startswith(numbered) and name.rpartition("_")[2].isdigit())
        for name in checked.groups
    ):
        raise errors.validation_error("groups", code="VALUE_UNKNOWN")
    op = None
    if job.target_type == OPERATION:
        # The vehicle, then its record.
        op = operations.locked_operation(company.id, job.target_id, checked.expected_version)
        _apply_works(ctx, company, job, op, checked)
    card = fleet.lock_card(company.id, op.vehicle_card_id if op else job.target_id)
    if "mileage" in checked.groups:
        _apply_mileage(ctx, company, job, card, checked.groups["mileage"])
    _apply_rules(ctx, company, card, checked)
    if "order" in checked.groups:
        _need(_may_document(ctx.actor, card), "vehicle.edit")
        paper_jobs.add_document(
            ctx, job, card.id, checked.groups["order"], with_file=checked.keep_file
        )


TASK = Task(
    code="service_order",
    kind=KIND,
    purpose=StoredFile.Purpose.VEHICLE_PAPER,
    targets=(OPERATION, VEHICLE),
    allow=allow,
    dump=lambda read: read,
    review=review,
    apply=apply,
)


def register() -> None:
    queue.register(TASK)
