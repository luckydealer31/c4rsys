from django.urls import path

from c4rsys.appdata import views

urlpatterns = [
    path("reference", views.reference),
    path("me", views.me),
    path("<slug:name>", views.record_list),
    path("<slug:name>/<uuid:record_id>", views.record_detail),
]
