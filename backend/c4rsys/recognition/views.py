"""HTTP API of the queue of documents (recognition/queue.py)."""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from c4rsys.accounts.middleware import require_user
from c4rsys.companies import services as companies
from c4rsys.companies.views import run_and_respond
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult
from c4rsys.platform.http import get_int, get_str, parse_json
from c4rsys.recognition import queue, services
from c4rsys.recognition.models import Job

MAX_VALUE = 1000


def _actor(request: HttpRequest, cmp: str) -> tuple[companies.CompanyContext, Actor]:
    user, session = require_user(request)
    context = companies.resolve_company(user, cmp, session.id)
    return context, companies.company_actor(user, context, session.id)


def _uuid(value: Any, name: str) -> UUID:
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise errors.validation_error(name) from exc


@require_http_methods(["GET", "POST"])
def job_list(request: HttpRequest, cmp: str) -> JsonResponse:
    """GET — whether documents are read at all, and the open jobs of the employee for one card.
    POST — one document more."""
    context, actor = _actor(request, cmp)
    if request.method == "GET":
        jobs = queue.open_jobs(
            context.company.id,
            actor.user_id,
            request.GET.get("target_type", ""),
            _uuid(request.GET.get("target_id"), "target_id"),
        )
        return JsonResponse(
            {"available": services.configured(), "recognitions": [_shown(actor, j) for j in jobs]}
        )
    data = parse_json(request)
    target_type = get_str(data, "target_type", max_length=20)
    task = queue.task_of(data.get("task"), target_type)
    target_id = _uuid(data.get("target_id"), "target_id")
    file_id = _uuid(data.get("file_id"), "file_id")
    file_name = get_str(data, "file_name", max_length=255, required=False)
    task.allow(actor, context.company.id, target_type, target_id)

    def handler(ctx: CommandContext) -> CommandResult:
        job = queue.put(ctx, context.company.id, task, target_type, target_id, file_id, file_name)
        return CommandResult(201, {"recognition": queue.payload(job, actor)})

    payload = {
        "task": task.code,
        "target_type": target_type,
        "target_id": str(target_id),
        "file_id": str(file_id),
        "file_name": file_name,
    }
    return run_and_respond(request, "recognition.queue", actor, payload, handler)


def _allowed(actor: Actor, job: Job) -> queue.Task:
    """The right is asked every time: it may have been taken away since."""
    task = queue.task_of(job.task, job.target_type)
    task.allow(actor, job.company_id, job.target_type, job.target_id)
    return task


def _shown(actor: Actor, job: Job) -> dict[str, Any]:
    _allowed(actor, job)
    return queue.payload(job, actor)


@require_GET
def job_detail(request: HttpRequest, cmp: str, job_id: UUID) -> JsonResponse:
    context, actor = _actor(request, cmp)
    job = queue.get(context.company.id, actor.user_id, job_id)
    return JsonResponse({"recognition": _shown(actor, job)})


def _checked(data: dict[str, Any]) -> queue.Checked:
    raw = data.get("groups")
    if not isinstance(raw, dict) or not all(
        isinstance(name, str)
        and isinstance(values, dict)
        and all(
            isinstance(k, str) and isinstance(v, str) and len(v) <= MAX_VALUE
            for k, v in values.items()
        )
        for name, values in raw.items()
    ):
        raise errors.validation_error("groups")
    groups = {
        name: {k: v.strip() for k, v in values.items()} for name, values in raw.items() if values
    }
    keep_file = data.get("keep_file") is True
    if not groups and not keep_file:
        raise errors.validation_error("groups", code="NOTHING_TO_CHANGE")
    return queue.Checked(groups, get_int(data, "expected_version"), keep_file)


@require_POST
def job_action(request: HttpRequest, cmp: str, job_id: UUID, action: str) -> JsonResponse:
    context, actor = _actor(request, cmp)
    job = queue.get(context.company.id, actor.user_id, job_id)
    if action not in ("retry", "cancel", "choose", "apply"):
        raise errors.not_found()
    if action != "cancel":
        _allowed(actor, job)
    checked = _checked(parse_json(request)) if action == "apply" else None
    variant = get_str(parse_json(request), "variant", max_length=10) if action == "choose" else ""

    def handler(ctx: CommandContext) -> CommandResult:
        locked = queue.get(context.company.id, actor.user_id, job_id, lock=True)
        if checked is not None:
            queue.apply(ctx, context.company, locked, checked)
        elif action == "choose":
            queue.choose(ctx, actor, locked, variant)
        elif action == "retry":
            queue.retry(ctx, locked)
        else:
            queue.cancel(ctx, locked)
        return CommandResult(200, {"recognition": queue.payload(locked, actor)})

    payload: dict[str, Any] = {"job_id": str(job_id)}
    if checked is not None:
        payload.update(checked.__dict__)
    if variant:
        payload["variant"] = variant
    return run_and_respond(request, f"recognition.{action}", actor, payload, handler)


@require_POST
def file_discard(request: HttpRequest, cmp: str, file_id: UUID) -> JsonResponse:
    """The employee has left the form or has taken another document: the file put only to be read
    is removed (customer's decision of 29.12.2026). One kept with a record stays."""
    context, actor = _actor(request, cmp)

    def handler(ctx: CommandContext) -> CommandResult:
        services.discard(context.company.id, actor.user_id, file_id)
        ctx.audit("recognition.file_discarded", object_type="stored_file", object_id=file_id)
        return CommandResult(200, {})

    payload = {"file_id": str(file_id)}
    return run_and_respond(request, "recognition.discard", actor, payload, handler)
