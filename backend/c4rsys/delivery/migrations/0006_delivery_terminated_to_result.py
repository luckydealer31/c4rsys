"""«Terminated» is not a state of a trip any more (customer's decision of 16.12.2026): a trip
that started and did not finish its route is «completed» with the result «the route was not
finished», and its reason is the comment of the result.

The trips terminated before are brought to the same form. Their journal is not rewritten: the
event «terminated» stays in it as it was written."""

from typing import Any

from django.db import migrations
from django.db.models import F


def forward(apps: Any, schema_editor: Any) -> None:
    apps.get_model("delivery", "Delivery").objects.filter(state="terminated").update(
        state="completed",
        result="route_unfinished",
        result_comment=F("end_reason"),
        end_reason="",
        version=F("version") + 1,
    )


def backward(apps: Any, schema_editor: Any) -> None:
    apps.get_model("delivery", "Delivery").objects.filter(
        state="completed", result="route_unfinished"
    ).update(
        state="terminated",
        result="",
        end_reason=F("result_comment"),
        result_comment="",
        version=F("version") + 1,
    )


class Migration(migrations.Migration):
    dependencies = [("delivery", "0005_delivery_round_trip")]

    operations = [migrations.RunPython(forward, backward)]
