from django.apps import AppConfig


class RecognitionConfig(AppConfig):
    name = "c4rsys.recognition"
    label = "recognition"

    def ready(self) -> None:
        from c4rsys.recognition import anthropic_service

        # The first outer service (customer's decision of 21.11.2026).
        anthropic_service.register()
