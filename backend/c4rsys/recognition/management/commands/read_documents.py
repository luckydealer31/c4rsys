"""The worker of the queue of documents (recognition/queue.py): runs all the time in its own
container and reads several documents at once. A document waits for the outer service almost all of
its time, so threads are enough."""

import signal
import threading
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandParser
from django.db import close_old_connections, connection

from c4rsys.platform import heartbeat
from c4rsys.recognition import queue

IDLE_SECONDS = 1.0
BEAT_SECONDS = 60.0


class Command(BaseCommand):
    help = "Read the queued documents; --once — until the queue is empty."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--once", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        if options["once"]:
            while queue.run_one():
                pass
            return
        stop = threading.Event()
        for name in (signal.SIGTERM, signal.SIGINT):
            signal.signal(name, lambda *_: stop.set())
        threads = [
            threading.Thread(target=_loop, args=(stop,), daemon=True)
            for _ in range(settings.C4R_RECOGNITION_WORKERS)
        ]
        for thread in threads:
            thread.start()
        while not stop.is_set():
            close_old_connections()
            try:
                # A dead thread must not look alive: the outside check then tells of it.
                if all(thread.is_alive() for thread in threads):
                    heartbeat.beat("recognition")
            except Exception as exc:
                queue.logger.error("The worker of documents: %s", type(exc).__name__)
            stop.wait(BEAT_SECONDS)
        # What is being read is finished; the container gives time for that.
        for thread in threads:
            thread.join()


def _loop(stop: threading.Event) -> None:
    while not stop.is_set():
        close_old_connections()
        try:
            found = queue.run_one()
        except Exception:
            # The database restarts: the worker waits for it.
            queue.logger.exception("The worker of documents could not take a job")
            found = False
            stop.wait(5)
        if not found:
            stop.wait(IDLE_SECONDS)
    connection.close()
