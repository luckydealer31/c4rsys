from django.urls import path

from c4rsys.recognition import inbox_views, views

urlpatterns = [
    path("c/<str:cmp>/inbox", inbox_views.document_list),
    path("c/<str:cmp>/inbox/<uuid:job_id>/<str:action>", inbox_views.document_action),
    path("c/<str:cmp>/recognitions", views.job_list),
    path("c/<str:cmp>/recognitions/<uuid:job_id>", views.job_detail),
    path("c/<str:cmp>/recognitions/<uuid:job_id>/<str:action>", views.job_action),
]
