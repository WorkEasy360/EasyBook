"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { FormError, FormField, Input, Select, Textarea } from "@/components/ui/field";
import { NumericInput } from "@/components/ui/numeric-input";
import { Money } from "@/components/ui/money";
import { PAYMENT_METHOD_LABELS } from "@/components/ui/status-badge";
import { useToast } from "@/components/ui/toast";
import { useOrg } from "@/components/providers/org-provider";
import { AccountPicker } from "@/features/shared/pickers";
import { useUnsavedChanges } from "@/lib/hooks/use-unsaved-changes";
import { useIdempotentMutation } from "@/lib/hooks/use-api";
import { api } from "@/lib/api/browser";
import { fieldErrorsOf, formErrorOf, referenceOf } from "@/lib/api/errors";
import { todayInZone } from "@/lib/datetime";
import { isValidDecimal, money } from "@/lib/money";
import type { CustomerRefund, CustomerRefundInput, PaymentMethod } from "@/types/api/sales";

/**
 * Pay back credit held for a customer: the unapplied part of one payment or
 * one issued credit note. sales/services/refunds.py :: record_refund posts
 * Dr the source's customer-credit liability / Cr the account chosen here, and
 * re-checks the available credit under a row lock. A refund is final (no
 * draft, no edit), so the submission carries an Idempotency-Key.
 */

const METHODS = Object.keys(PAYMENT_METHOD_LABELS) as [PaymentMethod, ...PaymentMethod[]];

export interface RefundSource {
  kind: "payment" | "credit_note";
  id: string;
  /** PAY-0001 / CN-0001, for labels. */
  number: string;
  /** Server-reported credit still held (available_credit). */
  available: string;
  /** Refunds cannot be dated before the source document. */
  date: string;
}

function schemaFor(available: string, earliest: string) {
  return z.object({
    refund_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the refund date.")
      .refine((value) => value >= earliest, "A refund cannot be dated before the document it refunds."),
    amount: z
      .string()
      .refine((value) => isValidDecimal(value) && money(value).gt(0), "Enter an amount above zero.")
      .refine(
        (value) => !isValidDecimal(value) || money(value).lte(money(available)),
        "More than the credit this document holds.",
      ),
    payment_method: z.enum(METHODS),
    reference: z.string().max(255),
    source_account_id: z.string().min(1, "Choose the account the money is paid from."),
    notes: z.string().max(4000),
  });
}

type Values = z.infer<ReturnType<typeof schemaFor>>;

export function RefundForm({ source, defaultAccountId }: { source: RefundSource; defaultAccountId: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const org = useOrg();
  const [formError, setFormError] = React.useState<{ message: string | null; reference: string | null }>({
    message: null,
    reference: null,
  });
  const schema = React.useMemo(() => schemaFor(source.available, source.date), [source.available, source.date]);

  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      refund_date: todayInZone(org.timeZone),
      amount: source.available,
      payment_method: "bank_transfer",
      reference: "",
      source_account_id: defaultAccountId ?? "",
      notes: "",
    },
  });

  useUnsavedChanges(isDirty && !isSubmitting);

  const mutation = useIdempotentMutation<CustomerRefund, CustomerRefundInput>(
    "sales/refunds",
    (input, idempotencyKey) => api.post<CustomerRefund>("sales/refunds", input, { idempotencyKey }),
    {
      onSuccess: (saved) => {
        toast.push({ tone: "success", title: `Refund ${saved.refund_number} recorded` });
        router.push(`/sales/refunds/${saved.id}`);
        router.refresh();
      },
      onError: (error) => {
        setFormError({ message: formErrorOf(error), reference: referenceOf(error) });
        for (const [field, messages] of Object.entries(fieldErrorsOf(error))) {
          if (field in schema.shape && messages[0]) {
            setError(field as keyof Values, { type: "server", message: messages[0] });
          }
        }
      },
    },
  );

  function onSubmit(values: Values) {
    setFormError({ message: null, reference: null });
    mutation.mutate({
      ...(source.kind === "payment" ? { payment_id: source.id } : { credit_note_id: source.id }),
      refund_date: values.refund_date,
      amount: values.amount,
      payment_method: values.payment_method,
      reference: values.reference,
      source_account_id: values.source_account_id,
      notes: values.notes,
    });
  }

  return (
    <form method="post" noValidate onSubmit={(event) => void handleSubmit(onSubmit)(event)} className="flex flex-col gap-4">
      <FormError message={formError.message} reference={formError.reference} />

      <Card>
        <CardHeader
          title="Refund"
          description={
            <>
              {source.number} holds <Money value={source.available} strong /> of credit for this customer.
            </>
          }
        />
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Refund date" required error={errors.refund_date?.message ?? null} hint="The journal is posted on this date.">
            <Input type="date" {...register("refund_date")} />
          </FormField>

          <FormField label="Amount refunded" required error={errors.amount?.message ?? null}>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <NumericInput nonNegative value={field.value} onValueChange={field.onChange} onBlur={field.onBlur} />
              )}
            />
          </FormField>

          <FormField label="Method" required error={errors.payment_method?.message ?? null}>
            <Select {...register("payment_method")}>
              {METHODS.map((method) => (
                <option key={method} value={method}>
                  {PAYMENT_METHOD_LABELS[method]}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField
            label="Paid from"
            required
            error={errors.source_account_id?.message ?? null}
            hint="An asset account — bank or cash. It is credited with the amount refunded."
            className="sm:col-span-2 lg:col-span-1"
          >
            <Controller
              control={control}
              name="source_account_id"
              render={({ field }) => (
                <AccountPicker accountType="asset" value={field.value || null} onChange={(value) => field.onChange(value ?? "")} />
              )}
            />
          </FormField>

          <FormField label="Reference" error={errors.reference?.message ?? null} hint="Cheque number, UTR or transaction id.">
            <Input {...register("reference")} />
          </FormField>

          <FormField label="Notes" error={errors.notes?.message ?? null} className="sm:col-span-2 lg:col-span-3">
            <Textarea rows={3} {...register("notes")} />
          </FormField>
        </CardBody>
      </Card>

      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={() => router.back()} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={mutation.isPending} loadingLabel="Recording">
          Record refund
        </Button>
      </div>
    </form>
  );
}
