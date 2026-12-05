import type { Metadata } from "next";

import { LogRequestButton } from "@/components/requests/log-request-dialog";
import { MyRequestsToday } from "@/components/requests/my-requests-today";
import { RequestGroupsList } from "@/components/requests/request-groups-list";
import { accessOf, can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/dates";
import { parseRequestListParams } from "@/lib/validators/request";
import {
  listMyRequestsToday,
  listRequestGroups,
  listRequestProductOptions,
} from "@/server/queries/requests";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { prisma } from "@/lib/db";
import { listCategoryOptions } from "@/server/queries/categories";
import { suggestNextSku } from "@/server/queries/products";
import { markRequestSeenAs } from "@/server/requests/manage-requests";

export const metadata: Metadata = { title: "Requests · Joy Palma Imports" };

/**
 * Customer requests (UI spec §4.12). Everyone here can log a request
 * (request.create) or view the list (request.view). The grouped list is for
 * Owner, Manager and Viewer; Sales Staff log requests and see their own from
 * today. Replies, "Now in stock" and registering a requested item:
 * request.manage (Owner, Manager). ?request=<id> (from the dashboard alert)
 * opens one request and marks it seen.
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
  const canLog = can(user, "request.create");
  const canView = can(user, "request.view");
  const params = parseRequestListParams(await searchParams, { today });
  const canManage = can(user, "request.manage");
  // Opened from the dashboard alert: an Owner/Manager has now seen it.
  if (params.request && canManage) {
    await markRequestSeenAs(prisma, { ...accessOf(user), id: user.id }, params.request);
  }
  const canRegister = canManage && can(user, "product.edit");
  // ?by=<userId>: whose requests (only shown to people who may browse the list).
  const byName =
    params.by && canView
      ? ((await prisma.user.findUnique({ where: { id: params.by }, select: { name: true } }))
          ?.name ?? null)
      : null;

  const [products, result, mine, categories, suggestedSku] = await Promise.all([
    canLog ? listRequestProductOptions() : Promise.resolve([]),
    canView
      ? listRequestGroups(params, { ...accessOf(user), timeZone: settings.timeZone, today })
      : Promise.resolve(null),
    canLog && !canView
      ? listMyRequestsToday(user.id, { timeZone: settings.timeZone, now })
      : Promise.resolve(null),
    canRegister ? listCategoryOptions() : Promise.resolve([]),
    canRegister ? suggestNextSku() : Promise.resolve(""),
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
          canManage={canManage}
          byName={byName}
          register={
            canRegister
              ? {
                  categories: categories.filter((c) => c.isActive),
                  suggestedSku,
                  defaultLowStockThreshold: settings.defaultLowStockThreshold,
                }
              : null
          }
        />
      )}
      {mine && <MyRequestsToday rows={mine} format={format} />}
    </div>
  );
}
