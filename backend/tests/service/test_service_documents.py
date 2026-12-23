"""Starting templates of a service and of a preliminary order with a service (ТЗ § 12.1.6,
§ 16.7.6, § 18.1.11; customer's request of 23.12.2026)."""

from decimal import Decimal

import pytest
from django.test import Client

from c4rsys.documents import fields
from c4rsys.orders import services as orders
from c4rsys.orders.models import Order
from tests.companies.helpers import key
from tests.documents.test_starters import _made
from tests.orders.test_order_actions import _create, _propose
from tests.rentals.scenario import Scenario
from tests.service.test_service import _at, _do, _done, _ok, _op, _work

pytestmark = pytest.mark.django_db


def test_estimate_by_line_is_the_estimate_of_the_order(owner: Client, s: Scenario) -> None:
    data = _create(owner, s, client_id=s.client, preliminary=True).json()["order"]
    _propose(owner, s, data["id"])
    _op(owner, s, [_work(owner, s)["id"]], order_id=data["id"])
    order = Order.objects.get(pk=data["id"])
    lines = fields._estimate_lines(order.company_id, order.id)
    totals: dict[str, Decimal] = {}
    for _, _, currency, amount in lines:
        totals[currency] = totals.get(currency, Decimal(0)) + amount
    assert len(lines) == 2 and totals == orders.estimated_of(order)


def test_documents_of_a_service(owner: Client, s: Scenario) -> None:
    setting = owner.put(
        f"/api/c/{s.cmp}/service-act-setting",
        data={"expected_version": 0, "act_required": True, "act_signed": False},
        content_type="application/json",
        headers=key(),
    )
    assert setting.status_code == 200, setting.content
    work = _work(owner, s)
    op = _ok(_do(owner, s, _op(owner, s, [work["id"]]), "accept", accepted_at=_at(-3)))
    for code in ("service_contract", "service_task"):
        assert work["name"] in _made(owner, s, code, op["id"])
    op = _ok(_do(owner, s, _done(owner, s, op), "finish"))

    def conditions() -> list[str]:
        order = owner.get(f"/api/c/{s.cmp}/orders/{op['order_id']}").json()["order"]
        return [c["condition"] for c in order["closing_conditions"]]

    # § 16.7.6: neither the agreement nor the assignment is taken for the act of completed works.
    assert "service_act_missing" in conditions()
    assert work["name"] in _made(owner, s, "work_act", op["id"])
    assert "service_act_missing" not in conditions()
