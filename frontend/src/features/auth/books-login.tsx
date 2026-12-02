import type * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { BooksBadge, WorkEasyMark, WorkEasyWordmark } from "@/components/brand/brand";

/**
 * The WorkEasy360 Books sign-in page's two halves (upgrade brief, section 04).
 *
 * The left half is product artwork built from components, not a screenshot.
 * Its laptop shows the dashboard's SHAPE — cards, bars, a donut — with no
 * figures: an amount on a sign-in page would be an invented number.
 *
 * Sign-in itself is WorkEasy360's (auth.workeasy360.com through the shared
 * connector): "Log In to Books" sends the person to WorkEasy360 Accounts to
 * enter their email and password (`prompt=login`), where password recovery and
 * two-factor authentication live; "Continue with WorkEasy360 Account" reuses a
 * session they already have there, which is where "Continue as …" / "Use
 * another account" is offered. Books never collects a WorkEasy360 password —
 * forwarding one would be the credential relay OpenID Connect exists to avoid.
 */

const FEATURES = [
  {
    icon: Icons.fileText,
    title: "Invoicing & Payments",
    text: "Create & share invoices, collect payments and track dues",
  },
  { icon: Icons.cart, title: "Purchases & Expenses", text: "Manage vendor bills, expenses and payments" },
  { icon: Icons.box, title: "Items & Inventory", text: "Track products, services and stock levels" },
  {
    icon: Icons.chartBars,
    title: "Reports & GST",
    text: "Business reports, Profit & Loss, GST summary and more",
  },
] as const;

const STRIP = ["GST Ready", "Simple & Easy", "Business Reports", "Cloud Based"] as const;

export function BooksShowcase() {
  return (
    <section
      aria-label="About WorkEasy360 Books"
      className="relative hidden overflow-hidden bg-gradient-to-br from-sidebar-deep via-sidebar to-brand-800 text-white lg:flex lg:flex-col"
    >
      {/* Decorative light sweeps, as in the reference artwork. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 -right-24 h-[34rem] w-[34rem] rounded-full bg-brand-400/25 blur-3xl" />
        <div className="absolute -bottom-48 left-10 h-[30rem] w-[52rem] rounded-[50%] bg-brand-500/20 blur-3xl" />
        <svg className="absolute top-0 right-0 h-full w-2/3 opacity-40" viewBox="0 0 600 800" preserveAspectRatio="none">
          <path d="M600 0C420 120 380 260 600 420" fill="none" stroke="var(--color-brand-400)" strokeOpacity="0.35" strokeWidth="2" />
          <path d="M600 60C460 170 430 300 600 470" fill="none" stroke="var(--color-brand-400)" strokeOpacity="0.2" strokeWidth="2" />
          <path d="M0 800C160 650 380 640 600 720V800Z" fill="var(--color-brand-500)" fillOpacity="0.18" />
        </svg>
      </div>

      <div className="relative flex flex-1 flex-col px-10 pt-10 pb-8 xl:px-14">
        <WorkEasyWordmark tone="dark" className="[&_svg]:size-10 [&>span:last-child]:text-3xl" />
        <BooksBadge size="lg" className="mt-6 self-start" />
        <h2 className="mt-5 text-5xl font-extrabold tracking-tight xl:text-6xl">
          WorkEasy<span className="text-brand-400">Books</span>
        </h2>
        <p className="mt-3 text-2xl font-semibold xl:text-[1.7rem]">Billing &amp; Bookkeeping for Growing Businesses</p>
        <p className="mt-3 max-w-xl text-lg leading-snug text-white/85">
          Create invoices, manage purchases, track expenses, handle GST and get clear business reports — all in
          one place.
        </p>

        <div className="mt-8 grid flex-1 grid-cols-[minmax(0,19rem)_1fr] items-center gap-6">
          <ul className="flex flex-col gap-5">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-4">
                <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-brand-500 to-brand-700 shadow-lg shadow-black/20">
                  <Icon className="size-7 text-white" />
                </span>
                <span>
                  <span className="block text-lg font-bold">{title}</span>
                  <span className="block text-sm leading-snug text-white/80">{text}</span>
                </span>
              </li>
            ))}
          </ul>
          <LaptopMockup />
        </div>

        <ul className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-full border border-white/20 bg-white/5 px-6 py-3 text-sm backdrop-blur-sm">
          <li className="font-medium">Complete Business Accounting for SMBs</li>
          {STRIP.map((label) => (
            <li key={label} className="flex items-center gap-2 border-l border-white/20 pl-5">
              <Icons.checkCircle className="size-5 text-brand-400" />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** The product, drawn: a laptop whose screen shows the Books dashboard's layout. */
function LaptopMockup() {
  const bars = [38, 52, 61, 49, 70, 76, 83, 92];
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-[34rem]">
      <div className="rounded-t-2xl border-[10px] border-b-[14px] border-device bg-device shadow-2xl shadow-black/40">
        <div className="flex aspect-[16/10] overflow-hidden rounded-md bg-canvas text-[0.5rem] text-ink-900">
          <div className="flex w-[22%] flex-col gap-1.5 bg-sidebar px-2 py-2.5">
            <div className="mb-1 flex items-center gap-1">
              <WorkEasyMark className="size-3.5" />
              <span className="text-[0.5rem] font-bold text-white">
                WorkEasy<span className="text-brand-400">Books</span>
              </span>
            </div>
            {["Home", "Sales", "Purchases", "Items", "Cash & Banking", "Reports", "Automation", "Settings"].map(
              (label, index) => (
                <span
                  key={label}
                  className={cn(
                    "rounded px-1.5 py-[0.2rem] text-[0.4rem]",
                    index === 0 ? "bg-brand-700 font-semibold text-white" : "text-sidebar-text",
                  )}
                >
                  {label}
                </span>
              ),
            )}
          </div>
          <div className="flex flex-1 flex-col gap-1.5 p-2">
            <div className="grid grid-cols-3 gap-1.5">
              {["Sales", "Expenses", "Net Profit"].map((label, index) => (
                <div key={label} className="rounded bg-white p-1.5 shadow-sm">
                  <p className="text-[0.4rem] text-ink-500">{label}</p>
                  <div className={cn("mt-1 h-1.5 rounded-full", index === 1 ? "w-3/5" : "w-4/5", "bg-ink-200")} />
                  <div className="mt-1 h-1 w-1/3 rounded-full bg-brand-300" />
                </div>
              ))}
            </div>
            <div className="grid flex-1 grid-cols-[1.6fr_1fr] gap-1.5">
              <div className="flex flex-col rounded bg-white p-1.5 shadow-sm">
                <p className="text-[0.4rem] font-semibold">Sales vs Expenses</p>
                <div className="mt-1 flex flex-1 items-end gap-[3%]">
                  {bars.map((height, index) => (
                    <div key={index} className="flex flex-1 items-end gap-[1px]">
                      <span className="w-1/2 rounded-t-[1px] bg-chart-sales" style={{ height: `${height}%` }} />
                      <span
                        className="w-1/2 rounded-t-[1px] bg-chart-expense/70"
                        style={{ height: `${Math.round(height * 0.55)}%` }}
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex flex-col items-center justify-center rounded bg-white p-1.5 shadow-sm">
                <p className="self-start text-[0.4rem] font-semibold">Receivables</p>
                <svg viewBox="0 0 36 36" className="mt-1 size-12">
                  <circle cx="18" cy="18" r="14" fill="none" stroke="var(--color-chart-warning)" strokeWidth="5" />
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    stroke="var(--color-chart-sales)"
                    strokeWidth="5"
                    strokeDasharray="62 88"
                    transform="rotate(-90 18 18)"
                  />
                </svg>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                ["New Invoice", "bg-brand-50"],
                ["Record Payment", "bg-info-50"],
                ["Add Expense", "bg-danger-50"],
                ["Add Bill", "bg-ai-50"],
              ].map(([label, tone]) => (
                <span key={label} className={cn("rounded px-1 py-1.5 text-center text-[0.4rem] font-medium", tone)}>
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-3 w-[112%] -translate-x-[5.4%] rounded-b-2xl bg-gradient-to-b from-device-base to-device-base-shade shadow-xl" />
    </div>
  );
}

const LOGIN_FEATURES = [
  { icon: Icons.fileText, label: "Create Invoices" },
  { icon: Icons.bank, label: "Manage Bills & Expenses" },
  { icon: Icons.percent, label: "GST & Tax Reports" },
  { icon: Icons.chartBars, label: "Financial Reports" },
] as const;

export function BooksLoginCard({
  notice,
  noticeTone,
  children,
  footer,
}: {
  notice: string | null;
  noticeTone: "warning" | "success";
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="w-full max-w-[38rem] rounded-3xl border border-ink-200/70 bg-white px-6 py-8 shadow-lg sm:px-10 sm:py-10">
      <div className="flex flex-wrap items-center justify-center gap-4">
        <WorkEasyWordmark className="[&_svg]:size-9 [&>span:last-child]:text-2xl" />
        <span aria-hidden="true" className="h-8 w-px bg-ink-300" />
        <BooksBadge size="md" />
      </div>
      <h1 className="mt-6 text-center text-3xl font-bold tracking-tight text-ink-900">Books Login</h1>
      <p className="mx-auto mt-2 max-w-sm text-center text-base text-info-700">
        Sign in to manage your billing, accounting, GST and business finances.
      </p>

      {notice ? (
        <p
          role="status"
          className={cn(
            "mt-5 rounded-lg border px-3 py-2 text-sm",
            noticeTone === "warning"
              ? "border-warning-100 bg-warning-50 text-warning-700"
              : "border-success-100 bg-success-50 text-success-700",
          )}
        >
          {notice}
        </p>
      ) : null}

      <div className="mt-6">{children}</div>

      <ul className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {LOGIN_FEATURES.map(({ icon: Icon, label }) => (
          <li
            key={label}
            className="flex flex-col items-center gap-2 rounded-xl bg-brand-50 px-2 py-3.5 text-center text-sm font-medium text-ink-800"
          >
            <Icon className="size-8 text-brand-700" />
            {label}
          </li>
        ))}
      </ul>
      {footer ? <p className="mt-5 text-center text-sm text-ink-600">{footer}</p> : null}
    </div>
  );
}

export function OrDivider() {
  return (
    <div className="relative my-5 flex items-center justify-center" aria-hidden="true">
      <span className="absolute inset-x-0 top-1/2 h-px bg-ink-200" />
      <span className="relative rounded-full border border-ink-200 bg-white px-3 py-1 text-sm font-semibold text-ink-600">
        OR
      </span>
    </div>
  );
}

/** A full-width sign-in link: navigation, not a fetch (see workeasy360-button.tsx). */
export function SignInLink({
  href,
  variant,
  children,
}: {
  href: string;
  variant: "primary" | "outline";
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      className={cn(
        "flex h-14 w-full items-center justify-center gap-3 rounded-xl text-lg font-semibold transition-colors",
        variant === "primary"
          ? "bg-gradient-to-b from-brand-600 to-brand-800 text-white shadow-md hover:from-brand-700 hover:to-brand-900"
          : "border-2 border-brand-600 bg-white text-ink-900 hover:bg-brand-50",
      )}
    >
      {children}
    </a>
  );
}

