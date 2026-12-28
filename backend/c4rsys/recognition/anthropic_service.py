"""Claude of Anthropic as the service that reads documents (customer's decision of 21.11.2026).
The platform pays for it: the key is the platform's, `ANTHROPIC_API_KEY` of the environment, and
without it the service is not registered at all.

The file goes to Anthropic as it is — a picture or a PDF — with the instruction of its kind; the
answer is held to the schema of the kind by the structured output of the API."""

import base64
import json
import os
import re
import time
from decimal import Decimal
from typing import TYPE_CHECKING, Any, cast

from django.conf import settings

from c4rsys.recognition import services
from c4rsys.recognition.services import Kind, Outcome, Reply, ServiceError, Spent

if TYPE_CHECKING:
    from anthropic.types import Message, MessageParam, OutputConfigParam

NAME = "anthropic"
IMAGES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
PDF = "application/pdf"
TEXT = "text/plain"
# A request is answered within a web request of the employee, and gunicorn waits 120 s. The second
# try is made only after a quick failure, and both together stay within this time.
TIMEOUT_SECONDS = 90.0
RETRY_WITHIN_SECONDS = 20.0
PAUSE_SECONDS = 1.0
MAX_TOKENS = 16000
# USD for a million tokens, in and out: the prices of Anthropic on 28.12.2026.
PRICES = {
    "claude-haiku-5-5": (Decimal("0.1"), Decimal("0.5")),
    "claude-sonnet-5-6": (Decimal(2), Decimal(10)),
    "claude-opus-5-5": (Decimal(4), Decimal(20)),
    "claude-opus-5-6": (Decimal(4), Decimal(20)),
}
# An empty balance and a reached limit of spending come as wrong requests told by their text.
MONEY = re.compile(r"credit balance|usage limits?|billing", re.I)
FILE = re.compile(r"image|pdf|document|page", re.I)


def cost(model: str, input_tokens: int, output_tokens: int) -> Decimal | None:
    if model not in PRICES:
        return None
    price_in, price_out = PRICES[model]
    total = (input_tokens * price_in + output_tokens * price_out) / 1_000_000
    return total.quantize(Decimal("0.000001"))


def _schema(node: Any) -> Any:
    """The schema of a kind in the form the structured output takes: a list of types becomes
    `anyOf`."""
    if isinstance(node, list):
        return [_schema(v) for v in node]
    if not isinstance(node, dict):
        return node
    out = {k: _schema(v) for k, v in node.items()}
    if isinstance(node.get("type"), list):
        del out["type"]
        out["anyOf"] = [{"type": kind} for kind in node["type"]]
    return out


def _file(content: bytes, content_type: str) -> dict[str, Any]:
    if content_type == TEXT:
        return {"type": "text", "text": content.decode()}
    if content_type in IMAGES:
        kind = "image"
    elif content_type == PDF:
        kind = "document"
    else:
        raise ServiceError(Outcome.FILE, f"the type {content_type} is not read")
    data = base64.standard_b64encode(content).decode("ascii")
    return {"type": kind, "source": {"type": "base64", "media_type": content_type, "data": data}}


def _failure(exc: Exception) -> ServiceError:
    """What a failure of the SDK means. The message of Anthropic is not passed on: only its
    status and type are."""
    import anthropic

    if isinstance(exc, anthropic.APIConnectionError):
        return ServiceError(Outcome.BUSY, type(exc).__name__)
    if not isinstance(exc, anthropic.APIStatusError):
        return ServiceError(Outcome.UNAVAILABLE, type(exc).__name__, alarm=True)
    status = exc.status_code
    named = f"{status} {exc.type or ''}".strip()
    if status in (401, 402, 403, 404) or MONEY.search(exc.message):
        return ServiceError(Outcome.UNAVAILABLE, f"{named}: key, balance or model", alarm=True)
    if status in (408, 409, 429) or status >= 500:
        return ServiceError(Outcome.BUSY, named)
    if status == 413 or FILE.search(exc.message):
        return ServiceError(Outcome.FILE, named)
    # The request itself is wrong: a defect of ours.
    return ServiceError(Outcome.UNAVAILABLE, f"{named}: a wrong request", alarm=True)


def read(kind: Kind[Any], content: bytes, content_type: str) -> Reply:
    import anthropic

    message = {
        "role": "user",
        "content": [_file(content, content_type), {"type": "text", "text": "Read this document."}],
    }
    output = {"format": {"type": "json_schema", "schema": _schema(kind.schema)}}
    model = settings.C4R_ANTHROPIC_MODEL
    started = time.monotonic()
    tokens = [0, 0]

    def spent() -> Spent:
        return Spent(model, tokens[0], tokens[1], cost(model, tokens[0], tokens[1]))

    def ask() -> "Message":
        client = anthropic.Anthropic(
            timeout=TIMEOUT_SECONDS - (time.monotonic() - started), max_retries=0
        )
        return client.messages.create(
            model=model,
            max_tokens=MAX_TOKENS,
            system=kind.instruction,
            messages=[cast("MessageParam", message)],
            output_config=cast("OutputConfigParam", output),
        )

    for attempt in (1, 2):
        # Whether the same request may end otherwise.
        again = False
        try:
            response = ask()
        except anthropic.AnthropicError as exc:
            failure = _failure(exc)
            again = failure.outcome == Outcome.BUSY
        else:
            tokens[0] += response.usage.input_tokens
            tokens[1] += response.usage.output_tokens
            if response.stop_reason == "end_turn":
                text = "".join(b.text for b in response.content if b.type == "text")
                try:
                    return Reply(json.loads(text), spent())
                except json.JSONDecodeError:
                    failure = ServiceError(Outcome.UNREADABLE, "the answer is not JSON")
            else:
                # A refusal or an answer cut by the limit does not hold to the schema.
                failure = ServiceError(Outcome.UNREADABLE, f"stopped: {response.stop_reason}")
            again = str(response.stop_reason) == "schema_enforcement_failed"
        if attempt == 2 or not again or time.monotonic() - started > RETRY_WITHIN_SECONDS:
            break
        time.sleep(PAUSE_SECONDS)
    raise ServiceError(failure.outcome, str(failure), spent=spent(), alarm=failure.alarm)


def register() -> None:
    if os.environ.get("ANTHROPIC_API_KEY"):
        services.register(NAME, read)
