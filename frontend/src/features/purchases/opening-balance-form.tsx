"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { FormError, FormField, Input, Textarea } from "@/components/ui/field";
import { NumericInput } from "@/components/ui/numeric-input";
import { useToast } from "@/components/ui/toast";
import { AccountPicker, VendorPicker } from "@/features/shared/pickers";
import { useUnsavedChanges } from "@/lib/hooks/use-unsaved-changes";
import { useIdempotentMutation } from "@/lib/hooks/use-api";
import { api } from "@/lib/api/browser";
import { fieldErrorsOf, formErrorOf, referenceOf } from "@/lib/api/errors";
import { isValidDecimal, money } from "@/lib/money";
import type { VendorOpeningBalance, VendorOpeningBalanceInput } from "@/types/api/purchases";

/**
 * Record what the organization already owed a vendor when the books started.
 * purchases/services/opening_balances.py :: record_vendor_opening_balance
 * posts Dr the equity account / Cr the payable (liability) account chosen here
 * on the opening date. It is not a bill: no expense, no GST input. Recording
 * is final (void is the only change), so the submission carries an
 * Idempotency-Key.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const schema = z
  .object({
    vendor_id: z.string().min(1, "Choose a vendor."),
    opening_date: z.string().regex(DATE, "Enter the date the balance was owed on."),
    due_date: z.string().refine((value) => value === "" || DATE.test(value), "Enter a date or leave it blank."),
    amount: z.string().refine((value) => isValidDecimal(value) && money(value).gt(0), "Enter an amount above zero."),
    payable_account_id: z.string().min(1, "Choose the payable account."),
    contra_account_id: z.string().min(1, "Choose the equity account."),
    reference: z.string().max(255),
    notes: z.string().max(4000),
  })
  .refine((values) => values.due_date === "" || values.due_date >= values.opening_date, {
    path: ["due_date"],
    message: "The due date cannot be before the opening date.",
  });

type Values = z.infer<typeof schema>;
const FIELDS = new Set<string>([
  "vendor_id",
  "opening_date",
  "due_date",
  "amount",
  "payable_account_id",
  "contra_account_id",
  "reference",
  "notes",
]);

export interface VendorOpeningBalanceFormInitial {
  vendor_id?: string;
  /** Accounts used by the last opening balance recorded, as defaults. */
  payable_account_id?: string | null;
  contra_account_id?: string | null;
}

export function VendorOpeningBalanceForm({
  initial = {},
  defaultDate,
}: {
  initial?: VendorOpeningBalanceFormInitial;
  defaultDate: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [formError, setFormError] = React.useState<{ message: string | null; reference: string | null }>({
    message: null,
    reference: null,
  });

  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      vendor_id: initial.vendor_id ?? "",
      opening_date: defaultDate,
      due_date: "",
      amount: "",
      payable_account_id: initial.payable_account_id ?? "",
      contra_account_id: initial.contra_account_id ?? "",
      reference: "",
      notes: "",
    },
  });

  useUnsavedChanges(isDirty && !isSubmitting);

  const mutation = useIdempotentMutation<VendorOpeningBalance, VendorOpeningBalanceInput>(
    "purchases/opening-balances",
    (input, idempotencyKey) => api.post<VendorOpeningBalance>("purchases/opening-balances", input, { idempotencyKey }),
    {
      onSuccess: (saved) => {
        toast.push({ tone: "success", title: `Opening balance ${saved.number} recorded` });
        router.push(`/purchases/opening-balances/${saved.id}`);
        router.refresh();
      },
      onError: (error) => {
        setFormError({ message: formErrorOf(error), reference: referenceOf(error) });
        for (const [field, messages] of Object.entries(fieldErrorsOf(error))) {
          if (FIELDS.has(field) && messages[0]) {
            setError(field as keyof Values, { type: "server", message: messages[0] });
          }
        }
      },
    },
  );

  function onSubmit(values: Values) {
    setFormError({ message: null, reference: null });
    mutation.mutate({
      vendor_id: values.vendor_id,
      opening_date: values.opening_date,
      due_date: values.due_date || null,
      amount: values.amount,
      payable_account_id: values.payable_account_id,
      contra_account_id: values.contra_account_id,
      reference: values.reference,
      notes: values.notes,
    });
  }

  return (
    <form method="post" noValidate onSubmit={(event) => void handleSubmit(onSubmit)(event)} className="flex flex-col gap-4">
      <FormError message={formError.message} reference={formError.reference} />

      <Card>
        <CardHeader
          title="Opening balance"
          description="An amount you owed the vendor before you started using these books. It is posted to payables against an equity account — never to purchases, expenses or GST."
        />
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Vendor" required error={errors.vendor_id?.message ?? null} className="sm:col-span-2 lg:col-span-1">
            <Controller
              control={control}
              name="vendor_id"
              render={({ field }) => (
                <VendorPicker value={field.value || null} onChange={(value) => field.onChange(value ?? "")} />
              )}
            />
          </FormField>

          <FormField
            label="Opening date"
            required
            error={errors.opening_date?.message ?? null}
            hint="Usually the day before your books start. The journal is posted on this date."
          >
            <Input type="date" {...register("opening_date")} />
          </FormField>

          <FormField
            label="Due date"
            error={errors.due_date?.message ?? null}
            hint="Used for ageing. Leave blank if it was already due on the opening date."
          >
            <Input type="date" {...register("due_date")} />
          </FormField>

          <FormField label="Amount owed" required error={errors.amount?.message ?? null}>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <NumericInput nonNegative value={field.value} onValueChange={field.onChange} onBlur={field.onBlur} />
              )}
            />
          </FormField>

          <FormField
            label="Payable account"
            required
            error={errors.payable_account_id?.message ?? null}
            hint="A liability account, normally Accounts Payable. It is credited."
          >
            <Controller
              control={control}
              name="payable_account_id"
              render={({ field }) => (
                <AccountPicker
                  accountType="liability"
                  value={field.value || null}
                  onChange={(value) => field.onChange(value ?? "")}
                />
              )}
            />
          </FormField>

          <FormField
            label="Equity account"
            required
            error={errors.contra_account_id?.message ?? null}
            hint="Normally Opening Balance Equity. It is debited."
          >
            <Controller
              control={control}
              name="contra_account_id"
              render={({ field }) => (
                <AccountPicker accountType="equity" value={field.value || null} onChange={(value) => field.onChange(value ?? "")} />
              )}
            />
          </FormField>

          <FormField label="Reference" error={errors.reference?.message ?? null} hint="The vendor's bill number or your previous system's reference, if any.">
            <Input {...register("reference")} />
          </FormField>

          <FormField label="Notes" error={errors.notes?.message ?? null} className="sm:col-span-2">
            <Textarea rows={3} {...register("notes")} />
          </FormField>
        </CardBody>
      </Card>

      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={() => router.back()} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={mutation.isPending} loadingLabel="Recording">
          Record opening balance
        </Button>
      </div>
    </form>
  );
}
