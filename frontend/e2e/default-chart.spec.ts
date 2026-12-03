import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { expectHeading, uniqueSuffix } from "./helpers";

const API_BASE_URL = process.env.E2E_API_URL ?? "http://127.0.0.1:8001/api/v1";

/**
 * A new organization starts with an empty chart of accounts and can take the
 * standard one (POST accounting/accounts/default-chart/). A FRESH user and
 * organization, never the shared test tenant, whose chart is not empty.
 */
test("a new organization adds the standard chart of accounts", async ({ page, playwright }) => {
  test.setTimeout(120_000);
  const suffix = uniqueSuffix();
  const email = `automation-chart-${suffix}@easybook.local`;
  const password = `Chart-${randomUUID()}`;

  const backend = await playwright.request.newContext();
  const registered = await backend.post(`${API_BASE_URL}/auth/register/`, {
    data: { email, password, first_name: "Chart", last_name: "Tester" },
  });
  expect(registered.status()).toBe(201);
  await backend.dispose();

  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log In to Books" }).click();
  await page.waitForURL("**/onboarding/organization", { timeout: 60_000 });
  await page.getByRole("textbox", { name: "Organization name (required)", exact: true }).fill(`Chart Co ${suffix}`);
  await page.getByRole("textbox", { name: "Time zone (required)", exact: true }).fill("Asia/Kolkata");
  await page.getByRole("combobox", { name: "Fiscal year starts in (required)", exact: true }).selectOption("4");
  await page.getByRole("button", { name: "Create organization" }).click();
  await page.waitForURL("**/onboarding/fiscal-year", { timeout: 60_000 });
  await page.getByRole("button", { name: "Confirm fiscal year" }).click();
  await page.waitForURL("**/dashboard", { timeout: 60_000 });

  await page.goto("/accounting/accounts");
  await expectHeading(page, "Chart of accounts");
  const start = page.getByRole("region", { name: "Start your chart of accounts" });
  await start.getByRole("button", { name: "Use the standard chart" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add accounts" }).click();

  const table = page.getByRole("table", { name: "Chart of accounts" });
  await expect(table.getByText("Accounts Receivable", { exact: true })).toBeVisible();
  await expect(table.getByText("fixed_asset").first()).toBeVisible();
  // Offered only while the chart is empty.
  await expect(page.getByRole("region", { name: "Start your chart of accounts" })).toHaveCount(0);
});
