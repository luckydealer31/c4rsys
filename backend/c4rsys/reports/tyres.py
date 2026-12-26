"""The dashboard «Tyre fitting»: the figures of a period (customer's decision of 26.12.2026, ТЗ
§ 21.8.2; the application itself — § 25.8).

Counted by the right «view the tyre fitting» in its locations (§ 21.1.1); the money and the
amounts — for whoever sees the prices there. A visit belongs to the period by the moment it was
done.

PROPOSAL (agent): an amount of a work done by several executors is divided between them equally,
so the amounts of the table add up to the whole; it is not a record of pay (as § 21.7.1). The time
of waiting is from the arrival to the first post, the time on a post — from there to «Done».
"""

from collections import defaultdict
from collections.abc import Iterable
from datetime import timedelta
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from django.db.models import QuerySet
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.platform.commands import Actor
from c4rsys.reports.overview import Block
from c4rsys.reports.rental import Span, _hours, _money, _union
from c4rsys.reports.scope import Area, Filters, area

if TYPE_CHECKING:
    from c4rsys.tyres.models import TyreVisit

CENT = Decimal("0.01")
# The works with their discounts (customer's decision of 30.10.2026: net of the discounts).
SOURCES = ("tyre_job", "discount_tyre_job")
Money = dict[str, Decimal]


def _minutes(spans: list[timedelta]) -> int | None:
    if not spans:
        return None
    return round(sum(spans, timedelta(0)).total_seconds() / 60 / len(spans))


def _amounts(money: Money) -> list[tuple[str | None, str | None]]:
    """The amounts of a row by currency: a row without money is still a row."""
    if not money:
        return [(None, None)]
    return [(str(v.quantize(CENT)), c) for c, v in sorted(money.items())]


def _rows(found: Iterable[tuple[dict[str, Any], Money]], prices: bool) -> list[dict[str, Any]]:
    if not prices:
        return [row for row, _ in found]
    return [
        {**row, "amount": amount, "currency": currency}
        for row, money in found
        for amount, currency in _amounts(money)
    ]


def _money_blocks(
    company: Company, filters: Filters, where: Area, visits: "QuerySet[TyreVisit]", average: Money
) -> list[Block]:
    """What was charged in the period; the payments and the debt are of the whole orders, as in
    the rental and the service."""
    from c4rsys.finance.models import ChargeEntry, PaymentAllocation
    from c4rsys.orders import services as orders
    from c4rsys.tyres.models import TyreJob

    charged: Money = defaultdict(Decimal)
    for c in ChargeEntry.objects.filter(
        company=company,
        source_type__in=SOURCES,
        source_id__in=TyreJob.objects.filter(visit__in=visits).values("id"),
        created_at__gte=filters.start_at,
        created_at__lt=filters.end_at,
    ):
        charged[c.currency_id] += c.amount
    order_ids = list(
        visits.exclude(order__is_internal=True).values_list("order_id", flat=True).distinct()
    )
    paid: Money = defaultdict(Decimal)
    for a in PaymentAllocation.objects.filter(
        company=company,
        order_id__in=order_ids,
        state="active",
        created_at__gte=filters.start_at,
        created_at__lt=filters.end_at,
    ):
        paid[a.currency_id] += a.amount
    debt: Money = defaultdict(Decimal)
    for amounts in orders.amounts_of_orders(company.id, order_ids).values():
        for currency, money in amounts.items():
            if money.balance > 0:
                debt[currency] += money.balance
    blocks = [
        Block("tyres.charges", "tyres", "money", None, _money(charged), where, "/orders"),
        Block("tyres.payments", "tyres", "money", None, _money(paid), where, "/orders"),
        Block("tyres.debt", "tyres", "money", None, _money(debt), where, "/orders"),
    ]
    for block in blocks:
        if not block.rows:
            block.value = 0
    # Without a paid visit there is nothing to divide: «no data», not a zero (§ 21.2.6).
    return [*blocks, Block("tyres.average_check", "tyres", "money", None, _money(average), where)]


def build(actor: Actor, company: Company, filters: Filters) -> list[Block]:
    from c4rsys.companies import locations, staff
    from c4rsys.finance.models import ChargeEntry
    from c4rsys.tyres.access import sees_prices
    from c4rsys.tyres.catalog import CONTEXT
    from c4rsys.tyres.models import TyreJob, TyrePost, TyreVisit

    where = area(actor, "tyres.view", company, filters, "tyres")
    if where is None:
        return []
    now = timezone.now()
    start, end = filters.start_at, min(filters.end_at, now)
    visits = TyreVisit.objects.filter(company=company)
    if not where.whole:
        visits = visits.filter(location_id__in=where.location_ids)
    if filters.vehicle_id:
        visits = visits.filter(vehicle_card_id=filters.vehicle_id)
    served = list(
        visits.filter(
            state=TyreVisit.State.DONE,
            finished_at__gte=filters.start_at,
            finished_at__lt=filters.end_at,
        )
    )
    timed = sum(1 for v in served if v.planned_start is not None)
    waited = [v.started_at - v.arrived_at for v in served if v.started_at and v.arrived_at]
    worked = [v.finished_at - v.started_at for v in served if v.started_at and v.finished_at]

    # The works of the served vehicles with what was charged for each of them.
    jobs = list(
        TyreJob.objects.filter(visit__in=served, state=TyreJob.State.DONE)
        .select_related("work")
        .prefetch_related("executors")
    )
    net: dict[UUID, Money] = defaultdict(lambda: defaultdict(Decimal))
    for c in ChargeEntry.objects.filter(
        company=company, source_type__in=SOURCES, source_id__in=[j.id for j in jobs]
    ):
        net[c.source_id][c.currency_id] += c.amount
    checks: dict[UUID, Money] = defaultdict(lambda: defaultdict(Decimal))
    works: dict[UUID, tuple[str, set[UUID], Money]] = {}
    people: dict[UUID, tuple[set[UUID], Money]] = {}
    for job in jobs:
        _, vehicles, money = works.setdefault(
            job.work_id, (job.work.name, set(), defaultdict(Decimal))
        )
        vehicles.add(job.visit_id)
        named = [e.employment_id for e in job.executors.all()]
        for person in named:
            people.setdefault(person, (set(), defaultdict(Decimal)))[0].add(job.visit_id)
        for currency, amount in net.get(job.id, {}).items():
            money[currency] += amount
            checks[job.visit_id][currency] += amount
            for person in named:
                people[person][1][currency] += amount / len(named)
    totals: Money = defaultdict(Decimal)
    counted: dict[str, int] = defaultdict(int)
    for check in checks.values():
        for currency, amount in check.items():
            totals[currency] += amount
            counted[currency] += 1
    average = {c: v / counted[c] for c, v in totals.items()}
    names = staff.employee_names(company.id, set(people)) if people else {}

    enabled = locations.enabled_context_types_of(company.id, set(where.location_ids))
    places = {x for x, kinds in enabled.items() if CONTEXT in kinds}
    places |= set(visits.values_list("location_id", flat=True).distinct())
    prices = bool(places) and all(sees_prices(actor, x) for x in places)

    # The posts: how many vehicles were served and how long it was taken.
    posts = TyrePost.objects.filter(company=company, state="active").select_related("location")
    if not where.whole:
        posts = posts.filter(location_id__in=where.location_ids)
    taken: dict[UUID, list[Span]] = defaultdict(list)
    for post_id, since, until in (
        visits.filter(post__isnull=False, started_at__lt=end)
        .exclude(finished_at__lte=start)
        .filter(state__in=(TyreVisit.State.IN_PROGRESS, TyreVisit.State.DONE))
        .values_list("post_id", "started_at", "finished_at")
    ):
        span = Span(since, until or now).clip(start, end) if since else None
        if span is not None:
            taken[post_id].append(span)
    on_post: dict[UUID | None, int] = defaultdict(int)
    for v in served:
        on_post[v.post_id] += 1
    post_rows = [
        {
            "post": f"{post.location.name} · {post.name}",
            "vehicles": on_post[post.id],
            "occupied_hours": str(_hours(_union(taken[post.id]))),
        }
        for post in posts.order_by("location__name", "created_at")
    ]

    blocks = [
        Block(
            "tyres.served",
            "tyres",
            "count",
            len(served),
            [
                {"part": "by_appointment", "count": timed},
                {"part": "from_queue", "count": len(served) - timed},
            ]
            if served
            else [],
            where,
            "/tyres?tab=visits",
        ),
        Block("tyres.wait_avg", "tyres", "minutes", _minutes(waited), area=where),
        Block("tyres.post_avg", "tyres", "minutes", _minutes(worked), area=where),
    ]
    if prices:
        blocks[1:1] = _money_blocks(company, filters, where, visits, average)
    blocks += [
        Block(
            "tyres.by_work",
            "tyres",
            "table",
            None,
            _rows(
                (
                    ({"work": name, "times": len(vehicles)}, money)
                    for name, vehicles, money in sorted(
                        works.values(), key=lambda w: (-len(w[1]), w[0])
                    )
                ),
                prices,
            ),
            where,
        ),
        Block(
            "tyres.by_executor",
            "tyres",
            "table",
            None,
            _rows(
                (
                    ({"executor": names.get(person, ""), "vehicles": len(vehicles)}, money)
                    for person, (vehicles, money) in sorted(
                        people.items(), key=lambda p: names.get(p[0], "")
                    )
                ),
                prices,
            ),
            where,
        ),
        Block("tyres.posts", "tyres", "table", None, post_rows, where),
    ]
    return blocks
