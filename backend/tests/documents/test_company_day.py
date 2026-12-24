"""The day of a document is the day of the company, not of the server (ТЗ § 2.7.5; the customer's
word of 24.12.2026): in Thailand it is already tomorrow from 00:00 to 07:00."""

from collections.abc import Iterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from unittest import mock

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.documents import services
from tests.accounts.helpers import post
from tests.companies.helpers import key
from tests.documents.test_registry import _create, _file, _ok
from tests.documents.test_signing import _act, _send, _signer
from tests.rentals.scenario import Scenario

pytestmark = pytest.mark.django_db


@pytest.fixture
def night() -> Iterator[date]:
    """23:30 UTC, 06:30 of the next day in Bangkok; gives the day of the company."""
    now = datetime.combine(timezone.now().date(), time(23, 30), tzinfo=UTC)
    with mock.patch("django.utils.timezone.now", return_value=now):
        yield now.date() + timedelta(days=1)


def _from_template(client: Client, s: Scenario) -> dict[str, Any]:
    kinds = client.get(f"/api/c/{s.cmp}/document-kinds").json()["kinds"]
    template = {
        "title": "Letter",
        "kind_id": kinds[0]["id"],
        "source": "client",
        "content": "Date: {{document.date}}",
        "signers": {"client": True},
    }
    url = f"/api/c/{s.cmp}/document-templates"
    own = post(client, url, template, key()).json()["template"]
    body = {"template_id": own["id"], "source_id": s.client}
    return _ok(post(client, f"/api/c/{s.cmp}/documents/from-template", body, key()), 201)


def test_new_document_has_the_day_of_the_company(owner: Client, s: Scenario, night: date) -> None:
    d = _from_template(owner, s)
    assert d["document_date"] == night.isoformat()
    assert f"Date: {night:%d.%m.%Y}" in str(d)


def test_paper_signature_of_today_is_taken_at_night(
    owner: Client, s: Scenario, night: date
) -> None:
    d = _from_template(owner, s)
    _send(owner, s, d, ("client", s.client))
    signer = _signer(owner, s, d, "client")
    late = {"file_id": _file(owner), "signed_on": (night + timedelta(days=1)).isoformat()}
    refused = _act(owner, s, d, signer["id"], "paper", **late)
    assert refused.json()["error"]["code"] == "DATE_IN_FUTURE"
    entered = _act(owner, s, d, signer["id"], "paper", **{**late, "signed_on": night.isoformat()})
    assert entered.status_code == 200, entered.content


def test_term_ends_by_the_day_of_the_company(owner: Client, s: Scenario, night: date) -> None:
    last = (night - timedelta(days=1)).isoformat()
    d = _ok(_create(owner, s, valid_until=last, warn_days=1), 201)
    assert d["warning"] == "expired"


def test_west_of_greenwich_it_is_still_yesterday(s: Scenario) -> None:
    company = Company.objects.get(public_id=s.cmp)
    now = datetime(2026, 12, 24, 2, tzinfo=UTC)
    with mock.patch("django.utils.timezone.now", return_value=now):
        assert services.today(company.id) == date(2026, 12, 24)
        Company.objects.filter(pk=company.id).update(timezone="America/New_York")
        assert services.today(company.id) == date(2026, 12, 23)
        Company.objects.filter(pk=company.id).update(timezone="")
        assert services.today(company.id) == date(2026, 12, 24)
