from django.urls import path

from c4rsys.tyres import catalog_views, views

urlpatterns = [
    path("c/<str:cmp>/tyres/catalog", catalog_views.catalog_view),
    path("c/<str:cmp>/tyres/starter", catalog_views.starter_view),
    path("c/<str:cmp>/tyres/radii", catalog_views.radii_view),
    path("c/<str:cmp>/tyres/vehicle-types", catalog_views.type_list),
    path("c/<str:cmp>/tyres/vehicle-types/<uuid:entry_id>", catalog_views.type_detail),
    path("c/<str:cmp>/tyres/surcharges", catalog_views.surcharge_list),
    path("c/<str:cmp>/tyres/surcharges/<uuid:entry_id>", catalog_views.surcharge_detail),
    path("c/<str:cmp>/tyres/works", catalog_views.work_list),
    path("c/<str:cmp>/tyres/works/<uuid:entry_id>", catalog_views.work_detail),
    path("c/<str:cmp>/tyres/posts", catalog_views.post_list),
    path("c/<str:cmp>/tyres/posts/<uuid:entry_id>", catalog_views.post_detail),
    path("c/<str:cmp>/tyres/prices", catalog_views.prices_view),
    path("c/<str:cmp>/tyres/board", views.board),
    path("c/<str:cmp>/tyres/now", views.everywhere),
    path("c/<str:cmp>/tyres/executors", views.executors),
    path("c/<str:cmp>/tyres/intake/search", views.intake_search),
    path("c/<str:cmp>/tyres/visits", views.visit_list),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>", views.visit_detail),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/plan", views.visit_plan),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/composition", views.visit_composition),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/arrive", views.visit_arrive),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/start", views.visit_start),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/queue", views.visit_queue),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/executors", views.visit_executors),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/price", views.visit_price),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/finish", views.visit_finish),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/cancel", views.visit_cancel),
    path("c/<str:cmp>/tyres/visits/<uuid:visit_id>/reopen", views.visit_reopen),
]
