import { afterEach, describe, expect, it, vi } from "vitest";

const callUpstream = vi.fn();
vi.mock("@/lib/api/upstream", () => ({ callUpstream: (...args: unknown[]) => callUpstream(...args) }));

import { GET } from "./route";

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer;

afterEach(() => callUpstream.mockReset());

describe("/.well-known/workeasy360-sso", () => {
  it("relays Django's document exactly, never cached", async () => {
    const document = { schema: "workeasy360-sso/1", product_code: "easybook" };
    callUpstream.mockResolvedValue({ status: 200, headers: new Headers(), body: encode(document), requestId: null });
    const response = await GET(new Request("https://book.workeasy360.com/.well-known/workeasy360-sso"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual(document);
    expect(callUpstream).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/auth/workeasy360/compatibility-document/", method: "GET", search: "" }),
    );
  });

  it("passes on only the challenge", async () => {
    callUpstream.mockResolvedValue({ status: 200, headers: new Headers(), body: encode({}), requestId: null });
    await GET(new Request(`https://book.workeasy360.com/.well-known/workeasy360-sso?challenge=${"c".repeat(43)}&x=1`));
    expect(callUpstream.mock.calls[0][0].search).toBe(`challenge=${"c".repeat(43)}`);
  });

  it("lets Django refuse a malformed challenge", async () => {
    callUpstream.mockResolvedValue({ status: 400, headers: new Headers(), body: encode({ error: "invalid_challenge" }), requestId: null });
    const response = await GET(new Request("https://book.workeasy360.com/.well-known/workeasy360-sso?challenge=%3Cscript%3E"));
    expect(response.status).toBe(400);
    expect(callUpstream.mock.calls[0][0].search).toBe("challenge=invalid!");
  });

  it("says unavailable when Django cannot be reached", async () => {
    callUpstream.mockRejectedValue(new Error("down"));
    const response = await GET(new Request("https://book.workeasy360.com/.well-known/workeasy360-sso"));
    expect(response.status).toBe(503);
  });
});
