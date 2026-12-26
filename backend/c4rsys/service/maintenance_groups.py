"""One maintenance schedule of several vehicles (customer's decisions of 26.12.2026).

* A rule of the group becomes a rule of every vehicle in it (`MaintenanceRule.group_rule`), so the
  reminders, the services made by them and the history work as they did. What the vehicle was
  serviced last and what it counts from stays its own.
* A changed group changes its vehicles; a vehicle put into it gets all the rules.
* The own rule of a vehicle for the same work is the main one: the group does not touch it, and
  the rule of the group is given back by one action.
* A vehicle is in one group; to change the group it is moved.
* A vehicle taken out keeps the rules as its own, the count goes on.
* When a vehicle with an own rule of the same work is put into a group, the employee says which
  one stays — as § 9.1.12 asks for copied rules.

PROPOSAL (agent): an own rule with the same intervals is taken for the rule of the group at once;
of a moved vehicle the rules of the former group give way to those of the new one; a rule removed
from the group goes to the archive of its vehicles; an archived group lets its vehicles out. Not
decided by the customer: a vehicle of the group which needs one of its works not at all.
"""

from collections import defaultdict
from collections.abc import Callable, Collection, Iterable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import QuerySet
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.fleet.models import VehicleCard
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import fits, maintenance
from c4rsys.service.models import (
    MaintenanceGroup,
    MaintenanceGroupRule,
    MaintenanceGroupVehicle,
    MaintenanceRule,
)

State = MaintenanceGroup.State
RuleState = MaintenanceRule.State
# Refuses the command when the employee may not keep the rules of one of the vehicles.
Allowed = Callable[[Iterable[VehicleCard]], None]


@dataclass(frozen=True)
class GroupData:
    name: str
    unit: str
    # The base of the count is empty: it is of each vehicle.
    rules: tuple[maintenance.RuleData, ...]


# --- Reading --------------------------------------------------------------------------------------


def groups_of(company_id: UUID) -> QuerySet[MaintenanceGroup]:
    return (
        MaintenanceGroup.objects.filter(company_id=company_id)
        .prefetch_related("rules")
        .order_by("name", "id")
    )


def get_group(company_id: UUID, group_id: UUID) -> MaintenanceGroup:
    found = groups_of(company_id).filter(pk=group_id).first()
    if found is None:
        raise errors.not_found()
    return found


def rules_in(group: MaintenanceGroup) -> list[MaintenanceGroupRule]:
    return sorted(group.rules.all(), key=lambda r: r.position)


def group_of(company_id: UUID, card_id: UUID) -> MaintenanceGroup | None:
    return groups_of(company_id).filter(vehicles__vehicle_card_id=card_id).first()


def kept_cards(company_id: UUID) -> QuerySet[VehicleCard]:
    """The vehicles whose rules the company keeps (§ 9.1.17); one that is archived, sold or given
    back is not shown in its group and is there again when it comes back."""
    return (
        VehicleCard.objects.filter(
            company_id=company_id,
            state=VehicleCard.State.ACTIVE,
            relation__in=(VehicleCard.Relation.OWN, VehicleCard.Relation.MANAGED),
        )
        .select_related("vehicle", "vehicle__make", "vehicle__model")
        .order_by("name", "id")
    )


def group_ids(company_id: UUID) -> dict[UUID, UUID]:
    """The group of every vehicle that is in one."""
    return dict(
        MaintenanceGroupVehicle.objects.filter(company_id=company_id).values_list(
            "vehicle_card_id", "group_id"
        )
    )


def _model(card: VehicleCard) -> tuple[str, str] | None:
    make, model = (fits.name_key(name) for name in fits.names_of(card.vehicle))
    return (make, model) if make and model else None


def outside(cards: Collection[VehicleCard], of: dict[UUID, UUID]) -> dict[UUID, list[VehicleCard]]:
    """For each group — the vehicles in no group whose model is in it (customer's decision of
    26.12.2026: the system shows them and offers to add)."""
    models: dict[tuple[str, str], set[UUID]] = defaultdict(set)
    for card in cards:
        model = _model(card)
        if card.id in of and model is not None:
            models[model].add(of[card.id])
    found: dict[UUID, list[VehicleCard]] = defaultdict(list)
    for card in cards:
        model = _model(card)
        if card.id not in of and model is not None:
            for group_id in models.get(model, ()):
                found[group_id].append(card)
    return found


@dataclass(frozen=True)
class Ready:
    """What the rules of a vehicle may be taken from: the groups — while it is in none — and the
    vehicles that have rules; with each — whether it is of the same model, those come first
    (customer's decision of 26.12.2026)."""

    groups: list[tuple[MaintenanceGroup, bool]]
    vehicles: list[tuple[VehicleCard, bool]]


def ready_for(company_id: UUID, card: VehicleCard) -> Ready:
    of = group_ids(company_id)
    model = _model(card)
    cards = [c for c in kept_cards(company_id) if c.id != card.id]
    alike = {c.id for c in cards if model is not None and _model(c) == model}
    near = {of[card_id] for card_id in alike if card_id in of}
    ruled = set(
        MaintenanceRule.objects.filter(company_id=company_id, state=RuleState.ACTIVE).values_list(
            "vehicle_card_id", flat=True
        )
    )
    groups = [] if card.id in of else groups_of(company_id).filter(state=State.ACTIVE)
    return Ready(
        groups=sorted(((g, g.id in near) for g in groups), key=lambda row: not row[1]),
        vehicles=sorted(
            ((c, c.id in alike) for c in cards if c.id in ruled), key=lambda row: not row[1]
        ),
    )


@dataclass(frozen=True)
class Row:
    """A work of the group for one vehicle."""

    group_rule: MaintenanceGroupRule
    rule: MaintenanceRule
    status: maintenance.Status


def rows_of(
    company_id: UUID, groups: Collection[MaintenanceGroup], cards: Collection[VehicleCard]
) -> dict[UUID, list[Row]]:
    """The works of its group for every vehicle, in the order of the group: by the rule of the
    group or by the own one instead of it."""
    identities = maintenance.Identities(company_id)
    rules = {group.id: rules_in(group) for group in groups}
    of = group_ids(company_id)
    found: dict[UUID, list[Row]] = {}
    for card_id, statuses in maintenance.statuses_of(company_id, cards).items():
        of_group = rules.get(of[card_id], []) if card_id in of else []
        rows: dict[UUID, Row] = {}
        for rule, status in statuses:
            kept = maintenance.kept_by_group(rule, identities, of_group)
            if kept is not None and (kept.id not in rows or rule.group_rule_id == kept.id):
                rows[kept.id] = Row(kept, rule, status)
        found[card_id] = [rows[g.id] for g in of_group if g.id in rows]
    return found


# --- The rules given to the vehicles --------------------------------------------------------------


class _Rules:
    """The active rules of the locked vehicles and what is changed in them; written at once."""

    def __init__(self, ctx: CommandContext, company_id: UUID, cards: list[VehicleCard]) -> None:
        self.ctx = ctx
        self.company_id = company_id
        self.identities = maintenance.Identities(company_id)
        self.of_card: dict[UUID, list[MaintenanceRule]] = defaultdict(list)
        self._before: dict[UUID, dict[str, Any]] = {}
        self._loaded: list[MaintenanceRule] = []
        for rule in (
            MaintenanceRule.objects.select_for_update()
            .filter(
                company_id=company_id,
                vehicle_card_id__in=[c.id for c in cards],
                state=RuleState.ACTIVE,
            )
            .order_by("name", "id")
        ):
            self.of_card[rule.vehicle_card_id].append(rule)
            self._loaded.append(rule)
            self._before[rule.id] = maintenance.snapshot(rule)
        self._created: list[MaintenanceRule] = []

    def take(
        self, rule: MaintenanceRule, group_rule: MaintenanceGroupRule, terms: dict[str, Any]
    ) -> None:
        """The rule is kept by the group from now on; what it counts from stays."""
        rule.name = group_rule.name
        rule.system_work_id = group_rule.system_work_id
        rule.work_id = group_rule.work_id
        rule.group_rule = group_rule
        for name, value in terms.items():
            setattr(rule, name, value)

    def archive(self, rule: MaintenanceRule) -> None:
        rule.state = RuleState.ARCHIVED
        rule.group_rule = None
        self.of_card[rule.vehicle_card_id].remove(rule)

    def matching(
        self, card: VehicleCard, group_rule: MaintenanceGroupRule
    ) -> list[MaintenanceRule]:
        """The own rules of the vehicle for the work of the group."""
        identity = self.identities.of_rule(group_rule)
        return [
            r
            for r in self.of_card[card.id]
            if r.group_rule_id is None and identity.same(self.identities.of_rule(r))
        ]

    def give(
        self,
        card: VehicleCard,
        group_rules: list[MaintenanceGroupRule],
        *,
        replace: bool = False,
        former: Collection[UUID] = (),
    ) -> None:
        """Every rule of the group becomes a rule of the vehicle. An own rule of the same work
        stays the main one unless `replace`; `former` — the rules its former group gave."""
        for group_rule in group_rules:
            terms = maintenance.terms_for(group_rule, card.odometer_unit)
            linked = [r for r in self.of_card[card.id] if r.group_rule_id == group_rule.id]
            if linked:
                self.take(linked[0], group_rule, terms)
                continue
            found = self.matching(card, group_rule)
            own = [r for r in found if r.id not in former and not maintenance.has_terms(r, terms)]
            if own and not replace:
                continue
            if found:
                self.take(found[0], group_rule, terms)
                for rule in found[1:]:
                    self.archive(rule)
                continue
            rule = MaintenanceRule(
                company_id=self.company_id,
                vehicle_card=card,
                created_by_user_id=self.ctx.actor.user_id,
            )
            self.take(rule, group_rule, terms)
            self.of_card[card.id].append(rule)
            self._created.append(rule)

    def write(self) -> None:
        now = timezone.now()
        changed = []
        for rule in self._loaded:
            before, after = self._before[rule.id], maintenance.snapshot(rule)
            if before == after:
                continue
            rule.version += 1
            rule.updated_at = now
            changed.append(rule)
            self.ctx.audit(
                "maintenance_rule.archived"
                if rule.state == RuleState.ARCHIVED
                else "maintenance_rule.changed",
                object_type="maintenance_rule",
                object_id=rule.id,
                before={k: v for k, v in before.items() if v != after[k]},
                after={k: v for k, v in after.items() if v != before[k]},
            )
        MaintenanceRule.objects.bulk_update(
            changed,
            [
                "name",
                "system_work",
                "work",
                "group_rule",
                *maintenance.TERMS,
                "state",
                "version",
                "updated_at",
            ],
        )
        MaintenanceRule.objects.bulk_create(self._created)
        for rule in self._created:
            self.ctx.audit(
                "maintenance_rule.created",
                object_type="maintenance_rule",
                object_id=rule.id,
                after={"vehicle": str(rule.vehicle_card_id), **maintenance.snapshot(rule)},
            )


def _lock_cards(company_id: UUID, card_ids: Collection[UUID]) -> list[VehicleCard]:
    """Always in one order, so that two commands do not wait for each other."""
    return list(
        VehicleCard.objects.select_for_update()
        .filter(company_id=company_id, pk__in=card_ids)
        .order_by("id")
    )


def _lock_members(group: MaintenanceGroup) -> list[VehicleCard]:
    """The vehicles of the locked group. One may be moved to another group while its card is
    waited for: it is read again."""

    def ids() -> set[UUID]:
        members = MaintenanceGroupVehicle.objects.filter(group=group)
        return set(members.values_list("vehicle_card_id", flat=True))

    cards = _lock_cards(group.company_id, ids())
    still = ids()
    return [card for card in cards if card.id in still]


# --- Commands -------------------------------------------------------------------------------------


def snapshot(group: MaintenanceGroup) -> dict[str, Any]:
    return {
        "name": group.name,
        "unit": group.unit,
        "state": group.state,
        "rules": [
            {
                "name": r.name,
                "system_work": r.system_work_id,
                "work": str(r.work_id) if r.work_id else None,
                **{name: getattr(r, name) for name in maintenance.TERMS},
            }
            for r in rules_in(group)
        ],
    }


def _validate(company_id: UUID, data: GroupData, identities: maintenance.Identities) -> None:
    if not data.rules:
        raise errors.validation_error("rules", code="FIELD_REQUIRED")
    known: list[maintenance.Identity] = []
    for rule in data.rules:
        maintenance.validate(company_id, rule)
        identity = identities.of(rule.name, rule.system_work, rule.work_id)
        if any(identity.same(other) for other in known):
            raise errors.business_rule("MAINTENANCE_GROUP_REPEATED", field="rules", name=rule.name)
        known.append(identity)


def _save(group: MaintenanceGroup) -> None:
    try:
        with transaction.atomic():
            group.save()
    except IntegrityError as exc:
        raise errors.validation_error("name", code="MAINTENANCE_GROUP_EXISTS") from exc


def _write_rules(
    group: MaintenanceGroup, data: GroupData, identities: maintenance.Identities
) -> list[MaintenanceGroupRule]:
    """Writes the rules as they were given; a rule of the same work is changed, not made anew, so
    that the count of the vehicles goes on. Returns those that are not in the group any more."""
    left = rules_in(group)
    for position, rule in enumerate(data.rules):
        identity = identities.of(rule.name, rule.system_work, rule.work_id)
        row = next((r for r in left if identity.same(identities.of_rule(r))), None)
        if row is None:
            row = MaintenanceGroupRule(company_id=group.company_id, group=group)
        else:
            left.remove(row)
        row.name, row.position = rule.name, position
        row.system_work_id, row.work_id = rule.system_work, rule.work_id
        for name in maintenance.TERMS:
            setattr(row, name, getattr(rule, name))
        row.save()
    return left


def create_group(ctx: CommandContext, company: Company, data: GroupData) -> MaintenanceGroup:
    identities = maintenance.Identities(company.id)
    _validate(company.id, data, identities)
    group = MaintenanceGroup(
        company=company,
        name=data.name,
        name_key=maintenance.norm(data.name),
        unit=data.unit,
        created_by_user_id=ctx.actor.user_id,
    )
    _save(group)
    _write_rules(group, data, identities)
    group = get_group(company.id, group.id)
    ctx.audit(
        "maintenance_group.created",
        object_type="maintenance_group",
        object_id=group.id,
        after=snapshot(group),
    )
    return group


def locked_group(
    company_id: UUID, group_id: UUID, expected_version: int | None = None
) -> MaintenanceGroup:
    found = (
        MaintenanceGroup.objects.select_for_update()
        .filter(company_id=company_id, pk=group_id)
        .first()
    )
    if found is None:
        raise errors.not_found()
    if expected_version is not None and found.version != expected_version:
        raise errors.version_conflict()
    return found


def _require_active(group: MaintenanceGroup) -> None:
    if group.state != State.ACTIVE:
        raise errors.business_rule("MAINTENANCE_GROUP_ARCHIVED")


def change_group(
    ctx: CommandContext, group: MaintenanceGroup, data: GroupData, allowed: Allowed
) -> None:
    """What is changed in the group is changed for all its vehicles."""
    _require_active(group)
    identities = maintenance.Identities(group.company_id)
    _validate(group.company_id, data, identities)
    before = snapshot(group)
    cards = _lock_members(group)
    allowed(cards)
    group.name, group.name_key = data.name, maintenance.norm(data.name)
    group.unit = data.unit
    group.version += 1
    _save(group)
    removed = {r.id for r in _write_rules(group, data, identities)}
    current = [
        r
        for r in MaintenanceGroupRule.objects.filter(group=group).order_by("position")
        if r.id not in removed
    ]
    for row in current:
        row.group = group
    rules = _Rules(ctx, group.company_id, cards)
    for card in cards:
        for rule in [r for r in rules.of_card[card.id] if r.group_rule_id in removed]:
            rules.archive(rule)
        rules.give(card, current)
    rules.write()
    MaintenanceGroupRule.objects.filter(pk__in=removed).delete()
    after = snapshot(get_group(group.company_id, group.id))
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    ctx.audit(
        "maintenance_group.changed",
        object_type="maintenance_group",
        object_id=group.id,
        before={k: v for k, v in before.items() if v != after[k]},
        after={"vehicles": len(cards), **{k: v for k, v in after.items() if v != before[k]}},
    )


def _tell(ctx: CommandContext, action: str, group: MaintenanceGroup, card: VehicleCard) -> None:
    """In the history of the card of the vehicle."""
    ctx.audit(
        f"vehicle.maintenance_group_{action}",
        object_type="vehicle_card",
        object_id=card.id,
        after={"group": str(group.id), "name": group.name},
    )


def add_vehicles(
    ctx: CommandContext,
    group: MaintenanceGroup,
    card_ids: Collection[UUID],
    *,
    own: str | None,
    move: bool,
    allowed: Allowed,
) -> None:
    """`own` — "keep" or "replace": what stays when a vehicle has an own rule of the same work;
    empty — not chosen, then such vehicles are told. `move` — a vehicle of another group is moved
    here."""
    _require_active(group)
    cards = _lock_cards(group.company_id, card_ids)
    if not cards or len(cards) != len(set(card_ids)):
        raise errors.not_found()
    allowed(cards)
    for card in cards:
        if card.relation not in (VehicleCard.Relation.OWN, VehicleCard.Relation.MANAGED):
            raise errors.business_rule("VEHICLE_NOT_OWNED_OR_MANAGED", field="vehicle_ids")
        if card.state != VehicleCard.State.ACTIVE:
            raise errors.business_rule("VEHICLE_ARCHIVED", field="vehicle_ids")
    members = {
        m.vehicle_card_id: m
        for m in MaintenanceGroupVehicle.objects.select_related("group").filter(
            vehicle_card_id__in=[c.id for c in cards]
        )
    }
    cards = [c for c in cards if c.id not in members or members[c.id].group_id != group.id]
    if not cards:
        raise errors.business_rule("NOTHING_CHANGED")
    if not move and members.keys() & {c.id for c in cards}:
        raise errors.business_rule(
            "MAINTENANCE_IN_OTHER_GROUP",
            vehicles=[
                {"vehicle": c.name, "group": members[c.id].group.name}
                for c in cards
                if c.id in members
            ],
        )
    group_rules = rules_in(group)
    rules = _Rules(ctx, group.company_id, cards)
    # The rules the former group gave are not own ones: they give way to those of this group, and
    # what this group has no rule for stays with the vehicle.
    former = {r.id for of_card in rules.of_card.values() for r in of_card if r.group_rule_id}
    if own is None:
        conflicts = [
            {"vehicle_id": str(card.id), "vehicle": card.name, "rule": rule.name}
            for card in cards
            for group_rule in group_rules
            for rule in rules.matching(card, group_rule)
            if not maintenance.has_terms(
                rule, maintenance.terms_for(group_rule, card.odometer_unit)
            )
        ]
        if conflicts:
            raise errors.business_rule("MAINTENANCE_GROUP_OWN_RULES", conflicts=conflicts)
    for card in cards:
        for rule in rules.of_card[card.id]:
            rule.group_rule = None
        rules.give(card, group_rules, replace=own == "replace", former=former)
        member = members.get(card.id)
        if member is None:
            member = MaintenanceGroupVehicle(company_id=group.company_id, vehicle_card=card)
        else:
            _tell(ctx, "left", member.group, card)
        member.group = group
        member.added_by_user_id = ctx.actor.user_id
        member.added_at = timezone.now()
        member.save()
        _tell(ctx, "joined", group, card)
    rules.write()
    ctx.audit(
        "maintenance_group.vehicles_added",
        object_type="maintenance_group",
        object_id=group.id,
        after={"vehicles": [str(c.id) for c in cards], "own_rules": own},
    )


def _let_out(ctx: CommandContext, group: MaintenanceGroup, cards: list[VehicleCard]) -> None:
    """The rules stay with the vehicles as their own (customer's decision of 26.12.2026)."""
    rules = _Rules(ctx, group.company_id, cards)
    for card in cards:
        for rule in rules.of_card[card.id]:
            rule.group_rule = None
        _tell(ctx, "left", group, card)
    rules.write()
    MaintenanceGroupVehicle.objects.filter(
        group=group, vehicle_card_id__in=[c.id for c in cards]
    ).delete()


def remove_vehicles(
    ctx: CommandContext, group: MaintenanceGroup, card_ids: Collection[UUID], allowed: Allowed
) -> None:
    cards = [c for c in _lock_members(group) if c.id in set(card_ids)]
    if not cards:
        raise errors.business_rule("NOTHING_CHANGED")
    allowed(cards)
    _let_out(ctx, group, cards)
    ctx.audit(
        "maintenance_group.vehicles_removed",
        object_type="maintenance_group",
        object_id=group.id,
        after={"vehicles": [str(c.id) for c in cards]},
    )


def set_archived(
    ctx: CommandContext, group: MaintenanceGroup, *, archived: bool, allowed: Allowed
) -> None:
    """An archived group has no vehicles: they keep its rules as their own. Restored, it is
    empty."""
    target = State.ARCHIVED if archived else State.ACTIVE
    if group.state == target:
        raise errors.business_rule("NOTHING_CHANGED")
    cards = _lock_members(group)
    allowed(cards)
    if cards:
        _let_out(ctx, group, cards)
    group.state = target
    group.version += 1
    _save(group)
    ctx.audit(
        "maintenance_group.archived" if archived else "maintenance_group.restored",
        object_type="maintenance_group",
        object_id=group.id,
        after={"state": target, "vehicles": [str(c.id) for c in cards]},
    )


def give_back(ctx: CommandContext, rule: MaintenanceRule, card: VehicleCard) -> None:
    """The rule of the group instead of the own one of the locked vehicle."""
    group_rules = maintenance.group_rules_of(rule.company_id, card.id)
    identities = maintenance.Identities(rule.company_id)
    kept = (
        maintenance.kept_by_group(rule, identities, group_rules)
        if rule.state == RuleState.ACTIVE
        else None
    )
    if kept is None or rule.group_rule_id is not None:
        raise errors.business_rule("NOTHING_CHANGED")
    rules = _Rules(ctx, rule.company_id, [card])
    rules.give(card, [kept], replace=True)
    rules.write()


def fill(ctx: CommandContext, card: VehicleCard) -> None:
    """After the rules of a locked vehicle were changed by a copy: what its group asks for and the
    vehicle has not is given again."""
    group_rules = maintenance.group_rules_of(card.company_id, card.id)
    if group_rules:
        rules = _Rules(ctx, card.company_id, [card])
        rules.give(card, group_rules)
        rules.write()
