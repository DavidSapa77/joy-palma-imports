import Link from "next/link";

import { EmptyAction, Pager, ResponsiveList, type Column } from "@/components/ui/responsive-list";
import type { Formatters } from "@/lib/formatters";
import { formatChange, MOVEMENT_LABELS, REASON_LABELS } from "@/lib/stock-adjustment-rules";
import { cn } from "@/lib/utils";
import {
  adjustmentListQuery,
  movementListQuery,
  type AdjustmentListParams,
  type MovementListParams,
} from "@/lib/validators/stock-adjustment";
import type {
  AdjustmentPage,
  AdjustmentRow,
  LedgerPage,
  LedgerRow,
  MovementReference,
} from "@/server/queries/stock-ledger";

/**
 * Stock adjustments list and movement ledger (UI spec §4.11): a table from
 * 640px up and cards on phones, newest first, paged on the server.
 */

const LINK =
  "inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-0";

export function Change({ value }: { value: number }) {
  return (
    <span className={cn("font-semibold tabular-nums", value < 0 ? "text-danger" : "text-success")}>
      {formatChange(value)}
    </span>
  );
}

function ProductLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/products/${id}`} className={cn(LINK, "break-words")}>
      {name}
    </Link>
  );
}

function countLine(total: number, noun: string, filtered: boolean, empty: string) {
  if (total === 0) return filtered ? `No ${noun}s match these filters.` : empty;
  return `${total.toLocaleString("en-GB")} ${noun}${total === 1 ? "" : "s"}, newest first`;
}

// ---------------------------------------------------------------------------

export function AdjustmentList({
  params,
  result,
  format,
  filtered,
}: {
  params: AdjustmentListParams;
  result: AdjustmentPage;
  format: Formatters;
  filtered: boolean;
}) {
  const columns: Column<AdjustmentRow>[] = [
    {
      id: "product",
      header: "Product",
      primary: true,
      cell: (r) => <ProductLink id={r.productId} name={r.productName} />,
    },
    {
      id: "change",
      header: "Change",
      align: "right",
      primary: true,
      cell: (r) => <Change value={r.quantityChange} />,
    },
    { id: "date", header: "Date", cell: (r) => format.dateTime(r.adjustedAt) },
    { id: "reason", header: "Reason", cell: (r) => REASON_LABELS[r.reason] },
    {
      id: "note",
      header: "Note",
      cell: (r) => r.note ?? <span className="text-muted-foreground">—</span>,
    },
    { id: "by", header: "By", cell: (r) => r.adjustedByName },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="adjustment-count">
        {countLine(result.total, "adjustment", filtered, "No stock adjustments yet.")}
      </p>
      <ResponsiveList
        rows={result.rows}
        columns={columns}
        empty={filtered ? "No adjustments match these filters." : "No stock adjustments yet."}
        emptyAction={
          filtered && (
            <EmptyAction href="/stock/adjustments" variant="outline">
              Clear filters
            </EmptyAction>
          )
        }
        testId="adjustment"
      />
      <Pager
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => `/stock/adjustments${adjustmentListQuery({ ...params, page })}`}
        label="Adjustment pages"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------

function Reference({ reference }: { reference: MovementReference }) {
  switch (reference.kind) {
    case "stockIn":
      return (
        <Link href={`/stock/in/${reference.id}`} className={cn(LINK, "tabular-nums")}>
          {reference.label}
        </Link>
      );
    case "adjustment":
      return (
        <Link href={`/stock/adjustments?id=${encodeURIComponent(reference.id)}`} className={LINK}>
          {reference.label}
        </Link>
      );
    case "sale":
      return (
        <Link
          href={`/sales/${encodeURIComponent(reference.id)}`}
          className={cn(LINK, "tabular-nums")}
        >
          {reference.label}
        </Link>
      );
    default:
      return <span className="text-muted-foreground">{reference.label}</span>;
  }
}

export function MovementLedger({
  params,
  result,
  format,
  filtered,
}: {
  params: MovementListParams;
  result: LedgerPage;
  format: Formatters;
  filtered: boolean;
}) {
  const columns: Column<LedgerRow>[] = [
    {
      id: "product",
      header: "Product",
      primary: true,
      cell: (r) => <ProductLink id={r.productId} name={r.productName} />,
    },
    {
      id: "change",
      header: "Change",
      align: "right",
      primary: true,
      cell: (r) => <Change value={r.quantityChange} />,
    },
    { id: "date", header: "Date", cell: (r) => format.dateTime(r.occurredAt) },
    { id: "type", header: "Type", cell: (r) => MOVEMENT_LABELS[r.type] },
    {
      id: "balance",
      header: "Balance after",
      align: "right",
      cell: (r) => r.balanceAfter.toLocaleString("en-GB"),
    },
    { id: "reference", header: "Reference", cell: (r) => <Reference reference={r.reference} /> },
    { id: "user", header: "By", cell: (r) => r.userName },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="ledger-count">
        {countLine(result.total, "movement", filtered, "No stock movements yet.")}
      </p>
      <ResponsiveList
        rows={result.rows}
        columns={columns}
        empty={
          filtered
            ? "No movements match these filters."
            : "No stock movements yet — they appear when stock is received, sold or adjusted."
        }
        emptyAction={
          filtered && (
            <EmptyAction href="/stock/movements" variant="outline">
              Clear filters
            </EmptyAction>
          )
        }
        testId="ledger"
      />
      <Pager
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => `/stock/movements${movementListQuery({ ...params, page })}`}
        label="Movement pages"
      />
    </div>
  );
}
