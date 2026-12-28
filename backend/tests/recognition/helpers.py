"""A service put into the socket of c4rsys.recognition: nothing is sent anywhere."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from decimal import Decimal
from typing import Any

from c4rsys.recognition import services
from c4rsys.recognition.services import Kind, Reply, Spent

SPENT = Spent("test-model", 1000, 100, Decimal("0.003"))


@contextmanager
def service(settings: Any, answer: Callable[[bytes, str], Any]) -> Iterator[None]:
    """`answer` gets the file and its type, and returns what the service read or raises."""

    def read(kind: Kind[Any], content: bytes, content_type: str) -> Reply:
        return Reply(answer(content, content_type), SPENT)

    services.register("test", read)
    settings.C4R_INVOICE_RECOGNITION = "test"
    try:
        yield
    finally:
        services._services.pop("test", None)
