from accounts.models import NumberSequence
from core.tenancy import tenant_context


def allocate_sequence_number(*, organization_id, key: str, prefix: str = "", padding: int = 4) -> str:
    """Atomically allocates and formats the next number for (organization, key).

    Locks the sequence row (select_for_update) so concurrent requests never
    hand out the same invoice/journal number. Self-scopes the tenant context
    (which itself opens a transaction, see core.tenancy) so it is safe to
    call from Celery tasks/management commands as well as requests that
    already carry one.
    """
    with tenant_context(organization_id=organization_id):
        sequence, _ = NumberSequence.all_objects.select_for_update().get_or_create(
            organization_id=organization_id,
            key=key,
            defaults={"prefix": prefix, "padding": padding},
        )
        value = sequence.next_number
        sequence.next_number = value + 1
        sequence.save(update_fields=["next_number", "updated_at"])
        return sequence.format(value)


# --- organization settings ------------------------------------------------------------------------

#: module key -> (Organization flag, label for messages)
OPTIONAL_MODULES = {
    "sales_orders": ("sales_orders_enabled", "Sales orders"),
    "delivery_challans": ("delivery_challans_enabled", "Delivery challans"),
    "purchase_orders": ("purchase_orders_enabled", "Purchase orders"),
    "goods_receipts": ("goods_receipts_enabled", "Goods receipts"),
}

#: The organization fields a member with MANAGE_ORGANIZATION may change. Currency, time zone and
#: fiscal year start are NOT here: changing them would re-date or re-value posted books.
EDITABLE_ORGANIZATION_FIELDS = ("name", "legal_name", *(flag for flag, _ in OPTIONAL_MODULES.values()))


def assert_module_enabled(*, organization, module: str) -> None:
    """Refuses a NEW document of an optional kind the organization has turned off."""
    from core.exceptions import ApplicationError

    flag, label = OPTIONAL_MODULES[module]
    if not getattr(organization, flag):
        raise ApplicationError(
            f"{label} are turned off for this organization. Turn them on in Settings to create one.",
            code="module_disabled",
        )


def update_organization_settings(*, organization, changes: dict, actor=None):
    """Applies the allowed fields in ``changes`` and audits what actually changed."""
    from django.db import transaction

    from audit.models import AuditLog
    from audit.services import record as record_audit
    from core.exceptions import ApplicationError

    unknown = set(changes) - set(EDITABLE_ORGANIZATION_FIELDS)
    if unknown:
        raise ApplicationError(f"These fields cannot be changed here: {', '.join(sorted(unknown))}.", code="field_not_editable")
    if "name" in changes and not str(changes["name"]).strip():
        raise ApplicationError("The organization needs a name.", code="organization_name_required")

    diff = {}
    for field, value in changes.items():
        value = value.strip() if isinstance(value, str) else value
        if getattr(organization, field) != value:
            diff[field] = {"from": getattr(organization, field), "to": value}
            setattr(organization, field, value)
    if not diff:
        return organization
    with transaction.atomic():
        organization.save(update_fields=[*diff, "updated_at"])
        record_audit(
            organization_id=organization.id, actor=actor, action=AuditLog.Action.UPDATE,
            object_type="accounts.Organization", object_id=organization.id, changes=diff,
        )
    return organization

