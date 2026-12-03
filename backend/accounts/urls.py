from django.urls import path
from rest_framework_simplejwt.views import TokenRefreshView

from accounts.views import (
    CurrentOrganizationView,
    LoginView,
    LogoutView,
    MembershipListView,
    MeView,
    OrganizationListCreateView,
    RegisterView,
)

urlpatterns = [
    path("auth/register/", RegisterView.as_view(), name="auth-register"),
    path("auth/login/", LoginView.as_view(), name="auth-login"),
    path("auth/refresh/", TokenRefreshView.as_view(), name="auth-refresh"),
    path("auth/logout/", LogoutView.as_view(), name="auth-logout"),
    path("auth/me/", MeView.as_view(), name="auth-me"),
    path("organizations/", OrganizationListCreateView.as_view(), name="organization-list-create"),
    path("organizations/members/", MembershipListView.as_view(), name="organization-members"),
    path("organizations/current/", CurrentOrganizationView.as_view(), name="organization-current"),
]
