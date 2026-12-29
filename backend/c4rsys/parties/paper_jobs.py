"""Documents read into a card of a person or a company that exists already (ТЗ § 25.9.4, stage 3):
a passport, both sides of a licence, a paper of a registration, a contract — any that names them.
The employee checks what was read (recognition/queue.py), and the card is changed as by hand; the
photo is kept with it when the employee chooses so."""

from datetime import date
from typing import Any
from uuid import UUID

from django.utils import timezone

from c4rsys.companies import access
from c4rsys.companies.models import Company
from c4rsys.parties import counterparties, extended, papers, recognition, services
from c4rsys.parties.models import ClientCard, Counterparty
from c4rsys.platform import errors
from c4rsys.platform.commands import Actor, CommandContext
from c4rsys.recognition import queue
from c4rsys.recognition.models import Job
from c4rsys.recognition.queue import Checked, Group, Review, Task, field_read

NAMES = {"last_name": 150, "first_name": 150, "middle_name": 150}
PERSON = (*NAMES, "birth_date", "registration_address")
COMPANY = (
    "company_name",
    "legal_form",
    "registration_number",
    "tax_number",
    "country",
    "legal_address",
    "director_name",
)
DOCUMENTS = {
    "id_document": ("type", "number", "country", "issued_on", "expires_on", "issued_by"),
    "driver_license": (
        "number",
        "categories",
        "country",
        "issued_on",
        "expires_on",
        "issued_by",
    ),
}


def _card(company_id: UUID, target_type: str, target_id: UUID) -> ClientCard | Counterparty:
    if target_type == "client":
        return services.get_client(company_id, target_id)
    return counterparties.get(company_id, target_id, target_type)


def allow(actor: Actor, company_id: UUID, target_type: str, target_id: UUID) -> None:
    rights = access.RightsResolver()
    seen = ("client.find", "client.list") if target_type == "client" else (f"{target_type}.view",)
    if not any(rights.has_permission(actor, p) for p in seen):
        raise errors.permission_denied(seen[0])
    if not rights.has_permission(actor, f"{target_type}.edit"):
        raise errors.permission_denied(f"{target_type}.edit")
    _card(company_id, target_type, target_id)


def _shown(value: Any) -> str:
    if isinstance(value, list):
        return ", ".join(value)
    if isinstance(value, date):
        return value.isoformat()
    return "" if value is None else str(value)


def _bare(number: Any) -> str:
    return "".join(str(number or "").split()).casefold()


def _is_of(card: ClientCard | Counterparty, party: dict[str, Any]) -> bool:
    """The document names the one of the card: by the name, or by a number of a company."""
    read = party["card"]
    if card.kind == "person":
        last = read.get("last_name", "").casefold()
        if not last or last != card.last_name.casefold():
            return False
        first = read.get("first_name", "").casefold()
        return not first or not card.first_name or first == card.first_name.casefold()
    if any(
        _bare(read.get(key)) and _bare(read.get(key)) == _bare(getattr(card, key))
        for key in ("tax_number", "registration_number")
    ):
        return True
    return bool(_bare(card.company_name)) and _bare(read["company_name"]) == _bare(
        card.company_name
    )


def _title(party: dict[str, Any]) -> str:
    read = party["card"]
    names = ("last_name", "first_name", "middle_name") if party["kind"] == "person" else ()
    name = " ".join(filter(None, [read.get(k, "") for k in names])) or read.get("company_name", "")
    return " — ".join(filter(None, [party["role"], name]))


def _party(card: ClientCard | Counterparty, parties: list[dict[str, Any]], chosen: str) -> str:
    """The number of the one whose data are shown: the chosen by the employee, the only one of the
    document, the only one named as the card; nothing — the employee has to choose."""
    fit = {str(n): p for n, p in enumerate(parties) if p["kind"] == card.kind}
    if chosen in fit:
        return chosen
    if len(fit) > 1:
        fit = {n: p for n, p in fit.items() if _is_of(card, p)}
    return next(iter(fit)) if len(fit) == 1 else ""


def review(job: Job, actor: Actor) -> Review:
    card = _card(job.company_id, job.target_type, job.target_id)
    result = job.result or {}
    parties: list[dict[str, Any]] = result.get("parties") or []
    fit = [(str(n), _title(p)) for n, p in enumerate(parties) if p["kind"] == card.kind]
    if not fit:
        # A passport put into the card of a company, or the reverse: only the photo may be kept.
        code = "kind_other" if parties else "nobody"
        return Review([], [(code, "")], card.version, keepable=True)
    variants = fit if len(fit) > 1 else []
    chosen = _party(card, parties, str(result.get("chosen", "")))
    if not chosen:
        return Review([], [], card.version, keepable=True, variants=variants)
    party = parties[int(chosen)]
    read = party["card"]
    errors_of = {c["field"]: c["code"] for c in party["checks"]}
    proved = party["proved"]
    warnings: list[tuple[str, str]] = []

    def one(name: str, value: Any, current: Any) -> queue.FieldRead:
        doubt = errors_of.get(name, "")
        return field_read(name, _shown(value), _shown(current), proved=name in proved, error=doubt)

    names = PERSON if card.kind == "person" else COMPANY
    groups = [Group("card", [one(n, read.get(n), getattr(card, n)) for n in names])]
    for key in ("last_name", "birth_date"):
        old, new = _shown(getattr(card, key, "")), _shown(read.get(key))
        if card.kind == "person" and old and new and old.casefold() != new.casefold():
            warnings.append(("person_other", ""))
            break
    for name, keys in DOCUMENTS.items():
        document = read.get(name)
        if not document:
            continue
        held = getattr(card, name) or {}
        same = _bare(held.get("number")) == _bare(document.get("number"))
        if same:
            # The same document: what this photo does not show stays as the card has it.
            document = {**held, **{k: v for k, v in document.items() if v}}
        fields = [one(k, document.get(k), held.get(k)) for k in keys]
        # A document of another number replaces the one of the card, so it is not chosen by itself.
        fuller = any(f.value.casefold() != f.current.casefold() for f in fields)
        groups.append(Group(name, fields, whole=True, chosen=not held or (same and fuller)))
        until = document.get("expires_on")
        if until and until < timezone.localdate().isoformat():
            warnings.append(("document_expired", until))
    for check in party["checks"]:
        warnings.append((f"{check['code']}_{check['field']}", check["value"]))
    return Review(groups, warnings, card.version, keepable=True, variants=variants, variant=chosen)


def _changes(card: ClientCard | Counterparty, checked: Checked) -> dict[str, Any]:
    allowed = PERSON if card.kind == "person" else COMPANY
    given: dict[str, Any] = {}
    for name, values in checked.groups.items():
        if name == "card":
            unknown = set(values) - set(allowed)
            given.update(values)
        elif name in DOCUMENTS and card.kind == "person":
            unknown = set(values) - set(DOCUMENTS[name])
            document: dict[str, Any] = dict(values)
            if name == "driver_license":
                codes = values.get("categories", "").split(",")
                document["categories"] = [c.strip() for c in codes if c.strip()]
            given[name] = document
        else:
            unknown = {name}
        if unknown:
            raise errors.validation_error(f"{name}.{min(unknown)}", code="VALUE_UNKNOWN")
    changes = extended.parse(given, card.kind, only_given=True)
    for key, limit in {**NAMES, "company_name": 200}.items():
        if key in given:
            if len(given[key]) > limit:
                raise errors.validation_error(key, code="TOO_LONG", max_length=limit)
            changes[key] = given[key]
    if "birth_date" in given:
        try:
            changes["birth_date"] = (
                date.fromisoformat(given["birth_date"]) if given["birth_date"] else None
            )
        except ValueError as exc:
            raise errors.validation_error("birth_date", code="DATE_INVALID") from exc
    return changes


def apply(ctx: CommandContext, company: Company, job: Job, checked: Checked) -> None:
    card = _card(company.id, job.target_type, job.target_id)
    changes = _changes(card, checked)
    if changes and isinstance(card, ClientCard):
        card = services.update_client(
            ctx, company.id, card.id, changes, None, checked.expected_version
        )
    elif changes:
        card = counterparties.update(
            ctx, company.id, card.id, changes, None, checked.expected_version
        )
    if checked.keep_file:
        papers.attach(ctx, card, job.file_id, (job.result or {}).get("document_kind", "other"))


TASK = Task(
    code="party_paper",
    kind=recognition.KIND,
    purpose=papers.PURPOSE,
    targets=("client", "counterparty", "investor"),
    allow=allow,
    dump=lambda read: read,
    review=review,
    apply=apply,
)


def register() -> None:
    queue.register(TASK)
