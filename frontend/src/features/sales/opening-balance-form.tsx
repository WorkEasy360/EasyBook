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
import { AccountPicker, CustomerPicker } from "@/features/shared/pickers";
import { useUnsavedChanges } from "@/lib/hooks/use-unsaved-changes";
import { useIdempotentMutation } from "@/lib/hooks/use-api";
import { api } from "@/lib/api/browser";
import { fieldErrorsOf, formErrorOf, referenceOf } from "@/lib/api/errors";
import { isValidDecimal, money } from "@/lib/money";
import type { CustomerOpeningBalance, CustomerOpeningBalanceInput } from "@/types/api/sales";

/**
 * Record what a customer already owed when the books started.
 * sales/services/opening_balances.py :: record_customer_opening_balance posts
 * Dr the receivable (asset) / Cr the equity account chosen here on the opening
 * date. It is not an invoice: no revenue, no GST. Recording is final (void is
 * the only change), so the submission carries an Idempotency-Key.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const schema = z
  .object({
    customer_id: z.string().min(1, "Choose a customer."),
    opening_date: z.string().regex(DATE, "Enter the date the balance was owed on."),
    due_date: z.string().refine((value) => value === "" || DATE.test(value), "Enter a date or leave it blank."),
    amount: z.string().refine((value) => isValidDecimal(value) && money(value).gt(0), "Enter an amount above zero."),
    receivable_account_id: z.string().min(1, "Choose the receivable account."),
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
  "customer_id",
  "opening_date",
  "due_date",
  "amount",
  "receivable_account_id",
  "contra_account_id",
  "reference",
  "notes",
]);

export interface OpeningBalanceFormInitial {
  customer_id?: string;
  /** Accounts used by the last opening balance recorded, as defaults. */
  receivable_account_id?: string | null;
  contra_account_id?: string | null;
}

export function OpeningBalanceForm({ initial = {}, defaultDate }: { initial?: OpeningBalanceFormInitial; defaultDate: string }) {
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
      customer_id: initial.customer_id ?? "",
      opening_date: defaultDate,
      due_date: "",
      amount: "",
      receivable_account_id: initial.receivable_account_id ?? "",
      contra_account_id: initial.contra_account_id ?? "",
      reference: "",
      notes: "",
    },
  });

  useUnsavedChanges(isDirty && !isSubmitting);

  const mutation = useIdempotentMutation<CustomerOpeningBalance, CustomerOpeningBalanceInput>(
    "sales/opening-balances",
    (input, idempotencyKey) => api.post<CustomerOpeningBalance>("sales/opening-balances", input, { idempotencyKey }),
    {
      onSuccess: (saved) => {
        toast.push({ tone: "success", title: `Opening balance ${saved.number} recorded` });
        router.push(`/sales/opening-balances/${saved.id}`);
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
      customer_id: values.customer_id,
      opening_date: values.opening_date,
      due_date: values.due_date || null,
      amount: values.amount,
      receivable_account_id: values.receivable_account_id,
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
          description="An amount the customer owed before you started using these books. It is posted to receivables against an equity account — never to sales or GST."
        />
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Customer" required error={errors.customer_id?.message ?? null} className="sm:col-span-2 lg:col-span-1">
            <Controller
              control={control}
              name="customer_id"
              render={({ field }) => (
                <CustomerPicker value={field.value || null} onChange={(value) => field.onChange(value ?? "")} />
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
            label="Receivable account"
            required
            error={errors.receivable_account_id?.message ?? null}
            hint="An asset account, normally Accounts Receivable. It is debited."
          >
            <Controller
              control={control}
              name="receivable_account_id"
              render={({ field }) => (
                <AccountPicker accountType="asset" value={field.value || null} onChange={(value) => field.onChange(value ?? "")} />
              )}
            />
          </FormField>

          <FormField
            label="Equity account"
            required
            error={errors.contra_account_id?.message ?? null}
            hint="Normally Opening Balance Equity. It is credited."
          >
            <Controller
              control={control}
              name="contra_account_id"
              render={({ field }) => (
                <AccountPicker accountType="equity" value={field.value || null} onChange={(value) => field.onChange(value ?? "")} />
              )}
            />
          </FormField>

          <FormField label="Reference" error={errors.reference?.message ?? null} hint="The invoice number in your previous system, if any.">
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
