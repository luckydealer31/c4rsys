"""A new card filled from a photo of a document (customer's decisions of 28.11.2026)."""

from collections.abc import Iterator
from typing import Any
from uuid import UUID

import pytest
from django.test import Client

from c4rsys.files import services as files
from c4rsys.files.models import StoredFile
from c4rsys.parties import recognition
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.recognition.models import KeptAnswer
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key
from tests.files.helpers import PNG, upload
from tests.recognition.helpers import service as reading_service

pytestmark = pytest.mark.django_db

PHONE = [{"kind": "phone", "value": "+66 81 234 5678"}]
EMPTY = dict.fromkeys(recognition.PARTY["required"], "")
PASSPORT = {
    **EMPTY,
    "party_kind": "person",
    "id_type": "passport",
    "last_name": "SHCHUKIN",
    "first_name": "TIMOFEI",
    "birth_date": "1990-02-03",
    "number": "75 1234567",
    "country": "ru",
    "issued_on": "2020-05-06",
    "expires_on": "2030-05-06",
    "issued_by": "MVD 77001",
}


def said(*parties: dict[str, str], document: str = "other") -> dict[str, Any]:
    """The answer of the service: whom the document names."""
    return {"document_kind": document, "parties": list(parties)}


@pytest.fixture
def cmp(owner: Client) -> str:
    public_id: str = create_company(owner).json()["company"]["public_id"]
    return public_id


@pytest.fixture
def reader(settings: Any) -> Iterator[dict[str, Any]]:
    box: dict[str, Any] = {"answer": said(PASSPORT, document="passport")}
    with reading_service(settings, lambda content, kind: box["answer"]):
        yield box


def test_a_passport_fills_a_new_client_and_its_photo_is_kept(
    owner: Client, cmp: str, reader: dict[str, Any]
) -> None:
    url = f"/api/c/{cmp}/cards/recognize"
    assert owner.get(url).json() == {"available": True}
    paper = upload(owner, "party_paper").json()["file"]["id"]

    read = post(owner, url, {"document_id": paper, "card_type": "client"}, key())

    assert read.status_code == 200, read.content
    body = read.json()
    [party] = body["parties"]
    assert (party["kind"], body["document_kind"]) == ("person", "passport")
    card = party["card"]
    assert (card["last_name"], card["first_name"], card["birth_date"]) == (
        "SHCHUKIN",
        "TIMOFEI",
        "1990-02-03",
    )
    assert card["id_document"] == {
        "type": "passport",
        "number": "75 1234567",
        "country": "RU",
        "issued_on": "2020-05-06",
        "expires_on": "2030-05-06",
        "issued_by": "MVD 77001",
    }
    # Nothing is written by the reading: the card is made by the employee.
    assert ClientCard.objects.count() == 0
    made = post(
        owner,
        f"/api/c/{cmp}/clients",
        {
            "kind": "person",
            **{k: v for k, v in card.items() if v},
            "contacts": PHONE,
            "paper": {"file_id": paper, "kind": body["document_kind"], "keep": True},
        },
        key(),
    )
    assert made.status_code == 201, made.content
    client = made.json()["client"]
    assert client["id_document"]["number"] == "75 1234567"
    assert [(p["file_id"], p["kind"]) for p in client["papers"]] == [(paper, "passport")]
    # The photo is read through the card, by who may see the card.
    file_url = f"/api/c/{cmp}/clients/{client['id']}/papers/{paper}"
    assert owner.get(file_url).status_code == 200
    stranger, _ = hire(owner, cmp, "stranger@example.com", [])
    assert stranger.get(file_url).status_code == 403
    other = upload(owner, "party_paper", key="f-2").json()["file"]["id"]
    assert owner.get(f"/api/c/{cmp}/clients/{client['id']}/papers/{other}").status_code == 404


def test_a_licence_and_a_company_paper(owner: Client, cmp: str, reader: dict[str, Any]) -> None:
    url = f"/api/c/{cmp}/cards/recognize"
    paper = upload(owner, "party_paper").json()["file"]["id"]
    # A licence; what cannot be a value is dropped: a date of the future, an unknown country.
    licence = {
        **PASSPORT,
        "number": "",
        "license_number": "75 1234567",
        "license_categories": "A, B",
        "license_issued_on": "2999-01-01",
        "license_expires_on": "2030-05-06",
        "license_issued_by": "MVD 77001",
        "license_country": "Russia",
    }
    reader["answer"] = said(licence, document="driver_license")
    read = post(owner, url, {"document_id": paper, "card_type": "client"}, key()).json()
    card = read["parties"][0]["card"]
    assert "id_document" not in card
    assert card["driver_license"] == {
        "number": "75 1234567",
        "country": "",
        "issued_on": None,
        "expires_on": "2030-05-06",
        "issued_by": "MVD 77001",
        "categories": ["A", "B"],
    }
    # A company, for an investor: the paper is kept with the card of the list.
    paper = upload(owner, "party_paper", content=PNG + b"2", key="f-2").json()["file"]["id"]
    company = {
        **EMPTY,
        "party_kind": "company",
        "company_name": "Phuket Capital",
        "legal_form": "Co., Ltd.",
        "registration_number": "0835561012345",
        "country": "TH",
        "address": "Phuket, Rawai 5",
    }
    reader["answer"] = said(company, document="company_registration")
    read = post(owner, url, {"document_id": paper, "card_type": "investor"}, key()).json()
    [party] = read["parties"]
    assert party["kind"] == "company"
    assert party["card"] == {
        "company_name": "Phuket Capital",
        "legal_form": "Co., Ltd.",
        "registration_number": "0835561012345",
        "tax_number": "",
        "director_name": "",
        "legal_address": "Phuket, Rawai 5",
        "country": "TH",
    }
    made = post(
        owner,
        f"/api/c/{cmp}/investors",
        {
            "kind": "company",
            **party["card"],
            "contacts": PHONE,
            "paper": {"file_id": paper, "kind": read["document_kind"]},
        },
        key(),
    )
    assert made.status_code == 201, made.content
    investor = made.json()["counterparty"]
    assert investor["registration_number"] == "0835561012345"
    assert [p["kind"] for p in investor["papers"]] == ["company_registration"]
    assert Counterparty.objects.get(pk=investor["id"]).role == "investor"
    file_url = f"/api/c/{cmp}/investors/{investor['id']}/papers/{paper}"
    assert owner.get(file_url).status_code == 200
    # Not through another list.
    assert owner.get(file_url.replace("investors", "counterparties")).status_code == 404


def test_the_reading_needs_the_right_to_create_and_its_own_file(
    owner: Client, cmp: str, reader: dict[str, Any]
) -> None:
    url = f"/api/c/{cmp}/cards/recognize"
    paper = upload(owner, "party_paper").json()["file"]["id"]
    viewer, _ = hire(owner, cmp, "viewer@example.com", [])
    assert (
        post(viewer, url, {"document_id": paper, "card_type": "client"}, key()).status_code == 403
    )
    wrong = post(owner, url, {"document_id": paper, "card_type": "vehicle"}, key())
    assert wrong.json()["error"]["code"] == "VALUE_UNKNOWN"
    # A file of another purpose is not read as a document of a card.
    photo = upload(owner, "vehicle_paper", key="f-3").json()["file"]["id"]
    refused = post(owner, url, {"document_id": photo, "card_type": "client"}, key())
    assert refused.json()["error"]["code"] == "FILE_NOT_USABLE"


def test_without_a_service_the_reading_is_off(owner: Client, cmp: str, settings: Any) -> None:
    settings.C4R_INVOICE_RECOGNITION = ""
    assert owner.get(f"/api/c/{cmp}/cards/recognize").json() == {"available": False}


def test_a_contract_names_both_sides(owner: Client, cmp: str, reader: dict[str, Any]) -> None:
    """Customer's decision of 29.12.2026: the data are taken from any document, and the employee
    chooses whose of them are needed."""
    seller = {
        **PASSPORT,
        "role": "Продавец",
        "license_number": "99 11 223344",
        "phone": "+7 (912) 345-67-89, +7 900 000-00-00",
        "email": "seller@example.com",
    }
    buyer = {
        **EMPTY,
        "party_kind": "company",
        "role": "Покупатель",
        "company_name": "Ромашка",
        "director_name": "Иванов Иван",
        "phone": "none",
        "email": "at the office",
    }
    reader["answer"] = said(seller, EMPTY, buyer)
    paper = upload(owner, "party_paper").json()["file"]["id"]
    url = f"/api/c/{cmp}/cards/recognize"
    read = post(owner, url, {"document_id": paper, "card_type": "client"}, key()).json()
    # One of whom nothing was read is not offered.
    person, company = read["parties"]
    assert (person["role"], person["kind"]) == ("Продавец", "person")
    assert person["card"]["id_document"]["number"] == "75 1234567"
    assert person["card"]["driver_license"]["number"] == "99 11 223344"
    assert person["contacts"] == [
        {"kind": "phone", "value": "+79123456789"},
        {"kind": "email", "value": "seller@example.com"},
    ]
    assert (company["role"], company["card"]["company_name"]) == ("Покупатель", "Ромашка")
    assert company["contacts"] == []
    # What was read is taken by a new card as it is.
    body = {"kind": "person", **{k: v for k, v in person["card"].items() if v}}
    body["contacts"] = person["contacts"]
    made = post(owner, f"/api/c/{cmp}/clients", body, key())
    assert made.status_code == 201, made.content


def test_a_document_is_not_kept_without_the_word_of_the_employee(
    owner: Client,
    cmp: str,
    reader: dict[str, Any],
    django_capture_on_commit_callbacks: Any,
) -> None:
    url = f"/api/c/{cmp}/cards/recognize"
    paper = upload(owner, "party_paper").json()["file"]["id"]
    ask = {"document_id": paper, "card_type": "client"}
    assert post(owner, url, ask, key()).status_code == 200
    path = files._path(UUID(paper))
    assert path.exists() and KeptAnswer.objects.count() == 1
    body: dict[str, Any] = {
        "kind": "person",
        "last_name": "Shchukin",
        "first_name": "Timofei",
        "contacts": PHONE,
        "paper": {"file_id": paper, "kind": "passport", "keep": False},
    }
    with django_capture_on_commit_callbacks(execute=True):
        made = post(owner, f"/api/c/{cmp}/clients", body, key())
    assert made.status_code == 201, made.content
    assert made.json()["client"]["papers"] == []
    # Neither the photo nor the kept text of it.
    assert not path.exists() and KeptAnswer.objects.count() == 0
    assert StoredFile.objects.get(pk=paper).removed_at is not None
    # A removed file is not attached afterwards.
    body["paper"] = {"file_id": paper, "kind": "passport", "keep": True}
    assert post(owner, f"/api/c/{cmp}/clients", body, key()).status_code == 400


def test_a_form_left_removes_its_file(
    owner: Client, cmp: str, reader: dict[str, Any], django_capture_on_commit_callbacks: Any
) -> None:
    paper = upload(owner, "party_paper").json()["file"]["id"]
    url = f"/api/c/{cmp}/recognitions/files/{paper}/discard"
    stranger, _ = hire(owner, cmp, "stranger@example.com", [])
    with django_capture_on_commit_callbacks(execute=True):
        assert post(stranger, url, {}, key()).status_code == 200
    # Only by who has put it.
    assert files._path(UUID(paper)).exists()
    with django_capture_on_commit_callbacks(execute=True):
        assert post(owner, url, {}, key()).status_code == 200
    assert not files._path(UUID(paper)).exists()
    # One kept with a card, and a file of another purpose, stay.
    kept = upload(owner, "party_paper", content=PNG + b"3", key="f-3").json()["file"]["id"]
    body: dict[str, Any] = {
        "kind": "person",
        "last_name": "A",
        "first_name": "B",
        "contacts": PHONE,
    }
    body["paper"] = {"file_id": kept, "kind": "other", "keep": True}
    assert post(owner, f"/api/c/{cmp}/clients", body, key()).status_code == 201
    receipt = upload(owner, "expense_receipt", content=PNG + b"4", key="f-4").json()["file"]["id"]
    for file_id in (kept, receipt):
        with django_capture_on_commit_callbacks(execute=True):
            post(owner, f"/api/c/{cmp}/recognitions/files/{file_id}/discard", {}, key())
        assert files._path(UUID(file_id)).exists()
