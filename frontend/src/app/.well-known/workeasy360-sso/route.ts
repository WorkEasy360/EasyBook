import { NextResponse } from "next/server";
import { callUpstream } from "@/lib/api/upstream";

/**
 * `/.well-known/workeasy360-sso`: the public compatibility document WorkEasy360's automatic sign-in setup reads
 * (connector 0.4.0, WorkEasy360 ADR-074) - EasyBook's product code, client id, issuer, addresses and the PUBLIC
 * half of its sign-in key; with `?challenge=`, a short proof signed by that key.
 *
 * Django serves it (backend/config/urls.py, and under /api/v1/ in backend/sso/urls.py). The production edge sends
 * only /api/v1/* to Django, so this route relays the /api/v1/ copy: the body and status exactly as Django answered,
 * never cached. Only `challenge` is passed on; nothing here signs or reads a key.
 */
export const dynamic = "force-dynamic";

const CHALLENGE = /^[A-Za-z0-9_-]{1,256}$/;

export async function GET(request: Request): Promise<NextResponse> {
  const challenge = new URL(request.url).searchParams.get("challenge");
  const search = challenge && CHALLENGE.test(challenge) ? `challenge=${encodeURIComponent(challenge)}` : challenge ? "challenge=invalid!" : "";
  try {
    const upstream = await callUpstream({
      path: "/auth/workeasy360/compatibility-document/",
      method: "GET",
      search,
      headers: { Accept: "application/json" },
    });
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
