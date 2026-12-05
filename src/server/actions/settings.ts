"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { headers } from "next/headers";

import { clientIp } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/permissions.server";
import { settingsSchema } from "@/lib/validators/settings";
import { knownFailure, validationFailure, type ActionResult } from "@/server/action-runner";
import { SETTINGS_TAG } from "@/server/queries/settings";
import { LOGO_UPLOAD_MESSAGES, storeLogo } from "@/server/settings/logo-storage";
import { saveSettings } from "@/server/settings/save-settings";

const TEXT_FIELDS = [
  "businessName",
  "logoUrl",
  "address",
  "phone",
  "email",
  "timeZone",
  "defaultLowStockThreshold",
  "importLeadTimeDays",
  "receiptFooter",
] as const;

/**
 * Admin → Settings (UI spec §4.15), Owner only. FormData because of the logo
 * file. Order: session + requirePermission("settings.manage") → Zod → store
 * the uploaded logo (only once everything else is valid) → transaction with
 * audit row → revalidateTag(settings) + revalidatePath, so every page and
 * the cached getSettings() pick up the change. The currency is not a setting
 * (always Ghana cedi): currency fields sent with the form are ignored.
 */
export async function saveSettingsAction(
  formData: FormData,
): Promise<ActionResult<{ changed: string[]; logoUrl: string | null }>> {
  try {
    const session = await requirePermission("settings.manage");

    const raw = Object.fromEntries(
      TEXT_FIELDS.map((key) => [key, String(formData.get(key) ?? "")]),
    );
    if (formData.get("removeLogo") === "on") raw.logoUrl = "";
    const parsed = settingsSchema.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const data = parsed.data;

    const file = formData.get("logoFile");
    if (file instanceof File && file.size > 0 && formData.get("removeLogo") !== "on") {
      const stored = await storeLogo(file);
      if (!stored.ok) {
        const message = LOGO_UPLOAD_MESSAGES[stored.error];
        return { ok: false, error: message, fieldErrors: { logoFile: message } };
      }
      data.logoUrl = stored.url;
    }

    const actor = { id: session.user.id, ipAddress: clientIp(await headers()) };
    const { changed } = await saveSettings(prisma, actor, data);

    revalidateTag(SETTINGS_TAG);
    revalidatePath("/", "layout"); // business name/logo in every page's shell
    return { ok: true, changed, logoUrl: data.logoUrl };
  } catch (error) {
    const failure = knownFailure(error);
    if (failure) return failure;
    throw error;
  }
}
