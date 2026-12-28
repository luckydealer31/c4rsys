"""The data of the tyre fitting for the applications of a company (ТЗ § 25.7.5; customer's remark
of 28.12.2026)."""

import pytest
from django.test import Client

from c4rsys.appdata.catalog import BY_NAME
from tests.appdata.helpers import add_app, check_codes, items, make_key
from tests.tyres.conftest import clock, fixed_code, owner, s
from tests.tyres.helpers import Shop, taken

__all__ = ["clock", "fixed_code", "owner", "s"]

pytestmark = pytest.mark.django_db


def test_visit(owner: Client, s: Shop) -> None:
    works = [{"work_id": s.works["balance"], "quantity": 4}]
    visit = taken(owner, s, works=works, surcharge_ids=[s.marks["runflat"]])
    shown = make_key(owner, s.cmp, add_app(owner, s.cmp, ["tyres"]))
    check_codes(shown, BY_NAME["tyres"])
    [record] = items(shown, "tyres")
    assert record["tyres.id"] == visit["id"] and record["tyres.state"] == "waiting"
    assert record["tyres.vehicle_type"] == "Car" and record["tyres.radius"] == "16"
    assert record["tyres.special"] == ["RunFlat"] and record["tyres.location"] == "Phuket"
    # Four wheels at 100 and 20 percent for RunFlat.
    price = {"amount": "480.00", "currency": "THB"}
    assert record["tyres.works"] == [
        {"name": "Balancing", "radius": "16", "quantity": 4, "state": "planned", "price": price}
    ]
    assert record["tyres.total"] == [price]
    assert items(shown, "tyres", state="done") == []


def test_visit_without_prices(owner: Client, s: Shop) -> None:
    taken(owner, s)
    app = add_app(owner, s.cmp, {"tyres": ["tyres.number", "tyres.works"]})
    [record] = items(make_key(owner, s.cmp, app), "tyres")
    assert list(record) == ["tyres.id", "tyres.number", "tyres.works"]
    assert "THB" not in str(record) and "1000" not in str(record)
