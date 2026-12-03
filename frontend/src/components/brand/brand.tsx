import { cn } from "@/lib/cn";

/**
 * WorkEasy360 brand marks, in ONE place.
 *
 * No approved logo file is committed to this repository, so the mark below is
 * a plain vector stand-in drawn from the product's colours. When the approved
 * asset is supplied, replace `WorkEasyMark`'s SVG here and every screen (the
 * sign-in page, the sidebar, the mobile drawer) follows.
 */

export function WorkEasyMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={cn("size-8 shrink-0", className)} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="we360-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#00e676" />
          <stop offset="1" stopColor="#00a846" />
        </linearGradient>
      </defs>
      <path
        d="M20 3.5a16.5 16.5 0 1 0 15.6 11.1"
        fill="none"
        stroke="url(#we360-mark)"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <path
        d="M10.5 14.5l4.2 12 5.3-9.5 5.3 9.5 4.2-12"
        fill="none"
        stroke="url(#we360-mark)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** "WorkEasy360" — "360" in the bright accent. `tone` follows the surface it sits on. */
export function WorkEasyWordmark({
  tone = "light",
  className,
}: {
  tone?: "light" | "dark";
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <WorkEasyMark />
      <span
        className={cn(
          "text-xl font-bold tracking-tight",
          tone === "dark" ? "text-white" : "text-ink-900",
        )}
      >
        WorkEasy<span className={tone === "dark" ? "text-brand-400" : "text-brand-600"}>360</span>
      </span>
    </span>
  );
}

export function BookGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("size-5", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 6.5C10.3 5 7.7 4.5 3.5 4.7v13.6c4.2-.2 6.8.3 8.5 1.8 1.7-1.5 4.3-2 8.5-1.8V4.7C16.3 4.5 13.7 5 12 6.5z" />
      <path d="M12 6.5v13.6" />
    </svg>
  );
}

/** The green "Books" product badge. */
export function BooksBadge({ size = "md", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-lg bg-gradient-to-b from-brand-500 to-brand-700 font-semibold text-white shadow-sm",
        size === "sm" && "gap-1.5 px-2.5 py-1 text-sm",
        size === "md" && "gap-2 px-3.5 py-1.5 text-lg",
        size === "lg" && "gap-2.5 px-5 py-2 text-2xl",
        className,
      )}
    >
      <BookGlyph className={size === "lg" ? "size-7" : size === "md" ? "size-5" : "size-4"} />
      Books
    </span>
  );
}
