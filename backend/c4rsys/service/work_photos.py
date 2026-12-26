"""Photos of a done work (§ 16.4.3, § 23.2.4): the executor adds them with the result. They are
seen by the employees who see the operation, and not by the client (customer's decision of
26.12.2026)."""

from collections.abc import Iterable
from uuid import UUID

from c4rsys.files import services as files
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.service.models import ServiceJob, ServiceJobPhoto

# PROPOSAL (agent): as many as a finding has.
PHOTOS_MAX = 10


def attach(ctx: CommandContext, job: ServiceJob, photos: tuple[UUID, ...]) -> None:
    if len(set(photos)) != len(photos):
        raise errors.validation_error("photos", code="FILE_REPEATED")
    if len(photos) > PHOTOS_MAX:
        raise errors.validation_error("photos", code="TOO_MANY_PHOTOS", max=PHOTOS_MAX)
    # A work done once more after its correction keeps the photos it has.
    start = ServiceJobPhoto.objects.filter(job=job).count()
    for position, file_id in enumerate(photos, start):
        files.usable(
            file_id,
            purpose=files.WORK_PHOTO,
            user_id=ctx.actor.user_id,
            company_id=job.company_id,
        )
        if ServiceJobPhoto.objects.filter(file_id=file_id).exists():
            raise errors.validation_error("photos", code="FILE_NOT_USABLE")
        files.attach_to_company(file_id, job.company_id)
        ServiceJobPhoto.objects.create(
            company_id=job.company_id, job=job, file_id=file_id, position=position
        )


def of_jobs(job_ids: Iterable[UUID]) -> dict[UUID, list[str]]:
    found: dict[UUID, list[str]] = {}
    for photo in ServiceJobPhoto.objects.filter(job_id__in=list(job_ids)).order_by("position"):
        found.setdefault(photo.job_id, []).append(str(photo.file_id))
    return found


def job_of(company_id: UUID, file_id: UUID) -> ServiceJob | None:
    photo = (
        ServiceJobPhoto.objects.select_related("job__operation")
        .filter(company_id=company_id, file_id=file_id)
        .first()
    )
    return photo.job if photo is not None else None
