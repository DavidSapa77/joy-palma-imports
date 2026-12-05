import { cookies } from "next/headers";

import { PermissionsProvider } from "@/components/auth/can";
import { AppShell } from "@/components/layout/app-shell";
import { SettingsProvider } from "@/components/settings/settings-provider";
import { SIDEBAR_COOKIE } from "@/lib/navigation";
import { accessOf } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { getSettings } from "@/server/queries/settings";
import { countPendingRequests } from "@/server/queries/requests";
import { countNeedingRestock } from "@/server/queries/stock";

/** Signed-in area: app shell (UI spec §4.2) around every page. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const [settings, cookieStore] = await Promise.all([getSettings(), cookies()]);
  const { name, email, role } = session.user;
  // Products out of stock or low: the badge on "Stock" (0 for roles that can't restock).
  // Pending requests: the badge on "Requests" (0 for roles that can't reply).
  const [restockCount, pendingRequests] = await Promise.all([
    countNeedingRestock({
      ...accessOf(session.user),
      defaultLowStockThreshold: settings.defaultLowStockThreshold,
    }),
    countPendingRequests(accessOf(session.user)),
  ]);

  return (
    <PermissionsProvider access={accessOf(session.user)}>
      <SettingsProvider settings={settings}>
        <AppShell
          user={{ name, email, role }}
          brand={{ name: settings.businessName, logoUrl: settings.logoUrl }}
          initialCollapsed={cookieStore.get(SIDEBAR_COOKIE)?.value === "collapsed"}
          badges={{ stock: restockCount, requests: pendingRequests }}
        >
          {children}
        </AppShell>
      </SettingsProvider>
    </PermissionsProvider>
  );
}
