"""The screen of a mechanic (customer's decision of 26.12.2026; ТЗ § 23.2.4): the works appointed
to the employee, the free ones they may take and what they have finished today.

The works stand by the vehicle they are done on: one vehicle — one operation, however many works
it has. Prices and the client are not here at all, whoever looks."""

from collections.abc import Iterable
from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from django.utils import timezone
from django.utils.timezone import localtime

from c4rsys.companies import locations
from c4rsys.service import operations
from c4rsys.service.models import ServiceJob, ServiceOperation

Job = ServiceJob.State
Op = ServiceOperation.State

# A technical ceiling only, as the queue of free works has.
FREE_MAX = 300


def mine(company_id: UUID, employment_id: UUID) -> list[ServiceJob]:
    """Appointed to the employee and not finished: under way first."""
    found = (
        ServiceJob.objects.select_related("operation")
        .filter(
            company_id=company_id,
            executor_id=employment_id,
            state__in=(Job.PLANNED, Job.IN_PROGRESS),
        )
        .exclude(operation__state__in=operations.FINAL_OPERATION)
    )
    return _ordered(found)


def free(company_id: UUID) -> list[ServiceJob]:
    found = operations.unassigned_jobs(company_id, None).select_related("operation")
    return _ordered(found.order_by("created_at", "id")[:FREE_MAX])


def finished_today(company_id: UUID, employment_id: UUID) -> list[ServiceJob]:
    """Finished since the midnight of the location of the work, the last one first."""
    now = timezone.now()
    # A day of any time zone is within the last two.
    found = (
        ServiceJob.objects.select_related("operation")
        .filter(
            company_id=company_id,
            executor_id=employment_id,
            state__in=(Job.DONE, Job.TERMINATED),
            actual_end__gt=now - timedelta(days=2),
        )
        .order_by("-actual_end", "-id")
    )
    midnights: dict[UUID | None, datetime] = {}
    result = []
    for job in found:
        place = job.operation.location_id
        if place not in midnights:
            midnights[place] = _midnight(company_id, place, now)
        if job.actual_end is not None and job.actual_end >= midnights[place]:
            result.append(job)
    return result


def _midnight(company_id: UUID, location_id: UUID | None, now: datetime) -> datetime:
    info = locations.location_info(company_id, location_id) if location_id is not None else None
    zone = ZoneInfo(info.timezone) if info is not None and info.timezone else None
    return localtime(now, zone).replace(hour=0, minute=0, second=0, microsecond=0)


def _ordered(jobs: Iterable[ServiceJob]) -> list[ServiceJob]:
    """What is under way, then what may be begun — the vehicle is here, then the rest by the time
    it is planned for; without a time — at the end."""
    here = (Op.ACCEPTED, Op.IN_PROGRESS)

    def place(job: ServiceJob) -> tuple[int, float, float, int, datetime, str]:
        op = job.operation
        group = 0 if job.state == Job.IN_PROGRESS else 1 if op.state in here else 2
        end = op.planned_end.timestamp() if op.planned_end else float("inf")
        start = op.planned_start.timestamp() if op.planned_start else float("inf")
        # In the service — by the time the vehicle is promised for, as on the board.
        first, second = (end, start) if group < 2 else (start, end)
        return group, first, second, op.number, job.created_at, str(job.id)

    return sorted(jobs, key=place)
