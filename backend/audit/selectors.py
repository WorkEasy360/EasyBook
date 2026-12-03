"""Read side of the audit trail. Writing stays in services.record()."""

from audit.models import AuditLog


def get_object_history(*, organization, object_type: str, object_id: str):
    """Audit entries for one object, oldest first. Organization-scoped explicitly and, as defense in
    depth, by TenantManager + RLS (core/CLAUDE.md)."""
    return (
        AuditLog.objects.filter(organization=organization, object_type=object_type, object_id=str(object_id))
        .select_related("actor")
        .order_by("created_at", "id")
    )
