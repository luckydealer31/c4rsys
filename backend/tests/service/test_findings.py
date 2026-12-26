"""Findings of a mechanic (customer's decisions of 25–26.12.2026): recorded with a photo and the
urgency, decided by the manager, shown to the client with the work to agree, kept with the vehicle
until put right, told at the issue into a rental."""

from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from django.test import Client
from django.utils import timezone

from c4rsys.fleet.models import VehicleCard
from c4rsys.notifications import services as notifications
from c4rsys.notifications.models import Notification
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.platform.models import AuditEvent
from c4rsys.service import card_records
from c4rsys.service.models import ServiceFinding
from tests.accounts.helpers import post
from tests.companies.helpers import hire, key, named_user
from tests.files.helpers import PNG, upload
from tests.rentals.scenario import Scenario, add_vehicle, issue
from tests.service.test_approvals import _approvals, _in_work, _policy
from tests.service.test_fits import grant
from tests.service.test_service import _at, _code, _do, _job, _ok, _op, _work

pytestmark = pytest.mark.django_db

PADS = "Front pads are worn"


def _photo(client: Client, name: str = "a") -> str:
    response = upload(client, "finding_photo", key=f"finding-{name}")
    assert response.status_code == 201, response.content
    file_id: str = response.json()["file"]["id"]
    return file_id


def _record(client: Client, s: Scenario, vehicle: str | None = None, **body: Any) -> Any:
    data = {"description": PADS, "urgency": "now", "photos": [], **body}
    url = f"/api/c/{s.cmp}/service/vehicles/{vehicle or s.vehicle}/findings"
    return post(client, url, data, key())


def _found(client: Client, s: Scenario, **body: Any) -> dict[str, Any]:
    response = _record(client, s, **body)
    assert response.status_code == 201, response.content
    finding: dict[str, Any] = response.json()["finding"]
    return finding


def _act(client: Client, s: Scenario, f: dict[str, Any], action: str, **body: Any) -> Any:
    data = {"expected_version": f["version"], **body}
    return post(client, f"/api/c/{s.cmp}/service/findings/{f['id']}/{action}", data, key())


def _done(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.content
    finding: dict[str, Any] = response.json()["finding"]
    return finding


def _change(client: Client, s: Scenario, f: dict[str, Any], **body: Any) -> Any:
    data = {
        "expected_version": f["version"],
        **{k: f[k] for k in ("description", "urgency", "photos")},
        **body,
    }
    url = f"/api/c/{s.cmp}/service/findings/{f['id']}"
    return client.patch(url, data=data, content_type="application/json", headers=key())


def _of_vehicle(client: Client, s: Scenario) -> list[dict[str, Any]]:
    response = client.get(f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/findings")
    assert response.status_code == 200, response.content
    found: list[dict[str, Any]] = response.json()["findings"]
    return found


def _operation(client: Client, s: Scenario, op: dict[str, Any]) -> dict[str, Any]:
    return _ok(client.get(f"/api/c/{s.cmp}/service/operations/{op['id']}"))


def test_a_mechanic_records_and_the_manager_adds_the_work(owner: Client, s: Scenario) -> None:
    op = _in_work(owner, s)
    brakes = _work(owner, s, name="Brake pads")
    mechanic, employment = hire(
        owner, s.cmp, "mech@example.com", [{"type": "set", "set": "mechanic"}]
    )
    # The first reading of the journal starts from now, without the past.
    notifications.run_checks(timezone.now())
    file_id = _photo(mechanic)
    finding = _found(mechanic, s, operation_id=op["id"], photos=[file_id])
    assert finding["state"] == "new" and finding["photos"] == [file_id]
    assert finding["operation_number"] == op["number"] and finding["recorded_by_name"]
    # The manager is told; whoever recorded it is not.
    notifications.run_checks(timezone.now() + timedelta(minutes=5))
    told = Notification.objects.get(event="service.finding_recorded")
    assert told.params["finding"] == PADS and told.object_id == UUID(op["id"])
    assert UUID(employment) not in set(told.recipients.values_list("employment_id", flat=True))
    board = owner.get(f"/api/c/{s.cmp}/service/operations?board=1").json()["operations"]
    assert [o["new_findings"] for o in board] == [1]

    # The photo is seen by the employees who see the finding, and by nobody else.
    assert owner.get(f"/api/files/{file_id}").content == PNG
    cashier, _ = hire(owner, s.cmp, "cash@example.com", grant("finance.payment.receive"))
    assert cashier.get(f"/api/files/{file_id}").status_code == 404
    # § 23.2.4: a mechanic adds no works and decides nothing.
    refused = _act(mechanic, s, finding, "work", operation_id=op["id"], work_id=brakes["id"])
    assert _code(refused) == "PERMISSION_DENIED"
    assert _act(mechanic, s, finding, "defer").status_code == 403

    finding = _done(_act(owner, s, finding, "work", operation_id=op["id"], work_id=brakes["id"]))
    assert finding["state"] == "in_work" and finding["job"]["name"] == "Brake pads"
    op = _operation(owner, s, op)
    assert [f["state"] for f in op["findings"]] == ["in_work"]
    # While a work is under way nothing else is decided.
    assert _code(_act(owner, s, finding, "defer")) == "SERVICE_FINDING_STATE"
    assert _code(_act(owner, s, finding, "close", reason="No")) == "SERVICE_FINDING_STATE"
    assert _code(_change(owner, s, finding, urgency="soon")) == "SERVICE_FINDING_STATE"

    job = next(j for j in op["jobs"] if j["name"] == "Brake pads")
    job = next(
        j
        for j in _ok(_job(owner, s, job, "start", actual_start=_at(-1)))["jobs"]
        if j["id"] == job["id"]
    )
    _ok(_job(owner, s, job, "complete", actual_end=_at(-0.5), odometer="10500"))
    assert [f["state"] for f in _of_vehicle(owner, s)] == ["fixed"]
    actions = AuditEvent.objects.filter(object_type="service_finding").order_by("occurred_at")
    assert [a.action for a in actions] == ["service_finding.recorded", "service_finding.work_added"]


def test_deferred_comes_back_at_the_intake_and_in_the_next_operation(
    owner: Client, s: Scenario
) -> None:
    op = _in_work(owner, s)
    finding = _found(owner, s, operation_id=op["id"], urgency="soon")
    finding = _done(_act(owner, s, finding, "defer", comment="After the holidays"))
    assert (finding["state"], finding["comment"]) == ("deferred", "After the holidays")
    assert _code(_act(owner, s, finding, "defer")) == "SERVICE_FINDING_STATE"
    done = _ok(_job(owner, s, op["jobs"][0], "complete", actual_end=_at(-1), odometer="10500"))
    op = _ok(_do(owner, s, done, "finish"))
    # The finished operation keeps what was noticed in it.
    assert [f["id"] for f in op["findings"]] == [finding["id"]]

    url = f"/api/c/{s.cmp}/service/intake/search"
    found = post(owner, url, {"text": "Yaris"}, {}).json()["vehicles"]
    assert found[0]["findings"] == [{"id": finding["id"], "description": PADS, "urgency": "soon"}]
    later = _operation(owner, s, _op(owner, s, []))
    assert [f["id"] for f in later["findings"]] == [finding["id"]]
    # One work for two findings: the second is linked to the work that is there already.
    noise = _found(owner, s, description="Noise on the left", urgency="watch")
    assert noise["operation_id"] is None
    work = _work(owner, s, name="Suspension")
    finding = _done(_act(owner, s, finding, "work", operation_id=later["id"], work_id=work["id"]))
    job_id = finding["job"]["id"]
    noise = _done(_act(owner, s, noise, "work", operation_id=later["id"], job_id=job_id))
    assert noise["job"]["id"] == job_id
    both = _operation(owner, s, later)
    assert len(both["jobs"]) == 1
    # A work cancelled does not lose what it was for.
    _ok(_job(owner, s, both["jobs"][0], "cancel", reason="No parts"))
    assert [f["state"] for f in _of_vehicle(owner, s)] == ["deferred", "deferred"]
    assert _of_vehicle(owner, s)[0]["job"]["end_reason"] == "No parts"


def test_closed_with_a_reason_and_opened_again(owner: Client, s: Scenario) -> None:
    finding = _found(owner, s, urgency="watch")
    changed = _done(_change(owner, s, finding, urgency="now", description="  Worse  "))
    assert (changed["urgency"], changed["description"]) == ("now", "Worse")
    assert _code(_act(owner, s, finding, "defer")) == "VERSION_CONFLICT"
    assert _act(owner, s, changed, "close", reason=" ").status_code == 400
    closed = _done(_act(owner, s, changed, "close", reason="Checked: nothing"))
    assert closed["state"] == "closed" and closed["comment"] == "Checked: nothing"
    assert _operation(owner, s, _op(owner, s, []))["findings"] == []
    again = _done(_act(owner, s, closed, "reopen"))
    assert (again["state"], again["comment"], again["decided_at"]) == ("new", "", None)
    assert _code(_act(owner, s, again, "reopen")) == "SERVICE_FINDING_STATE"


def test_what_is_refused(owner: Client, s: Scenario) -> None:
    assert _record(owner, s, description=" ").status_code == 400
    assert _record(owner, s, urgency="later").status_code == 400
    mine = _photo(owner)
    assert _record(owner, s, photos=[mine, mine]).status_code == 400
    # A file of another purpose, and one already kept with a finding.
    other = upload(owner, "inspection_photo", key="insp").json()["file"]["id"]
    assert _record(owner, s, photos=[other]).status_code == 400
    kept = _found(owner, s, photos=[mine])
    assert _record(owner, s, photos=[mine]).status_code == 400
    assert not ServiceFinding.objects.exclude(pk=kept["id"]).exists()
    # The photos are changed as one list.
    second = _photo(owner, "b")
    kept = _done(_change(owner, s, kept, photos=[second, mine]))
    assert kept["photos"] == [second, mine]
    assert _code(_change(owner, s, kept)) == "NOTHING_CHANGED"
    kept = _done(_change(owner, s, kept, photos=[mine]))
    assert kept["photos"] == [mine]

    # Not into an operation of another vehicle, nor into a finished one.
    op = _op(owner, s, [])
    car = add_vehicle(owner, s, s.location, "Honda")
    assert _record(owner, s, vehicle=car, operation_id=op["id"]).status_code == 400
    work = _work(owner, s)
    foreign = _record(owner, s, vehicle=car).json()["finding"]
    wrong = _act(owner, s, foreign, "work", operation_id=op["id"], work_id=work["id"])
    assert wrong.status_code == 400
    nothing = _act(owner, s, kept, "work", operation_id=op["id"])
    assert nothing.status_code == 400
    _ok(_do(owner, s, op, "cancel", reason="Mistake"))
    assert _code(_record(owner, s, operation_id=op["id"])) == "SERVICE_OPERATION_FINISHED"
    # Somebody without the rights neither sees nor records.
    cashier, _ = hire(owner, s.cmp, "cash@example.com", grant("finance.payment.receive"))
    url = f"/api/c/{s.cmp}/service/vehicles/{s.vehicle}/findings"
    assert cashier.get(url).status_code == 403
    assert _record(cashier, s).status_code == 403
    assert _act(cashier, s, kept, "defer").status_code == 404
    viewer, _ = hire(owner, s.cmp, "view@example.com", grant("vehicle.view"))
    assert len(viewer.get(url).json()["findings"]) == 1
    assert _record(viewer, s).status_code == 403


def test_the_client_sees_the_reason_and_the_photos_while_the_work_waits(
    owner: Client, s: Scenario
) -> None:
    _policy(owner, s, True)
    op = _in_work(owner, s)
    brakes = _work(owner, s, name="Brake pads")
    shown, hidden = _photo(owner), _photo(owner, "b")
    finding = _found(owner, s, operation_id=op["id"], photos=[shown])
    _found(owner, s, operation_id=op["id"], description="For ourselves", photos=[hidden])

    ivan = Client()
    named_user(ivan, "ivan@example.com")
    usr = ivan.get("/api/me").json()["user"]["public_id"]
    body = {"card_type": "client", "card_id": s.client, "target": usr}
    link = post(owner, f"/api/c/{s.cmp}/profile-links", body, key()).json()["link"]
    post(ivan, f"/api/profile-links/{link['id']}/accept", {"fields": []}, key())
    company = ivan.get("/api/cabinet/companies").json()["companies"][0]
    history = f"/api/cabinet/companies/{company['link_id']}/history"
    # The manager first: a finding by itself is not told to the client.
    assert PADS not in ivan.get(history).content.decode()

    finding = _done(_act(owner, s, finding, "work", operation_id=op["id"], work_id=brakes["id"]))
    assert finding["job"]["awaiting_client"] is True
    page = ivan.get(history)
    assert "For ourselves" not in page.content.decode()
    waiting = page.json()["orders"][0]["approvals"][0]
    assert waiting["title"] == "Brake pads"
    assert waiting["findings"] == [{"description": PADS, "photos": [shown]}]
    photos = f"/api/cabinet/approvals/{waiting['id']}/photos"
    assert ivan.get(f"{photos}/{shown}").content == PNG
    assert ivan.get(f"{photos}/{hidden}").status_code == 404
    assert ivan.get(f"/api/files/{shown}").status_code == 404
    stranger = Client()
    named_user(stranger, "other@example.com")
    assert stranger.get(f"{photos}/{shown}").status_code == 404
    assert Client().get(f"{photos}/{shown}").status_code == 401

    # A refusal cancels the work; what is wrong with the vehicle is not lost.
    url = f"/api/cabinet/approvals/{waiting['id']}/answer"
    declined = post(ivan, url, {"decision": "declined"}, key())
    assert declined.status_code == 200, declined.content
    assert declined.json()["approval"]["findings"] == []
    assert ivan.get(f"{photos}/{shown}").status_code == 404
    kept = next(f for f in _of_vehicle(owner, s) if f["id"] == finding["id"])
    assert (kept["state"], kept["job"]["end_reason"]) == ("deferred", "client_declined")
    # Asked again later: a new work, a new request.
    again = _act(owner, s, kept, "work", operation_id=op["id"], work_id=brakes["id"])
    assert _done(again)["state"] == "in_work"
    assert [a["state"] for a in _approvals(owner, s, op["order_id"])] == ["declined", "pending"]


def test_an_urgent_one_warns_at_the_issue_and_forbids_nothing(owner: Client, s: Scenario) -> None:
    url = f"/api/c/{s.cmp}/rentals/vehicle-warnings/{s.vehicle}"
    _found(owner, s, urgency="soon")
    assert owner.get(url).json() == {"warnings": []}
    urgent = _found(owner, s, description="Brakes fail")
    expected = {"code": "URGENT_FINDINGS", "findings": ["Brakes fail"]}
    assert owner.get(url).json() == {"warnings": [expected]}
    cashier, _ = hire(owner, s.cmp, "cash@example.com", grant("finance.payment.receive"))
    assert cashier.get(url).status_code == 403
    issued = issue(owner, s)
    assert issued.status_code == 201, issued.content
    assert expected in issued.json()["warnings"]
    _done(_act(owner, s, urgent, "close", reason="Checked"))
    assert owner.get(url).json() == {"warnings": []}


def test_the_list_over_the_fleet_and_the_ban_by_hand(owner: Client, s: Scenario) -> None:
    """The faults of all the vehicles, the urgent first, with the service a vehicle has already;
    the ban on the issue is the restriction of the vehicle, set by hand."""
    honda = add_vehicle(owner, s, s.location, "Honda")
    _found(owner, s, vehicle=honda, urgency="watch", description="Rust")
    urgent = _found(owner, s)
    closed = _found(owner, s, description="Nothing")
    _done(_act(owner, s, closed, "close", reason="Checked"))
    op = _op(owner, s, [])
    url = f"/api/c/{s.cmp}/service/findings"
    rows = owner.get(url).json()["findings"]
    assert [(r["vehicle_name"], r["urgency"]) for r in rows] == [
        ("Toyota Yaris", "now"),
        ("Honda", "watch"),
    ]
    assert [[o["number"] for o in r["open_operations"]] for r in rows] == [[op["number"]], []]
    assert rows[0]["vehicle_relation"] == "own" and rows[0]["rental_forbidden"] is False

    ban = {"reason": "technical_fault", "comment": PADS, "forbid_rental_issue": True}
    made = post(owner, f"/api/c/{s.cmp}/vehicles/{s.vehicle}/restrictions", ban, key())
    assert made.status_code in (200, 201), made.content
    rows = owner.get(url).json()["findings"]
    assert [r["rental_forbidden"] for r in rows] == [True, False]
    # The finding is closed; the ban stays until it is lifted by hand. (What it refuses is checked
    # in tests/fleet/test_restrictions.py.)
    _done(_act(owner, s, urgent, "close", reason="Repaired"))
    card = owner.get(f"/api/c/{s.cmp}/vehicles/{s.vehicle}").json()["vehicle"]
    assert card["restriction"]["comment"] == PADS and card["restriction"]["forbid_rental_issue"]

    cashier, _ = hire(owner, s.cmp, "cash@example.com", grant("finance.payment.receive"))
    assert cashier.get(url).status_code == 403


def test_the_card_of_the_vehicle_and_its_findings(owner: Client, s: Scenario) -> None:
    """A card with a finding is not «created by mistake»; a duplicate merged into another card
    does not hide what is wrong; at the split of the merge the finding is assigned by hand."""
    listed = owner.get(f"/api/c/{s.cmp}/vehicles/{s.vehicle}").json()["vehicle"]
    assert listed["untouched"] is True
    finding = _found(owner, s)
    assert owner.get(f"/api/c/{s.cmp}/vehicles/{s.vehicle}").json()["vehicle"]["untouched"] is False

    main = VehicleCard.objects.get(pk=add_vehicle(owner, s, s.location, "Main"))
    source = VehicleCard.objects.get(pk=s.vehicle)
    VehicleCard.objects.filter(pk=source.id).update(state="merged", merged_into=main)
    url = f"/api/c/{s.cmp}/service/vehicles/{main.id}/findings"
    assert [f["id"] for f in owner.get(url).json()["findings"]] == [finding["id"]]
    row = owner.get(f"/api/c/{s.cmp}/service/findings").json()["findings"][0]
    assert (row["id"], row["vehicle_card_id"]) == (finding["id"], str(main.id))
    warned = owner.get(f"/api/c/{s.cmp}/rentals/vehicle-warnings/{main.id}").json()["warnings"]
    assert warned[0]["findings"] == [PADS]
    op = _op(owner, s, [], vehicle_card_id=str(main.id))
    work = _work(owner, s)
    done = _act(owner, s, finding, "work", operation_id=op["id"], work_id=work["id"])
    assert _done(done)["state"] == "in_work"

    stored = ServiceFinding.objects.get(pk=finding["id"])
    company_id, moment = stored.company_id, stored.created_at
    records = card_records.FINDINGS.since(company_id, source.id, moment)
    assert [(r["kind"], r["id"], r["label"], r["parent"]) for r in records] == [
        ("finding", finding["id"], PADS, None)
    ]
    ctx = CommandContext(actor=Actor(user_id=uuid4()), command="test", idempotency_key="k")
    card_records.FINDINGS.reassign(ctx, company_id, [stored.id], source, main)
    stored.refresh_from_db()
    assert stored.vehicle_card_id == main.id
