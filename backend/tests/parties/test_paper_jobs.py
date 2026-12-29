"""Documents read into a card of a client that exists already (ТЗ § 25.9.4, stage 3)."""

from typing import Any
from uuid import uuid4

import pytest
from django.core.management import call_command
from django.test import Client

from c4rsys.files.models import StoredFile
from c4rsys.parties.models import ClientCard
from c4rsys.recognition.models import KeptAnswer
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key
from tests.files.helpers import PNG, upload
from tests.parties.test_card_recognition import EMPTY, PASSPORT, PHONE, said
from tests.recognition.helpers import service as reading_service

pytestmark = pytest.mark.django_db

LICENSE = {
    **PASSPORT,
    "number": "",
    "license_number": "99 11 223344",
    "license_categories": "B, C",
    "license_issued_on": "2020-05-06",
}


@pytest.fixture
def cmp(owner: Client) -> str:
    return str(create_company(owner).json()["company"]["public_id"])


def _client(owner: Client, cmp: str, **body: Any) -> str:
    data = {
        "kind": "person",
        "first_name": "Timofei",
        "last_name": "Shchukin",
        "contacts": PHONE,
        **body,
    }
    made = post(owner, f"/api/c/{cmp}/clients", data, key())
    assert made.status_code == 201, made.content
    return str(made.json()["client"]["id"])


def _put(owner: Client, cmp: str, card: str, target: str = "client") -> Any:
    paper = upload(owner, "party_paper", PNG + uuid4().bytes, str(uuid4())).json()["file"]["id"]
    body = {"task": "party_paper", "target_type": target, "target_id": card, "file_id": paper}
    return post(owner, f"/api/c/{cmp}/recognitions", body, key())


def _read(
    owner: Client, cmp: str, card: str, settings: Any, answer: Any, kind: str = "driver_license"
) -> dict[str, Any]:
    answer = answer if "parties" in answer else said(answer, document=kind)
    with reading_service(settings, lambda content, kind: answer):
        made = _put(owner, cmp, card)
        assert made.status_code == 201, made.content
        call_command("read_documents", "--once")
    url = f"/api/c/{cmp}/recognitions/{made.json()['recognition']['id']}"
    job: dict[str, Any] = owner.get(url).json()["recognition"]
    assert job["state"] == "ready", job
    return job


def _apply(owner: Client, cmp: str, job: dict[str, Any], groups: Any, keep: bool = True) -> Any:
    return post(
        owner,
        f"/api/c/{cmp}/recognitions/{job['id']}/apply",
        {"groups": groups, "keep_file": keep, "expected_version": job["review"]["version"]},
        key(),
    )


def _group(job: dict[str, Any], name: str) -> dict[str, Any]:
    [found] = [g for g in job["review"]["groups"] if g["name"] == name]
    return dict(found)


def _values(job: dict[str, Any], name: str) -> dict[str, str]:
    return {f["name"]: f["value"] for f in _group(job, name)["fields"]}


def test_a_licence_is_added_to_the_card(owner: Client, cmp: str, settings: Any) -> None:
    card_id = _client(owner, cmp)
    job = _read(owner, cmp, card_id, settings, LICENSE)
    assert _group(job, "driver_license")["chosen"] is True
    values = _values(job, "driver_license")
    assert values["categories"] == "B, C"
    done = _apply(owner, cmp, job, {"driver_license": values, "card": {"birth_date": "1990-02-03"}})
    assert done.status_code == 200, done.content
    card = ClientCard.objects.get(pk=card_id)
    assert card.driver_license is not None
    assert card.driver_license["number"] == "99 11 223344"
    assert card.driver_license["categories"] == ["B", "C"]
    assert (str(card.birth_date), card.first_name) == ("1990-02-03", "Timofei")
    assert [p["kind"] for p in card.papers] == ["driver_license"]

    # A poorer photo of the same licence takes nothing away.
    poor = {
        **LICENSE,
        "license_categories": "",
        "license_issued_on": "",
        "license_number": "9911223344",
    }
    again = _read(owner, cmp, card_id, settings, poor)
    assert _values(again, "driver_license")["categories"] == "B, C"
    assert _values(again, "driver_license")["issued_on"] == "2020-05-06"
    # Another licence replaces it only when the employee chooses so.
    other = _read(owner, cmp, card_id, settings, {**LICENSE, "license_number": "1"})
    assert _group(other, "driver_license")["chosen"] is False


def test_another_person_and_another_kind_are_told(owner: Client, cmp: str, settings: Any) -> None:
    card_id = _client(owner, cmp, last_name="Ivanov")
    job = _read(owner, cmp, card_id, settings, {**PASSPORT, "expires_on": "2021-01-01"})
    codes = [w["code"] for w in job["review"]["warnings"]]
    assert codes == ["person_other", "document_expired"]
    company = _client(owner, cmp, kind="company", first_name="", last_name="", company_name="Firm")
    job = _read(owner, cmp, company, settings, PASSPORT)
    assert job["review"]["groups"] == []
    assert job["review"]["warnings"] == [{"code": "kind_other", "value": ""}]
    # Only the photo is kept.
    assert _apply(owner, cmp, job, {}).status_code == 200
    kept = ClientCard.objects.get(pk=company)
    assert (kept.first_name, len(kept.papers)) == ("", 1)


def test_wrong_values_and_rights(owner: Client, cmp: str, settings: Any) -> None:
    card_id = _client(owner, cmp)
    job = _read(owner, cmp, card_id, settings, PASSPORT)
    for wrong in (
        {"card": {"comment": "x"}},
        {"card": {"birth_date": "soon"}},
        {"id_document": {"type": "passport", "number": ""}},
        {"other": {"a": "b"}},
    ):
        assert _apply(owner, cmp, job, wrong).status_code == 400, wrong
    assert ClientCard.objects.get(pk=card_id).papers == []
    grant = {"type": "grant", "locations": "all", "contexts": "all", "cash_accounts": "all"}
    finder, _ = hire(owner, cmp, "f@example.com", [{**grant, "permission": "client.find"}])
    with reading_service(settings, lambda content, kind: said(PASSPORT)):
        assert _put(finder, cmp, card_id).status_code == 403
        # The card of a client is not a counterparty.
        assert _put(owner, cmp, card_id, "counterparty").status_code == 404


def test_one_of_several_is_chosen(owner: Client, cmp: str, settings: Any) -> None:
    """Customer's decision of 29.12.2026: a contract names several, the employee chooses."""
    seller = {**PASSPORT, "role": "Продавец"}
    buyer = {**PASSPORT, "role": "Покупатель", "last_name": "IVANOV", "birth_date": "1980-01-01"}
    firm = {**EMPTY, "party_kind": "company", "company_name": "Firm", "role": "Гарант"}
    contract = said(seller, firm, buyer)
    # The one named as the card is taken by itself; a company is not offered to a person.
    card_id = _client(owner, cmp)
    job = _read(owner, cmp, card_id, settings, contract)
    review = job["review"]
    assert review["variants"] == [
        {"code": "0", "name": "Продавец — SHCHUKIN TIMOFEI"},
        {"code": "2", "name": "Покупатель — IVANOV TIMOFEI"},
    ]
    assert review["variant"] == "0"
    assert _values(job, "card")["birth_date"] == "1990-02-03"

    # Nobody is named so: nothing is offered until the employee chooses.
    job = _read(owner, cmp, _client(owner, cmp, last_name="Petrov"), settings, contract)
    assert (job["review"]["variant"], job["review"]["groups"]) == ("", [])
    url = f"/api/c/{cmp}/recognitions/{job['id']}/choose"
    assert post(owner, url, {"variant": "1"}, key()).status_code == 400
    chosen = post(owner, url, {"variant": "2"}, key())
    assert chosen.status_code == 200, chosen.content
    assert _values(chosen.json()["recognition"], "card")["birth_date"] == "1980-01-01"

    company = _client(owner, cmp, kind="company", first_name="", last_name="", company_name="FIRM")
    job = _read(owner, cmp, company, settings, contract)
    assert job["review"]["variants"] == []
    assert _values(job, "card")["company_name"] == "Firm"
    nobody = _read(owner, cmp, company, settings, said())
    assert [w["code"] for w in nobody["review"]["warnings"]] == ["nobody"]


def test_a_file_not_kept_is_removed(owner: Client, cmp: str, settings: Any) -> None:
    card_id = _client(owner, cmp)
    job = _read(owner, cmp, card_id, settings, PASSPORT)
    done = _apply(owner, cmp, job, {"card": {"birth_date": "1990-02-03"}}, keep=False)
    assert done.status_code == 200, done.content
    assert StoredFile.objects.get(pk=job["file_id"]).removed_at is not None
    assert ClientCard.objects.get(pk=card_id).papers == []
    # So is a document given up; one waiting in the queue is not removed past it.
    job = _read(owner, cmp, card_id, settings, PASSPORT)
    url = f"/api/c/{cmp}/recognitions"
    post(owner, f"{url}/files/{job['file_id']}/discard", {}, key())
    assert StoredFile.objects.get(pk=job["file_id"]).removed_at is None
    assert post(owner, f"{url}/{job['id']}/cancel", {}, key()).status_code == 200
    assert StoredFile.objects.get(pk=job["file_id"]).removed_at is not None
    assert not KeptAnswer.objects.exists()
