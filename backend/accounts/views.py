from django.conf import settings
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView

from accounts.models import Membership
from accounts.serializers import (
    MembershipSerializer,
    OrganizationCreateSerializer,
    OrganizationSerializer,
    OrganizationSettingsUpdateSerializer,
    RegisterSerializer,
    UserSerializer,
)
from accounts.services import update_organization_settings
from authz.permissions import HasOrgPermission
from authz.roles import Permission
from core.exceptions import ApplicationError
from core.views import AuthenticatedAPIView, OrganizationScopedMixin


class ManagedByWorkeasy360(ApplicationError):
    """WORKEASY360_SSO_ONLY is on: people, passwords and organizations are
    managed in Workeasy360, and EasyBook only receives them at sign-in
    (sso/). Read from settings here rather than imported from sso, which
    sits beside accounts and depends on it."""

    status_code = 403
    default_code = "managed_by_workeasy360"
    default_detail = "Sign in with your Workeasy360 account."


class LoginView(TokenObtainPairView):
    throttle_scope = "auth"

    def post(self, request, *args, **kwargs):
        if settings.WORKEASY360_SSO_ONLY:
            raise ManagedByWorkeasy360()
        return super().post(request, *args, **kwargs)


# A SimpleJWT refresh token is a few hundred bytes; anything far larger is not
# one, and is not worth decoding.
_MAX_REFRESH_TOKEN_LENGTH = 4096


class LogoutView(APIView):
    """Revokes the presented refresh token. Always 204.

    The refresh token itself is the credential being retired, so no access
    token is required (it has usually expired by the time a user signs out).
    The response is identical whether the token was valid, expired, already
    revoked or garbage — logout is idempotent and never reveals token state.
    """

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_scope = "auth"

    def post(self, request):
        raw = request.data.get("refresh") if isinstance(request.data, dict) else None
        if isinstance(raw, str) and 0 < len(raw) <= _MAX_REFRESH_TOKEN_LENGTH:
            try:
                RefreshToken(raw).blacklist()
            except TokenError:
                pass  # invalid, expired or already blacklisted: nothing left to revoke
        return Response(status=204)


class RegisterView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_scope = "auth"

    def post(self, request):
        if settings.WORKEASY360_SSO_ONLY:
            raise ManagedByWorkeasy360("Accounts are created in Workeasy360.")
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(UserSerializer(user).data, status=201)


class MeView(AuthenticatedAPIView):
    def get(self, request):
        return Response(UserSerializer(request.user).data)


class OrganizationListCreateView(AuthenticatedAPIView):
    def get(self, request):
        memberships = Membership.all_objects.filter(user=request.user, is_active=True).select_related("organization")
        organizations = []
        for membership in memberships:
            org = membership.organization
            org._requesting_membership = membership
            organizations.append(org)
        return Response(OrganizationSerializer(organizations, many=True).data)

    def post(self, request):
        if settings.WORKEASY360_SSO_ONLY:
            # An organization made here would have no Workeasy360 organization,
            # plan or entitlement behind it.
            raise ManagedByWorkeasy360("Organizations are created in Workeasy360.")
        serializer = OrganizationCreateSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        organization = serializer.save()
        organization._requesting_membership = Membership.all_objects.get(organization=organization, user=request.user)
        return Response(OrganizationSerializer(organization).data, status=201)


class MembershipListView(OrganizationScopedMixin, APIView):
    def get(self, request):
        members = Membership.all_objects.filter(organization=request.organization, is_active=True).select_related("user")
        return Response(MembershipSerializer(members, many=True).data)


class CurrentOrganizationView(OrganizationScopedMixin, APIView):
    """``organizations/current/``: the active organization. Any member reads it; changing it (name,
    legal name, optional modules - accounts.services.EDITABLE_ORGANIZATION_FIELDS) needs
    MANAGE_ORGANIZATION."""

    required_permission = Permission.MANAGE_ORGANIZATION

    def get_permissions(self):
        # Reading needs only membership, which OrganizationScopedMixin enforces (like members/);
        # every write needs MANAGE_ORGANIZATION.
        if self.request.method == "GET":
            return super().get_permissions()
        return [HasOrgPermission()]

    def _payload(self, request):
        organization = request.organization
        organization._requesting_membership = request.membership
        return OrganizationSerializer(organization).data

    def get(self, request):
        return Response(self._payload(request))

    def patch(self, request):
        serializer = OrganizationSettingsUpdateSerializer(data=request.data, partial=True)
        # DRF ignores unknown keys; here an unknown key (currency, time zone...) is refused, not dropped.
        unknown = sorted(set(request.data) - set(serializer.fields))
        if unknown:
            raise ApplicationError(
                f"These fields cannot be changed here: {', '.join(unknown)}.", code="field_not_editable"
            )
        serializer.is_valid(raise_exception=True)
        update_organization_settings(
            organization=request.organization, changes=dict(serializer.validated_data), actor=request.user
        )
        return Response(self._payload(request))
