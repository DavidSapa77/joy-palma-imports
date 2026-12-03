import type { Metadata } from "next";

import { AdjustStockButton } from "@/components/stock/adjust-stock-button";
import { LedgerFilters } from "@/components/stock/ledger-filters";
import { AdjustmentList } from "@/components/stock/stock-ledger-lists";
import { accessOf, can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { ADJUSTMENT_REASONS, REASON_LABELS } from "@/lib/stock-adjustment-rules";
import { businessToday } from "@/lib/stock-in-rules";
import { parseAdjustmentListParams } from "@/lib/validators/stock-adjustment";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { listStockInProductOptions } from "@/server/queries/stock-in";
import { listAdjustments } from "@/server/queries/stock-ledger";

export const metadata: Metadata = { title: "Adjustments · Joy Palma Imports" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Stock adjustments (UI spec §4.11): list for stock.view (Viewer read-only);
 * "Adjust stock" for stock.adjust (Owner, Manager). ?adjust=<productId>
 * (from /stock/adjustments/new) opens the dialog with that product.
 */
export default async function AdjustmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/stock/adjustments");
  const raw = await searchParams;
  const canAdjust = can(user, "stock.adjust");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const today = businessToday(new Date(), settings.timeZone);
  const params = parseAdjustmentListParams(raw, { today });
  const [result, products] = await Promise.all([
    listAdjustments(params, {
      ...accessOf(user),
      timeZone: settings.timeZone,
      today,
    }),
    canAdjust ? listStockInProductOptions(user) : Promise.resolve([]),
  ]);
  const adjustParam = first(raw.adjust);
  const filtered =
    params.from !== "" ||
    params.to !== "" ||
    params.q !== "" ||
    params.productId !== "" ||
    params.reason !== "" ||
    params.id !== "";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Stock adjustments</h2>
          <p className="text-sm text-muted-foreground">
            Corrections for damage, loss, theft, expiry, recounts and returns.
          </p>
        </div>
        {canAdjust && (
          <AdjustStockButton
            products={products}
            initialOpen={adjustParam !== undefined}
            initialProductId={adjustParam || undefined}
          />
        )}
      </div>
      <LedgerFilters
        action="/stock/adjustments"
        from={params.from}
        to={params.to}
        q={params.q}
        productId={params.productId}
        select={{
          name: "reason",
          label: "Reason",
          value: params.reason,
          allLabel: "All reasons",
          options: ADJUSTMENT_REASONS.map((r) => ({ value: r, label: REASON_LABELS[r] })),
        }}
        filtered={filtered}
      />
      <AdjustmentList
        params={{ ...params, page: result.page }}
        result={result}
        format={format}
        filtered={filtered}
      />
    </div>
  );
}
