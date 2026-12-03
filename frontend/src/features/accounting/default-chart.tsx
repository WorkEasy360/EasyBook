"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api/browser";
import { formErrorOf, referenceOf } from "@/lib/api/errors";
import { useApiMutation } from "@/lib/hooks/use-api";
import type { Account } from "@/types/api/accounting";

/**
 * Applies the standard chart of accounts (POST accounting/accounts/default-chart/)
 * to an organization whose chart is empty — the backend refuses otherwise
 * (409 chart_not_empty). Opt-in: an organization moving from another system
 * builds its own chart instead.
 */
export function DefaultChartButton() {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<{ message: string | null; reference: string | null }>({
    message: null,
    reference: null,
  });

  const mutation = useApiMutation<Account[], void>(
    "accounting/accounts",
    () => api.post<Account[]>("accounting/accounts/default-chart", {}),
    {
      onSuccess: (accounts) => {
        toast.push({
          tone: "success",
          title: "Standard chart of accounts added",
          description: `${accounts.length} accounts created.`,
        });
        setOpen(false);
        router.refresh();
      },
      onError: (failure) => setError({ message: formErrorOf(failure), reference: referenceOf(failure) }),
    },
  );

  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          setError({ message: null, reference: null });
          setOpen(true);
        }}
      >
        Use the standard chart
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          if (!mutation.isPending) setOpen(false);
        }}
        title="Add the standard chart of accounts?"
        dismissible={!mutation.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button variant="primary" loading={mutation.isPending} onClick={() => mutation.mutate()}>
              Add accounts
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-ink-700">
          <FormError message={error.message} reference={error.reference} />
          <p>
            This adds a starting set of accounts: cash and bank, receivables and payables, inventory, GST input credit
            and GST payable, TDS payable, owner&apos;s capital and opening balance equity, sales and other income, cost
            of goods sold and common expenses.
          </p>
          <p>
            Fixed assets, long-term loans, cost of goods sold and other income or expense are already grouped for the
            balance sheet and profit and loss. You can rename, re-code or deactivate any of them afterwards.
          </p>
        </div>
      </Dialog>
    </>
  );
}
