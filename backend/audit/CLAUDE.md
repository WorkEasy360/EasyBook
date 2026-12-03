# AUDIT

PURPOSE
Append-only audit trail for financial/security-relevant mutations across every module. Never the source of truth for business state — only a record of what happened.

OWNS
- `AuditLog` (`TenantScopedModel`, RLS-protected, org-scoped) — `.save()` refuses to update an existing row, `.delete()` always raises.
- `services.record(...)` — the only sanctioned way to write an entry.
- `selectors.get_object_history(...)` and `api/` — `GET /api/v1/audit/history/?object_type=&object_id=`: ONE document's trail, oldest first, read-only. Only the types in `api/views.py::HISTORY_VIEW_PERMISSIONS` are served (sales and purchases documents), each gated by the permission that already lets a member read that document; anything else is 400 `history_not_available` (fail closed — the trail also holds sign-ins, identities and organization changes, which are not a document's history). `actor` is `{id, name}` (name falls back to email) or null for a system action. There is deliberately no organization-wide audit log endpoint yet: that needs its own permission (owner/admin) and a product decision.

DOES NOT OWN
- Deciding WHEN to audit — that's each calling module's responsibility (accounting, sales, purchases, banking, ... call `audit.services.record()` after their own mutation commits).

DEPENDENCIES
- `core.models.TenantScopedModel`, `core.tenancy`; the read API also uses `authz` (pure Python, no domain imports). Never import a domain app here: the allowlist names object types as strings.

INVARIANTS
- Call `audit.services.record()` AFTER the mutation it describes has committed (or within the same DB transaction, never speculatively before) — an audit entry for something that got rolled back is worse than no entry.
- Never call `AuditLog.objects.create()` directly from another app — always go through `audit.services.record()`, which self-scopes the tenant context so it works from requests, Celery tasks, and management commands alike.
- `AuditLog` rows are immutable after creation — do not add an update path, a "soft edit", or a bulk-delete/retention job without an explicit product decision. Phase 7's GST work is now in (`tax`/`compliance`) and deliberately did NOT add a retention policy here: GST record-keeping requirements are about how long an organization must PRESERVE filings and source documents, which argues against deleting audit history, not for a purge job. `compliance.EInvoiceDocument`/`EWayBill` follow the same append-only, never-deleted shape as `AuditLog` for exactly this reason (`compliance/CLAUDE.md`). Retention/archival, if ever needed, remains a distinct future decision.

TESTS
`audit/tests/test_audit_log.py` — append-only enforcement, per-organization isolation. `audit/tests/test_history_api.py` — the history endpoint: order, actor, allowlist refusal, non-member/anonymous refusal, cross-organization emptiness.

SECURITY
`AuditLog` is RLS-protected exactly like other `TenantScopedModel` tables — see `core/CLAUDE.md`.

READ FIRST
- `models.py`, `services.py`, `api/views.py`
