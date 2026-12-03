"use client";

import { appHref } from "@/lib/routes";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { activeHref, type ResolvedSection } from "@/lib/navigation";
import { Icons } from "@/components/ui/icons";
import { NavIcon } from "@/components/ui/nav-icon";

/**
 * Primary navigation, on the dark teal sidebar.
 *
 * Renders only what the role can reach — the sections are already filtered
 * server-side by navigationForRole(), so nothing unauthorized is even sent to
 * the browser. Exactly one entry is lit (the longest matching href), and a
 * section auto-expands when the current route is inside it, so a deep link
 * arrives with its context open. A section with its own page (Sales,
 * Purchases & Expenses, Reports...) opens that overview from its label; the
 * chevron beside it only expands or collapses.
 */

export function SidebarNav({
  sections,
  onNavigate,
}: {
  sections: ResolvedSection[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const current = activeHref(pathname, sections);

  return (
    <nav aria-label="Main" className="flex flex-col gap-1 px-3 py-3">
      {sections.map((section) =>
        section.items.length === 0 && section.href ? (
          <SidebarLink
            key={section.label}
            href={section.href}
            label={section.label}
            icon={section.icon}
            active={current === section.href}
            onNavigate={onNavigate}
          />
        ) : (
          <SidebarGroup
            key={section.label}
            section={section}
            current={current}
            pathname={pathname}
            onNavigate={onNavigate}
          />
        ),
      )}
    </nav>
  );
}

const ROW = "flex min-h-10 items-center gap-3 rounded-lg px-3 text-[0.9375rem] transition-colors";

function SidebarLink({
  href,
  label,
  icon,
  active,
  onNavigate,
}: {
  href: string;
  label: string;
  icon: ResolvedSection["icon"];
  active: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={appHref(href)}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        ROW,
        active
          ? "bg-sidebar-active font-semibold text-white shadow-sm"
          : "text-sidebar-text hover:bg-sidebar-hover hover:text-white",
      )}
    >
      <NavIcon name={icon} className="size-5 shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  );
}

function SidebarGroup({
  section,
  current,
  pathname,
  onNavigate,
}: {
  section: ResolvedSection;
  current: string | null;
  pathname: string;
  onNavigate?: () => void;
}) {
  const containsActive =
    current !== null && (current === section.href || section.items.some((item) => item.href === current));
  const headerActive = current !== null && current === section.href;

  /*
   * A section is open when it contains the current route, unless the user has
   * toggled it since the last navigation. Derived during render rather than
   * synced in an effect: an effect would paint the wrong state for one frame
   * and re-render immediately after (react-hooks/set-state-in-effect).
   */
  const [override, setOverride] = React.useState<boolean | null>(null);
  const [lastPath, setLastPath] = React.useState(pathname);
  if (lastPath !== pathname) {
    // React's documented "adjust state when a prop changes" pattern: a
    // navigation clears the manual override so the route decides again.
    setLastPath(pathname);
    setOverride(null);
  }
  const open = override ?? containsActive;

  const panelId = `nav-${section.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const rowTone = headerActive
    ? "bg-sidebar-active font-semibold text-white shadow-sm"
    : containsActive
      ? "font-semibold text-white"
      : "text-sidebar-text";

  const toggle = (
    <button
      type="button"
      onClick={() => setOverride(!open)}
      aria-expanded={open}
      aria-controls={panelId}
      aria-label={section.href ? `${open ? "Collapse" : "Expand"} ${section.label}` : undefined}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md",
        section.href ? "size-8 hover:bg-sidebar-hover" : "",
      )}
    >
      <Icons.chevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
    </button>
  );

  return (
    <div>
      {section.href ? (
        <div className={cn(ROW, "pr-1", rowTone, !headerActive && "hover:bg-sidebar-hover hover:text-white")}>
          <Link
            href={appHref(section.href)}
            onClick={onNavigate}
            aria-current={headerActive ? "page" : undefined}
            className="flex min-h-10 min-w-0 flex-1 items-center gap-3"
          >
            <NavIcon name={section.icon} className="size-5 shrink-0" />
            <span className="truncate">{section.label}</span>
          </Link>
          {toggle}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOverride(!open)}
          aria-expanded={open}
          aria-controls={panelId}
          className={cn(ROW, "w-full hover:bg-sidebar-hover hover:text-white", rowTone)}
        >
          <NavIcon name={section.icon} className="size-5 shrink-0" />
          <span className="flex-1 truncate text-left">{section.label}</span>
          <Icons.chevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} />
        </button>
      )}

      <div id={panelId} hidden={!open} className="mt-1 mb-1.5 flex flex-col gap-0.5 pl-4">
        {section.items.map((item) => {
          const active = item.href === current;
          return (
            <Link
              key={item.href}
              href={appHref(item.href)}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative block rounded-lg py-1.5 pr-2.5 pl-5 text-sm transition-colors",
                active
                  ? "bg-white/12 font-semibold text-white before:absolute before:inset-y-1.5 before:left-1.5 before:w-0.5 before:rounded-full before:bg-sidebar-accent"
                  : "text-sidebar-muted hover:bg-sidebar-hover hover:text-white",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The subscription card at the foot of the sidebar.
 *
 * WorkEasy360's entitlement contract answers allow/deny/read-only only — it
 * carries no plan name, price or validity (backend/sso/entitlement.py), so
 * none is shown or guessed here. "Manage Plan" opens the central subscription
 * management page configured for this deployment (WORKEASY360_MANAGE_PLAN_URL);
 * with none configured the card is not rendered.
 */
export function PlanCard({ manageUrl }: { manageUrl: string }) {
  return (
    <div className="m-3 rounded-xl border border-sidebar-line bg-white/5 p-3.5">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent/15 text-sidebar-accent"
        >
          <Icons.check className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-sidebar-muted">Your plan</p>
          <p className="text-sm font-semibold text-white">Managed in WorkEasy360</p>
        </div>
      </div>
      <a
        href={manageUrl}
        className="mt-3 flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white text-sm font-semibold text-brand-950 transition-colors hover:bg-brand-50"
      >
        Manage Plan
        <Icons.chevronRight className="size-4" />
      </a>
    </div>
  );
}
