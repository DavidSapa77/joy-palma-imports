import { Badge } from "@/components/ui/badge";
import { stockBadgeLabel, type StockStatus } from "@/lib/stock-status";

const STOCK_BADGE_VARIANT: Record<StockStatus, "success" | "warning" | "danger"> = {
  IN_STOCK: "success",
  LOW: "warning",
  OUT: "danger",
};

/** "12 in stock" green, "2 left" orange, "Out of stock" red (UI spec §4.4, §4.7). */
export function StockBadge({
  row,
}: {
  row: { quantityInStock: number; stockStatus: StockStatus };
}) {
  return (
    <Badge
      variant={STOCK_BADGE_VARIANT[row.stockStatus]}
      data-testid="stock-badge"
      data-status={row.stockStatus}
      className="tabular-nums"
    >
      {stockBadgeLabel(row.quantityInStock, row.stockStatus)}
    </Badge>
  );
}
