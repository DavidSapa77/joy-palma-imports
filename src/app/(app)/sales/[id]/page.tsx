import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PrintReceiptButton } from "@/components/sales/print-receipt-button";
import { SaleReceipt, type ReceiptPaper } from "@/components/sales/sale-receipt";
import { VoidSaleButton } from "@/components/sales/void-sale-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { cn } from "@/lib/utils";
import { STATUS_LABELS } from "@/lib/validators/sale-history";
import { getSaleDetail } from "@/server/queries/sales";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Receipt · Joy Palma Imports" };

/**
 * Print page rules (UI spec §4.6). 80 mm: no page size, so the thermal
 * printer's roll width is used, with small margins; the receipt fills it.
 * A4: a centred receipt on an A4 page.
 */
const PAGE_CSS: Record<ReceiptPaper, string> = {
  "80mm": "@page { margin: 3mm; } @media print { .receipt { max-width: none; width: 100%; } }",
  a4: "@page { size: A4; margin: 15mm; } @media print { .receipt { max-width: 120mm; } }",
};

/**
 * Sale detail in receipt layout + printable receipt (UI spec §4.5, §4.6).
 * Sales Staff only reach their own sales from today (server/queries/sales.ts);
 * any other id is a 404. No cost or profit for anyone; Void
 * only with sale.void on a completed sale.
 */
export default async function SaleReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/sales");
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const paper: ReceiptPaper = query.paper === "a4" ? "a4" : "80mm";
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const sale = await getSaleDetail(id, user, { timeZone: settings.timeZone });
  if (!sale) notFound();

  const canVoid = can(user, "sale.void") && sale.status === "COMPLETED";
  const paperHref = (p: ReceiptPaper) =>
    `/sales/${encodeURIComponent(sale.id)}${p === "a4" ? "?paper=a4" : ""}`;

  return (
    <div className="flex flex-col gap-4">
      <style>{PAGE_CSS[paper]}</style>

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="icon" aria-label="Back to sales">
            <Link href="/sales">
              <ArrowLeft aria-hidden="true" />
            </Link>
          </Button>
          <h2 className="truncate text-lg font-semibold tabular-nums">{sale.receiptNumber}</h2>
          <Badge
            variant={sale.status === "VOIDED" ? "danger" : "success"}
            data-testid="sale-status"
          >
            {STATUS_LABELS[sale.status]}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Paper size" className="flex rounded-md border p-0.5">
            {(["80mm", "a4"] as const).map((p) => (
              <Link
                key={p}
                href={paperHref(p)}
                replace
                scroll={false}
                aria-current={paper === p ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 min-w-12 items-center justify-center rounded-sm px-2 text-sm font-medium sm:min-h-7",
                  paper === p
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {p === "a4" ? "A4" : "80 mm"}
              </Link>
            ))}
          </nav>
          <PrintReceiptButton />
          {canVoid && <VoidSaleButton saleId={sale.id} receiptNumber={sale.receiptNumber} />}
        </div>
      </div>

      {sale.void && (
        <div
          role="status"
          data-testid="void-notice"
          className="rounded-lg border border-danger bg-danger/5 p-3 text-sm text-danger print:hidden"
        >
          <p className="font-semibold">
            Voided {format.dateTime(sale.void.at)} by {sale.void.byName}
          </p>
          <p className="break-words">Reason: {sale.void.reason}</p>
          <p className="mt-1 text-xs">The items went back into stock.</p>
        </div>
      )}

      <div
        className={cn(
          "grid items-start gap-4",
          sale.note && "lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]",
        )}
      >
        <SaleReceipt sale={sale} settings={settings} format={format} paper={paper} />

        {sale.note && (
          <div className="flex flex-col gap-4 print:hidden">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Note</CardTitle>
              </CardHeader>
              <CardContent className="text-sm break-words whitespace-pre-line">
                {sale.note}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
