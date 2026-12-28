"""What the reading of documents cost, by companies, for the staff (ТЗ § 25.9)."""

from decimal import Decimal
from uuid import UUID

import pytest
from django.test import Client

from c4rsys.companies.models import Company
from c4rsys.recognition.models import Reading
from tests.backoffice.helpers import Member
from tests.companies.helpers import create_company

pytestmark = pytest.mark.django_db

URL = "/api/staff/recognition"


def test_the_cost_by_companies(owner: Client, admin: Member, support: Member) -> None:
    cmp = create_company(owner).json()["company"]
    company = Company.objects.get(public_id=cmp["public_id"])
    Reading.objects.create(
        company_id=company.id,
        user_id=UUID(int=1),
        kind="party",
        outcome=Reading.Outcome.READ,
        cost_usd=Decimal("0.0106"),
    )
    assert support.client.get(URL).status_code == 403
    # Not on the address of the companies.
    assert owner.get(URL).status_code == 404

    report = admin.client.get(URL).json()
    assert Decimal(report["cost_usd"]) == Decimal("0.0106")
    assert (report["company_limit"], report["budget_usd"]) == (None, None)
    (row,) = report["companies"]
    assert (row["public_id"], row["name"]) == (cmp["public_id"], company.display_name)
    assert (row["read"], row["kept"], row["failed"]) == (1, 0, 0)

    assert admin.client.get(URL, {"month": "2026-01"}).json()["companies"] == []
    assert admin.client.get(URL, {"month": "2026-13"}).status_code == 400
