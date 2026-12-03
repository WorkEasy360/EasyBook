"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox, FormError, FormField, Input } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api/browser";
import { fieldErrorsOf, formErrorOf, referenceOf } from "@/lib/api/errors";
import { useApiMutation } from "@/lib/hooks/use-api";
import { OPTIONAL_MODULES, moduleEnabled, type OptionalModule } from "@/lib/modules";
import type { Organization, OrganizationSettingsInput } from "@/types/api/accounts";

const MODULE_HINTS: Record<OptionalModule, string> = {
  sales_orders: "Confirm a customer's order before delivering or invoicing it.",
  delivery_challans: "Send goods out of a warehouse before the invoice.",
  purchase_orders: "Order from a vendor before the goods or bill arrive.",
  goods_receipts: "Record goods arriving in a warehouse before the bill.",
};

const MODULE_KEYS = Object.keys(OPTIONAL_MODULES) as OptionalModule[];

const schema = z.object({
  name: z.string().trim().min(1, "Enter the organization name.").max(255),
  legal_name: z.string().trim().max(255),
  sales_orders_enabled: z.boolean(),
  delivery_challans_enabled: z.boolean(),
  purchase_orders_enabled: z.boolean(),
  goods_receipts_enabled: z.boolean(),
});
type Values = z.infer<typeof schema>;

function defaultsOf(organization: Organization): Values {
  return {
    name: organization.name,
    legal_name: organization.legal_name ?? "",
    sales_orders_enabled: moduleEnabled(organization, "sales_orders"),
    delivery_challans_enabled: moduleEnabled(organization, "delivery_challans"),
    purchase_orders_enabled: moduleEnabled(organization, "purchase_orders"),
    goods_receipts_enabled: moduleEnabled(organization, "goods_receipts"),
  };
}

/**
 * The owner's organization settings (PATCH organizations/current/). Only the
 * name, legal name and optional modules are editable — the backend refuses
 * currency, time zone, fiscal year start and GSTIN because changing them would
 * re-date or re-value books already posted.
 */
export function OrganizationSettingsForm({ organization }: { organization: Organization }) {
  const router = useRouter();
  const toast = useToast();
  const [formError, setFormError] = React.useState<{ message: string | null; reference: string | null }>({
    message: null,
    reference: null,
  });
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isDirty },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaultsOf(organization) });

  const mutation = useApiMutation<Organization, OrganizationSettingsInput>(
    "organizations",
    (input) => api.patch<Organization>("organizations/current", input),
    {
      onSuccess: (saved) => {
        toast.push({ tone: "success", title: "Organization settings saved", description: saved.name });
        reset(defaultsOf(saved));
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
    mutation.mutate(values);
  }

  return (
    <form
      method="post"
      noValidate
      aria-label="Organization settings"
      onSubmit={(event) => void handleSubmit(onSubmit)(event)}
      className="flex flex-col gap-5"
    >
      <FormError message={formError.message} reference={formError.reference} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Organization name" required error={errors.name?.message ?? null}>
          <Input {...register("name")} />
        </FormField>
        <FormField
          label="Legal name"
          error={errors.legal_name?.message ?? null}
          hint="As registered, if different. Printed on documents."
        >
          <Input {...register("legal_name")} />
        </FormField>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-ink-900">Optional workflows</legend>
        <p className="text-xs text-ink-500">
          Turning one off hides it and stops new documents of that kind. Existing ones stay available and can still be
          completed.
        </p>
        {MODULE_KEYS.map((module) => (
          <Checkbox
            key={module}
            label={OPTIONAL_MODULES[module].label}
            hint={MODULE_HINTS[module]}
            {...register(OPTIONAL_MODULES[module].flag)}
          />
        ))}
      </fieldset>

      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={mutation.isPending} disabled={!isDirty}>
          Save organization settings
        </Button>
      </div>
    </form>
  );
}
