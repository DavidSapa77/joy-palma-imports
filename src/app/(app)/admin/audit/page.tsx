import type { Metadata } from "next";

import { AuditFilters, AuditLogList } from "@/components/audit/audit-log";
import { accessOf } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/stock-in-rules";
import { isAuditFiltered, parseAuditListParams } from "@/lib/validators/audit";
import { listAuditLog, listAuditUsers } from "@/server/queries/audit";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Audit Log · Joy Palma Imports" };

/** Audit Log (UI spec §4.16, PRD F9): read-only; Owner and Manager (audit.view). */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await guardRoute("/admin/audit");
  const access = accessOf(session.user);
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const today = businessToday(new Date(), settings.timeZone);
  const params = parseAuditListParams(await searchParams, { today });
  const [result, users] = await Promise.all([
    listAuditLog(params, { ...access, timeZone: settings.timeZone, today, format }),
    listAuditUsers(access),
  ]);
  const filtered = isAuditFiltered(params);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Audit log</h2>
        <p className="text-sm text-muted-foreground">
          Who changed what and when — prices, stock, sales, users and sign-ins. Open an entry to see
          what changed.
        </p>
      </div>
      <AuditFilters params={params} users={users} filtered={filtered} />
      <AuditLogList
        params={{ ...params, page: result.page }}
        result={result}
        format={format}
        filtered={filtered}
      />
    </div>
  );
}
