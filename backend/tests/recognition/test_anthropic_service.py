"""Claude as the service that reads documents (customer's decision of 21.11.2026). Nothing is sent
anywhere: the client of the SDK is replaced."""

import base64
import json
from collections.abc import Iterator
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import anthropic
import httpx2
import pytest

from c4rsys.recognition import anthropic_service, services
from c4rsys.recognition.services import Outcome, Reply, ServiceError
from c4rsys.warehouse import recognition as invoices

# The fixture below puts its own client in the place of the real one.
CLIENT = anthropic.Anthropic
ANSWER = {"supplier_name": "Phuket Parts Co", "lines": []}


def _response(text: str = json.dumps(ANSWER), stop: str = "end_turn") -> Any:
    return SimpleNamespace(
        stop_reason=stop,
        content=[SimpleNamespace(type="text", text=text)],
        usage=SimpleNamespace(input_tokens=3000, output_tokens=500),
    )


def _refusal(status: int, kind: str, message: str) -> anthropic.APIStatusError:
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    body = {"type": "error", "error": {"type": kind, "message": message}}
    client = CLIENT(api_key="test")
    return client._make_status_error(
        message, body=body, response=httpx2.Response(status, request=request, json=body)
    )


@pytest.fixture
def claude(monkeypatch: pytest.MonkeyPatch, settings: Any) -> Iterator[dict[str, Any]]:
    """The client of the SDK: it keeps what it was asked and gives `box["responses"]` in turn,
    the last one again and again."""
    box: dict[str, Any] = {"responses": [_response()], "asked": [], "options": []}

    class Messages:
        def create(self, **asked: Any) -> Any:
            box["asked"].append(asked)
            answers = box["responses"]
            answer = answers.pop(0) if len(answers) > 1 else answers[0]
            if isinstance(answer, Exception):
                raise answer
            return answer

    def client(**options: Any) -> Any:
        box["options"].append(options)
        return SimpleNamespace(messages=Messages())

    monkeypatch.setattr(anthropic, "Anthropic", client)
    monkeypatch.setattr(anthropic_service, "PAUSE_SECONDS", 0)
    settings.C4R_ANTHROPIC_MODEL = "claude-sonnet-5-6"
    yield box


def _read(content: bytes = b"picture", content_type: str = "image/jpeg") -> Reply:
    return anthropic_service.read(invoices.KIND, content, content_type)


def _failure() -> ServiceError:
    with pytest.raises(ServiceError) as failure:
        _read()
    return failure.value


def test_a_picture_is_sent_and_the_answer_is_priced(claude: dict[str, Any]) -> None:
    reply = _read()
    assert reply.answer == ANSWER
    # 3000 tokens in at 2 USD and 500 out at 10 USD for a million.
    assert (reply.spent.input_tokens, reply.spent.output_tokens) == (3000, 500)
    assert reply.spent.cost_usd == Decimal("0.011")
    asked = claude["asked"][0]
    assert asked["model"] == "claude-sonnet-5-6"
    assert asked["system"] == invoices.INSTRUCTION
    file = asked["messages"][0]["content"][0]
    assert file["type"] == "image"
    assert file["source"]["media_type"] == "image/jpeg"
    assert base64.standard_b64decode(file["source"]["data"]) == b"picture"
    # The answer is held to the schema, and the schema has no list of types left.
    schema = asked["output_config"]["format"]["schema"]
    assert asked["output_config"]["format"]["type"] == "json_schema"
    assert schema["properties"]["supplier_name"] == {"type": "string"}
    assert anthropic_service._schema({"type": ["string", "null"]}) == {
        "anyOf": [{"type": "string"}, {"type": "null"}]
    }
    assert '"type": [' not in json.dumps(schema)
    assert schema["properties"]["lines"]["items"]["additionalProperties"] is False
    # The SDK does not repeat by itself: its second try would outlive the worker (120 s).
    assert claude["options"][0]["timeout"] <= 90
    assert claude["options"][0]["max_retries"] == 0


def test_the_price_of_an_unknown_model_is_not_made_up(
    claude: dict[str, Any], settings: Any
) -> None:
    settings.C4R_ANTHROPIC_MODEL = "claude-next"
    assert _read().spent.cost_usd is None


def test_a_pdf_goes_as_a_document_and_another_file_does_not_go(claude: dict[str, Any]) -> None:
    _read(b"%PDF-1.7", "application/pdf")
    file = claude["asked"][0]["messages"][0]["content"][0]
    assert (file["type"], file["source"]["media_type"]) == ("document", "application/pdf")
    with pytest.raises(ServiceError) as failure:
        _read(b"PK", "application/zip")
    assert failure.value.outcome == Outcome.FILE
    assert len(claude["asked"]) == 1


@pytest.mark.parametrize("stop", ["refusal", "max_tokens"])
def test_a_stopped_answer_is_a_failure_that_is_paid(claude: dict[str, Any], stop: str) -> None:
    claude["responses"] = [_response(stop=stop)]
    failure = _failure()
    assert (failure.outcome, failure.alarm) == (Outcome.UNREADABLE, False)
    assert failure.spent.cost_usd == Decimal("0.011")
    assert len(claude["asked"]) == 1


def test_an_answer_out_of_the_schema_is_asked_once_more(claude: dict[str, Any]) -> None:
    claude["responses"] = [_response(stop="schema_enforcement_failed"), _response()]
    # Both requests are paid.
    assert _read().spent.cost_usd == Decimal("0.022")


@pytest.mark.parametrize(
    ("status", "kind", "message", "outcome", "alarm"),
    [
        (401, "authentication_error", "invalid x-api-key", Outcome.UNAVAILABLE, True),
        (402, "billing_error", "Payment required", Outcome.UNAVAILABLE, True),
        (
            400,
            "invalid_request_error",
            "Your credit balance is too low to access the API",
            Outcome.UNAVAILABLE,
            True,
        ),
        (404, "not_found_error", "model: claude-x", Outcome.UNAVAILABLE, True),
        (400, "invalid_request_error", "output_config: bad schema", Outcome.UNAVAILABLE, True),
        (400, "invalid_request_error", "Could not process image", Outcome.FILE, False),
        (413, "request_too_large", "Request exceeds the size", Outcome.FILE, False),
        (429, "rate_limit_error", "Too many requests", Outcome.BUSY, False),
        (529, "overloaded_error", "Overloaded", Outcome.BUSY, False),
        (500, "api_error", "Internal server error", Outcome.BUSY, False),
    ],
)
def test_the_reasons_of_a_refusal(
    claude: dict[str, Any],
    status: int,
    kind: str,
    message: str,
    outcome: Outcome,
    alarm: bool,
) -> None:
    claude["responses"] = [_refusal(status, kind, message)]
    failure = _failure()
    assert (failure.outcome, failure.alarm) == (outcome, alarm)
    # The words of the service do not go to the log.
    assert message not in str(failure)
    # Only what may pass by itself is asked again, once.
    assert len(claude["asked"]) == (2 if outcome == Outcome.BUSY else 1)


def test_a_silent_service_is_not_asked_again(
    claude: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """A try that took long is the last one: two of them would outlive the worker."""
    clock = iter([0.0, 0.0, 90.0, 90.0, 90.0])
    fake = SimpleNamespace(monotonic=lambda: next(clock), sleep=lambda seconds: None)
    monkeypatch.setattr(anthropic_service, "time", fake)
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    claude["responses"] = [anthropic.APITimeoutError(request=request)]
    assert _failure().outcome == Outcome.BUSY
    assert len(claude["asked"]) == 1


def test_a_failure_that_passes_is_not_noticed(claude: dict[str, Any]) -> None:
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    claude["responses"] = [anthropic.APIConnectionError(request=request), _response()]
    assert _read().answer == ANSWER


def test_without_the_key_the_service_is_not_registered(
    monkeypatch: pytest.MonkeyPatch, settings: Any
) -> None:
    monkeypatch.setattr(services, "_services", {})
    settings.C4R_INVOICE_RECOGNITION = "anthropic"
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    anthropic_service.register()
    assert not services.configured()
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    anthropic_service.register()
    assert services.configured()


def test_a_text_is_sent_as_text() -> None:
    block = anthropic_service._file("Марка".encode(), "text/plain")
    assert block == {"type": "text", "text": "Марка"}
