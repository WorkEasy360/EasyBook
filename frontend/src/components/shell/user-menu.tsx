"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { SIGN_OUT_FAILED_MESSAGE, endEasyBookSession } from "@/lib/auth/sign-out";
import { WORKEASY360_SIGN_OUT_PATH } from "@/lib/auth/workeasy360-paths";
import { displayName, initialsOf, type User } from "@/types/api/accounts";
import { ThemeToggle } from "./theme-toggle";

/**
 * Account menu. A disclosure rather than an ARIA menu: the menu pattern
 * commits to arrow-key navigation and typeahead, and two plain items reached
 * with Tab serve a keyboard user better than a half-implemented menu. Escape
 * closes it and puts focus back on the trigger.
 */
export function UserMenu({
  user,
  roleLabel,
  signOutOfWorkeasy360 = false,
}: {
  user: User;
  /** The user's role in the active organization, shown under the name. */
  roleLabel?: string;
  signOutOfWorkeasy360?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);
  const [signOutFailed, setSignOutFailed] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function signOut(everywhere = false) {
    setSigningOut(true);
    setSignOutFailed(false);
    // Carry on only once EasyBook's own session has really ended. Going on to
    // "...and Workeasy360" after a failed sign-out would end the Workeasy360
    // session while this one is still open.
    if (!(await endEasyBookSession())) {
      setSigningOut(false);
      setSignOutFailed(true);
      return;
    }
    // A hard navigation, not router.push: it discards every cached Server
    // Component payload along with the session. "Everywhere" continues to
    // Workeasy360, which asks before signing anyone out of it.
    window.location.assign(everywhere ? WORKEASY360_SIGN_OUT_PATH : "/login");
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex items-center gap-2.5 rounded-lg p-1 pr-1.5 transition-colors hover:bg-ink-100"
      >
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-xs font-semibold text-white"
        >
          {initialsOf(user)}
        </span>
        <span aria-hidden="true" className="hidden min-w-0 text-left md:block">
          <span className="block max-w-40 truncate text-sm font-semibold text-ink-900">{displayName(user)}</span>
          {roleLabel ? <span className="block truncate text-xs text-ink-500">{roleLabel}</span> : null}
        </span>
        <span className="sr-only">Account menu for {displayName(user)}</span>
        <Icons.chevronDown className="size-4 text-ink-500" />
      </button>

      {open ? (
        <div
          id={panelId}
          className="absolute right-0 z-40 mt-1 w-60 rounded-lg border border-ink-200 bg-white py-1 shadow-overlay"
        >
          <div className="border-b border-ink-200 px-3 py-2">
            <p className="truncate text-sm font-medium text-ink-900">{displayName(user)}</p>
            <p className="truncate text-xs text-ink-500">{user.email}</p>
          </div>

          <Link
            href="/settings/profile"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-3 py-2 text-sm text-ink-800 hover:bg-ink-100"
          >
            <Icons.users className="size-4 text-ink-500" />
            My Profile
          </Link>

          <div className="border-y border-ink-200 px-3 py-2">
            <p className="mb-1.5 text-2xs font-medium tracking-wide text-ink-500 uppercase">Appearance</p>
            <ThemeToggle />
          </div>

          <button
            type="button"
            disabled={signingOut}
            onClick={() => void signOut()}
            className={cn(
              "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-800 hover:bg-ink-100",
              signingOut && "cursor-wait opacity-60",
            )}
          >
            <Icons.logout className="size-4 text-ink-500" />
            {signingOut ? "Signing out…" : signOutOfWorkeasy360 ? "Sign out of EasyBook" : "Sign out"}
          </button>
          {signOutOfWorkeasy360 ? (
            <button
              type="button"
              disabled={signingOut}
              onClick={() => void signOut(true)}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-800 hover:bg-ink-100",
                signingOut && "cursor-wait opacity-60",
              )}
            >
              <Icons.logout className="size-4 text-ink-500" />
              Sign out of EasyBook and Workeasy360
            </button>
          ) : null}
          {signOutFailed ? (
            <p role="alert" className="px-3 py-2 text-xs text-danger-600">
              {SIGN_OUT_FAILED_MESSAGE}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
