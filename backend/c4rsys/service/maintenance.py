"""Periodic maintenance of a vehicle and the history of its works (ТЗ гл. 9).

* A rule is linked to a system work, or to a work of the company's catalog, or has only its own
  name; without a link the execution is not recognized automatically (§ 9.1.5, § 9.1.14).
* The count starts from the last done work of the rule: its actual date and odometer (§ 9.1.11).
  Without one — from the last execution or the first coming service given by hand; the initial
  setting does not create a fictional work (§ 9.1.7). Without them the rule waits for the first
  done work (§ 9.1.8). Cancelled and terminated works do not restart it (§ 16.4.4).
* Distance and time together: required at the first of the two (§ 9.1.9); a reminder some days
  or distance before (§ 9.1.10). «Required» does not block a rental (§ 9.1.13).
* Changing an interval recounts from the kept base; it is not an execution (§ 9.1.15).
* Rules are copied without history: missing ones are added, a match is kept or replaced only by
  the employee's explicit choice (§ 9.1.12).

* One active rule per service operation of a vehicle (customer's decision of 11.11.2026): a
  second rule on the same system work, the same catalog work or with the same name is refused.
  Names are compared without case and extra spaces; an own name equal to the name of the work
  another rule is linked to is the same rule too. Archived rules do not count.

* A rule may be kept by the group of the vehicle (customer's decisions of 26.12.2026; see
  `maintenance_groups`): its intervals changed for one vehicle make it the own rule of that
  vehicle, and the work it is for is changed in the group only.

PROPOSAL (OPEN): rules are kept by «Change vehicles»; a rule is archived, not deleted.
"""

from collections import defaultdict
from collections.abc import Collection
from dataclasses import dataclass, replace
from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.utils import timezone

from c4rsys.companies import locations
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service.models import (
    MaintenanceGroupRule,
    MaintenanceGroupVehicle,
    MaintenanceRule,
    ServiceJob,
    ServiceWork,
    SystemWork,
)

Job = ServiceJob.State


class _Days:
    """Today in the time zone of the location of a vehicle (§ 4.2.2), else of the server; a
    location is read once."""

    def __init__(self) -> None:
        self._known: dict[UUID, date] = {}

    def today(self, card: VehicleCard) -> date:
        location_id = card.accounting_location_id
        if location_id is None:
            return timezone.localdate()
        if location_id not in self._known:
            info = locations.location_info(card.company_id, location_id)
            zone = ZoneInfo(info.timezone) if info is not None and info.timezone else None
            self._known[location_id] = timezone.localdate(timezone=zone)
        return self._known[location_id]


def done_jobs(company_id: UUID, card_id: UUID) -> list[ServiceJob]:
    """Works done or ended on the vehicle, latest first — the history of the vehicle (§ 9.1.2)."""
    return list(
        ServiceJob.objects.select_related("operation")
        .filter(
            company_id=company_id,
            operation__vehicle_card_id=card_id,
            state__in=(Job.DONE, Job.TERMINATED),
        )
        .order_by("-actual_end", "-id")
    )


def is_for(rule: MaintenanceRule, job: ServiceJob) -> bool:
    """The work of an operation is the one of the rule (§ 9.1.5, § 9.1.14): by the system work or
    by the work of the catalog; a rule with only a name recognizes nothing."""
    if rule.system_work_id is not None:
        return bool(job.snapshot.get("system_work") == rule.system_work_id)
    if rule.work_id is not None:
        return job.work_id == rule.work_id
    return False


def _matches(rule: MaintenanceRule, job: ServiceJob) -> bool:
    return job.state == Job.DONE and is_for(rule, job)


@dataclass(frozen=True)
class Status:
    base: str  # "work", "manual_last", "manual_next" or "none"
    base_on: date | None
    base_odometer: Decimal | None
    due_on: date | None
    due_odometer: Decimal | None
    state: str  # "ok", "soon", "required", "unknown"
    last_job_id: UUID | None


def status_of(
    rule: MaintenanceRule,
    jobs: list[ServiceJob],
    odometer: Decimal | None,
    today: date,
    accumulated: dict[UUID, Decimal] | None = None,
) -> Status:
    """Distances count by the accumulated mileage (§ 8.2.13): `odometer` is the accumulated
    current one and a done work counts by the accumulated mileage of its reading. Manual values
    of a rule are taken as accumulated (PROPOSAL)."""
    last = next((j for j in jobs if _matches(rule, j)), None)
    base_on: date | None
    base_odometer: Decimal | None
    due_on: date | None = None
    due_odometer: Decimal | None = None
    if last is not None and last.actual_end is not None:
        base, base_on = "work", timezone.localdate(last.actual_end)
        base_odometer = (accumulated or {}).get(last.id, last.odometer)
    elif rule.last_done_on is not None or rule.last_done_odometer is not None:
        base, base_on, base_odometer = "manual_last", rule.last_done_on, rule.last_done_odometer
    else:
        base, base_on, base_odometer = "none", None, None
    if base_on is not None and rule.interval_days:
        due_on = base_on + timedelta(days=rule.interval_days)
    if base_odometer is not None and rule.interval_distance:
        due_odometer = base_odometer + rule.interval_distance
    if base == "none":
        due_on, due_odometer = rule.next_due_on, rule.next_due_odometer
        if due_on is not None or due_odometer is not None:
            base = "manual_next"
    state = "unknown"
    if due_on is not None or due_odometer is not None:
        state = "ok"
        soon = False
        if due_on is not None:
            if today >= due_on:
                state = "required"
            elif rule.remind_days and today >= due_on - timedelta(days=rule.remind_days):
                soon = True
        if due_odometer is not None and odometer is not None:
            if odometer >= due_odometer:
                state = "required"
            elif rule.remind_distance and odometer >= due_odometer - rule.remind_distance:
                soon = True
        if state == "ok" and soon:
            state = "soon"
    return Status(
        base=base,
        base_on=base_on,
        base_odometer=base_odometer,
        due_on=due_on,
        due_odometer=due_odometer,
        state=state,
        last_job_id=last.id if last else None,
    )


def rules_of(company_id: UUID, card_id: UUID, *, archived: bool = False) -> list[MaintenanceRule]:
    query = MaintenanceRule.objects.filter(company_id=company_id, vehicle_card_id=card_id)
    if not archived:
        query = query.filter(state=MaintenanceRule.State.ACTIVE)
    return list(query.order_by("name", "id"))


def odometer_of(card_id: UUID) -> Decimal | None:
    """The accumulated mileage of the vehicle (§ 8.2.13)."""
    from c4rsys.fleet import odometer

    return odometer.current_accumulated(card_id)


def statuses_of(
    company_id: UUID, cards: Collection[VehicleCard]
) -> dict[UUID, list[tuple[MaintenanceRule, Status]]]:
    """The active rules of the vehicles with their dates. The data of all the vehicles is read
    once: with the groups every vehicle of a fleet has its rules."""
    from c4rsys.fleet import odometer as odometers

    by_card: dict[UUID, list[MaintenanceRule]] = defaultdict(list)
    for rule in MaintenanceRule.objects.filter(
        company_id=company_id,
        vehicle_card_id__in=[c.id for c in cards],
        state=MaintenanceRule.State.ACTIVE,
    ).order_by("name", "id"):
        by_card[rule.vehicle_card_id].append(rule)
    ids = list(by_card)
    jobs: dict[UUID, list[ServiceJob]] = defaultdict(list)
    for job in (
        ServiceJob.objects.select_related("operation")
        .filter(company_id=company_id, operation__vehicle_card_id__in=ids, state=Job.DONE)
        .order_by("-actual_end", "-id")
    ):
        jobs[job.operation.vehicle_card_id].append(job)
    current = odometers.current_accumulated_of(ids)
    accumulated = odometers.accumulated_of_sources_of(
        ids, "service_job", [j.id for done in jobs.values() for j in done]
    )
    days = _Days()
    return {
        card.id: [
            (r, status_of(r, jobs[card.id], current.get(card.id), days.today(card), accumulated))
            for r in by_card[card.id]
        ]
        for card in cards
        if card.id in by_card
    }


def statuses(company_id: UUID, card: VehicleCard) -> list[tuple[MaintenanceRule, Status]]:
    return statuses_of(company_id, [card]).get(card.id, [])


def due(company_id: UUID) -> list[tuple[VehicleCard, MaintenanceRule, Status]]:
    """Rules of the company's vehicles that need service now or soon (§ 9.1.10, § 9.1.13)."""
    with_rules = MaintenanceRule.objects.filter(
        company_id=company_id, state=MaintenanceRule.State.ACTIVE
    ).values("vehicle_card_id")
    cards = {
        card.id: card
        for card in VehicleCard.objects.filter(
            company_id=company_id, pk__in=with_rules, state=VehicleCard.State.ACTIVE
        )
    }
    result = [
        (cards[card_id], rule, status)
        for card_id, rows in statuses_of(company_id, list(cards.values())).items()
        for rule, status in rows
        if status.state in ("required", "soon")
    ]
    # The required ones first, then by the vehicle: the order does not change from one reading
    # to another. PROPOSAL (agent).
    result.sort(key=lambda x: (x[2].state != "required", x[0].name, str(x[0].id), x[1].name))
    return result


# --- Commands -------------------------------------------------------------------------------------


@dataclass(frozen=True)
class RuleData:
    name: str
    system_work: str | None
    work_id: UUID | None
    interval_distance: int | None
    interval_days: int | None
    remind_distance: int | None
    remind_days: int | None
    last_done_on: date | None
    last_done_odometer: Decimal | None
    next_due_on: date | None
    next_due_odometer: Decimal | None


def lock_vehicle(company_id: UUID, card_id: UUID) -> VehicleCard:
    """§ 9.1.17: the owner or the managing company keeps the rules of its vehicles."""
    card = fleet.lock_card(company_id, card_id)
    if card.relation not in (VehicleCard.Relation.OWN, VehicleCard.Relation.MANAGED):
        raise errors.business_rule("VEHICLE_NOT_OWNED_OR_MANAGED", field="vehicle_card_id")
    return card


def validate(company_id: UUID, data: RuleData) -> None:
    if not data.interval_distance and not data.interval_days:
        raise errors.validation_error("interval_days", code="MAINTENANCE_INTERVAL_REQUIRED")
    if data.system_work is not None and not SystemWork.objects.filter(pk=data.system_work).exists():
        raise errors.validation_error("system_work", code="SYSTEM_WORK_UNKNOWN")
    if data.system_work is not None and data.work_id is not None:
        raise errors.validation_error("work_id", code="MAINTENANCE_ONE_LINK")
    if (
        data.work_id is not None
        and not ServiceWork.objects.filter(company_id=company_id, pk=data.work_id).exists()
    ):
        raise errors.validation_error("work_id", code="SERVICE_WORK_UNKNOWN")


def norm(name: str) -> str:
    return " ".join(name.split()).casefold()


@dataclass(frozen=True)
class Identity:
    """What makes two rules «the same»: the operation they are for and the names it goes by."""

    system_work: str | None
    work_id: UUID | None
    names: frozenset[str]

    def same(self, other: "Identity") -> bool:
        return (
            (self.system_work is not None and self.system_work == other.system_work)
            or (self.work_id is not None and self.work_id == other.work_id)
            or bool(self.names & other.names)
        )


class Identities:
    """The identities of the rules of a company; the works are read once."""

    def __init__(self, company_id: UUID) -> None:
        self._works = {w.id: w for w in ServiceWork.objects.filter(company_id=company_id)}
        self._systems = {
            w.code: {norm(str(name)) for name in w.names.values()} for w in SystemWork.objects.all()
        }

    def of(self, name: str, system_work: str | None, work_id: UUID | None) -> Identity:
        names = {norm(name)}
        work = self._works.get(work_id) if work_id is not None else None
        if work is not None:
            names.add(norm(work.name))
            system_work = system_work or work.system_work_id
        if system_work is not None:
            names |= self._systems.get(system_work, set())
        return Identity(system_work, work_id, frozenset(names - {""}))

    def of_rule(self, rule: MaintenanceRule | MaintenanceGroupRule) -> Identity:
        return self.of(rule.name, rule.system_work_id, rule.work_id)


def _ensure_unique(
    company_id: UUID,
    card_id: UUID,
    identities: Identities,
    identity: Identity,
    *,
    except_id: UUID | None = None,
) -> None:
    """One active rule per service operation of the vehicle (decision of 11.11.2026). The card
    is locked by the caller, so two requests cannot both pass."""
    for other in rules_of(company_id, card_id):
        if other.id != except_id and identity.same(identities.of_rule(other)):
            raise errors.business_rule(
                "MAINTENANCE_RULE_DUPLICATE", field="name", name=other.name, existing=str(other.id)
            )


# --- The rule of the group (customer's decisions of 26.12.2026) -----------------------------------

# What a rule takes from its group; the base of the count is of the vehicle.
TERMS = ("interval_distance", "interval_days", "remind_distance", "remind_days")
DISTANCES = ("interval_distance", "remind_distance")


def in_unit(value: int | None, from_unit: str, to_unit: str) -> int | None:
    """A distance of a group in the unit of a vehicle (§ 8.2.9)."""
    from c4rsys.fleet.models import OdometerUnitChange
    from c4rsys.fleet.odometer import Conversion

    if value is None or from_unit == to_unit:
        return value
    conversion = Conversion(OdometerUnitChange.Method.CONVERT, from_unit, to_unit)
    return max(1, int(conversion.distance(Decimal(value), Decimal(1))))


def terms_for(rule: MaintenanceGroupRule, unit: str) -> dict[str, int | None]:
    return {
        name: in_unit(getattr(rule, name), rule.group.unit, unit)
        if name in DISTANCES
        else getattr(rule, name)
        for name in TERMS
    }


def has_terms(rule: MaintenanceRule, terms: dict[str, int | None]) -> bool:
    return all(getattr(rule, name) == value for name, value in terms.items())


def group_rules_of(company_id: UUID, card_id: UUID) -> list[MaintenanceGroupRule]:
    """The rules of the group of the vehicle, if it is in one."""
    groups = MaintenanceGroupVehicle.objects.filter(
        company_id=company_id, vehicle_card_id=card_id
    ).values("group_id")
    return list(
        MaintenanceGroupRule.objects.select_related("group")
        .filter(company_id=company_id, group_id__in=groups)
        .order_by("position")
    )


def kept_by_group(
    rule: MaintenanceRule, identities: Identities, rules: list[MaintenanceGroupRule]
) -> MaintenanceGroupRule | None:
    """The rule of the group this rule is made by, or stands instead of."""
    identity = identities.of_rule(rule)
    return next(
        (g for g in rules if g.id == rule.group_rule_id),
        next((g for g in rules if identity.same(identities.of_rule(g))), None),
    )


def snapshot(rule: MaintenanceRule) -> dict[str, Any]:
    return {
        "name": rule.name,
        "system_work": rule.system_work_id,
        "work": str(rule.work_id) if rule.work_id else None,
        "group_rule": str(rule.group_rule_id) if rule.group_rule_id else None,
        "interval_distance": rule.interval_distance,
        "interval_days": rule.interval_days,
        "remind_distance": rule.remind_distance,
        "remind_days": rule.remind_days,
        "last_done_on": rule.last_done_on,
        "last_done_odometer": str(rule.last_done_odometer)
        if rule.last_done_odometer is not None
        else None,
        "next_due_on": rule.next_due_on,
        "next_due_odometer": str(rule.next_due_odometer)
        if rule.next_due_odometer is not None
        else None,
        "state": rule.state,
    }


def _apply(rule: MaintenanceRule, data: RuleData) -> None:
    rule.name = data.name
    rule.system_work_id = data.system_work
    rule.work_id = data.work_id
    rule.interval_distance = data.interval_distance
    rule.interval_days = data.interval_days
    rule.remind_distance = data.remind_distance
    rule.remind_days = data.remind_days
    rule.last_done_on = data.last_done_on
    rule.last_done_odometer = data.last_done_odometer
    rule.next_due_on = data.next_due_on
    rule.next_due_odometer = data.next_due_odometer


def create_rule(
    ctx: CommandContext, company_id: UUID, card_id: UUID, data: RuleData
) -> MaintenanceRule:
    lock_vehicle(company_id, card_id)
    validate(company_id, data)
    identities = Identities(company_id)
    identity = identities.of(data.name, data.system_work, data.work_id)
    _ensure_unique(company_id, card_id, identities, identity)
    rule = MaintenanceRule(
        company_id=company_id, vehicle_card_id=card_id, created_by_user_id=ctx.actor.user_id
    )
    _apply(rule, data)
    rule.save()
    ctx.audit(
        "maintenance_rule.created",
        object_type="maintenance_rule",
        object_id=rule.id,
        after={"vehicle": str(card_id), **snapshot(rule)},
    )
    return rule


def locked_rule(company_id: UUID, rule_id: UUID, expected_version: int) -> MaintenanceRule:
    """The vehicle is locked before its rule: a change of its group takes them in this order."""
    found = MaintenanceRule.objects.filter(company_id=company_id, pk=rule_id).first()
    if found is None:
        raise errors.not_found()
    fleet.lock_card(company_id, found.vehicle_card_id)
    rule = (
        MaintenanceRule.objects.select_for_update()
        .filter(company_id=company_id, pk=rule_id)
        .first()
    )
    if rule is None:
        raise errors.not_found()
    if rule.version != expected_version:
        raise errors.version_conflict()
    return rule


def data_of(rule: MaintenanceRule) -> RuleData:
    return RuleData(
        name=rule.name,
        system_work=rule.system_work_id,
        work_id=rule.work_id,
        interval_distance=rule.interval_distance,
        interval_days=rule.interval_days,
        remind_distance=rule.remind_distance,
        remind_days=rule.remind_days,
        last_done_on=rule.last_done_on,
        last_done_odometer=rule.last_done_odometer,
        next_due_on=rule.next_due_on,
        next_due_odometer=rule.next_due_odometer,
    )


def change_rule(ctx: CommandContext, rule: MaintenanceRule, data: RuleData) -> MaintenanceRule:
    """New intervals count from the kept base; the change is not an execution (§ 9.1.15). A rule
    of the group with other intervals becomes the own rule of the vehicle, and the group changes
    it no more; with the intervals of the group it is the rule of the group again (customer's
    decision of 26.12.2026)."""
    validate(rule.company_id, data)
    before = snapshot(rule)
    identities = Identities(rule.company_id)
    kept = None
    if rule.state == MaintenanceRule.State.ACTIVE:
        kept = kept_by_group(
            rule, identities, group_rules_of(rule.company_id, rule.vehicle_card_id)
        )
    _apply(rule, data)
    if rule.state == MaintenanceRule.State.ACTIVE:
        card = fleet.lock_card(rule.company_id, rule.vehicle_card_id)
        identity = identities.of_rule(rule)
        if kept is not None:
            if not identity.same(identities.of_rule(kept)):
                raise errors.business_rule("MAINTENANCE_RULE_OF_GROUP", field="name")
            same = has_terms(rule, terms_for(kept, card.odometer_unit))
            rule.group_rule = kept if same else None
            if same:
                # What it is for is said by the group.
                rule.name = kept.name
                rule.system_work_id, rule.work_id = kept.system_work_id, kept.work_id
        _ensure_unique(
            rule.company_id, rule.vehicle_card_id, identities, identity, except_id=rule.id
        )
    after = snapshot(rule)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    save_changed(ctx, rule, before)
    return rule


def save_changed(ctx: CommandContext, rule: MaintenanceRule, before: dict[str, Any]) -> None:
    after = snapshot(rule)
    rule.version += 1
    rule.save()
    ctx.audit(
        "maintenance_rule.changed",
        object_type="maintenance_rule",
        object_id=rule.id,
        before={k: v for k, v in before.items() if v != after[k]},
        after={k: v for k, v in after.items() if v != before[k]},
    )


def set_archived(ctx: CommandContext, rule: MaintenanceRule, archived: bool) -> MaintenanceRule:
    """A rule of the group, or the own one instead of it, is not taken away from one vehicle: the
    vehicle would be left without the service its group has — PROPOSAL (agent)."""
    target = MaintenanceRule.State.ARCHIVED if archived else MaintenanceRule.State.ACTIVE
    if rule.state == target:
        raise errors.business_rule("NOTHING_CHANGED")
    fleet.lock_card(rule.company_id, rule.vehicle_card_id)
    identities = Identities(rule.company_id)
    if archived:
        of_group = group_rules_of(rule.company_id, rule.vehicle_card_id)
        if kept_by_group(rule, identities, of_group) is not None:
            raise errors.business_rule("MAINTENANCE_RULE_OF_GROUP")
    else:
        # A restored rule must not double an active one.
        _ensure_unique(
            rule.company_id,
            rule.vehicle_card_id,
            identities,
            identities.of_rule(rule),
            except_id=rule.id,
        )
    save_state(ctx, rule, target)
    return rule


def save_state(ctx: CommandContext, rule: MaintenanceRule, target: str) -> None:
    rule.state = target
    rule.group_rule = None
    rule.version += 1
    rule.save(update_fields=["state", "group_rule", "version", "updated_at"])
    ctx.audit(
        "maintenance_rule.archived"
        if target == MaintenanceRule.State.ARCHIVED
        else "maintenance_rule.restored",
        object_type="maintenance_rule",
        object_id=rule.id,
        after={"state": target},
    )


def record_last_done(
    ctx: CommandContext, company_id: UUID, card_id: UUID, rows: list[tuple[UUID, int, Any, Any]]
) -> None:
    """When the works of several rules were done last (§ 9.1.7), written at once: a vehicle put
    into a group has the rules and not yet what to count from. `rows` — the rule, its version, the
    date and the odometer. PROPOSAL (agent)."""
    changed = 0
    for rule_id, version, done_on, odometer in rows:
        rule = locked_rule(company_id, rule_id, version)
        if rule.vehicle_card_id != card_id or rule.state != MaintenanceRule.State.ACTIVE:
            raise errors.not_found()
        if (rule.last_done_on, rule.last_done_odometer) == (done_on, odometer):
            continue
        data = replace(data_of(rule), last_done_on=done_on, last_done_odometer=odometer)
        change_rule(ctx, rule, data)
        changed += 1
    if not changed:
        raise errors.business_rule("NOTHING_CHANGED")


def copy_rules(
    ctx: CommandContext,
    company_id: UUID,
    source_id: UUID,
    target_id: UUID,
    choices: dict[UUID, str],
) -> list[MaintenanceRule]:
    """Copies the active rules without the history and the initial data; a matching rule of the
    target is kept or replaced by `choices[source rule] = "keep" | "replace"` (§ 9.1.12)."""
    if source_id == target_id:
        raise errors.validation_error("from_vehicle_id", code="MAINTENANCE_SAME_VEHICLE")
    from c4rsys.service import maintenance_groups

    fleet.get_card(company_id, source_id)
    card = lock_vehicle(company_id, target_id)
    identities = Identities(company_id)
    existing = [(r, identities.of_rule(r)) for r in rules_of(company_id, target_id)]
    conflicts = []
    # A rule of the source may match several rules of the target (by the work and by the name).
    plan: list[tuple[MaintenanceRule, list[MaintenanceRule]]] = []
    for rule in rules_of(company_id, source_id):
        identity = identities.of_rule(rule)
        matches = [r for r, other in existing if identity.same(other)]
        if matches and choices.get(rule.id) not in ("keep", "replace"):
            conflicts.append(
                {"rule": str(rule.id), "name": rule.name, "existing": str(matches[0].id)}
            )
        plan.append((rule, matches))
    if conflicts:
        raise errors.business_rule("MAINTENANCE_COPY_CONFLICTS", conflicts=conflicts)
    created = []
    for rule, matches in plan:
        if matches and choices.get(rule.id) == "keep":
            continue
        data = replace(
            data_of(rule),
            last_done_on=None,
            last_done_odometer=None,
            next_due_on=None,
            next_due_odometer=None,
        )
        for match in matches:
            locked = locked_rule(company_id, match.id, match.version)
            if locked.state == MaintenanceRule.State.ACTIVE:
                save_state(ctx, locked, MaintenanceRule.State.ARCHIVED)
        created.append(create_rule(ctx, company_id, target_id, data))
    maintenance_groups.fill(ctx, card)
    # Every rule of the source is there already and is kept: said, not left as a failure.
    if not ctx.audit_entries:
        raise errors.business_rule("NOTHING_CHANGED")
    return created
