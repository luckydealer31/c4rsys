from django.urls import path

from c4rsys.companies import org_views, ownership_views, search_views, staff_views, views

urlpatterns = [
    path("companies", views.companies),
    path("companies/lookup", views.company_lookup),
    path("c/<str:cmp>", views.company),
    path("c/<str:cmp>/search", search_views.company_search),
    path("c/<str:cmp>/public-fields", views.public_fields),
    path("c/<str:cmp>/profile-history", views.profile_history),
    # The company connects its applications itself (§ 4.1.9, decisions of 16.11.2026).
    path("c/<str:cmp>/modules/<str:module>/connect", views.module_connect),
    path("c/<str:cmp>/modules/<str:module>/disconnect", views.module_disconnect),
    # Applications of the company's own (§ 25.7.4, decisions of 28.12.2026).
    path("c/<str:cmp>/own-apps", views.own_app_list),
    path("c/<str:cmp>/own-apps/<uuid:app_id>", views.own_app_detail),
    path("c/<str:cmp>/own-apps/<uuid:app_id>/key", views.own_app_key),
    path("c/<str:cmp>/own-apps/<uuid:app_id>/history", views.own_app_history),
    path("c/<str:cmp>/locations", views.location_list),
    path("c/<str:cmp>/locations/<uuid:location_id>", views.location_detail),
    path("c/<str:cmp>/locations/<uuid:location_id>/contexts", views.location_contexts),
    path("c/<str:cmp>/locations/<uuid:location_id>/deactivate", views.location_deactivate),
    path("c/<str:cmp>/locations/<uuid:location_id>/restore", views.location_restore),
    path("c/<str:cmp>/locations/<uuid:location_id>/schedule", views.location_schedule),
    path(
        "c/<str:cmp>/locations/<uuid:location_id>/contexts/<uuid:context_id>/schedule",
        views.context_schedule,
    ),
    path(
        "c/<str:cmp>/locations/<uuid:location_id>/contexts/<uuid:context_id>/disable",
        views.context_disable,
    ),
    path(
        "c/<str:cmp>/locations/<uuid:location_id>/contexts/<uuid:context_id>/enable",
        views.context_enable,
    ),
    path("c/<str:cmp>/employees", staff_views.employee_list),
    path("c/<str:cmp>/permission-catalog", staff_views.permission_catalog),
    # Own permission sets, applying an updated set, broad rights confirmation (block 14).
    path("c/<str:cmp>/permission-sets", staff_views.permission_sets),
    path("c/<str:cmp>/permission-sets/<uuid:set_id>", staff_views.permission_set_detail),
    path("c/<str:cmp>/permission-sets/<uuid:set_id>/archive", staff_views.permission_set_archive),
    path("c/<str:cmp>/permission-sets/<uuid:set_id>/restore", staff_views.permission_set_restore),
    path("c/<str:cmp>/permission-sets/<str:ref>/holders", staff_views.permission_set_holders),
    path("c/<str:cmp>/permission-sets/<str:ref>/apply", staff_views.permission_set_apply),
    path("c/<str:cmp>/rights-requests", staff_views.rights_requests),
    path(
        "c/<str:cmp>/rights-requests/<uuid:request_id>/confirm",
        staff_views.rights_request_confirm,
    ),
    path(
        "c/<str:cmp>/rights-requests/<uuid:request_id>/decline",
        staff_views.rights_request_decline,
    ),
    path(
        "c/<str:cmp>/rights-requests/<uuid:request_id>/cancel",
        staff_views.rights_request_cancel,
    ),
    path("c/<str:cmp>/employees/invitations", staff_views.invitation_create),
    path(
        "c/<str:cmp>/employees/invitations/<uuid:invitation_id>/cancel",
        staff_views.invitation_cancel,
    ),
    path("c/<str:cmp>/employees/<uuid:employment_id>", staff_views.employee_detail),
    path("c/<str:cmp>/employees/<uuid:employment_id>/rights", staff_views.employee_rights),
    path("c/<str:cmp>/employees/<uuid:employment_id>/journal", staff_views.employee_journal),
    path(
        "c/<str:cmp>/employees/<uuid:employment_id>/journal/export",
        staff_views.employee_journal_export,
    ),
    path("c/<str:cmp>/employees/<uuid:employment_id>/block", staff_views.employee_block),
    path("c/<str:cmp>/employees/<uuid:employment_id>/restore", staff_views.employee_restore),
    path("c/<str:cmp>/employees/<uuid:employment_id>/terminate", staff_views.employee_terminate),
    path(
        "c/<str:cmp>/employees/<uuid:employment_id>/responsibles",
        staff_views.employee_responsibles,
    ),
    # Positions handbook and organisation structure (§ 5.1.5, § 5.2).
    path("c/<str:cmp>/positions", staff_views.positions),
    path("c/<str:cmp>/positions/<uuid:position_id>", staff_views.position_detail),
    path("c/<str:cmp>/org", org_views.org),
    path("c/<str:cmp>/org/departments", org_views.department_create),
    path("c/<str:cmp>/org/departments/<uuid:department_id>", org_views.department_detail),
    path("c/<str:cmp>/org/departments/<uuid:department_id>/archive", org_views.department_archive),
    path("c/<str:cmp>/org/departments/<uuid:department_id>/members", org_views.member_add),
    path(
        "c/<str:cmp>/org/departments/<uuid:department_id>/members/<uuid:employment_id>/remove",
        org_views.member_remove,
    ),
    # Owners, transfers, representatives, deactivation (§ 3.3–3.6).
    path("c/<str:cmp>/owners", ownership_views.owners),
    path("c/<str:cmp>/owners/transfers", ownership_views.transfer_start),
    path("c/<str:cmp>/owners/seats/<uuid:seat_id>/limit", ownership_views.seat_limit),
    path("c/<str:cmp>/ownership-policy", ownership_views.policy),
    path("c/<str:cmp>/holdings", ownership_views.holdings),
    path(
        "c/<str:cmp>/holdings/<uuid:seat_id>/representative",
        ownership_views.representative_assign,
    ),
    path(
        "c/<str:cmp>/holdings/<uuid:seat_id>/representative/remove",
        ownership_views.representative_remove,
    ),
    path("c/<str:cmp>/holdings/<uuid:seat_id>/transfers", ownership_views.holding_transfer_start),
    path("c/<str:cmp>/state", ownership_views.state),
    path("c/<str:cmp>/deactivation", ownership_views.deactivate),
    path("c/<str:cmp>/restoration", ownership_views.restore),
    path(
        "c/<str:cmp>/state-requests/<uuid:request_id>/cancel",
        ownership_views.state_request_cancel,
    ),
    path(
        "c/<str:cmp>/state-requests/<uuid:request_id>/complete",
        ownership_views.state_request_complete,
    ),
    path("ownership-requests", ownership_views.my_requests),
    path(
        "ownership-requests/transfers/<uuid:approval_id>/approve",
        ownership_views.transfer_approve,
    ),
    path(
        "ownership-requests/transfers/<uuid:approval_id>/decline",
        ownership_views.transfer_decline,
    ),
    path("ownership-requests/states/<uuid:request_id>/approve", ownership_views.state_approve),
    path("ownership-requests/states/<uuid:request_id>/decline", ownership_views.state_decline),
    path("ownership-transfers/<uuid:transfer_id>/cancel", ownership_views.transfer_cancel),
    path("invitations", staff_views.my_invitations),
    path("invitations/<uuid:invitation_id>/accept", staff_views.invitation_accept),
    path("invitations/<uuid:invitation_id>/decline", staff_views.invitation_decline),
]
