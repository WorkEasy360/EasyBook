"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import type { ResolvedSection } from "@/lib/navigation";
import { PlanCard, SidebarNav } from "./sidebar";
import { OrgSwitcher } from "./org-switcher";
import { UserMenu } from "./user-menu";
import { IconButton } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { BooksBadge, WorkEasyWordmark } from "@/components/brand/brand";
import type { Organization, User } from "@/types/api/accounts";

/**
 * Application chrome: the dark teal sidebar (fixed on desktop, an off-canvas
 * drawer below lg) and the header with the organization switcher, search, the
 * AI Assistant and the account menu (WorkEasy360 Books upgrade, sections 03,
 * 05 and 06).
 *
 * This is a Client Component because the drawer, the switcher and the menus
 * are interactive — but it takes its content as `children`, so the PAGES it
 * wraps stay Server Components and their data never travels through the
 * client bundle (spec §75).
 *
 * Not in the header, on purpose: notifications (no notifications API exists —
 * frontend/CLAUDE.md "BACKEND CONTRACT BLOCKERS") and help (the unified
 * Helpdesk exposes no contract to this product). A bell with no unread count
 * behind it would be a control that does nothing.
 */

export function AppShell({
  sections,
  user,
  roleLabel,
  organizations,
  organization,
  signOutOfWorkeasy360 = false,
  canUseAssistant = false,
  managePlanUrl = null,
  children,
}: {
  sections: ResolvedSection[];
  user: User;
  roleLabel?: string;
  organizations: Organization[];
  organization: Organization;
  /** Offer "Sign out of EasyBook and Workeasy360" (decided by the server). */
  signOutOfWorkeasy360?: boolean;
  /** The role may use Ask Books (USE_AI_ASSISTANT). */
  canUseAssistant?: boolean;
  /** WorkEasy360's subscription management page, when this deployment names one. */
  managePlanUrl?: string | null;
  children: React.ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const pathname = usePathname();
  const drawerRef = React.useRef<HTMLDialogElement>(null);
  const openerRef = React.useRef<HTMLButtonElement>(null);

  /*
   * Close the drawer on navigation — otherwise it stays open over the page the
   * user just asked for. Adjusted during render rather than in an effect: an
   * effect would paint the new page with the drawer still covering it for a
   * frame (react-hooks/set-state-in-effect).
   */
  const [lastPath, setLastPath] = React.useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (drawerOpen) setDrawerOpen(false);
  }

  /*
   * The drawer is a native modal <dialog>: showModal() gives the focus trap,
   * the inert background, Escape handling and the top layer from the platform
   * (the same reasoning as components/ui/dialog.tsx). On close, focus goes
   * back to the button that opened it, so a keyboard user is not dropped at
   * the top of the document.
   */
  React.useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    if (drawerOpen && !drawer.open) {
      drawer.showModal();
    } else if (!drawerOpen && drawer.open) {
      drawer.close();
      openerRef.current?.focus();
    }
  }, [drawerOpen]);

  React.useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    function onCancel(event: Event) {
      event.preventDefault();
      setDrawerOpen(false);
    }
    drawer.addEventListener("cancel", onCancel);
    return () => drawer.removeEventListener("cancel", onCancel);
  }, []);

  const sidebarBody = (onNavigate?: () => void) => (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-color:rgb(255_255_255/0.2)_transparent]">
        <SidebarNav sections={sections} onNavigate={onNavigate} />
      </div>
      {managePlanUrl ? <PlanCard manageUrl={managePlanUrl} /> : null}
    </>
  );

  return (
    <div className="min-h-dvh">
      {/* First tab stop on every page. */}
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* --- Desktop sidebar ------------------------------------------- */}
      <aside
        data-print="hide"
        className="fixed inset-y-0 left-0 z-30 hidden w-(--spacing-sidebar) flex-col bg-gradient-to-b from-sidebar to-sidebar-deep lg:flex"
      >
        <SidebarBrand />
        {sidebarBody()}
      </aside>

      {/* --- Mobile drawer --------------------------------------------- */}
      <dialog
        ref={drawerRef}
        aria-label="Navigation"
        data-print="hide"
        onClick={(event) => {
          // A click on the <dialog> box itself (not its panel) is the backdrop.
          if (event.target === drawerRef.current) setDrawerOpen(false);
        }}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-72 max-w-[85vw] bg-gradient-to-b from-sidebar to-sidebar-deep p-0 backdrop:bg-scrim lg:hidden"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-start justify-between pr-2">
            <SidebarBrand />
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setDrawerOpen(false)}
              className="mt-4 flex size-9 items-center justify-center rounded-lg text-sidebar-text hover:bg-sidebar-hover"
            >
              <Icons.close className="size-5" />
            </button>
          </div>
          {sidebarBody(() => setDrawerOpen(false))}
        </div>
      </dialog>

      {/* --- Main column ------------------------------------------------ */}
      <div className="lg:pl-(--spacing-sidebar)">
        <header
          data-print="hide"
          className="sticky top-0 z-20 flex h-(--spacing-header) items-center gap-2 border-b border-ink-200 bg-white/95 px-3 backdrop-blur-sm sm:gap-3 sm:px-5"
        >
          <IconButton
            ref={openerRef}
            label="Open navigation"
            icon={<Icons.menu className="size-5" />}
            size="sm"
            className="lg:hidden"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          />

          <div className="min-w-0 flex-1 sm:max-w-sm">
            <OrgSwitcher organizations={organizations} active={organization} />
          </div>

          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <SearchEntry />
            {canUseAssistant ? (
              <Link
                href="/ai"
                className={cn(
                  "flex h-9 items-center gap-2 rounded-full border border-ai-200 bg-ai-50 px-2.5 text-sm font-semibold text-ai-700 transition-colors sm:px-4",
                  "hover:border-ai-300 hover:bg-ai-100",
                  pathname.startsWith("/ai") && "border-ai-300 bg-ai-100",
                )}
              >
                <Icons.sparkles className="size-4.5" />
                <span className="hidden sm:inline">AI Assistant</span>
                <span className="sr-only sm:hidden">AI Assistant</span>
              </Link>
            ) : null}
            <span aria-hidden="true" className="mx-1 hidden h-8 w-px bg-ink-200 md:block" />
            <UserMenu user={user} roleLabel={roleLabel} signOutOfWorkeasy360={signOutOfWorkeasy360} />
          </div>
        </header>

        {/* tabIndex -1: the skip link must be able to move focus here, not just scroll. */}
        <main id="main-content" tabIndex={-1} className="min-w-0 focus:outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}

function SidebarBrand() {
  return (
    <Link href="/dashboard" className="flex shrink-0 flex-col items-center gap-3 px-4 pt-5 pb-4">
      <WorkEasyWordmark tone="dark" />
      <BooksBadge size="md" className="w-36 justify-center" />
      <span className="sr-only">WorkEasy360 Books home</span>
    </Link>
  );
}

/**
 * Search entry point.
 *
 * BACKEND CONTRACT BLOCKER: there is no cross-entity search endpoint —
 * documents/api/urls.py exposes /documents/search/ and nothing else does
 * (spec §63). Until one exists this opens document search rather than
 * pretending to search customers, invoices and bills.
 */
function SearchEntry() {
  return (
    <Link
      href="/documents?focus=search"
      aria-label="Search documents"
      title="Search documents"
      className="flex size-9 items-center justify-center rounded-lg text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900"
    >
      <Icons.search className="size-5" />
    </Link>
  );
}
