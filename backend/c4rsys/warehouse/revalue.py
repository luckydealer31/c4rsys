"""The costs of the stock after the main currency of the company was changed (customer's
decision of 30.12.2026): a recalculation is offered; when it is refused, everything stays in
the currency it was written in.

Only what still lies on the stock is recalculated — the units and the lots with a rest — and by
the rate of the moment of the recalculation. Receipts, issues, sales and every other closed
document keep their amounts.
"""

from decimal import Decimal
from typing import Any

from c4rsys.companies.models import Company
from c4rsys.finance import rates
from c4rsys.platform import errors
from c4rsys.platform.commands import CommandContext
from c4rsys.platform.money import round_money
from c4rsys.warehouse.models import Asset, Lot, LotLayer

# The units that are on the stock or may return to it; what is consumed, sold, written off,
# returned to a supplier or installed is history.
_HELD = (
    Asset.State.IN_STOCK,
    Asset.State.ISSUED,
    Asset.State.IN_TRANSIT,
    Asset.State.REMOVED,
)


def _units(company: Company, main: str) -> Any:
    return Asset.objects.filter(company_id=company.id, state__in=_HELD).exclude(currency=main)


def _lots(company: Company, main: str) -> Any:
    # By a subquery, not a join: the rows are locked, and a lot with several layers is one row.
    with_rest = LotLayer.objects.filter(company_id=company.id, remaining__gt=0).values("lot_id")
    return Lot.objects.filter(company_id=company.id, pk__in=with_rest).exclude(currency=main)


def pending(company: Company) -> list[dict[str, Any]]:
    """What of the stock is kept in another currency than the main one, by currency, with the
    rate a recalculation would take now; `rate` is None when the system has no rate."""
    main = company.main_currency_id
    if not main:
        return []
    found: dict[str, dict[str, Any]] = {}
    for code in _units(company, main).values_list("currency", flat=True):
        found.setdefault(code, {"currency": code, "units": 0, "lots": 0})["units"] += 1
    for code in _lots(company, main).values_list("currency", flat=True):
        found.setdefault(code, {"currency": code, "units": 0, "lots": 0})["lots"] += 1
    for code, row in found.items():
        suggestion = rates.suggest(code, main)
        row["rate"] = suggestion.rate if suggestion else None
    return sorted(found.values(), key=lambda row: str(row["currency"]))


def revalue(ctx: CommandContext, company: Company) -> list[dict[str, Any]]:
    """Recalculates the costs of the stock kept in other currencies into the main one by the
    rates of now. A currency without a rate is left as it is."""
    main = company.main_currency_id
    if not main:
        raise errors.business_rule("MAIN_CURRENCY_NOT_SET")
    done: list[dict[str, Any]] = []
    for row in pending(company):
        rate: Decimal | None = row["rate"]
        code: str = row["currency"]
        if rate is None:
            continue
        units = 0
        for asset in _units(company, main).filter(currency=code).select_for_update():
            fields = ["currency"]
            if asset.purchase_cost is not None:
                asset.purchase_cost = round_money(asset.purchase_cost * rate, 4)
                fields.append("purchase_cost")
            # An own selling price written before its currency was kept apart stays in the
            # currency it was read in.
            if asset.sale_price is not None and not asset.sale_currency:
                asset.sale_currency = asset.currency
                fields.append("sale_currency")
            asset.currency = main
            asset.save(update_fields=fields)
            units += 1
        lots = 0
        for lot in _lots(company, main).filter(currency=code).select_for_update():
            for layer in LotLayer.objects.filter(lot=lot):
                if layer.unit_cost is None:
                    continue
                layer.unit_cost = round_money(layer.unit_cost * rate, 4)
                layer.save(update_fields=["unit_cost"])
            lot.currency = main
            lot.save(update_fields=["currency"])
            lots += 1
        ctx.audit(
            "warehouse.stock_revalued",
            object_type="company",
            object_id=company.id,
            before={"currency": code},
            after={"currency": main, "rate": str(rate), "units": units, "lots": lots},
        )
        done.append({"currency": code, "rate": rate, "units": units, "lots": lots})
    # Nothing is kept in another currency, or there is no rate for what is: nothing is changed,
    # and it is said so.
    if not done:
        raise errors.business_rule("NOTHING_TO_REVALUE")
    return done
