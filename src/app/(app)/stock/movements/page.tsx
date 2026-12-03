import type { Metadata } from "next";

import { LedgerFilters } from "@/components/stock/ledger-filters";
import { MovementLedger } from "@/components/stock/stock-ledger-lists";
import { accessOf } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { MOVEMENT_LABELS, MOVEMENT_TYPES } from "@/lib/stock-adjustment-rules";
import { businessToday } from "@/lib/stock-in-rules";
import { parseMovementListParams } from "@/lib/validators/stock-adjustment";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { listMovements } from "@/server/queries/stock-ledger";

export const metadata: Metadata = { title: "Movements · Joy Palma Imports" };

/** Stock movement ledger (UI spec §3.1, PLAN 5.4): read-only, stock.view (Viewer included). */
export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/stock/movements");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const today = businessToday(new Date(), settings.timeZone);
  const params = parseMovementListParams(await searchParams, { today });
  const result = await listMovements(params, {
    ...accessOf(user),
    timeZone: settings.timeZone,
    today,
  });
  const filtered =
    params.from !== "" ||
    params.to !== "" ||
    params.q !== "" ||
    params.productId !== "" ||
    params.type !== "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Movement history</h2>
        <p className="text-sm text-muted-foreground">
          Every stock change — stock-ins, sales, voids and adjustments — with the balance after each
          one.
        </p>
      </div>
      <LedgerFilters
        action="/stock/movements"
        from={params.from}
        to={params.to}
        q={params.q}
        productId={params.productId}
        select={{
          name: "type",
          label: "Type",
          value: params.type,
          allLabel: "All types",
          options: MOVEMENT_TYPES.map((t) => ({ value: t, label: MOVEMENT_LABELS[t] })),
        }}
        filtered={filtered}
      />
      <MovementLedger
        params={{ ...params, page: result.page }}
        result={result}
        format={format}
        filtered={filtered}
      />
    </div>
  );
}
