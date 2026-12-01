import type { Metadata } from "next";

import { SalesList } from "@/components/sales/sales-list";
import { can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/stock-in-rules";
import { parseSaleListParams } from "@/lib/validators/sale-history";
import { listSales, listSellers } from "@/server/queries/sales";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Sales · Joy Palma Imports" };

/**
 * Sales history (UI spec §4.5): Owner, Manager and Viewer see every sale;
 * Sales Staff only their own from today (enforced in server/queries/sales.ts).
 */
export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/sales");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const now = new Date();
  const today = businessToday(now, settings.timeZone);
  const params = parseSaleListParams(await searchParams, { today });
  const viewAll = can(user.role, "sale.viewAll");
  const [result, sellers] = await Promise.all([
    listSales(params, user, {
      timeZone: settings.timeZone,
      now,
      today,
    }),
    viewAll ? listSellers() : Promise.resolve([]),
  ]);
  return (
    <SalesList
      params={{ ...params, page: result.page }}
      result={result}
      sellers={sellers}
      format={format}
      canSell={can(user.role, "sale.create")}
    />
  );
}
