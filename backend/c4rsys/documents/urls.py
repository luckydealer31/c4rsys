from django.urls import path

from c4rsys.documents import views

urlpatterns = [
    path("c/<str:cmp>/document-kinds", views.kind_list),
    path("c/<str:cmp>/documents", views.document_list),
    path("c/<str:cmp>/documents/preview", views.document_preview),
    path("c/<str:cmp>/documents/from-template", views.document_from_template),
    path("c/<str:cmp>/documents/check-signed", views.signed_pdf_check),
    path("c/<str:cmp>/document-fields", views.field_catalog),
    path("c/<str:cmp>/document-templates", views.template_list),
    path("c/<str:cmp>/document-templates/<uuid:template_id>", views.template_detail),
    path("c/<str:cmp>/documents/<uuid:document_id>", views.document_detail),
    path("c/<str:cmp>/documents/<uuid:document_id>/versions", views.document_version),
    path("c/<str:cmp>/documents/<uuid:document_id>/links", views.document_link),
    path("c/<str:cmp>/documents/<uuid:document_id>/unlink", views.document_unlink),
    path("c/<str:cmp>/documents/<uuid:document_id>/archive", views.document_archive),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/client-visibility",
        views.document_client_visibility,
    ),
    path("c/<str:cmp>/documents/<uuid:document_id>/remake", views.document_remake),
    path("c/<str:cmp>/document-kinds/signing", views.kind_signing),
    path("c/<str:cmp>/documents/<uuid:document_id>/signing", views.document_signing),
    path("c/<str:cmp>/documents/<uuid:document_id>/signed-pdf", views.signed_pdf_retry),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/code", views.signer_code
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/decide",
        views.signer_decide,
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/invite",
        views.signer_invite,
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/revoke",
        views.signer_revoke,
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/paper",
        views.signer_paper,
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/on-screen",
        views.signer_on_screen,
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/pdf-link",
        views.signed_pdf_send,
    ),
    path(
        "c/<str:cmp>/documents/<uuid:document_id>/signers/<uuid:signer_id>/pdf-link/revoke",
        views.signed_pdf_revoke,
    ),
    path("check-signed", views.signed_pdf_check_public),
    path("signed/<str:token>", views.signed_link_open),
    path("signed/<str:token>/file", views.signed_link_file),
    path("signed/<str:token>/original", views.signed_link_original),
    path("c/<str:cmp>/inspections/<uuid:inspection_id>/act", views.inspection_act_create),
    path("sign/<str:token>", views.link_open),
    path("sign/<str:token>/file", views.link_file),
    path("sign/<str:token>/code", views.link_code),
    path("sign/<str:token>/decide", views.link_decide),
    path("c/<str:cmp>/document-requirements", views.requirement_list),
    path(
        "c/<str:cmp>/document-requirements/<uuid:requirement_id>/remove",
        views.requirement_remove,
    ),
    path("c/<str:cmp>/service-act-setting", views.service_act_setting),
    path("c/<str:cmp>/signing-setting", views.signing_setting),
]
