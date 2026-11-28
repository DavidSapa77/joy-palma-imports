import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { DEFAULT_SETTINGS, type AppSettings, type SettingsData } from "@/lib/validators/settings";

/**
 * Saves business settings (validated by the caller) in one transaction with
 * an audit row listing only the fields that changed. The caller invalidates
 * the settings cache afterwards (revalidateTag).
 */
export async function saveSettings(
  db: PrismaClient,
  actor: { id: string; ipAddress?: string | null },
  data: SettingsData,
): Promise<{ changed: (keyof AppSettings)[] }> {
  return db.$transaction(async (tx) => {
    // Lock the single settings row so two saves can't interleave.
    await tx.$queryRaw`SELECT "id" FROM "Setting" WHERE "id" = 1 FOR UPDATE`;
    const current = await tx.setting.findUnique({ where: { id: 1 } });
    const before: AppSettings = current ?? DEFAULT_SETTINGS;

    const changed = (Object.keys(data) as (keyof AppSettings)[]).filter(
      (key) => before[key] !== data[key],
    );
    if (changed.length === 0) return { changed };

    await tx.setting.upsert({
      where: { id: 1 },
      create: { id: 1, ...data },
      update: data,
    });
    await logAudit(tx, {
      userId: actor.id,
      action: "UPDATE",
      entityType: "Setting",
      entityId: "1",
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, data[k]])),
      ipAddress: actor.ipAddress,
    });
    return { changed };
  });
}
