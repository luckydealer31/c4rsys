from django.apps import AppConfig


class AppDataConfig(AppConfig):
    """The data of a company for the programs of its own applications (ТЗ § 25.7.5). No tables."""

    name = "c4rsys.appdata"
    label = "appdata"
    default_auto_field = "django.db.models.BigAutoField"
