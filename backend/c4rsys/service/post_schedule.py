"""The schedule of the posts of a service (customer's decision of 25.12.2026; ТЗ § 16.2.3–16.2.6,
§ 16.3): which vehicle stands or is to stand on which post and when, and what is in the general
zone.

* A vehicle not accepted yet takes its planned interval; an accepted one — the time from the
  acceptance until the post is freed or the operation is finished, and while it lasts — until its
  planned end or now, whichever is later: the actual occupancy (§ 16.2.4). It is counted from the
  acceptance, as the report of the service counts it: when a vehicle was moved from one post to
  another is kept only in the journal.
* A vehicle that stays on a post longer than planned meets the next record of that post. The next
  record is not cancelled (§ 16.2.4): it is marked with the operation that holds the post.
* A cancelled operation takes nothing; an operation at an external counterparty has no post.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from django.db.models import Q
from django.utils import timezone

from c4rsys.service.models import OPEN_STATES, ServiceOperation
from c4rsys.service.operations import HOLDING, REOPENED

Op = ServiceOperation.State


@dataclass(frozen=True)
class Record:
    operation: ServiceOperation
    start: datetime
    end: datetime
    # The operation whose vehicle holds the post when this one is to begin (§ 16.2.4).
    held_by: ServiceOperation | None = None
    # Its planned end has passed or was never set, and the vehicle is still in the service:
    # `end` is only the present moment.
    until_now: bool = False


def _interval(op: ServiceOperation, now: datetime) -> tuple[datetime, datetime] | None:
    if op.accepted_at is None:
        # Not in the service yet: the planned interval holds the post (§ 16.2.5).
        if op.state in OPEN_STATES and op.planned_start and op.planned_end:
            return op.planned_start, op.planned_end
        return None
    until = op.post_released_at or op.finished_at or max(op.planned_end or now, now)
    return op.accepted_at, until


def _holders(company_id: UUID) -> dict[UUID, ServiceOperation]:
    """The operation whose vehicle stands on each post now."""
    query = ServiceOperation.objects.filter(
        company_id=company_id,
        post__isnull=False,
        state__in=HOLDING,
        accepted_at__isnull=False,
        post_released_at__isnull=True,
    ).exclude(REOPENED)
    return {op.post_id: op for op in query if op.post_id is not None}


def records(company_id: UUID, start: datetime, end: datetime) -> list[Record]:
    """What takes the posts and the general zones over [start, end), by its beginning."""
    now = timezone.now()
    query = (
        ServiceOperation.objects.select_related("order")
        .filter(company_id=company_id, location__isnull=False)
        .exclude(state=Op.CANCELLED)
        .filter(
            Q(
                accepted_at__isnull=True,
                state__in=OPEN_STATES,
                planned_start__lt=end,
                planned_end__gt=start,
            )
            | Q(accepted_at__lt=end, finished_at__isnull=True)
            | Q(accepted_at__lt=end, finished_at__gt=start)
        )
    )
    holders = _holders(company_id)
    found = []
    for op in query:
        interval = _interval(op, now)
        if interval is None or interval[0] >= end or interval[1] <= start:
            continue
        held_by = holders.get(op.post_id) if op.post_id and op.state == Op.PLANNED else None
        if held_by is not None and not (
            held_by.accepted_at is not None
            and interval[0] < now
            and interval[1] > held_by.accepted_at
        ):
            held_by = None
        until_now = interval[1] == now and not (op.post_released_at or op.finished_at)
        found.append(Record(op, *interval, held_by, op.accepted_at is not None and until_now))
    return sorted(found, key=lambda r: (r.start, r.operation.number))


def without_time(company_id: UUID) -> Iterable[ServiceOperation]:
    """The operations not accepted yet whose time is not set (§ 16.2.7): there is no place for
    them on the schedule until it is."""
    return (
        ServiceOperation.objects.select_related("order")
        .filter(
            company_id=company_id,
            location__isnull=False,
            state=Op.PLANNED,
            planned_start__isnull=True,
        )
        .order_by("number")
    )
