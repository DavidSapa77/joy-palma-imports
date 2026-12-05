import type { PaymentMethod, RequestStatus, Role } from "@prisma/client";

import { toCsv, type CsvValue } from "@/lib/csv";
import { toBusinessDate } from "@/lib/dates";
import { formatDecimal } from "@/lib/money";
import { ROLE_LABELS } from "@/lib/permissions";
import { RESTOCK_ACTION_LABELS, type RestockAction } from "@/lib/report-math";
import { REQUEST_STATUS_LABELS, REQUEST_STATUSES } from "@/lib/request-rules";
import { PAYMENT_METHOD_LABELS } from "@/lib/sale-rules";

/**
 * Report CSV exports (UI spec §4.13, "Export CSV"). Pure: the export route
 * passes the same rows the page shows. Profit, COGS and margin columns exist
 * only with profit access, stock value at cost only with cost access — the
 * rows of other roles don't carry those values at all (server/queries/
 * reports.ts strips them). Money is a plain decimal in the business
 * currency; every cell goes through lib/csv.ts (formula-injection safe).
 */

export type CsvAccess = { profit: boolean; cost: boolean };
export type CsvOptions = { currencyCode: string; timeZone: string };

const money = (pesewas: number | undefined) =>
  pesewas === undefined ? "" : formatDecimal(pesewas);
const pct = (value: number | null | undefined) =>
  value === null || value === undefined ? "" : value;
const day = (instant: Date | null, timeZone: string) => {
  if (!instant) return "";
  const d = toBusinessDate(instant, timeZone);
  return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
};

type BestSeller = {
  rank: number;
  name: string;
  sku: string;
  categoryName: string | null;
  units: number;
  revenue: number;
  sharePct: number | null;
  profit?: number;
  marginPct?: number | null;
};
type SlowMover = {
  name: string;
  sku: string;
  categoryName: string | null;
  inStock: number;
  unitsSold: number;
  lastSoldAt: Date | null;
  daysSince: number;
  stockValueAtCost?: number;
};
type Month = {
  salesCount: number;
  units: number;
  revenue: number;
  discounts: number;
  cogs?: number;
  grossProfit?: number;
  marginPct?: number | null;
};
type Category = {
  name: string;
  productsSold: number;
  units: number;
  revenue: number;
  sharePct: number | null;
  profit?: number;
  marginPct?: number | null;
};
type Requested = {
  itemName: string;
  requests: number;
  quantityWanted: number;
  inCatalogue: boolean;
  inStock: number | null;
  lastRequestedAt: Date;
  statusCounts: Record<RequestStatus, number>;
};
type Restock = {
  name: string;
  sku: string | null;
  inCatalogue: boolean;
  score: number;
  action: RestockAction;
  actionLabel: string;
  reason: string;
  unitsSold: number;
  stockLeft: number;
  daysLeft: number | null;
  openRequests: number;
};
type Staff = {
  name: string;
  role: Role;
  isActive: boolean;
  salesCount: number;
  itemsSold: number;
  revenue: number;
  voidedSales: number;
  voidedAmount: number;
  voidsPerformed: number;
};

type Daily = {
  totals: { money: number; salesCount: number; items: number; discounts: number };
  payments: readonly { method: PaymentMethod; salesCount: number; money: number }[];
  staff: readonly { name: string; salesCount: number; items: number; money: number }[];
  products: readonly { name: string; quantity: number; money: number }[];
  voided: readonly {
    receiptNumber: string;
    soldAt: Date;
    soldByName: string;
    total: number;
    voidReason: string | null;
  }[];
};

export type CsvReport =
  | { slug: "daily"; daily: Daily }
  | { slug: "best-sellers"; rows: readonly BestSeller[] }
  | { slug: "slow-movers"; rows: readonly SlowMover[] }
  | {
      slug: "monthly-summary";
      summary: { months: readonly (Month & { month: string })[]; totals: Month };
    }
  | {
      slug: "seasonality";
      seasonality: {
        months: readonly string[];
        rows: readonly {
          name: string;
          categoryName: string | null;
          units: number[];
          total: number;
        }[];
      };
    }
  | { slug: "categories"; rows: readonly Category[] }
  | { slug: "most-requested"; rows: readonly Requested[] }
  | { slug: "restock-suggestions"; rows: readonly Restock[] }
  | { slug: "staff-activity"; rows: readonly Staff[] };

export function reportCsv(report: CsvReport, access: CsvAccess, options: CsvOptions): string {
  const cur = options.currencyCode;
  const profit = access.profit;
  switch (report.slug) {
    case "daily": {
      // The whole closing sheet in one table: a "Section" column says which part each row is.
      const d = report.daily;
      return toCsv(
        ["Section", "Name", "Sales", "Items", `Money (${cur})`, "Note"],
        [
          [
            "Total",
            "Completed sales",
            d.totals.salesCount,
            d.totals.items,
            money(d.totals.money),
            "",
          ],
          ["Total", "Discounts given", "", "", money(d.totals.discounts), ""],
          ...d.payments.map((p): CsvValue[] => [
            "Payment method",
            PAYMENT_METHOD_LABELS[p.method],
            p.salesCount,
            "",
            money(p.money),
            "",
          ]),
          ...d.staff.map((s): CsvValue[] => [
            "Staff",
            s.name,
            s.salesCount,
            s.items,
            money(s.money),
            "",
          ]),
          ...d.products.map((p): CsvValue[] => [
            "Product (before discounts)",
            p.name,
            "",
            p.quantity,
            money(p.money),
            "",
          ]),
          ...d.voided.map((v): CsvValue[] => [
            "Voided (not in totals)",
            v.receiptNumber,
            "",
            "",
            money(v.total),
            `${v.soldByName}${v.voidReason ? ` — ${v.voidReason}` : ""}`,
          ]),
        ],
      );
    }
    case "best-sellers":
      return toCsv(
        [
          "Rank",
          "Product",
          "SKU",
          "Category",
          "Units sold",
          `Revenue (${cur}, before discounts)`,
          ...(profit ? [`Profit (${cur}, before discounts)`, "Margin %"] : []),
          "Share of revenue %",
        ],
        report.rows.map((r): CsvValue[] => [
          r.rank,
          r.name,
          r.sku,
          r.categoryName ?? "",
          r.units,
          money(r.revenue),
          ...(profit ? [money(r.profit), pct(r.marginPct)] : []),
          pct(r.sharePct),
        ]),
      );
    case "slow-movers":
      return toCsv(
        [
          "Product",
          "SKU",
          "Category",
          "In stock",
          "Units sold (period)",
          "Last sold",
          "Days since",
          ...(access.cost ? [`Stock value at cost (${cur})`] : []),
        ],
        report.rows.map((r): CsvValue[] => [
          r.name,
          r.sku,
          r.categoryName ?? "",
          r.inStock,
          r.unitsSold,
          day(r.lastSoldAt, options.timeZone),
          r.daysSince,
          ...(access.cost ? [money(r.stockValueAtCost)] : []),
        ]),
      );
    case "monthly-summary": {
      const row = (label: string, m: Month): CsvValue[] => [
        label,
        m.salesCount,
        m.units,
        money(m.revenue),
        money(m.discounts),
        ...(profit ? [money(m.cogs), money(m.grossProfit), pct(m.marginPct)] : []),
      ];
      return toCsv(
        [
          "Month",
          "Sales",
          "Units",
          `Revenue (${cur}, after discounts)`,
          `Discounts (${cur})`,
          ...(profit
            ? [`COGS (${cur})`, `Gross profit (${cur}, after discounts)`, "Margin %"]
            : []),
        ],
        [...report.summary.months.map((m) => row(m.month, m)), row("Total", report.summary.totals)],
      );
    }
    case "seasonality":
      return toCsv(
        ["Product", "Category", ...report.seasonality.months, "Total"],
        report.seasonality.rows.map((r): CsvValue[] => [
          r.name,
          r.categoryName ?? "",
          ...r.units,
          r.total,
        ]),
      );
    case "categories":
      return toCsv(
        [
          "Category",
          "Products sold",
          "Units",
          `Revenue (${cur}, before discounts)`,
          ...(profit ? [`Profit (${cur}, before discounts)`, "Margin %"] : []),
          "Share of revenue %",
        ],
        report.rows.map((r): CsvValue[] => [
          r.name,
          r.productsSold,
          r.units,
          money(r.revenue),
          ...(profit ? [money(r.profit), pct(r.marginPct)] : []),
          pct(r.sharePct),
        ]),
      );
    case "most-requested":
      return toCsv(
        [
          "Item",
          "Requests",
          "Quantity wanted",
          "In catalogue",
          "In stock",
          ...REQUEST_STATUSES.map((s) => REQUEST_STATUS_LABELS[s]),
          "Last requested",
        ],
        report.rows.map((r): CsvValue[] => [
          r.itemName,
          r.requests,
          r.quantityWanted,
          r.inCatalogue,
          r.inStock ?? "",
          ...REQUEST_STATUSES.map((s) => r.statusCounts[s]),
          day(r.lastRequestedAt, options.timeZone),
        ]),
      );
    case "restock-suggestions":
      return toCsv(
        [
          "Product",
          "SKU",
          "In catalogue",
          "Score",
          "Suggested action",
          "Reason",
          "Units sold (60 days)",
          "Stock left",
          "Days of stock left",
          "Open requests",
        ],
        report.rows.map((r): CsvValue[] => [
          r.name,
          r.sku ?? "",
          r.inCatalogue,
          r.score,
          r.actionLabel || RESTOCK_ACTION_LABELS[r.action],
          r.reason,
          r.unitsSold,
          r.stockLeft,
          r.daysLeft ?? "",
          r.openRequests,
        ]),
      );
    case "staff-activity":
      return toCsv(
        [
          "Staff",
          "Role",
          "Active",
          "Sales",
          "Items sold",
          `Revenue (${cur}, after discounts)`,
          "Voided sales",
          `Voided amount (${cur})`,
          "Voids performed",
        ],
        report.rows.map((r): CsvValue[] => [
          r.name,
          ROLE_LABELS[r.role],
          r.isActive,
          r.salesCount,
          r.itemsSold,
          money(r.revenue),
          r.voidedSales,
          money(r.voidedAmount),
          r.voidsPerformed,
        ]),
      );
  }
}
