import type { Metadata } from "next";

import { SettingsForm } from "@/components/settings/settings-form";
import { guardRoute } from "@/lib/route-guard.server";
import { timeZoneList } from "@/lib/validators/settings";
import { loadSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Settings · Joy Palma Imports" };

export default async function SettingsPage() {
  await guardRoute("/admin/settings");
  // Uncached read: the form must show exactly what is stored.
  const settings = await loadSettings();
  return <SettingsForm settings={settings} timeZones={timeZoneList()} />;
}
