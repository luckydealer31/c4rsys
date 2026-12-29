from django.urls import path

from c4rsys.recognition import views

urlpatterns = [
    path("c/<str:cmp>/recognitions", views.job_list),
    path("c/<str:cmp>/recognitions/files/<uuid:file_id>/discard", views.file_discard),
    path("c/<str:cmp>/recognitions/<uuid:job_id>", views.job_detail),
    path("c/<str:cmp>/recognitions/<uuid:job_id>/<str:action>", views.job_action),
]
