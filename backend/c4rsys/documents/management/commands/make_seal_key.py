"""A new key of the electronic seal (decision П-7): prints the two lines of settings. They are
secrets: write them straight into .env.prod (deploy/README.md), never into a chat or a log."""

import base64
import secrets
from typing import Any

from django.core.management.base import BaseCommand

from c4rsys.documents import seal


class Command(BaseCommand):
    help = "Print the settings of a new key of the electronic seal (secrets)."

    def handle(self, *args: Any, **options: Any) -> None:
        password = secrets.token_urlsafe(32)
        key = base64.b64encode(seal.make_key(password)).decode()
        self.stdout.write(f"C4R_SEAL_KEY={key}\nC4R_SEAL_PASSWORD={password}")
