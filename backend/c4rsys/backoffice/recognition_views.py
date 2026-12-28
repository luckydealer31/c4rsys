"""Internal API: what the reading of documents by the outer service cost, by companies and months
(ТЗ § 25.9; the stage was approved by the customer on 28.12.2026).

PROPOSAL (агент, не подтверждено): it is seen by whoever manages the system staff."""

import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from django.conf import settings
from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET

from c4rsys.backoffice.core import require_staff
from c4rsys.companies.models import Company
from c4rsys.platform import errors
from c4rsys.recognition import services, usage


@require_GET
def usage_report(request: HttpRequest) -> JsonResponse:
    require_staff(request, "staff.manage")
    start = services.month_start()
    asked = request.GET.get("month", "")
    if asked:
        if not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])", asked):
            raise errors.validation_error("month")
        start = datetime.strptime(asked, "%Y-%m").replace(tzinfo=UTC)
    end = services.month_start(start + timedelta(days=32))
    rows = usage.by_company(start, end)
    companies = Company.objects.in_bulk([row["company_id"] for row in rows])
    budget = settings.C4R_RECOGNITION_BUDGET_USD
    return JsonResponse(
        {
            "month": start.strftime("%Y-%m"),
            "configured": services.configured(),
            # `null` — no limit is set.
            "company_limit": settings.C4R_RECOGNITION_COMPANY_LIMIT or None,
            "budget_usd": str(budget) if budget else None,
            "cost_usd": str(sum((row["cost"] for row in rows), Decimal(0))),
            "companies": [
                {
                    "public_id": company.public_id if company else "",
                    "name": company.display_name if company else "",
                    "read": row["read"],
                    "kept": row["kept"],
                    "failed": row["failed"],
                    "unpriced": row["unpriced"],
                    "cost_usd": str(row["cost"]),
                }
                for row in rows
                for company in [companies.get(row["company_id"])]
            ],
        }
    )
