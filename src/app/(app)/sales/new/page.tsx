import type { Metadata } from "next";

import { MyReplies } from "@/components/requests/my-replies";
import { MyRequestsToday } from "@/components/requests/my-requests-today";
import { NewSaleForm } from "@/components/sales/new-sale-form";
import { can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { listQuickAddProductIds, listSaleProductOptions } from "@/server/queries/new-sale";
import {
  listMyReplies,
  listMyRequestsToday,
  listRequestProductOptions,
} from "@/server/queries/requests";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "New Sale · Joy Palma Imports" };

/**
 * New Sale (UI spec §4.4) — Owner, Manager and Sales Staff (sale.create).
 * ?add=<productId> starts the cart with that product ("Add to sale" from the
 * Log request dialog elsewhere). "Replies to your requests" (Sales Staff)
 * and "My requests today" sit under the cart.
 */
export default async function NewSalePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/sales/new");
  const now = new Date();
  const [settings, format, query] = await Promise.all([
    getSettings(),
    getFormatters(),
    searchParams,
  ]);
  const canLogRequest = can(user, "request.create");
  // Replies to their requests: Sales Staff (Owner/Manager see them on the dashboard).
  const showReplies = canLogRequest && !can(user, "request.manage");
  const [products, quickAddIds, requestProducts, myRequests, replies] = await Promise.all([
    listSaleProductOptions(settings.defaultLowStockThreshold),
    listQuickAddProductIds(now),
    canLogRequest ? listRequestProductOptions() : Promise.resolve([]),
    canLogRequest
      ? listMyRequestsToday(user.id, { timeZone: settings.timeZone, now })
      : Promise.resolve(null),
    showReplies ? listMyReplies(user.id) : Promise.resolve([]),
  ]);
  const add = Array.isArray(query.add) ? query.add[0] : query.add;

  return (
    <NewSaleForm
      products={products}
      quickAddIds={quickAddIds}
      serverNow={now.toISOString()}
      requestProducts={requestProducts}
      initialProductId={add}
      requestsPanel={
        myRequests && (
          <>
            <MyReplies rows={replies} />
            <MyRequestsToday rows={myRequests} format={format} />
          </>
        )
      }
    />
  );
}
