"""The usual types of vehicles and works to begin with, in the language of the employee: names
only, without prices. PROPOSAL (agent): the company renames and archives them as it needs."""

from c4rsys.companies.models import Company
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.tyres import catalog
from c4rsys.tyres.models import TyreVehicleType, TyreWork

LANGUAGES = ("en", "ru", "th")
COMPLEX, WHEEL = TyreWork.Kind.COMPLEX, TyreWork.Kind.WHEEL

# wheels, names
TYPES: tuple[tuple[int, dict[str, str]], ...] = (
    (4, {"en": "Passenger car", "ru": "Легковой", "th": "รถเก๋ง"}),
    (4, {"en": "Crossover, SUV", "ru": "Кроссовер, внедорожник", "th": "ครอสโอเวอร์ เอสยูวี"}),
    (4, {"en": "Minivan, pickup", "ru": "Минивэн, пикап", "th": "มินิแวน กระบะ"}),
    (2, {"en": "Motorcycle", "ru": "Мотоцикл", "th": "มอเตอร์ไซค์"}),
)
# kind, by the radius, dearer with special tyres, names
WORKS: tuple[tuple[str, bool, bool, dict[str, str]], ...] = (
    (
        COMPLEX,
        True,
        True,
        {
            "en": "Seasonal change, all wheels",
            "ru": "Комплекс: сезонная замена шин",
            "th": "เปลี่ยนยางครบชุด",
        },
    ),
    (
        WHEEL,
        True,
        False,
        {"en": "Wheel off and on", "ru": "Снять и поставить колесо", "th": "ถอดและใส่ล้อ"},
    ),
    (
        WHEEL,
        True,
        True,
        {"en": "Tyre fitting on the rim", "ru": "Разбортовка и сборка", "th": "ถอดและใส่ยาง"},
    ),
    (WHEEL, True, True, {"en": "Balancing", "ru": "Балансировка", "th": "ถ่วงล้อ"}),
    (WHEEL, False, True, {"en": "Puncture repair", "ru": "Ремонт прокола", "th": "ปะยาง"}),
    (WHEEL, False, False, {"en": "Valve", "ru": "Вентиль", "th": "จุ๊บลม"}),
)


def fill(ctx: CommandContext, company: Company, language: str) -> None:
    """Only an empty catalog is filled: nothing of the company is touched."""
    if language not in LANGUAGES:
        raise errors.validation_error("language")
    Company.objects.select_for_update().get(pk=company.pk)
    for model in (TyreVehicleType, TyreWork):
        if model.objects.filter(company=company).exists():
            raise errors.business_rule("TYRE_CATALOG_NOT_EMPTY")
    for wheels, names in TYPES:
        catalog.add(ctx, TyreVehicleType(company=company, name=names[language], wheels=wheels))
    for kind, by_radius, surcharged, names in WORKS:
        catalog.add(
            ctx,
            TyreWork(
                company=company,
                name=names[language],
                kind=kind,
                by_radius=by_radius,
                surcharged=surcharged,
                created_by_user_id=ctx.actor.user_id,
            ),
        )
