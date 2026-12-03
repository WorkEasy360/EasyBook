from django.urls import path

from audit.api.views import ObjectHistoryView

urlpatterns = [
    path("audit/history/", ObjectHistoryView.as_view(), name="audit-object-history"),
]
