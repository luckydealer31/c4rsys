"""The PDF of signed documents that were not made at once (decision П-2). Run on the schedule
together with the other periodic commands."""

from typing import Any

from django.core.management.base import BaseCommand

from c4rsys.documents import signed_pdf


class Command(BaseCommand):
    help = "Make the sealed PDF of signed documents left without it."

    def handle(self, *args: Any, **options: Any) -> None:
        self.stdout.write(f"Signed documents sealed: {signed_pdf.make_pending()}")
