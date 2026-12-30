"""HTTP API of the recalculation of the costs of the stock after a change of the main currency
(customer's decision of 30.12.2026)."""

from typing import Any

from django.http import HttpRequest, JsonResponse
from django.views.decorators.http import require_http_methods

from c4rsys.companies.views import run_and_respond
from c4rsys.platform.commands import CommandContext, CommandResult
from c4rsys.platform.http import parse_json
from c4rsys.warehouse import revalue
from c4rsys.warehouse.stock_views import _actor, _require


def _rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # A rate is shown without the zeros it is kept with.
    return [
        {**row, "rate": format(row["rate"].normalize(), "f") if row["rate"] is not None else None}
        for row in rows
    ]


@require_http_methods(["GET", "POST"])
def stock_revaluation(request: HttpRequest, cmp: str) -> JsonResponse:
    """GET — what of the stock is kept in another currency and by what rate it would be
    recalculated; POST — recalculates it."""
    context, actor = _actor(request, cmp)
    # The one who changes the main currency decides it.
    _require(actor, "company.settings")
    main = context.company.main_currency_id
    if request.method == "GET":
        return JsonResponse(
            {"main_currency": main, "pending": _rows(revalue.pending(context.company))}
        )
    parse_json(request)

    def handler(ctx: CommandContext) -> CommandResult:
        done = revalue.revalue(ctx, context.company)
        return CommandResult(200, {"main_currency": main, "revalued": _rows(done)})

    return run_and_respond(
        request, "warehouse.revalue_stock", actor, {"main_currency": main}, handler
    )
