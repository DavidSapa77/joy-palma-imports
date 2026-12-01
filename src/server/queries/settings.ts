import "server-only";

import { unstable_cache } from "next/cache";
import { cache } from "react";

import { prisma } from "@/lib/db";
import { makeFormatters, type Formatters } from "@/lib/formatters";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/validators/settings";

/**
 * Business settings, cached across requests (Next.js data cache, tag
 * SETTINGS_TAG) and de-duplicated within a request (React cache). Saving
 * settings calls revalidateTag(SETTINGS_TAG) (server/settings/save-settings.ts),
 * so every server and page sees the new values on the next request.
 *
 * Falls back to DEFAULT_SETTINGS when the row doesn't exist yet or the
 * database is unreachable, so the login page still renders.
 */
export const SETTINGS_TAG = "settings";

const SELECT = {
  businessName: true,
  logoUrl: true,
  address: true,
  phone: true,
  email: true,
  currencyCode: true,
  currencySymbol: true,
  timeZone: true,
  defaultLowStockThreshold: true,
  importLeadTimeDays: true,
  receiptFooter: true,
} as const;

/** Uncached read (exported for tests and for the settings form, which must show fresh values). */
export async function loadSettings(): Promise<AppSettings> {
  const row = await prisma.setting.findUnique({ where: { id: 1 }, select: SELECT });
  return row ?? DEFAULT_SETTINGS;
}

// Saving through the app invalidates the tag at once; the 1-hour expiry is only a safety
// net for changes made outside the app (a reseed, a manual SQL fix).
const cachedSettings = unstable_cache(loadSettings, ["app-settings"], {
  tags: [SETTINGS_TAG],
  revalidate: 3600,
});

export const getSettings = cache(async (): Promise<AppSettings> => {
  try {
    return await cachedSettings();
  } catch (error) {
    console.error("Could not load settings, using defaults", error);
    return DEFAULT_SETTINGS;
  }
});

/** Money and date formatters for the business currency symbol and time zone. */
export async function getFormatters(): Promise<Formatters> {
  return makeFormatters(await getSettings());
}

/** Business name for public screens (login). */
export async function getBusinessName(): Promise<string> {
  return (await getSettings()).businessName;
}
