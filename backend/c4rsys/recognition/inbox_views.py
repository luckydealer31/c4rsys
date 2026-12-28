"""HTTP API of the documents uploaded without saying what they are (recognition/inbox.py)."""

from typing import Any
from uuid import UUID

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_http_methods, require_POST

from c4rsys.companies.views import run_and_respond
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext, CommandResult
from c4rsys.platform.http import get_str, parse_json
from c4rsys.recognition import inbox, queue, services
from c4rsys.recognition.views import _actor, _uuid


@require_http_methods(["GET", "POST"])
def document_list(request: HttpRequest, cmp: str) -> JsonResponse:
    """GET — the open documents of the employee with what is offered; `?count=1` — only how many
    wait. POST — one document more."""
    context, actor = _actor(request, cmp)
    company_id = context.company.id
    if request.method == "GET":
        head = {
            "available": services.configured(),
            "waiting": inbox.waiting(company_id, actor.user_id),
        }
        if request.GET.get("count"):
            return JsonResponse(head)
        jobs = inbox.open_documents(company_id, actor.user_id)
        return JsonResponse(
            {
                **head,
                "kinds": list(inbox.KINDS),
                "documents": [inbox.payload(j, actor) for j in jobs],
            }
        )
    data = parse_json(request)
    file_id = _uuid(data.get("file_id"), "file_id")
    file_name = get_str(data, "file_name", max_length=255, required=False)

    def handler(ctx: CommandContext) -> CommandResult:
        job = queue.put(ctx, company_id, inbox.TASK, inbox.TARGET, company_id, file_id, file_name)
        return CommandResult(201, {"document": inbox.payload(job, actor)})

    payload = {"file_id": str(file_id), "file_name": file_name}
    return run_and_respond(request, "recognition.inbox", actor, payload, handler)


@require_POST
def document_action(request: HttpRequest, cmp: str, job_id: UUID, action: str) -> JsonResponse:
    """`kind` — the employee names the kind; `act` — an offered action is begun; `retry` — the
    document is read again; `close` — the employee is done with it."""
    context, actor = _actor(request, cmp)
    if action not in ("kind", "act", "retry", "close"):
        raise errors.not_found()
    inbox.get(context.company.id, actor.user_id, job_id)
    data = parse_json(request) if action in ("kind", "act") else {}
    given: dict[str, Any] = {}
    if action == "kind":
        given = {"kind": get_str(data, "kind", max_length=30)}
    elif action == "act":
        raw = data.get("target_id")
        given = {
            "action": get_str(data, "action", max_length=30),
            "target_type": get_str(data, "target_type", max_length=20, required=False),
            "target_id": _uuid(raw, "target_id") if raw else None,
        }

    def handler(ctx: CommandContext) -> CommandResult:
        job = inbox.get(context.company.id, actor.user_id, job_id, lock=True)
        file_id = None
        if action == "kind":
            inbox.set_kind(ctx, job, given["kind"])
        elif action == "act":
            step = inbox.act(ctx, job, given["action"], given["target_type"], given["target_id"])
            file_id = str(step.file_id)
        elif action == "retry":
            queue.retry(ctx, job)
        else:
            inbox.close(ctx, job)
        return CommandResult(200, {"document": inbox.payload(job, actor), "file_id": file_id})

    payload = {"job_id": str(job_id), **{k: str(v) if v else None for k, v in given.items()}}
    return run_and_respond(request, f"recognition.inbox_{action}", actor, payload, handler)
