import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/features/auth/login-form";
import { BooksLoginCard, BooksShowcase, OrDivider, SignInLink } from "@/features/auth/books-login";
import { WorkEasyMark } from "@/components/brand/brand";
import { Icons } from "@/components/ui/icons";
import { readSignInMethods, safePath, ssoErrorMessage } from "@/lib/auth/workeasy360";

export const metadata: Metadata = { title: "Books Login" };

/**
 * WorkEasy360 Books sign-in (upgrade brief, section 04).
 *
 * Which methods exist is Django's decision (`/auth/methods/`,
 * WORKEASY360_SSO_ONLY): in production only WorkEasy360's shared identity,
 * locally usually both. With WorkEasy360 available:
 *
 * - "Log In to Books" starts the sign-in with `prompt=login`: WorkEasy360
 *   Accounts asks for the email and password (and second factor, when the
 *   person has one) even if a session exists there.
 * - "Continue with WorkEasy360 Account" starts it without a prompt, so a
 *   person already signed in to WorkEasy360 continues with that session, and
 *   WorkEasy360's own chooser offers "Continue as …" or another account.
 * - "Forgot Password?" is WorkEasy360's: recovery lives with the password.
 *
 * Books itself has no password for a WorkEasy360 user and never collects
 * one; the email and password fields appear only where Django still accepts
 * an EasyBook password (development, `?method=password`).
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string; registered?: string; sso_error?: string; method?: string }>;
}) {
  const params = await searchParams;
  const expired = params.reason === "expired";
  const ssoError = ssoErrorMessage(params.sso_error);
  const methods = await readSignInMethods();
  const nextPath = safePath(params.next);
  const showPassword = methods.password && (!methods.workeasy360 || params.method === "password");
  const passwordHref = `/login?${new URLSearchParams({ ...(nextPath ? { next: nextPath } : {}), method: "password" })}`;
  const startHref = (prompt?: "login") =>
    `/api/auth/workeasy360/start?${new URLSearchParams({
      ...(prompt ? { prompt } : {}),
      ...(nextPath ? { next: nextPath } : {}),
    })}`.replace(/\?$/, "");

  const notice =
    ssoError ??
    (expired
      ? "Your session expired. Please sign in again."
      : params.registered
        ? "Your account is ready. Sign in to continue."
        : null);

  return (
    <div className="grid min-h-dvh bg-canvas lg:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)]">
      <BooksShowcase />
      <main className="flex items-center justify-center px-4 py-8 sm:px-8">
        <BooksLoginCard
          notice={notice}
          noticeTone={ssoError || expired ? "warning" : "success"}
          footer={
            methods.password ? (
              <>
                New to WorkEasy360 Books?{" "}
                <Link href="/register" className="font-semibold text-brand-700 hover:underline">
                  Create an account
                </Link>
              </>
            ) : null
          }
        >
          {showPassword ? (
            /*
              `next` is passed through as a PATH only and is re-validated in
              the form before it is used, so a crafted ?next=https://evil
              cannot turn sign-in into an open redirect (spec §80).
            */
            <LoginForm nextPath={params.next ?? null} submitLabel="Log In to Books" />
          ) : methods.workeasy360 ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-start gap-3 rounded-xl border border-ink-200 bg-ink-50 px-4 py-3 text-sm text-ink-700">
                <Icons.lock className="mt-0.5 size-5 shrink-0 text-brand-700" />
                <p>
                  You sign in with your <strong className="text-ink-900">WorkEasy360</strong> email address and
                  password, on WorkEasy360 Accounts. Two-factor authentication applies when you have it on.
                </p>
              </div>
              <div className="flex justify-end">
                <a href={startHref("login")} className="text-sm font-semibold text-brand-700 hover:underline">
                  Forgot Password?
                </a>
              </div>
              <SignInLink href={startHref("login")} variant="primary">
                <Icons.login className="size-6" />
                Log In to Books
              </SignInLink>
            </div>
          ) : (
            <p role="alert" className="rounded-lg border border-warning-100 bg-warning-50 px-3 py-2 text-sm text-warning-700">
              Sign-in is not available right now. Please try again in a moment.
            </p>
          )}

          {methods.workeasy360 ? (
            <>
              <OrDivider />
              <SignInLink href={startHref()} variant="outline">
                <WorkEasyMark className="size-7" />
                Continue with WorkEasy360 Account
              </SignInLink>
            </>
          ) : null}

          {methods.workeasy360 && methods.password && !showPassword ? (
            <p className="mt-4 text-center text-sm">
              <a href={passwordHref} className="font-medium text-ink-600 underline-offset-2 hover:underline">
                Use an EasyBook password instead
              </a>
            </p>
          ) : null}
        </BooksLoginCard>
      </main>
    </div>
  );
}
