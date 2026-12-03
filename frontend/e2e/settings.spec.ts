import { expect, test } from "@playwright/test";
import { EMAIL, expectHeading, signIn, uniqueSuffix } from "./helpers";

const API_BASE_URL = process.env.E2E_API_URL ?? "http://127.0.0.1:8001/api/v1";

/**
 * Settings pages render from the live API: the active organization
 * (GET organizations/), its members (GET organizations/members/) and the
 * signed-in user (GET auth/me/). The owner edits the organization's name and
 * optional workflows (PATCH organizations/current/); blocked settings are
 * listed rather than offered as forms.
 */

test("settings pages show the organization, its members and the signed-in user", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);

  await page.goto("/settings");
  await expectHeading(page, "Settings");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Organization profile" })).toBeVisible();
  // The test user owns this organization, so its name is an editable field.
  await expect(main.getByRole("textbox", { name: /Organization name/ })).toHaveValue("Frontend Test Co");
  // Fiscal years are set up during onboarding, so nothing blocks posting any more.
  await expect(main.getByRole("listitem").filter({ hasText: "Blocks posting" })).toHaveCount(0);
  await expect(main.getByRole("table", { name: "Fiscal years" })).toBeVisible();

  await page.goto("/settings/members");
  await expectHeading(page, "Members");
  const members = page.getByRole("table", { name: /Members of/ });
  const me = members.getByRole("row").filter({ hasText: EMAIL });
  await expect(me).toHaveCount(1);
  await expect(me.getByText("You", { exact: true })).toBeVisible();
  await expect(me.getByText("Owner", { exact: true })).toBeVisible();

  await page.goto("/settings/profile");
  await expectHeading(page, "Your profile");
  await expect(page.getByRole("main").getByText(EMAIL).first()).toBeVisible();
});

test("a new user with no organization creates one through onboarding and lands on the dashboard", async ({
  page,
  playwright,
}) => {
  test.setTimeout(120_000);
  const suffix = uniqueSuffix();
  const email = `automation-onboarding-${suffix}@easybook.local`;
  const password = `Onboard-${suffix}-pass`;
  const organizationName = `automation-onboarding Co ${suffix}`;

  // A FRESH user, never the shared test user: giving that user a second
  // organization could change which one a new sign-in opens for everyone
  // else. The app has no sign-up page, so the account is registered straight
  // against the API (POST auth/register/ is public).
  const backend = await playwright.request.newContext();
  const registered = await backend.post(`${API_BASE_URL}/auth/register/`, {
    data: { email, password, first_name: "Onboarding", last_name: "Tester" },
  });
  expect(registered.status()).toBe(201);
  await backend.dispose();

  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log In to Books" }).click();

  // requireSession() sends a user with no organization here.
  await page.waitForURL("**/onboarding/organization", { timeout: 60_000 });
  await expectHeading(page, "Set up your organization");

  await page.getByRole("textbox", { name: "Organization name (required)", exact: true }).fill(organizationName);
  await expect(page.getByRole("textbox", { name: "Base currency (required)", exact: true })).toHaveValue("INR");
  await page.getByRole("textbox", { name: "Time zone (required)", exact: true }).fill("Asia/Kolkata");
  await page.getByRole("combobox", { name: "Fiscal year starts in (required)", exact: true }).selectOption("4");
  await page.getByRole("button", { name: "Create organization" }).click();

  // A new organization has no fiscal year yet: requireSession() sends it to the
  // required setup step, prefilled from the organization's start month.
  await page.waitForURL("**/onboarding/fiscal-year", { timeout: 60_000 });
  await page.getByRole("button", { name: "Confirm fiscal year" }).click();

  await page.waitForURL("**/dashboard", { timeout: 60_000 });

  // What the server stored, and that the new organization is the open one.
  const organizations = await (await page.request.get("/api/bff/organizations")).json();
  expect(organizations).toHaveLength(1);
  expect(organizations[0]).toMatchObject({
    name: organizationName,
    default_currency: "INR",
    timezone: "Asia/Kolkata",
    fiscal_year_start_month: 4,
    role: "owner",
  });
  await expect(page.getByText(organizationName).first()).toBeVisible({ timeout: 30_000 });
});

test("the owner turns sales orders off and back on, and navigation and the orders list follow", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  const form = page.getByRole("form", { name: "Organization settings" });
  const salesOrders = form.getByRole("checkbox", { name: "Sales orders" });
  const save = form.getByRole("button", { name: "Save organization settings" });

  try {
    await page.goto("/settings");
    await expect(salesOrders).toBeChecked();
    await expect(save).toBeDisabled();
    await salesOrders.uncheck();
    await save.click();
    await expect(page.getByText("Organization settings saved")).toBeVisible();

    // History stays reachable by address; only new orders are refused. The
    // Sales group is open here, and its Sales Orders entry is gone.
    await page.goto("/sales/orders");
    await expectHeading(page, "Sales orders");
    await expect(nav.getByRole("link", { name: "Invoices", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Sales Orders", exact: true })).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Sales orders are turned off" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: /New sales order/i })).toHaveCount(0);

    await page.goto("/settings");
    await salesOrders.check();
    await save.click();
    await expect(page.getByText("Organization settings saved")).toBeVisible();
    await page.goto("/sales/orders");
    await expect(nav.getByRole("link", { name: "Sales Orders", exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "New sales order" })).toBeVisible();
  } finally {
    // Other specs create sales orders as this organization: never leave it off.
    const restored = await page.request.patch("/api/bff/organizations/current", {
      data: { sales_orders_enabled: true },
    });
    expect(restored.ok()).toBe(true);
  }
});

test("an ended fiscal year is closed and reopened with a reason", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);

  // A long-past year nothing posts into. Creating the identical range again
  // returns the existing one, so the spec can run any number of times.
  const created = await page.request.post("/api/bff/accounting/fiscal-years", {
    data: { start_date: "2010-04-01", end_date: "2011-03-31" },
  });
  expect([200, 201]).toContain(created.status());
  const year = (await created.json()) as { id: string; is_closed: boolean };
  if (year.is_closed) {
    const reopened = await page.request.post(`/api/bff/accounting/fiscal-years/${year.id}/reopen`, {
      data: { reason: "Reset by the settings e2e spec" },
    });
    expect(reopened.ok()).toBe(true);
  }

  await page.goto("/settings");
  const row = page.getByRole("table", { name: "Fiscal years" }).getByRole("row").filter({ hasText: "2010" });
  await expect(row.getByText("Open", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Close" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close fiscal year" }).click();
  await expect(row.getByText("Closed", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Reopen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Reason for reopening/).fill("Late supplier bill");
  await dialog.getByRole("button", { name: "Reopen fiscal year" }).click();
  await expect(row.getByText("Open", { exact: true })).toBeVisible();
});
