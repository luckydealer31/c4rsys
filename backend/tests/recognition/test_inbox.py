"""Documents uploaded without saying what they are (ТЗ § 25.9.4, stage 5): the kind, the records
they are about, what is offered, and every action once."""

from collections.abc import Iterator
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from django.test import Client

from c4rsys.companies.models import Company
from c4rsys.finance.models import ExpenseDraft
from c4rsys.fleet import card_documents
from c4rsys.fleet.models import Vehicle, VehicleCard
from c4rsys.parties.models import ClientCard
from c4rsys.recognition import inbox, queue, services
from c4rsys.recognition.models import Job, KeptAnswer, Reading, Step
from c4rsys.recognition.services import Kind, Outcome, Reply, ServiceError, Spent
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key
from tests.files.helpers import upload
from tests.rentals.scenario import Scenario, add_vehicle, build
from tests.service.test_fits import grant

pytestmark = pytest.mark.django_db

PDF = b"%PDF-1.4\n"
VIN = "JTDBR32E720012345"
POLICY = {
    "name": "OSAGO",
    "number": "XXX 0123456789",
    "issued_by": "Insurer",
    "valid_from": "2026-05-01",
    "valid_until": "2099-04-30",
    "vin": VIN,
    "plate": "",
}


def _found(kind: str, **values: str) -> dict[str, str]:
    return {**dict.fromkeys(inbox.KEYS, ""), "kind": kind, **values}


@pytest.fixture
def s(owner: Client) -> Scenario:
    return build(owner)


@pytest.fixture
def box(settings: Any) -> Iterator[dict[str, Any]]:
    """The answers by the kind of what is asked."""
    box: dict[str, Any] = {"any": _found("insurance", vin=VIN), "insurance": POLICY}

    def read(kind: Kind[Any], content: bytes, content_type: str) -> Reply:
        answer = box[kind.code]
        if isinstance(answer, Exception):
            raise answer
        return Reply(answer, Spent("test-model", 1000, 100, Decimal("0.003")))

    services.register("test", read)
    settings.C4R_INVOICE_RECOGNITION = "test"
    yield box
    services._services.pop("test", None)


def _put(client: Client, s: Scenario, n: int = 0) -> dict[str, Any]:
    file = upload(client, "inbox", PDF + str(n).encode() * 50, str(uuid4()))
    assert file.status_code == 201, file.content
    body = {"file_id": file.json()["file"]["id"], "file_name": f"{n}.pdf"}
    made = post(client, f"/api/c/{s.cmp}/inbox", body, key())
    assert made.status_code == 201, made.content
    document: dict[str, Any] = made.json()["document"]
    return document


def _work() -> None:
    while queue.run_one():
        pass


def _list(client: Client, s: Scenario) -> list[dict[str, Any]]:
    answer = client.get(f"/api/c/{s.cmp}/inbox")
    assert answer.status_code == 200, answer.content
    documents: list[dict[str, Any]] = answer.json()["documents"]
    return documents


def _read(client: Client, s: Scenario, n: int = 0) -> dict[str, Any]:
    made = _put(client, s, n)
    _work()
    [document] = [d for d in _list(client, s) if d["id"] == made["id"]]
    assert document["state"] == "ready", document
    return document


def _do(client: Client, s: Scenario, document: dict[str, Any], what: str, **body: Any) -> Any:
    return post(client, f"/api/c/{s.cmp}/inbox/{document['id']}/{what}", body, key())


def _act(client: Client, s: Scenario, document: dict[str, Any], offer: dict[str, Any]) -> Any:
    target = offer["target"] or {"type": "", "id": None}
    body = {"action": offer["action"], "target_type": target["type"], "target_id": target["id"]}
    return _do(client, s, document, "act", **body)


def _offer(document: dict[str, Any], action: str) -> dict[str, Any]:
    [offer] = [o for o in document["offers"] if o["action"] == action]
    return dict(offer)


def _vehicle(s: Scenario, vin: str = VIN) -> Vehicle:
    vehicle = VehicleCard.objects.get(pk=s.vehicle).vehicle
    Vehicle.objects.filter(pk=vehicle.pk).update(vin=vin)
    return vehicle


def _apply(client: Client, s: Scenario, reading: dict[str, Any]) -> Any:
    [group] = reading["review"]["groups"]
    body = {
        "groups": {group["name"]: {f["name"]: f["value"] for f in group["fields"]}},
        "keep_file": True,
        "expected_version": reading["review"]["version"],
    }
    return post(client, f"/api/c/{s.cmp}/recognitions/{reading['id']}/apply", body, key())


def test_a_policy_finds_its_vehicle(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    _vehicle(s)
    document = _read(owner, s)
    assert document["kind"] == "insurance"
    [offer] = document["offers"]
    assert (offer["action"], offer["blocked"], offer["step"]) == ("insurance", "", None)
    assert (offer["target"]["id"], offer["target"]["by"]) == (s.vehicle, ["vin"])
    # Nothing is begun by itself.
    assert Job.objects.count() == 1

    assert _act(owner, s, document, offer).status_code == 200
    _work()
    [document] = _list(owner, s)
    reading = _offer(document, "insurance")["step"]["reading"]
    assert reading["state"] == "ready"
    assert card_documents.active_of(UUID(s.vehicle)) == []
    assert _apply(owner, s, reading).status_code == 200

    [held] = card_documents.active_of(UUID(s.vehicle))
    assert held.number == POLICY["number"]
    # The card has a file of its own, not the one uploaded.
    assert held.file_id is not None and str(held.file_id) != document["file_id"]
    [document] = _list(owner, s)
    assert _offer(document, "insurance")["step"]["state"] == "done"
    # Once more — the same, and nothing is written again.
    again = _act(owner, s, document, offer)
    assert again.status_code == 200
    assert Step.objects.count() == 1 and Job.objects.count() == 2
    assert len(card_documents.active_of(UUID(s.vehicle))) == 1

    assert _do(owner, s, document, "close").status_code == 200
    assert _list(owner, s) == []
    assert Job.objects.get(pk=document["id"]).result is None


def test_a_policy_waits_for_its_vehicle(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    document = _read(owner, s)
    offers = {o["action"]: o for o in document["offers"]}
    assert list(offers) == ["add_vehicle", "insurance"]
    assert (offers["insurance"]["blocked"], offers["insurance"]["after"]) == (
        "needs_record",
        "add_vehicle",
    )
    assert offers["insurance"]["searched"] == ["vehicle"]
    # The vehicle appears — the policy may be written, the vehicle is not added twice.
    _vehicle(s)
    [document] = _list(owner, s)
    [offer] = document["offers"]
    assert (offer["action"], offer["blocked"]) == ("insurance", "")


def test_a_vehicle_chosen_by_hand(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    document = _read(owner, s)
    body = {"action": "insurance", "target_type": "vehicle_card", "target_id": s.vehicle}
    assert _do(owner, s, document, "act", **body).status_code == 200
    _work()
    [document] = _list(owner, s)
    # A new vehicle is not offered beside the one taken.
    assert [o["action"] for o in document["offers"]] == ["insurance"]
    offer = _offer(document, "insurance")
    assert offer["target"]["by"] == ["chosen"] and offer["target"]["label"]
    assert offer["step"]["state"] == "ready"


def test_a_plate_and_another_vin(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    vehicle = _vehicle(s, "WBA00000000000001")
    plate = vehicle.plates.filter(valid_to__isnull=True).first()
    if plate is None:
        plate = vehicle.plates.create(number="A123BC", number_normalized="A123BC", country="RU")
    # Written with the letters of the other alphabet.
    cyrillic = plate.number_normalized.translate(str.maketrans("ABCEHKMOPTXY", "АВСЕНКМОРТХУ"))
    box["any"] = _found("vehicle_paper", vin=VIN, plate=cyrillic)
    document = _read(owner, s)
    offers = {o["action"]: o for o in document["offers"]}
    # The plate may have passed to another vehicle: a new one is offered too.
    assert set(offers) == {"new_vehicle", "vehicle_paper"}
    target = offers["vehicle_paper"]["target"]
    assert (target["by"], target["differs"]) == (["plate"], ["vin"])


def test_a_new_vehicle_from_its_paper(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    box["any"] = _found("vehicle_paper", vin=VIN)
    document = _read(owner, s)
    offer = _offer(document, "new_vehicle")
    file_id = _act(owner, s, document, offer).json()["file_id"]
    # Pressed again it goes on with the same file.
    assert _act(owner, s, document, offer).json()["file_id"] == file_id
    [document] = _list(owner, s)
    assert _offer(document, "new_vehicle")["step"]["state"] == "started"

    card = add_vehicle(owner, s, s.location, "Honda Jazz")
    Vehicle.objects.filter(pk=VehicleCard.objects.get(pk=card).vehicle_id).update(vin=VIN)
    body = {"name": "Blue book", "file_id": file_id, "file_name": "1.pdf"}
    made = post(owner, f"/api/c/{s.cmp}/vehicles/{card}/card-documents", body, key())
    assert made.status_code == 201, made.content
    [document] = _list(owner, s)
    # Done, and the card made of the paper is not offered to be filled with it again.
    [offer] = document["offers"]
    assert offer["step"]["state"] == "done"
    assert offer["step"]["made"] == {"type": "vehicle_card", "id": card, "label": "Honda Jazz"}


def test_a_person_is_known_by_the_number(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    client = ClientCard.objects.get(pk=s.client)
    ClientCard.objects.filter(pk=client.pk).update(
        id_document={"type": "passport", "number": "45 10 123456"}, birth_date="1990-01-01"
    )
    names = {"last_name": client.last_name, "first_name": client.first_name}
    box["any"] = _found("person_paper", person_document_number="4510123456")
    [offer] = _read(owner, s, 1)["offers"]
    assert (offer["action"], offer["target"]["type"]) == ("party_paper", "client")
    assert offer["target"]["by"] == ["document_number"]

    # Of a namesake the card is only alike: a new card is offered beside it.
    box["any"] = _found("person_paper", birth_date="1985-05-05", **names)
    document = _read(owner, s, 2)
    assert {o["action"] for o in document["offers"]} == {"party_paper", "new_card"}
    assert _offer(document, "party_paper")["target"]["differs"] == ["birth_date"]


def test_a_receipt_makes_one_draft(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    box["any"] = _found("receipt", total="500", currency="THB")
    box["receipt"] = box["expense"] = box["expense_receipt"] = {
        "date": "2026-11-20",
        "amount": "500",
        "currency": "THB",
        "seller": "PTT",
        "purpose": "Fuel",
    }
    document = _read(owner, s)
    # The company has no warehouse, so nothing is told of it.
    [offer] = document["offers"]
    assert offer["action"] == "expense_draft"
    file_id = _act(owner, s, document, offer).json()["file_id"]
    url = f"/api/c/{s.cmp}/expense-drafts"
    first = post(owner, url, {"file_id": file_id}, key())
    assert first.status_code == 201, first.content
    second = post(owner, url, {"file_id": file_id}, key())
    assert (second.status_code, second.json()["id"]) == (200, first.json()["id"])
    assert ExpenseDraft.objects.count() == 1
    [document] = _list(owner, s)
    assert _offer(document, "expense_draft")["step"]["state"] == "done"


def test_one_failure_leaves_the_rest(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    _vehicle(s)
    other = add_vehicle(owner, s, s.location, "Honda Jazz")
    Vehicle.objects.filter(pk=VehicleCard.objects.get(pk=other).vehicle_id).update(vin=VIN)
    document = _read(owner, s)
    first, second = document["offers"]
    _act(owner, s, document, first)
    _work()
    box["insurance"] = ServiceError(Outcome.UNREADABLE, "unreadable")
    # The same file of the company is not read twice, so the failure needs a fresh question.
    KeptAnswer.objects.filter(kind="insurance").delete()
    _act(owner, s, document, second)
    _work()
    [document] = _list(owner, s)
    states = {o["target"]["id"]: o["step"]["state"] for o in document["offers"]}
    assert states == {first["target"]["id"]: "ready", second["target"]["id"]: "failed"}
    # The failed one is begun anew, the other is not touched.
    box["insurance"] = POLICY
    assert _act(owner, s, document, second).status_code == 200
    _work()
    [document] = _list(owner, s)
    assert {o["step"]["state"] for o in document["offers"]} == {"ready"}
    assert Step.objects.count() == 2


def test_the_employee_corrects_the_kind(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    _vehicle(s)
    box["any"] = _found("other", vin=VIN)
    document = _read(owner, s)
    assert document["offers"] == []
    assert _do(owner, s, document, "kind", kind="passport").status_code == 400
    changed = _do(owner, s, document, "kind", kind="insurance")
    assert changed.status_code == 200, changed.content
    [offer] = changed.json()["document"]["offers"]
    assert offer["target"]["id"] == s.vehicle
    # An action of another kind is not begun.
    body = {"action": "new_vehicle", "target_type": "", "target_id": None}
    assert _do(owner, s, document, "act", **body).status_code == 400


def test_the_same_file_is_told(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    first = _read(owner, s, 7)
    second = _read(owner, s, 7)
    assert first["repeated_at"] is None and second["repeated_at"] is not None
    # Read once, paid once.
    outcomes = list(Reading.objects.values_list("outcome", flat=True))
    assert sorted(outcomes) == ["kept", "read"]


def test_rights_and_other_companies(owner: Client, s: Scenario, box: dict[str, Any]) -> None:
    _vehicle(s)
    clerk, _ = hire(owner, s.cmp, "clerk@example.com", grant("vehicle.view"))
    document = _read(clerk, s)
    [offer] = document["offers"]
    assert offer["blocked"] == "no_right"
    assert _act(clerk, s, document, offer).status_code == 403
    # A document is seen by who uploaded it.
    assert _list(owner, s) == []
    assert _do(owner, s, document, "close").status_code == 404
    # One without the right to see vehicles is not told that there is one.
    blind, _ = hire(owner, s.cmp, "blind@example.com", grant("client.list"))
    offers = {o["action"]: o for o in _read(blind, s, 3)["offers"]}
    assert offers["insurance"]["target"] is None
    # The vehicle of another company is never found.
    created = create_company(blind, key="c-9")
    other = Company.objects.exclude(public_id=s.cmp).get(
        public_id=created.json()["company"]["public_id"]
    )
    assert [
        m
        for m in inbox._finders["vehicle_card"](
            _actor_of(other), other.id, _found("insurance", vin=VIN)
        )
    ] == []


def _actor_of(company: Company) -> Any:
    from c4rsys.companies.models import Employment
    from c4rsys.platform.commands import Actor

    employment = Employment.objects.filter(company=company).first()
    assert employment is not None and employment.user_id is not None
    return Actor(user_id=employment.user_id, company_id=company.id, employment_id=employment.id)


def test_a_wrong_answer_of_the_service(owner: Client, s: Scenario) -> None:
    found = inbox.parse({"kind": "delete everything", "vin": "ab c1", "birth_date": "31.12"})
    assert (found["kind"], found["vin"], found["birth_date"]) == ("other", "ABC1", "")
