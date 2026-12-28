from django.apps import AppConfig


class RecognitionConfig(AppConfig):
    name = "c4rsys.recognition"
    label = "recognition"

    def ready(self) -> None:
        from c4rsys.recognition import anthropic_service, inbox, queue

        # The first outer service (customer's decision of 21.11.2026).
        anthropic_service.register()
        # § 25.9.4, stage 5: a document uploaded without saying what it is.
        queue.register(inbox.TASK)
