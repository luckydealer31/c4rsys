from django.urls import include, path

from c4rsys.platform.views import health, health_full

urlpatterns = [
    path("api/health", health, name="health"),
    path("api/health/full", health_full, name="health_full"),
    path("api/", include("c4rsys.accounts.urls")),
    path("api/", include("c4rsys.files.urls")),
    path("api/", include("c4rsys.companies.urls")),
    path("api/", include("c4rsys.finance.urls")),
    path("api/", include("c4rsys.fleet.urls")),
    path("api/", include("c4rsys.parties.urls")),
    path("api/", include("c4rsys.orders.urls")),
    path("api/", include("c4rsys.rentals.urls")),
    path("api/", include("c4rsys.warehouse.urls")),
    path("api/", include("c4rsys.service.urls")),
    path("api/", include("c4rsys.tyres.urls")),
    path("api/", include("c4rsys.inspections.urls")),
    path("api/", include("c4rsys.delivery.urls")),
    path("api/", include("c4rsys.tasks.urls")),
    path("api/", include("c4rsys.notifications.urls")),
    path("api/", include("c4rsys.reports.urls")),
    path("api/", include("c4rsys.documents.urls")),
    path("api/", include("c4rsys.tags.urls")),
    path("api/", include("c4rsys.cabinet.urls")),
    path("api/", include("c4rsys.exports.urls")),
    path("api/", include("c4rsys.backoffice.urls")),
    path("api/", include("c4rsys.telegram.urls")),
    path("api/", include("c4rsys.recognition.urls")),
    # For the programs of the companies' own applications, by a key (§ 25.7.5).
    path("api/v1/", include("c4rsys.appdata.urls")),
]
