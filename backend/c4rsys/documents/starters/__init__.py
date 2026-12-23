"""Starting templates of the system (ТЗ § 18.1.5–18.1.6, § 18.1.11, § 22.1.11).

The master text of a template is the English one; the other languages are translated from it
(customer's decision of 23.12.2026). A template is `<code>.<language>.md`: the title on the first
line, an empty line, the content in the markup of `templates.py`. A new language is a new set of
files and a code in `LANGUAGES`; new or changed texts reach the database by a new migration that
calls `apply`. The templates of companies are their own texts and are never touched.

PROPOSAL (agent, not confirmed): the composition of the set and every text. The texts name no law
of a country and no amounts, terms or fines: a company fills them in its own copy.
"""

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from django.utils import timezone

from c4rsys.platform.ids import uuid7

LANGUAGES = ("en", "ru", "th")
FOLDER = Path(__file__).parent


@dataclass(frozen=True)
class Starter:
    code: str
    kind: str  # the code of a starting kind (§ 18.1.11)
    source: str
    required: tuple[str, ...]
    signers: dict[str, bool] = field(default_factory=dict)


BOTH = {"company": True, "client": True}

STARTERS = (
    Starter(
        "rental_contract",
        "contract",
        "rental",
        ("client.full_name", "vehicle.name", "rental.start"),
        BOTH,
    ),
    Starter("rental_amendment", "contract", "rental", ("client.full_name", "vehicle.name"), BOTH),
    # The acceptance of a vehicle for service is a part of this agreement and not an act of its
    # own: any act linked to a service counts as its act of completed works (§ 16.7.6).
    Starter(
        "service_contract",
        "contract",
        "service_operation",
        ("client.full_name", "vehicle.name", "service.number"),
        BOTH,
    ),
    Starter(
        "supplier_contract",
        "contract",
        "counterparty",
        ("counterparty.full_name",),
        {"company": True, "counterparty": True},
    ),
    Starter("issue_act", "act", "rental", ("vehicle.name", "rental.start"), BOTH),
    Starter("return_act", "act", "rental", ("vehicle.name", "rental.end"), BOTH),
    Starter("work_act", "act", "service_operation", ("service.number", "vehicle.name"), BOTH),
    # The client's side is chosen by the act itself (`inspection_act.make`).
    Starter(
        "inspection_act",
        "inspection_act",
        "inspection",
        ("vehicle.name", "inspection.performed_at"),
    ),
    Starter("order_estimate", "settlement", "order", ("order.number",), {"client": True}),
    Starter("order_statement", "settlement", "order", ("order.number",), {"company": True}),
    Starter(
        "payment_receipt",
        "settlement",
        "order",
        ("order.number", "order.paid"),
        {"company": True},
    ),
    Starter(
        "money_receipt",
        "settlement",
        "payment",
        ("payment.total", "payment.payer"),
        {"company": True},
    ),
    Starter("refund_receipt", "settlement", "payment", ("payment.total", "payment.payer"), BOTH),
    Starter(
        "purchase_order",
        "purchase",
        "counterparty",
        ("counterparty.full_name",),
        {"company": True},
    ),
    Starter(
        "service_task",
        "internal",
        "service_operation",
        ("service.number", "vehicle.name"),
        {"company": True},
    ),
)


def text(code: str, language: str) -> tuple[str, str]:
    """The title and the content of a template in a language."""
    title, _, content = (FOLDER / f"{code}.{language}.md").read_text("utf-8").partition("\n")
    return title.strip(), content.strip()


def apply(apps: Any) -> None:
    """Brings the starting templates of the database to the texts of this folder. A changed
    template gets its next version: documents made before keep the former one (§ 18.5.2)."""
    kinds = apps.get_model("documents", "DocumentKind")
    templates = apps.get_model("documents", "DocumentTemplate")
    for starter in STARTERS:
        kind_id = kinds.objects.get(code=starter.kind, company__isnull=True).id
        for language in LANGUAGES:
            title, content = text(starter.code, language)
            values = {
                "title": title,
                "kind_id": kind_id,
                "source": starter.source,
                "content": content,
                "required_fields": list(starter.required),
                "signers": dict(starter.signers),
            }
            found = templates.objects.filter(
                company__isnull=True, code=starter.code, language=language
            ).first()
            if found is None:
                templates.objects.create(
                    id=uuid7(), company=None, code=starter.code, language=language, **values
                )
            elif any(getattr(found, k) != v for k, v in values.items()):
                for k, v in values.items():
                    setattr(found, k, v)
                found.template_version += 1
                found.version += 1
                found.updated_at = timezone.now()
                found.save()
