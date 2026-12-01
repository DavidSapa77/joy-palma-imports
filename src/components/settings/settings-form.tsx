"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { AppSettings } from "@/lib/validators/settings";
import { saveSettingsAction } from "@/server/actions/settings";

import { ReceiptPreview } from "./receipt-preview";

type Values = {
  businessName: string;
  logoUrl: string;
  address: string;
  phone: string;
  email: string;
  currencyCode: string;
  currencySymbol: string;
  timeZone: string;
  defaultLowStockThreshold: string;
  importLeadTimeDays: string;
  receiptFooter: string;
};

const toValues = (s: AppSettings): Values => ({
  businessName: s.businessName,
  logoUrl: s.logoUrl ?? "",
  address: s.address ?? "",
  phone: s.phone ?? "",
  email: s.email ?? "",
  currencyCode: s.currencyCode,
  currencySymbol: s.currencySymbol,
  timeZone: s.timeZone,
  defaultLowStockThreshold: String(s.defaultLowStockThreshold),
  importLeadTimeDays: String(s.importLeadTimeDays),
  receiptFooter: s.receiptFooter ?? "",
});

const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive sm:h-8 sm:text-sm";

/** Admin → Settings (UI spec §4.15), with a live receipt preview. */
export function SettingsForm({
  settings,
  timeZones,
  serverNow,
}: {
  settings: AppSettings;
  timeZones: string[];
  /**
   * The preview's date/time, from the server. Reading the clock while rendering
   * would give the server's and the browser's render different minutes
   * (hydration error #418).
   */
  serverNow: string;
}) {
  const [values, setValues] = useState<Values>(() => toValues(settings));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const now = useMemo(() => new Date(serverNow), [serverNow]);

  // Free the object URL of a previewed file.
  useEffect(() => () => void (filePreview && URL.revokeObjectURL(filePreview)), [filePreview]);

  const set =
    (key: keyof Values) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setValues((v) => ({ ...v, [key]: e.target.value }));

  const logoSrc = removeLogo ? null : (filePreview ?? (values.logoUrl || null));

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await saveSettingsAction(formData);
      if (!result.ok) {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
        toast.error(result.error);
        return;
      }
      setError(null);
      setFieldErrors({});
      setValues((v) => ({ ...v, logoUrl: result.logoUrl ?? "" }));
      setRemoveLogo(false);
      setFilePreview(null);
      if (fileRef.current) fileRef.current.value = "";
      toast.success(result.changed.length ? "Settings saved" : "No changes to save");
    });
  }

  const field = (
    key: string,
    label: string,
    control: ReactNode,
    hint?: string,
    className?: string,
  ) => (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={`settings-${key}`}>{label}</Label>
      {control}
      {hint && !fieldErrors[key] && <p className="text-xs text-muted-foreground">{hint}</p>}
      {fieldErrors[key] && (
        <p id={`settings-${key}-error`} className="text-sm text-danger">
          {fieldErrors[key]}
        </p>
      )}
    </div>
  );

  const input = (key: keyof Values, props: React.ComponentProps<typeof Input> = {}) => (
    <Input
      id={`settings-${key}`}
      name={key}
      value={values[key]}
      onChange={set(key)}
      aria-invalid={!!fieldErrors[key]}
      aria-describedby={fieldErrors[key] ? `settings-${key}-error` : undefined}
      {...props}
    />
  );

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start"
    >
      <div className="flex min-w-0 flex-col gap-4">
        {error && <FormAlert>{error}</FormAlert>}

        <Section title="Business profile" description="Shown in the app and on receipts.">
          {field("businessName", "Business name", input("businessName", { maxLength: 100 }))}
          <div className="flex flex-col gap-3">
            <Label>Logo</Label>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex size-14 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
                {logoSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoSrc} alt="Current logo" className="size-full object-contain" />
                ) : (
                  <span className="text-xs text-muted-foreground">None</span>
                )}
              </div>
              {(values.logoUrl || filePreview) && (
                <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
                  <Checkbox
                    name="removeLogo"
                    checked={removeLogo}
                    onCheckedChange={(c) => setRemoveLogo(c === true)}
                  />
                  Remove logo
                </label>
              )}
            </div>
            {field(
              "logoFile",
              "Upload a file",
              <Input
                ref={fileRef}
                id="settings-logoFile"
                name="logoFile"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={removeLogo}
                aria-invalid={!!fieldErrors.logoFile}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  setFilePreview(file ? URL.createObjectURL(file) : null);
                }}
              />,
              "PNG, JPEG or WebP, up to 1 MB.",
            )}
            {field(
              "logoUrl",
              "…or an image link",
              input("logoUrl", {
                inputMode: "url",
                placeholder: "https://…",
                disabled: removeLogo || !!filePreview,
              }),
            )}
          </div>
          {field(
            "address",
            "Address",
            <Textarea
              id="settings-address"
              name="address"
              value={values.address}
              onChange={set("address")}
              maxLength={200}
              rows={2}
              aria-invalid={!!fieldErrors.address}
            />,
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {field(
              "phone",
              "Phone",
              input("phone", { type: "tel", inputMode: "tel", autoComplete: "off" }),
            )}
            {field("email", "Email", input("email", { type: "email", inputMode: "email" }))}
          </div>
        </Section>

        <Section
          title="Regional"
          description="The system uses one currency; this sets how it's shown."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {field(
              "currencyCode",
              "Currency code",
              input("currencyCode", { maxLength: 3, className: "uppercase" }),
              "3 letters, e.g. GHS",
            )}
            {field(
              "currencySymbol",
              "Currency symbol",
              input("currencySymbol", { maxLength: 5 }),
              "e.g. ₵",
            )}
          </div>
          {field(
            "timeZone",
            "Time zone",
            <select
              id="settings-timeZone"
              name="timeZone"
              value={values.timeZone}
              onChange={set("timeZone")}
              className={selectClass}
              aria-invalid={!!fieldErrors.timeZone}
            >
              {!timeZones.includes(values.timeZone) && (
                <option value={values.timeZone}>{values.timeZone}</option>
              )}
              {timeZones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replaceAll("_", " ")}
                </option>
              ))}
            </select>,
            "Dates and reports use this time zone.",
          )}
        </Section>

        <Section title="Inventory">
          {field(
            "defaultLowStockThreshold",
            "Default low-stock threshold",
            input("defaultLowStockThreshold", {
              type: "number",
              inputMode: "numeric",
              min: 0,
              step: 1,
              className: "sm:max-w-40",
            }),
            "Products with this many units or fewer show as low stock, unless the product sets its own.",
          )}
          {field(
            "importLeadTimeDays",
            "Import lead time (days)",
            input("importLeadTimeDays", {
              type: "number",
              inputMode: "numeric",
              min: 7,
              max: 365,
              step: 1,
              className: "sm:max-w-40",
            }),
            "How long a shipment takes to arrive. Restock suggestions look this far ahead for seasonal peaks.",
          )}
        </Section>

        <Section title="Receipt">
          {field(
            "receiptFooter",
            "Footer text",
            <Textarea
              id="settings-receiptFooter"
              name="receiptFooter"
              value={values.receiptFooter}
              onChange={set("receiptFooter")}
              maxLength={300}
              rows={3}
              placeholder="Thank you for shopping with us!"
              aria-invalid={!!fieldErrors.receiptFooter}
            />,
          )}
        </Section>

        <div className="flex justify-end">
          <Button type="submit" disabled={pending} className="w-full sm:w-auto">
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            Save settings
          </Button>
        </div>
      </div>

      <aside className="flex flex-col gap-2 lg:sticky lg:top-20">
        <h2 className="text-sm font-semibold text-muted-foreground">Receipt preview</h2>
        <ReceiptPreview
          businessName={values.businessName}
          logoSrc={logoSrc}
          address={values.address}
          phone={values.phone}
          currencySymbol={values.currencySymbol}
          timeZone={values.timeZone}
          footer={values.receiptFooter}
          now={now}
        />
      </aside>
    </form>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}
