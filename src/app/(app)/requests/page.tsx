import type { Metadata } from "next";

import { LogRequestButton } from "@/components/requests/log-request-dialog";
import { MyRequestsToday } from "@/components/requests/my-requests-today";
import { RequestGroupsList } from "@/components/requests/request-groups-list";
import { can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/stock-in-rules";
import { parseRequestListParams } from "@/lib/validators/request";
import {
  listMyRequestsToday,
  listRequestGroups,
  listRequestProductOptions,
} from "@/server/queries/requests";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Requests · Joy Palma Imports" };

/**
 * Customer requests (UI spec §4.12). Everyone here can log a request
 * (request.create) or view the list (request.view). The grouped list is for
 * Owner, Manager and Viewer; Sales Staff log requests and see their own from
 * today. Status changes: request.manage (Owner, Manager).
 */
export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/requests");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const now = new Date();
  const today = businessToday(now, settings.timeZone);
  const canLog = can(user.role, "request.create");
  const canView = can(user.role, "request.view");
  const params = parseRequestListParams(await searchParams, { today });

  const [products, result, mine] = await Promise.all([
    canLog ? listRequestProductOptions() : Promise.resolve([]),
    canView
      ? listRequestGroups(params, { role: user.role, timeZone: settings.timeZone, today })
      : Promise.resolve(null),
    canLog && !canView
      ? listMyRequestsToday(user.id, { timeZone: settings.timeZone, now })
      : Promise.resolve(null),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Customer requests</h2>
          <p className="text-sm text-muted-foreground">
            What customers asked for that the shop didn&apos;t have — the most requested items are
            what to import next.
          </p>
        </div>
        {canLog && <LogRequestButton products={products} />}
      </div>
      {result && (
        <RequestGroupsList
          params={{ ...params, page: result.page }}
          result={result}
          format={format}
          canManage={can(user.role, "request.manage")}
        />
      )}
      {mine && <MyRequestsToday rows={mine} format={format} />}
    </div>
  );
}
