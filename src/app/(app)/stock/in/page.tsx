import type { Metadata } from "next";

import { StockInList } from "@/components/stock/stock-in-list";
import { accessOf, can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/stock-in-rules";
import { parseStockInListParams } from "@/lib/validators/stock-in";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { listStockIns, listSuppliers } from "@/server/queries/stock-in";

export const metadata: Metadata = { title: "Stock-In · Joy Palma Imports" };

/** Stock-in history (UI spec §4.10): Owner, Manager, Viewer (stock.view). */
export default async function StockInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/stock/in");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const today = businessToday(new Date(), settings.timeZone);
  const params = parseStockInListParams(await searchParams, { today });
  const [result, suppliers] = await Promise.all([
    listStockIns(params, {
      ...accessOf(user),
      timeZone: settings.timeZone,
      today,
    }),
    listSuppliers(),
  ]);
  return (
    <StockInList
      params={{ ...params, page: result.page }}
      result={result}
      suppliers={suppliers}
      format={format}
      canReceive={can(user, "stock.in")}
    />
  );
}
