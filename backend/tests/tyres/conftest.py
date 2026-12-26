"""A company of the tyre fitting only: neither a rental nor a service works in it (§ 25.8.1)."""

from collections.abc import Iterator
from datetime import datetime
from types import SimpleNamespace
from unittest import mock

import pytest
from django.test import Client

from c4rsys.tyres import views as views_module
from c4rsys.tyres import visits as visits_module
from tests.accounts.helpers import CODE
from tests.companies.helpers import named_user
from tests.tyres.helpers import NOW, Clock, Shop, build


@pytest.fixture(autouse=True)
def fixed_code() -> Iterator[None]:
    with mock.patch("c4rsys.accounts.security.generate_code", return_value=CODE):
        yield


@pytest.fixture(autouse=True)
def clock() -> Iterator[Clock]:
    """The present moment of the visits; a test moves it."""
    current = Clock(NOW)

    def now() -> datetime:
        return current.now

    fake = SimpleNamespace(now=now, localdate=lambda: current.now.date())
    with (
        mock.patch.object(visits_module, "timezone", fake),
        mock.patch.object(views_module, "timezone", fake),
    ):
        yield current


@pytest.fixture
def owner(client: Client) -> Client:
    named_user(client)
    return client


@pytest.fixture
def s(owner: Client) -> Shop:
    return build(owner)
