import Link from "next/link";
import { OPTIONAL_MODULES, type OptionalModule } from "@/lib/modules";

/** Shown on a turned-off module's list: why "New" is missing, and that history is kept. */
export function ModuleOffNotice({ module }: { module: OptionalModule }) {
  const { label } = OPTIONAL_MODULES[module];
  return (
    <p role="status" className="rounded-md border border-ink-200 bg-ink-50 px-3 py-2 text-sm text-ink-700">
      {label} are turned off for this organization, so new ones cannot be created. Existing ones remain available
      below and can still be completed.{" "}
      <Link href="/settings" className="font-medium text-brand-700 hover:underline">
        Settings
      </Link>
    </p>
  );
}
