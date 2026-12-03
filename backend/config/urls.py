from django.contrib import admin
from django.urls import include, path
from workeasy360_sso.urls import well_known

urlpatterns = [
    # /.well-known/workeasy360-sso (connector 0.4.0, WorkEasy360 ADR-074): the public facts WorkEasy360's Super
    # Admin checks to register and activate EasyBook's sign-in automatically. No session or entitlement applies;
    # the production edge routes this one path to Django as well as /api/v1/.
    *well_known(),
    path("admin/", admin.site.urls),
    path("api/v1/", include("core.urls")),
    path("api/v1/", include("accounts.urls")),
    path("api/v1/", include("audit.api.urls")),
    path("api/v1/", include("sso.urls")),
    path("api/v1/", include("accounting.api.urls")),
    path("api/v1/", include("documents.api.urls")),
    path("api/v1/", include("items.api.urls")),
    path("api/v1/", include("inventory.api.urls")),
    path("api/v1/", include("sales.api.urls")),
    path("api/v1/", include("purchases.api.urls")),
    path("api/v1/", include("projects.api.urls")),
    path("api/v1/", include("banking.api.urls")),
    path("api/v1/", include("reports.api.urls")),
    path("api/v1/", include("ai.api.urls")),
    path("api/v1/", include("automation.api.urls")),
]
