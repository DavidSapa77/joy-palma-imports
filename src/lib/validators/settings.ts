import { z } from "zod";

import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { DEFAULT_CURRENCY_SYMBOL } from "@/lib/money";

/** Business settings (PRD F10, UI spec §4.15): shape, defaults and validation. */

export type AppSettings = {
  businessName: string;
  /** "/files/logo/…" for an uploaded logo, an https URL, or null. */
  logoUrl: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  currencyCode: string;
  currencySymbol: string;
  timeZone: string;
  defaultLowStockThreshold: number;
  /** Days an import takes to arrive: how far restock suggestions look ahead for a seasonal peak. */
  importLeadTimeDays: number;
  receiptFooter: string | null;
};

/** Used when the Setting row doesn't exist yet (fresh database) — matches the schema defaults. */
export const DEFAULT_SETTINGS: AppSettings = {
  businessName: "Joy Palma Imports Limited",
  logoUrl: null,
  address: null,
  phone: null,
  email: null,
  currencyCode: "GHS",
  currencySymbol: DEFAULT_CURRENCY_SYMBOL,
  timeZone: DEFAULT_TIME_ZONE,
  defaultLowStockThreshold: 5,
  importLeadTimeDays: 90,
  receiptFooter: null,
};

/** Import lead time limits (also a CHECK constraint on Setting). */
export const MIN_LEAD_TIME_DAYS = 7;
export const MAX_LEAD_TIME_DAYS = 365;

/** Every IANA time zone this runtime knows (Node 22 / modern browsers). */
export function timeZoneList(): string[] {
  return Intl.supportedValuesOf("timeZone");
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return timeZoneList().includes(tz) || tz === "UTC";
  } catch {
    return false;
  }
}

/** Path prefix our own uploaded logos are served from (app/files/logo/[name]/route.ts). */
export const LOGO_PATH_PREFIX = "/files/logo/";
export const LOGO_FILE_NAME = /^logo-[a-z0-9]{16,32}\.(png|jpg|webp)$/;

/** Empty or whitespace → null; otherwise trimmed. */
const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: use at most ${max} characters`)
    .transform((v) => (v === "" ? null : v));

/** A logo reference: our own uploaded file, or an https:// image URL. */
export const logoUrlSchema = z
  .string()
  .trim()
  .max(500, "Use at most 500 characters")
  .refine(
    (v) =>
      v === "" ||
      (v.startsWith(LOGO_PATH_PREFIX) && LOGO_FILE_NAME.test(v.slice(LOGO_PATH_PREFIX.length))) ||
      /^https:\/\/[^\s"'<>]+$/i.test(v),
    "Use an https:// image link, or upload a file",
  )
  .transform((v) => (v === "" ? null : v));

/** Everything on the settings form except the uploaded file itself. */
export const settingsSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(1, "Enter the business name")
    .max(100, "Use at most 100 characters"),
  logoUrl: logoUrlSchema,
  address: optionalText(200, "Address"),
  phone: z
    .string()
    .trim()
    .refine(
      (v) => v === "" || /^\+?[0-9][0-9 ()-]{5,24}$/.test(v),
      "Enter a phone number like +233 24 123 4567",
    )
    .transform((v) => (v === "" ? null : v)),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address")
    .refine((v) => v.length <= 254, "Use at most 254 characters")
    .transform((v) => (v === "" ? null : v)),
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, e.g. GHS"),
  currencySymbol: z
    .string()
    .trim()
    .min(1, "Enter the currency symbol")
    .max(5, "Use at most 5 characters"),
  timeZone: z.string().refine(isValidTimeZone, "Choose a time zone from the list"),
  defaultLowStockThreshold: z.coerce
    .number({ message: "Enter a whole number" })
    .int("Enter a whole number")
    .min(0, "Can't be negative")
    .max(100_000, "Use at most 100,000"),
  importLeadTimeDays: z.coerce
    .number({ message: "Enter a whole number of days" })
    .int("Enter a whole number of days")
    .min(MIN_LEAD_TIME_DAYS, `Use at least ${MIN_LEAD_TIME_DAYS} days`)
    .max(MAX_LEAD_TIME_DAYS, `Use at most ${MAX_LEAD_TIME_DAYS} days`),
  receiptFooter: optionalText(300, "Receipt footer"),
});

export type SettingsInput = z.input<typeof settingsSchema>;
export type SettingsData = z.output<typeof settingsSchema>;
