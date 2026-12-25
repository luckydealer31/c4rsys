"""The intake of a vehicle by its plate (customer's decision of 25.12.2026; ТЗ § 8.1.2, § 16.2.7,
§ 16.2.8): the plate finds the vehicle, its client and its earlier visits; what is not found is
entered in the same window; the vehicle is accepted at once.

* One command makes all of it — the client, the vehicle, the operation and the acceptance — or
  nothing: a refusal of the acceptance leaves no empty card behind.
* A vehicle that has an appointment is accepted by that operation, not by a new one (§ 16.2.7).
* A vehicle entered here is a client one: own and managed vehicles are made in the garage, with
  their location (§ 8.1.3).
* The moment of the acceptance is the present one; another moment is set on the page of the
  operation. PROPOSAL (agent).
"""

from collections.abc import Iterable
from dataclasses import dataclass, replace
from uuid import UUID

from django.utils import timezone

from c4rsys.companies.models import Company
from c4rsys.fleet import owners
from c4rsys.fleet import services as fleet
from c4rsys.fleet.models import VehicleCard, VehicleOwnerClaim
from c4rsys.parties import owner_cards
from c4rsys.parties import services as clients
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service import operations
from c4rsys.service.models import OPEN_STATES, ServiceJob, ServiceOperation

Op = ServiceOperation.State


@dataclass(frozen=True)
class Intake:
    location_id: UUID
    reason: str
    post_id: UUID | None = None
    work_ids: tuple[UUID, ...] = ()
    set_ids: tuple[UUID, ...] = ()
    vehicle_card_id: UUID | None = None
    new_vehicle: fleet.NewVehicle | None = None
    client_id: UUID | None = None
    new_client: owner_cards.NewCard | None = None
    internal: bool = False


def visits(company_id: UUID, card_ids: Iterable[UUID]) -> dict[UUID, list[ServiceOperation]]:
    """The operations of the vehicles, the last first; a cancelled one was no visit."""
    found: dict[UUID, list[ServiceOperation]] = {}
    for op in (
        operations.operations_of(company_id)
        .filter(vehicle_card_id__in=list(card_ids))
        .exclude(state=Op.CANCELLED)
        .select_related("order")
        .order_by("-number")
    ):
        found.setdefault(op.vehicle_card_id, []).append(op)
    return found


def is_current(op: ServiceOperation) -> bool:
    """An appointment, or a vehicle that is in the service now. An operation opened again after
    its finish holds no vehicle (§ 16.8.2): it stays an earlier visit."""
    return op.state in OPEN_STATES and op.finished_at is None


def _not_here_yet(company_id: UUID, card_id: UUID) -> None:
    """A vehicle in the service is not accepted a second time: two employees may stand at the
    gate, or it is in a location the employee does not see. The card is locked before."""
    busy = operations.vehicle_busy(company_id, card_id)
    if busy:
        raise errors.business_rule("VEHICLE_BUSY", reasons=busy)


def works_of(operation_ids: Iterable[UUID]) -> dict[UUID, list[str]]:
    """What was done at each visit."""
    found: dict[UUID, list[str]] = {}
    for job in ServiceJob.objects.filter(
        operation_id__in=list(operation_ids), state=ServiceJob.State.DONE
    ).order_by("created_at", "id"):
        found.setdefault(job.operation_id, []).append(str(job.snapshot.get("name", "")))
    return found


def client_of(card: VehicleCard, earlier: list[ServiceOperation]) -> UUID | None:
    """The client to offer for the vehicle: the one of its last visit, or the client named as the
    owner in its card. PROPOSAL (agent): the employee sees the name and may choose another."""
    for op in earlier:
        if op.order.client_id is not None:
            return clients.main_card_id(card.company_id, op.order.client_id)
    claim = card.owner_claims.order_by("-created_at").first()
    if claim is None or claim.client_id is None:
        return None
    return clients.main_card_id(card.company_id, claim.client_id)


def take_in(ctx: CommandContext, company: Company, data: Intake) -> ServiceOperation:
    """A new operation with the vehicle accepted."""
    client_id = data.client_id
    if data.new_client is not None:
        client_id = owner_cards.create(ctx, company, owner_cards.CLIENT, data.new_client).id
    card_id = data.vehicle_card_id
    if data.new_vehicle is not None:
        # § 8.1.2: the client who brought it is named as its owner; the card lets it be changed.
        owner = owners.Owner(kind=VehicleOwnerClaim.Kind.NONE)
        if client_id is not None:
            owner = owners.Owner(kind=VehicleOwnerClaim.Kind.CLIENT, client_id=client_id)
        card_id = fleet.create_vehicle(ctx, company, replace(data.new_vehicle, owner=owner)).id
    if card_id is None:
        raise errors.validation_error("vehicle_card_id", code="FIELD_REQUIRED")
    fleet.lock_card(company.id, card_id)
    _not_here_yet(company.id, card_id)
    op = operations.create_operation(
        ctx,
        company,
        operations.NewOperation(
            vehicle_card_id=card_id,
            location_id=data.location_id,
            counterparty_id=None,
            reason=data.reason,
            order_id=None,
            client_id=client_id,
            internal=data.internal,
            plan=operations.Plan(None, None, None),
            work_ids=data.work_ids,
            set_ids=data.set_ids,
        ),
    )
    return operations.accept(ctx, op, timezone.now(), data.post_id)


def by_appointment(
    ctx: CommandContext,
    company_id: UUID,
    operation_id: UUID,
    expected_version: int,
    post_id: UUID | None,
) -> ServiceOperation:
    """§ 16.2.7: the vehicle came by its appointment."""
    op = operations.locked_operation(company_id, operation_id, expected_version)
    _not_here_yet(company_id, op.vehicle_card_id)
    return operations.accept(ctx, op, timezone.now(), post_id)
