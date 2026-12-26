"""Whom to call next (customer's decision of 26.12.2026; ТЗ § 25.8.5): a vehicle with an
appointment when its time has come goes first, the others by the time they arrived.

PROPOSAL (agent): the time has come at the minute it is set for; of two appointments the earlier
goes first; a vehicle that came before its time stands with the others by its arrival. How many
minutes before the time count as come, and what is done with a late one, is open (§ 25.8.10). The
queue is a hint: the employee calls whom they choose.
"""

from collections.abc import Iterable
from datetime import datetime

from c4rsys.tyres.models import TyreVisit


def by_appointment(visit: TyreVisit, now: datetime) -> bool:
    return visit.planned_start is not None and visit.planned_start <= now


def ordered(visits: Iterable[TyreVisit], now: datetime) -> list[TyreVisit]:
    def place(visit: TyreVisit) -> tuple[int, datetime, int]:
        if by_appointment(visit, now) and visit.planned_start is not None:
            return 0, visit.planned_start, visit.number
        return 1, visit.arrived_at or visit.created_at, visit.number

    return sorted(visits, key=place)
