"""HTTP API of files: upload and reading."""

from __future__ import annotations

import hashlib
import re
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import BinaryIO
from uuid import UUID

from django.core.files.uploadedfile import UploadedFile
from django.http import FileResponse, HttpRequest, HttpResponse, JsonResponse, StreamingHttpResponse
from django.views.decorators.http import require_GET, require_POST

from c4rsys.accounts.middleware import require_user
from c4rsys.files import checks, pages, services, video
from c4rsys.files.models import StoredFile
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext, CommandResult, run_command
from c4rsys.platform.http import idempotency_key, respond
from c4rsys.platform.middleware import get_request_id


def _limit(purpose: str) -> int:
    if purpose in services.OFFICE_PURPOSES or purpose == services.INSPECTION_PHOTO:
        return services.MAX_PHOTO_BYTES
    if purpose == services.INSPECTION_VIDEO:
        return services.MAX_VIDEO_BYTES
    if purpose in services.DOCUMENT_PURPOSES:
        return services.MAX_DOCUMENT_BYTES
    return services.MAX_IMAGE_BYTES


def _content_type(purpose: str, data: bytes) -> str:
    if purpose in services.OFFICE_PURPOSES:
        return services.company_document_type(data)
    if purpose == services.INSPECTION_PHOTO:
        return services.inspection_photo_type(data)
    if purpose in services.DOCUMENT_PURPOSES:
        return services.document_type(data)
    if purpose == services.DOCUMENT_SIGNATURE:
        return services.signature_type(data)
    return services.image_type(data)


BLOCKING_CODES = {"FILE_TYPE_NOT_ALLOWED"}


def _checked_type(purpose: str, data: bytes, user_id: UUID, session_id: UUID) -> str:
    """The actual type allowed for the purpose, then the inspection of the content (§ 24.4.4).
    A dangerous or unsupported file is blocked and journaled; an empty or too large one is only
    explained (§ 10.4.2, § 18.1.3)."""
    try:
        content_type = _content_type(purpose, data)
    except errors.ApiError as exc:
        if exc.code in BLOCKING_CODES:
            services.record_blocked(
                purpose=purpose,
                uploaded_by=user_id,
                session_id=session_id,
                content=data,
                content_type="",
                reason="type_not_allowed",
            )
        raise
    reason = checks.inspect(content_type, data)
    if reason:
        services.record_blocked(
            purpose=purpose,
            uploaded_by=user_id,
            session_id=session_id,
            content=data,
            content_type=content_type,
            reason=reason,
        )
        raise errors.validation_error("file", code="FILE_BLOCKED", reason=reason)
    return content_type


def _file_body(item: StoredFile) -> dict[str, object]:
    return {
        "id": str(item.id),
        "content_type": item.content_type,
        "state": item.state,
        "duration_seconds": str(item.duration_seconds)
        if item.duration_seconds is not None
        else None,
    }


@require_POST
def upload(request: HttpRequest) -> JsonResponse:
    """Multipart field `file`, query `purpose`. The file is linked later by the command that
    uses it (profile photo, company logo, inspection)."""
    user, session = require_user(request)
    purpose = request.GET.get("purpose", "")
    # A signed document is made by the system only (decision П-1), never uploaded.
    if purpose not in StoredFile.Purpose.values or purpose == services.SIGNED_DOCUMENT:
        raise errors.validation_error("purpose")
    several = request.FILES.getlist("file")
    uploaded = several[0] if several else None
    if uploaded is None:
        raise errors.validation_error("file", code="FIELD_REQUIRED")
    limit = _limit(purpose)
    if len(several) > 1:
        # Several photos are the pages of one document (files/pages.py).
        if len(several) > pages.LIMITS.get(purpose, 1):
            raise errors.validation_error(
                "file", code="TOO_MANY_PAGES", max=pages.LIMITS.get(purpose, 1)
            )
        if sum(part.size or 0 for part in several) > limit:
            raise services.too_large(limit)
        data = pages.pdf([part.read() for part in several])
        if len(data) > limit:
            raise services.too_large(limit)
        # The PDF is made here of the photos alone: it has nothing to be inspected for.
        content_type = "application/pdf"
    else:
        if uploaded.size is not None and uploaded.size > limit:
            raise services.too_large(limit)
        if purpose == services.INSPECTION_VIDEO:
            return _upload_video(request, user.id, session.id, uploaded)
        data = uploaded.read()
        content_type = _checked_type(purpose, data, user.id, session.id)
    payload = {"purpose": purpose, "sha256": hashlib.sha256(data).hexdigest()}

    def handler(ctx: CommandContext) -> CommandResult:
        item = services.store(
            purpose=purpose, uploaded_by=user.id, content=data, content_type=content_type
        )
        # § 24.4.4: the check ran on the content before the command; nothing else is pending,
        # so the file leaves «checking» in the same transaction.
        services.checked(item)
        ctx.audit(
            "file.uploaded",
            object_type="stored_file",
            object_id=item.id,
            after={
                "purpose": purpose,
                "content_type": content_type,
                "size": item.size,
                "state": item.state,
            },
        )
        return CommandResult(201, {"file": _file_body(item)})

    return respond(
        run_command(
            command="file.upload",
            actor=Actor(user_id=user.id, session_id=session.id),
            idempotency_key=idempotency_key(request),
            payload=payload,
            handler=handler,
            request_id=get_request_id(request),
        )
    )


def _upload_video(
    request: HttpRequest, user_id: UUID, session_id: UUID, uploaded: UploadedFile[bytes]
) -> JsonResponse:
    """Decision В-8.1: the type and the duration are checked before the command; the original is
    kept until the server compresses it, outside the command's transaction (`video`)."""
    stream: BinaryIO = uploaded.file  # type: ignore[assignment]
    stream.seek(0)
    head = stream.read(16)
    try:
        content_type = services.inspection_video_type(head)
    except errors.ApiError as exc:
        if exc.code in BLOCKING_CODES:
            stream.seek(0)
            services.record_blocked(
                purpose=services.INSPECTION_VIDEO,
                uploaded_by=user_id,
                session_id=session_id,
                content=b"",
                content_type="",
                reason="type_not_allowed",
                size=uploaded.size or 1,
                sha256=video.digest(stream),
            )
        raise
    size = uploaded.size or 0
    if size <= 0:
        raise errors.validation_error("file", code="FIELD_REQUIRED")
    path = getattr(uploaded, "temporary_file_path", None)
    if path is not None:
        duration = video.probe(path())
    else:
        # A small upload stays in memory; ffprobe reads a temporary copy.
        with tempfile.NamedTemporaryFile(suffix=".video") as copy:
            stream.seek(0)
            copy.write(stream.read())
            copy.flush()
            duration = video.probe(Path(copy.name))
    sha256 = video.digest(stream)
    purpose = services.INSPECTION_VIDEO
    payload = {"purpose": purpose, "sha256": sha256}

    def handler(ctx: CommandContext) -> CommandResult:
        item = video.store_original(
            purpose=purpose,
            uploaded_by=user_id,
            stream=stream,
            size=size,
            sha256=sha256,
            content_type=content_type,
            duration=duration,
        )
        ctx.audit(
            "file.uploaded",
            object_type="stored_file",
            object_id=item.id,
            after={
                "purpose": purpose,
                "content_type": content_type,
                "size": size,
                "duration_seconds": duration,
                "state": item.state,
            },
        )
        return CommandResult(201, {"file": _file_body(item)})

    return respond(
        run_command(
            command="file.upload",
            actor=Actor(user_id=user_id, session_id=session_id),
            idempotency_key=idempotency_key(request),
            payload=payload,
            handler=handler,
            request_id=get_request_id(request),
        )
    )


RANGE = re.compile(r"bytes=(\d*)-(\d*)$")


def _chunks(handle: BinaryIO, length: int) -> Iterator[bytes]:
    with handle:
        while length > 0:
            chunk = handle.read(min(video.CHUNK, length))
            if not chunk:
                break
            length -= len(chunk)
            yield chunk


@require_GET
def download(request: HttpRequest, file_id: UUID) -> HttpResponse | StreamingHttpResponse:
    """The content inline; a byte range for playing a video in a phone's browser."""
    user, _session = require_user(request)
    item = services.readable(user.id, file_id)
    if item is None:
        raise errors.not_found()
    path, content_type = services.content_path(item)
    size = path.stat().st_size
    match = RANGE.match(request.headers.get("Range", "").strip())
    response: HttpResponse | StreamingHttpResponse
    whole = True
    if match and (match.group(1) or match.group(2)):
        first, last = match.group(1), match.group(2)
        if first:
            start = int(first)
            end = min(int(last), size - 1) if last else size - 1
        else:
            start = max(size - int(last), 0)
            end = size - 1
        if start > end or start >= size:
            response = HttpResponse(status=416)
            response["Content-Range"] = f"bytes */{size}"
            return response
        whole = start == 0
        handle = path.open("rb")
        handle.seek(start)
        response = StreamingHttpResponse(
            _chunks(handle, end - start + 1), status=206, content_type=content_type
        )
        response["Content-Range"] = f"bytes {start}-{end}/{size}"
        response["Content-Length"] = str(end - start + 1)
    elif item.purpose == services.INSPECTION_VIDEO:
        response = FileResponse(path.open("rb"), content_type=content_type)
        response["Content-Length"] = str(size)
    else:
        response = HttpResponse(path.read_bytes(), content_type=content_type)
    response["Accept-Ranges"] = "bytes"
    response["Cache-Control"] = "private, max-age=86400"
    services.safe_headers(response, content_type)
    if whole:
        # § 24.4.1: a read of a document's file is journaled by its module (once per reading,
        # not per byte range).
        services.read_hooks(user.id, item, "download")
    return response


@require_GET
def details(request: HttpRequest, file_id: UUID) -> JsonResponse:
    """The state of a file, so a page may wait for a video to be compressed."""
    user, _session = require_user(request)
    item = services.readable(user.id, file_id)
    if item is None:
        raise errors.not_found()
    return JsonResponse({"file": _file_body(item)})
