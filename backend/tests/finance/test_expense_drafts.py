"""Drafts of expenses made on the site."""

from typing import Any

import pytest
from django.test import Client

from c4rsys.finance.models import ExpenseDraft
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, key
from tests.files.helpers import upload
from tests.recognition.helpers import service as reading_service

pytestmark = pytest.mark.django_db


def test_one_photo_makes_one_draft(owner: Client, settings: Any) -> None:
    cmp = create_company(owner).json()["company"]["public_id"]
    answer = {
        "spent_on": "2026-11-20",
        "amount": "500",
        "currency": "THB",
        "seller": "PTT",
        "purpose": "Fuel",
    }
    file = upload(owner, "expense_receipt", b"%PDF-1.4\n%%EOF\n").json()["file"]["id"]
    url = f"/api/c/{cmp}/expense-drafts"
    with reading_service(settings, lambda content, kind: answer):
        first = post(owner, url, {"file_id": file}, key())
        second = post(owner, url, {"file_id": file}, key())
    assert first.status_code == 201, first.content
    assert (second.status_code, second.json()["id"]) == (200, first.json()["id"])
    assert ExpenseDraft.objects.count() == 1
