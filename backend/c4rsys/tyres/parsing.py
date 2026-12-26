"""Reading the requests of the tyre fitting: identifiers, moments, prices, the composition."""

from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

from c4rsys.platform import errors
from c4rsys.platform.http import get_str
from c4rsys.tyres import catalog
from c4rsys.tyres.visits import Composition, Line, Plan

TEXT_MAX = 2000
LINES_MAX = 100


def uuid(data: dict[str, Any], key: str) -> UUID | None:
    value = data.get(key)
    if value in (None, ""):
        return None
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise errors.validation_error(key) from exc


def required_uuid(data: dict[str, Any], key: str) -> UUID:
    value = uuid(data, key)
    if value is None:
        raise errors.validation_error(key, code="FIELD_REQUIRED")
    return value


def uuids(data: dict[str, Any], key: str) -> tuple[UUID, ...]:
    values = data.get(key) or []
    if not isinstance(values, list) or len(values) > LINES_MAX:
        raise errors.validation_error(key)
    return tuple(required_uuid({key: value}, key) for value in values)


def text(data: dict[str, Any], key: str) -> str:
    return get_str(data, key, max_length=TEXT_MAX, required=False).strip()


def moment(data: dict[str, Any], key: str) -> datetime | None:
    """An ISO 8601 moment with its offset; stored in UTC (§ 4.2.2)."""
    value = data.get(key)
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise errors.validation_error(key, code="DATETIME_INVALID")
    try:
        found = datetime.fromisoformat(value)
    except ValueError as exc:
        raise errors.validation_error(key, code="DATETIME_INVALID") from exc
    if found.tzinfo is None:
        raise errors.validation_error(key, code="DATETIME_WITHOUT_OFFSET")
    return found


def plan(data: dict[str, Any]) -> Plan | None:
    start, end = moment(data, "planned_start"), moment(data, "planned_end")
    if start is None and end is None:
        return None
    if start is None or end is None:
        missing = "planned_start" if start is None else "planned_end"
        raise errors.validation_error(missing, code="FIELD_REQUIRED")
    return Plan(start, end)


def amount(value: Any, key: str, *, places: int = 4) -> Decimal | None:
    """An amount from zero up, or empty."""
    if value in (None, ""):
        return None
    if isinstance(value, bool) or not isinstance(value, str | int | float):
        raise errors.validation_error(key, code="AMOUNT_INVALID")
    try:
        found = Decimal(str(value))
    except InvalidOperation as exc:
        raise errors.validation_error(key, code="AMOUNT_INVALID") from exc
    if not found.is_finite() or found < 0 or found >= Decimal(10) ** 15:
        raise errors.validation_error(key, code="AMOUNT_INVALID")
    exponent = found.as_tuple().exponent
    if isinstance(exponent, int) and -exponent > places:
        raise errors.validation_error(key, code="AMOUNT_INVALID")
    return found


def radius(data: dict[str, Any], key: str) -> Decimal | None:
    value = data.get(key)
    return None if value in (None, "") else catalog.parse_radius(value, key)


def composition(data: dict[str, Any]) -> Composition:
    """`{vehicle_type_id, radius, rear_radius, surcharge_ids, works: [{work_id, radius,
    quantity}]}`; a complex needs neither a radius nor a quantity of its own."""
    works = data.get("works") or []
    if not isinstance(works, list) or len(works) > LINES_MAX:
        raise errors.validation_error("works")
    lines = []
    for item in works:
        if not isinstance(item, dict):
            raise errors.validation_error("works")
        quantity = item.get("quantity", 1)
        if isinstance(quantity, bool) or not isinstance(quantity, int):
            raise errors.validation_error("works", code="TYRE_QUANTITY_INVALID")
        lines.append(Line(required_uuid(item, "work_id"), radius(item, "radius"), quantity))
    return Composition(
        vehicle_type_id=uuid(data, "vehicle_type_id"),
        radius=radius(data, "radius"),
        rear_radius=radius(data, "rear_radius"),
        surcharge_ids=uuids(data, "surcharge_ids"),
        lines=tuple(lines),
    )
