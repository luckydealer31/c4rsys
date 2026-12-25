"""The groups of the catalog of works and the sets of works (customer's decision of 25.12.2026).

* A group is a name of the company for a part of its catalog; a work is in one group or in none.
* A set is works usually done together, each with its usual parts. It has no price of its own: the
  works and the parts are priced apart (§ 16.5.1).
* A set is a shortcut for adding. What was added keeps its terms, whatever happens to the set
  later (§ 16.1.3); the work only remembers which set it came by.

PROPOSAL (agent): all of it but the sets, their parts and the groups themselves. OPEN: a price of
a set as a whole.
"""

from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import QuerySet
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import catalog
from c4rsys.service.models import (
    ServiceWork,
    ServiceWorkGroup,
    ServiceWorkSet,
    ServiceWorkSetLine,
    ServiceWorkSetPart,
)
from c4rsys.warehouse import work_issues

# --- Groups --------------------------------------------------------------------------------------


def groups_of(company_id: UUID) -> list[ServiceWorkGroup]:
    return list(ServiceWorkGroup.objects.filter(company_id=company_id).order_by("name", "id"))


def _put(ctx: CommandContext, work: ServiceWork, group_id: UUID | None) -> None:
    before = work.group_id
    work.group_id = group_id
    work.version += 1
    work.save(update_fields=["group", "version", "updated_at"])
    ctx.audit(
        "service_work.changed",
        object_type="service_work",
        object_id=work.id,
        before={"group_id": str(before) if before else None},
        after={"group_id": str(group_id) if group_id else None},
    )


def _fill(ctx: CommandContext, group: ServiceWorkGroup, work_ids: tuple[UUID, ...]) -> bool:
    """The group gets exactly these works; a work leaves its earlier group."""
    wanted = set(work_ids)
    works = ServiceWork.objects.select_for_update().filter(company_id=group.company_id)
    chosen = list(works.filter(pk__in=wanted).order_by("id"))
    if len(chosen) != len(wanted):
        raise errors.validation_error("work_ids", code="SERVICE_WORK_UNKNOWN")
    changed = False
    for work in works.filter(group=group).exclude(pk__in=wanted).order_by("id"):
        _put(ctx, work, None)
        changed = True
    for work in chosen:
        if work.group_id != group.id:
            _put(ctx, work, group.id)
            changed = True
    return changed


def create_group(
    ctx: CommandContext, company: Company, name: str, work_ids: tuple[UUID, ...]
) -> ServiceWorkGroup:
    try:
        with transaction.atomic():
            group = ServiceWorkGroup.objects.create(company=company, name=name)
    except IntegrityError as exc:
        raise errors.validation_error("name", code="SERVICE_WORK_GROUP_NAME_TAKEN") from exc
    ctx.audit(
        "service_work_group.created",
        object_type="service_work_group",
        object_id=group.id,
        after={"name": name},
    )
    _fill(ctx, group, work_ids)
    return group


def locked_group(company_id: UUID, group_id: UUID, expected_version: int) -> ServiceWorkGroup:
    group = (
        ServiceWorkGroup.objects.select_for_update()
        .filter(company_id=company_id, pk=group_id)
        .first()
    )
    if group is None:
        raise errors.not_found()
    if group.version != expected_version:
        raise errors.version_conflict()
    return group


def change_group(
    ctx: CommandContext, group: ServiceWorkGroup, name: str, work_ids: tuple[UUID, ...]
) -> ServiceWorkGroup:
    before = group.name
    group.name = name
    group.version += 1
    try:
        with transaction.atomic():
            group.save()
    except IntegrityError as exc:
        raise errors.validation_error("name", code="SERVICE_WORK_GROUP_NAME_TAKEN") from exc
    moved = _fill(ctx, group, work_ids)
    if name == before and not moved:
        raise errors.business_rule("NOTHING_CHANGED")
    if name != before:
        ctx.audit(
            "service_work_group.changed",
            object_type="service_work_group",
            object_id=group.id,
            before={"name": before},
            after={"name": name},
        )
    return group


def delete_group(ctx: CommandContext, group: ServiceWorkGroup) -> None:
    """The works stay in the catalog without a group."""
    _fill(ctx, group, ())
    ctx.audit(
        "service_work_group.deleted",
        object_type="service_work_group",
        object_id=group.id,
        before={"name": group.name},
    )
    group.delete()


# --- Sets ----------------------------------------------------------------------------------------


@dataclass(frozen=True)
class PartData:
    item_id: UUID
    quantity: Decimal


@dataclass(frozen=True)
class LineData:
    work_id: UUID
    parts: tuple[PartData, ...]


@dataclass(frozen=True)
class SetData:
    name: str
    lines: tuple[LineData, ...]


def sets_of(company_id: UUID) -> QuerySet[ServiceWorkSet]:
    return (
        ServiceWorkSet.objects.filter(company_id=company_id)
        .prefetch_related("lines__work", "lines__parts")
        .order_by("name", "id")
    )


def lines_of(work_set: ServiceWorkSet) -> list[ServiceWorkSetLine]:
    return sorted(work_set.lines.all(), key=lambda line: line.position)


def parts_of(line: ServiceWorkSetLine) -> list[ServiceWorkSetPart]:
    return sorted(line.parts.all(), key=lambda part: part.position)


def snapshot(work_set: ServiceWorkSet) -> dict[str, Any]:
    return {
        "name": work_set.name,
        "state": work_set.state,
        "lines": [
            {
                "work": str(line.work_id),
                "parts": [
                    {"item": str(p.item_id), "quantity": catalog.amount_text(p.quantity)}
                    for p in parts_of(line)
                ],
            }
            for line in lines_of(work_set)
        ],
    }


def item_ids(data: SetData) -> set[UUID]:
    return {part.item_id for line in data.lines for part in line.parts}


def _validate(company_id: UUID, data: SetData, known: ServiceWorkSet | None) -> None:
    """What the set has already stays in it even when it is archived; new is only what is active."""
    work_ids = [line.work_id for line in data.lines]
    if not work_ids:
        raise errors.validation_error("lines", code="SERVICE_WORK_SET_EMPTY")
    if len(set(work_ids)) != len(work_ids):
        raise errors.validation_error("lines", code="SERVICE_WORK_SET_REPEATED")
    lines = lines_of(known) if known is not None else []
    old_works = {line.work_id for line in lines}
    old_items = {part.item_id for line in lines for part in line.parts.all()}
    works = ServiceWork.objects.filter(company_id=company_id).in_bulk(work_ids)
    for work_id in work_ids:
        work = works.get(work_id)
        if work is None:
            raise errors.validation_error("lines", code="SERVICE_WORK_UNKNOWN")
        if work.state != ServiceWork.State.ACTIVE and work_id not in old_works:
            raise errors.business_rule("SERVICE_WORK_ARCHIVED", field="lines")
    items = work_issues.items(company_id, item_ids(data))
    for line in data.lines:
        if len({part.item_id for part in line.parts}) != len(line.parts):
            raise errors.validation_error("lines", code="SERVICE_WORK_SET_REPEATED")
        for part in line.parts:
            item = items.get(part.item_id)
            if item is None or not (item.active or item.id in old_items):
                raise errors.validation_error("lines", code="ITEM_UNKNOWN")
            if item.individual and part.quantity != part.quantity.to_integral_value():
                raise errors.validation_error("lines", code="QUANTITY_WHOLE_UNITS")


def _write_lines(work_set: ServiceWorkSet, data: SetData) -> None:
    work_set.lines.all().delete()
    for position, line in enumerate(data.lines):
        row = ServiceWorkSetLine.objects.create(
            company_id=work_set.company_id,
            work_set=work_set,
            work_id=line.work_id,
            position=position,
        )
        ServiceWorkSetPart.objects.bulk_create(
            ServiceWorkSetPart(
                company_id=work_set.company_id,
                line=row,
                item_id=part.item_id,
                quantity=part.quantity,
                position=n,
            )
            for n, part in enumerate(line.parts)
        )


def get_set(company_id: UUID, set_id: UUID) -> ServiceWorkSet:
    found = sets_of(company_id).filter(pk=set_id).first()
    if found is None:
        raise errors.not_found()
    return found


def create_set(ctx: CommandContext, company: Company, data: SetData) -> ServiceWorkSet:
    _validate(company.id, data, None)
    work_set = ServiceWorkSet.objects.create(
        company=company,
        name=data.name,
        created_by_user_id=ctx.actor.user_id,
        created_at=timezone.now(),
    )
    _write_lines(work_set, data)
    work_set = get_set(company.id, work_set.id)
    ctx.audit(
        "service_work_set.created",
        object_type="service_work_set",
        object_id=work_set.id,
        after=snapshot(work_set),
    )
    return work_set


def locked_set(company_id: UUID, set_id: UUID, expected_version: int) -> ServiceWorkSet:
    found = (
        ServiceWorkSet.objects.select_for_update().filter(company_id=company_id, pk=set_id).first()
    )
    if found is None:
        raise errors.not_found()
    if found.version != expected_version:
        raise errors.version_conflict()
    return found


def change_set(ctx: CommandContext, work_set: ServiceWorkSet, data: SetData) -> ServiceWorkSet:
    known = get_set(work_set.company_id, work_set.id)
    _validate(work_set.company_id, data, known)
    before = snapshot(known)
    work_set.name = data.name
    work_set.version += 1
    work_set.save()
    _write_lines(work_set, data)
    changed = get_set(work_set.company_id, work_set.id)
    after = snapshot(changed)
    if before == after:
        raise errors.business_rule("NOTHING_CHANGED")
    ctx.audit(
        "service_work_set.changed",
        object_type="service_work_set",
        object_id=work_set.id,
        before={k: v for k, v in before.items() if v != after[k]},
        after={k: v for k, v in after.items() if v != before[k]},
    )
    return changed


def set_archived(ctx: CommandContext, work_set: ServiceWorkSet, *, archived: bool) -> None:
    """An archived set is not offered; what was added by it stays."""
    target = ServiceWorkSet.State.ARCHIVED if archived else ServiceWorkSet.State.ACTIVE
    if work_set.state == target:
        raise errors.business_rule("SERVICE_WORK_SET_STATE_UNCHANGED", state=work_set.state)
    before = work_set.state
    work_set.state = target
    work_set.version += 1
    work_set.save(update_fields=["state", "version", "updated_at"])
    ctx.audit(
        "service_work_set.archived" if archived else "service_work_set.restored",
        object_type="service_work_set",
        object_id=work_set.id,
        before={"state": before},
        after={"state": target},
    )


# --- The set a work came by ----------------------------------------------------------------------


def usable(company_id: UUID, set_ids: tuple[UUID, ...], field: str) -> list[ServiceWorkSet]:
    found = {s.id: s for s in sets_of(company_id).filter(pk__in=set_ids)}
    result = []
    for set_id in dict.fromkeys(set_ids):
        work_set = found.get(set_id)
        if work_set is None:
            raise errors.validation_error(field, code="SERVICE_WORK_SET_UNKNOWN")
        if work_set.state != ServiceWorkSet.State.ACTIVE:
            raise errors.business_rule("SERVICE_WORK_SET_ARCHIVED", field=field)
        result.append(work_set)
    return result


def origin(work_set: ServiceWorkSet, without: tuple[UUID, ...] = ()) -> dict[str, Any]:
    """What a work remembers of its set; `without` — the parts said not to be needed."""
    return {
        "id": str(work_set.id),
        "name": work_set.name,
        "without": [str(item_id) for item_id in without],
    }


def origins(company_id: UUID, set_ids: tuple[UUID, ...]) -> dict[UUID, dict[str, Any]]:
    """The set of each work, for the works chosen together with these sets. A work of two sets is
    of the first one that has it."""
    result: dict[UUID, dict[str, Any]] = {}
    for work_set in usable(company_id, set_ids, "set_ids"):
        for line in lines_of(work_set):
            result.setdefault(line.work_id, origin(work_set))
    return result
