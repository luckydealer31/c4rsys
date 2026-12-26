"""The price of a work of the tyre fitting (customer's decision of 26.12.2026; ТЗ § 25.8.2,
§ 25.8.6–25.8.7).

The table gives the price of a complex, or of one wheel, for the type of the vehicle and the
radius. The special tyres add their percents to it. PROPOSAL (agent): the percents of several
marks are added together and counted from the price of the table; the price of one wheel is
rounded to the minor units, then multiplied by the number of the wheels.

The interface counts the same while the works are being chosen (frontend, pages/tyres/price.ts):
the tests of both read the same examples.
"""

from collections.abc import Iterable
from decimal import Decimal

from c4rsys.platform.money import round_money

HUNDRED = Decimal(100)


def unit_price(base: Decimal, percents: Iterable[Decimal], minor_units: int) -> Decimal:
    return round_money(base * (HUNDRED + sum(percents, Decimal(0))) / HUNDRED, minor_units)


def line_price(
    base: Decimal, percents: Iterable[Decimal], quantity: int, minor_units: int
) -> Decimal:
    return unit_price(base, percents, minor_units) * quantity


def complex_radius(radius: Decimal | None, rear: Decimal | None) -> Decimal | None:
    """A complex is priced once; with wheels of two radii — by the larger. PROPOSAL (agent)."""
    known = [r for r in (radius, rear) if r is not None]
    return max(known) if known else None
