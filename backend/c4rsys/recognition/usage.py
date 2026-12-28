"""What the reading of documents cost by companies, for the staff of the platform."""

from datetime import datetime
from decimal import Decimal
from typing import Any

from django.db.models import Count, Q, Sum

from c4rsys.recognition.models import Reading

Outcome = Reading.Outcome


def by_company(start: datetime, end: datetime) -> list[dict[str, Any]]:
    """The companies that read documents from `start` until `end`, the costliest first.
    `unpriced` — the paid readings whose price is not known: the cost does not hold them."""
    rows = (
        Reading.objects.filter(created_at__gte=start, created_at__lt=end)
        .values("company_id")
        .annotate(
            read=Count("id", filter=Q(outcome=Outcome.READ)),
            kept=Count("id", filter=Q(outcome=Outcome.KEPT)),
            failed=Count("id", filter=~Q(outcome__in=[Outcome.READ, Outcome.KEPT])),
            unpriced=Count("id", filter=Q(cost_usd__isnull=True) & ~Q(outcome=Outcome.STARTED)),
            cost=Sum("cost_usd"),
        )
    )
    found = [{**row, "cost": row["cost"] or Decimal(0)} for row in rows]
    return sorted(found, key=lambda row: (-row["cost"], -row["read"], str(row["company_id"])))
