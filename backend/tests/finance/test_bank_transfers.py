"""Slips of bank transfers (ТЗ § 25.9.4, stage 4): a picture changes no money; the money is
recorded once, by an employee with the right to do it."""

from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import pytest
from django.test import Client

from c4rsys.finance import bank_transfers
from c4rsys.finance.models import BankTransfer, MoneyMovement
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key
from tests.files.helpers import PNG, upload
from tests.parties.test_profile_links import grant
from tests.recognition.helpers import service
from tests.rentals.scenario import Scenario, build

pytestmark = pytest.mark.django_db


def _slip(**values: Any) -> dict[str, Any]:
    return {
        "operation": "Transfer",
        "bank": "Example Bank",
        "sender": "IVAN P.",
        "receiver": "C4R CO., LTD.",
        "amount": "2,000.00".replace(",", ""),
        "currency": "thb",
        "fee": "0",
        "paid_on": "2026-11-20",
        "paid_at": "14:05",
        "operation_id": "2026 1120-ABC123",
        "requisites": "xxx-x-x1234-x",
        "purpose": "rental",
        "shown_status": "Successful",
        **values,
    }


@pytest.fixture
def s(owner: Client) -> Scenario:
    return build(owner)


@pytest.fixture
def desk(owner: Client, s: Scenario) -> str:
    body = {"name": "Bank", "type": "bank", "currency": "THB"}
    made = post(owner, f"/api/c/{s.cmp}/cash-accounts", body, key())
    assert made.status_code == 201, made.content
    desk_id: str = made.json()["cash_account"]["id"]
    return desk_id


@pytest.fixture
def box(settings: Any) -> Iterator[dict[str, Any]]:
    box: dict[str, Any] = {"answer": _slip(), "asked": 0}

    def answer(content: bytes, kind: str) -> Any:
        box["asked"] += 1
        return box["answer"]

    with service(settings, answer):
        yield box


def _add(client: Client, s: Scenario, n: int = 1) -> Any:
    k = next(iter(key().values()))
    file = upload(client, "bank_transfer", PNG + bytes([n]), k)
    assert file.status_code == 201, file.content
    body = {"file_id": file.json()["file"]["id"]}
    return post(client, f"/api/c/{s.cmp}/bank-transfers", body, key())


def _list(client: Client, s: Scenario) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = client.get(f"/api/c/{s.cmp}/bank-transfers").json()["transfers"]
    return found


def _receive(client: Client, s: Scenario, desk: str, slip: str, **extra: Any) -> Any:
    body = {
        "cash_account_id": desk,
        "client_id": s.client,
        "amount": "2000",
        "currency": "THB",
        "allocations": [],
        "bank_transfer_id": slip,
        **extra,
    }
    return post(client, f"/api/c/{s.cmp}/payments/cash", body, key())


def test_a_slip_changes_no_money_until_it_is_compared(
    owner: Client, s: Scenario, desk: str, box: dict[str, Any]
) -> None:
    made = _add(owner, s)
    assert made.status_code == 201, made.content
    assert MoneyMovement.objects.count() == 0
    slip = _list(owner, s)[0]
    assert (slip["amount"], slip["currency"], slip["fee"]) == ("2000", "THB", None)
    assert (slip["paid_on"], slip["paid_at"]) == ("2026-11-20", "14:05")
    assert slip["shown_status"] == "Successful" and slip["repeats"] == []

    received = _receive(owner, s, desk, slip["id"])
    assert received.status_code == 201, received.content
    transfer = BankTransfer.objects.get()
    assert transfer.state == "confirmed" and transfer.movement is not None
    assert (transfer.movement.amount, transfer.movement.direction) == (Decimal(2000), "in")
    assert _list(owner, s) == []
    # The same slip is not recorded a second time.
    again = _receive(owner, s, desk, slip["id"])
    assert again.json()["error"]["code"] == "BANK_TRANSFER_CLOSED"
    assert MoneyMovement.objects.count() == 1


def test_a_refused_record_leaves_the_slip_waiting(
    owner: Client, s: Scenario, desk: str, box: dict[str, Any]
) -> None:
    slip = _add(owner, s).json()["id"]
    assert _receive(owner, s, desk, slip, currency="USD").status_code == 422
    assert BankTransfer.objects.get().state == "waiting"
    articles = owner.get(f"/api/c/{s.cmp}/finance-articles").json()["articles"]
    article = next(a["id"] for a in articles if a["kind"] == "expense")
    body = {
        "cash_account_id": desk,
        "direction": "out",
        "amount": "1990",
        "currency": "THB",
        "article_id": article,
        "note": "",
        "bank_transfer_id": slip,
    }
    paid = post(owner, f"/api/c/{s.cmp}/money-records", body, key())
    assert paid.status_code == 201, paid.content
    movement = BankTransfer.objects.get().movement
    assert movement is not None and (movement.direction, movement.amount) == ("out", Decimal(1990))


def test_a_slip_sent_twice_is_told(
    owner: Client, s: Scenario, desk: str, box: dict[str, Any]
) -> None:
    first = _add(owner, s, 1).json()["id"]
    # The same picture: it is not even read again.
    same = _add(owner, s, 1).json()
    assert "error" not in same, same
    assert same["id"] is None and same["repeated"] == {"state": "waiting", "record_number": None}
    assert box["asked"] == 1 and BankTransfer.objects.count() == 1

    # Another picture of the same operation, its number written in another way.
    box["answer"] = _slip(operation_id="20261120abc123")
    second = _add(owner, s, 2).json()["id"]
    assert [r["state"] for t in _list(owner, s) for r in t["repeats"]] == ["waiting", "waiting"]
    number = _receive(owner, s, desk, first).json()["payment"]["number"]
    assert _list(owner, s)[0]["repeats"][0]["record_number"] == number
    refused = _receive(owner, s, desk, second)
    assert refused.json()["error"]["code"] == "BANK_TRANSFER_REPEATED"
    assert refused.json()["error"]["params"] == {"number": number}
    assert MoneyMovement.objects.count() == 1
    # The employee says that it is another transfer.
    assert _receive(owner, s, desk, second, not_a_repeat=True).status_code == 201
    assert _add(owner, s, 1).json()["repeated"]["record_number"] == number

    # Another amount under the same number is another transfer.
    box["answer"] = _slip(amount="15")
    _add(owner, s, 3)
    assert _list(owner, s)[0]["repeats"] == []


def test_an_unread_picture_is_kept(
    owner: Client, s: Scenario, settings: Any, box: dict[str, Any]
) -> None:
    box["answer"] = "nonsense"
    made = _add(owner, s)
    assert made.status_code == 201
    assert made.json()["refusal"]["code"] == "RECOGNITION_FAILED"
    slip = _list(owner, s)[0]
    assert slip["amount"] is None and owner.get(f"/api/files/{slip['file_id']}").status_code == 200
    removed = owner.delete(f"/api/c/{s.cmp}/bank-transfers/{slip['id']}", headers=key())
    assert removed.status_code == 200, removed.content
    assert _list(owner, s) == []


def test_who_sees_and_who_records(
    owner: Client, s: Scenario, desk: str, box: dict[str, Any]
) -> None:
    author, _ = hire(owner, s.cmp, "author@example.com", grant("vehicle.view"))
    other, _ = hire(owner, s.cmp, "other@example.com", grant("vehicle.view"))
    slip = _add(author, s).json()["id"]
    file_id = _list(author, s)[0]["file_id"]
    # Its author and who may record money see it; another employee does not.
    assert [t["own"] for t in _list(owner, s)] == [False]
    assert _list(other, s) == []
    assert other.get(f"/api/files/{file_id}").status_code == 404
    assert owner.get(f"/api/files/{file_id}").status_code == 200
    # The author does not see the account: the slip gives no right to it.
    assert _receive(author, s, desk, slip).status_code == 404
    gone = other.delete(f"/api/c/{s.cmp}/bank-transfers/{slip}", headers=key())
    assert gone.status_code == 404
    assert MoneyMovement.objects.count() == 0


def test_a_slip_of_another_company(
    owner: Client, s: Scenario, desk: str, box: dict[str, Any]
) -> None:
    slip = _add(owner, s).json()["id"]
    BankTransfer.objects.update(company_id=_other_company())
    assert _receive(owner, s, desk, slip).status_code == 404
    assert MoneyMovement.objects.count() == 0


def _other_company() -> Any:
    stranger = Client()
    from tests.companies.helpers import named_user

    named_user(stranger, "stranger@example.com")
    other = build(stranger)
    from c4rsys.companies.models import Company

    return Company.objects.get(public_id=other.cmp).id


def test_the_answer_is_checked() -> None:
    read = bank_transfers.parse(
        _slip(amount="-5", currency="baht", paid_on="20/11/2569", paid_at="25:61", fee="15.5")
    )
    assert (read.amount, read.currency, read.paid_on, read.paid_at) == (None, "", None, "")
    assert read.fee == Decimal("15.5")
    assert bank_transfers._key("12-34") == ""
