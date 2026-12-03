import { describe, expect, it } from "vitest";
import { auditActionLabel, auditChangeLines, humanize } from "./audit-history-format";

describe("audit history formatting", () => {
  it("labels every backend action and falls back for new ones", () => {
    expect(auditActionLabel("post")).toBe("Posted");
    expect(auditActionLabel("reverse")).toBe("Reversed");
    expect(auditActionLabel("sent_reminder")).toBe("Sent reminder");
  });

  it("turns keys into labels", () => {
    expect(humanize("invoice_number")).toBe("Invoice number");
  });

  it("shows status transitions and keeps values as recorded", () => {
    expect(
      auditChangeLines({
        status: { from: "sent", to: "partially_paid" },
        total: "1180.00",
        invoice_number: "INV-0007",
        reason: "",
        lines: 3,
      }),
    ).toEqual([
      "Status: Sent → Partially paid",
      "Total: 1180.00",
      "Invoice number: INV-0007",
      "Reason: —",
      "Lines: 3",
    ]);
  });

  it("does not interpret nested objects", () => {
    expect(auditChangeLines({ fields: { email: "a@example.com" } })).toEqual(['Fields: {"email":"a@example.com"}']);
  });
});
