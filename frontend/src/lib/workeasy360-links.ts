import "server-only";

/**
 * Links into the WorkEasy360 platform that this deployment is configured with.
 *
 * WorkEasy360 publishes no API to this product for plans, renewals or usage —
 * only the entitlement allow/deny check (backend/sso/entitlement.py). What
 * Books can do is send the owner to the central subscription management page,
 * and that page's address belongs to the platform, not to this code: it is a
 * deployment setting (`WORKEASY360_MANAGE_PLAN_URL`), never a guessed path.
 * Only an absolute https URL is accepted (http on localhost, for development),
 * so a mistyped value cannot become a relative link inside Books.
 */
export function managePlanUrl(): string | null {
  return safeAbsoluteUrl(process.env.WORKEASY360_MANAGE_PLAN_URL);
}

export function safeAbsoluteUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol === "https:" || (local && url.protocol === "http:")) return url.toString();
  } catch {
    return null;
  }
  return null;
}
