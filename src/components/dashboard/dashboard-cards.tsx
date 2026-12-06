import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { RevenueTrendChart } from "@/components/dashboard/revenue-trend-chart";
import { StockBadge } from "@/components/products/stock-badge";
import { LogRequestButton } from "@/components/requests/log-request-dialog";
import { RESTOCK_ACTION_BADGE } from "@/components/reports/restock-action-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  changeDirection,
  DASHBOARD_PERIOD_LABELS,
  dashboardHref,
  formatChange,
  NOT_SELLING_DAYS,
  PREVIOUS_PERIOD_LABELS,
  TREND_VIEW_LABELS,
  TREND_VIEWS,
  type DashboardParams,
  type DashboardPeriod,
} from "@/lib/dashboard";
import { getPeriodRange } from "@/lib/dates";
import type { Formatters } from "@/lib/formatters";
import { stockStatus } from "@/lib/stock-status";
import { can, type Access } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import {
  getDashboardTrend,
  getLowStock,
  getMySalesToday,
  getNotSelling,
  getRecentSales,
  getRequestedNotInStock,
  type DashboardContext,
} from "@/server/queries/dashboard";
import { getBestSellers, getKpis, getRestockSuggestions, type Kpi } from "@/server/queries/reports";
import { listRequestProductOptions } from "@/server/queries/requests";

/** A product name link in a card row: 44px tall on phones (UI spec §6), normal line from 640px. */
const TAP_LINK = "block min-w-0 truncate py-3 hover:underline sm:py-0";

/**
 * Dashboard cards (UI spec §4.3). Each card is an async server component that
 * loads its own data, so the page streams them inside their own <Suspense>
 * and one slow card never holds up the others. Role checks happen in the
 * queries; the page decides which cards to show (dashboardAccess).
 */

type CardProps = { ctx: DashboardContext; format: Formatters };

function DashCard({
  title,
  action,
  children,
  testId,
  className,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  testId: string;
  className?: string;
}) {
  return (
    <Card data-testid={testId} className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
    </Card>
  );
}

/** An empty card: one line, plus its primary action when the role can take it (UI spec §5). */
function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 py-4">
      <p className="text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

function EmptyLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild variant="outline" size="sm" className="h-11 sm:h-8">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline sm:min-h-0"
    >
      {children}
    </Link>
  );
}

export function CardSkeleton({ title, rows = 4 }: { title: string; rows?: number }) {
  return (
    <Card aria-busy="true" className="min-w-0">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <span className="sr-only">Loading {title.toLowerCase()}…</span>
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-5 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// KPI cards

function KpiCard({
  label,
  note,
  value,
  kpi,
  period,
  detail,
  testId,
}: {
  label: string;
  note?: string;
  value: ReactNode;
  kpi: Kpi;
  period: DashboardPeriod;
  /** A second line under the value (best-selling product: how many sold). */
  detail?: string;
  testId: string;
}) {
  const direction = changeDirection(kpi.changePct);
  const Icon = direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;
  const words =
    direction === "none"
      ? "no data for the previous period"
      : `${direction === "up" ? "up" : direction === "down" ? "down" : "no change"} ${formatChange(kpi.changePct)} ${PREVIOUS_PERIOD_LABELS[period]}`;
  return (
    <Card data-testid={testId} className="min-w-0 gap-2 py-4">
      <CardContent className="flex min-w-0 flex-col gap-1 px-4">
        <p className="text-sm text-muted-foreground">
          {label}
          {note && <span className="block text-xs sm:inline sm:pl-1">({note})</span>}
        </p>
        <p
          className="text-xl font-bold break-words tabular-nums sm:text-[28px] sm:leading-9"
          data-testid="kpi-value"
        >
          {value}
        </p>
        {detail && (
          <p className="text-sm text-muted-foreground tabular-nums" data-testid="kpi-detail">
            {detail}
          </p>
        )}
        <p
          className={cn(
            "flex flex-wrap items-center gap-1 text-xs",
            direction === "up" && "text-success",
            direction === "down" && "text-danger",
            (direction === "flat" || direction === "none") && "text-muted-foreground",
          )}
          data-testid="kpi-change"
          data-direction={direction}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          {direction !== "none" && (
            <span aria-hidden="true" className="tabular-nums">
              {formatChange(kpi.changePct)}
            </span>
          )}
          <span aria-hidden="true" className="text-muted-foreground">
            {direction === "none" ? "no previous data" : PREVIOUS_PERIOD_LABELS[period]}
          </span>
          <span className="sr-only">{words}</span>
        </p>
      </CardContent>
    </Card>
  );
}

export async function KpiCards({ ctx, format, period }: CardProps & { period: DashboardPeriod }) {
  const range = getPeriodRange(period, ctx.timeZone, { now: ctx.now });
  const kpis = await getKpis(range, ctx);
  const best = kpis.bestSeller;
  return (
    <>
      <KpiCard
        testId="kpi-revenue"
        label="Money from sales"
        note="after discounts"
        value={format.money(kpis.revenue.value)}
        kpi={kpis.revenue}
        period={period}
      />
      <KpiCard
        testId="kpi-sales"
        label="Number of sales"
        value={kpis.salesCount.value.toLocaleString("en-GB")}
        kpi={kpis.salesCount}
        period={period}
      />
      <KpiCard
        testId="kpi-items"
        label="Items sold"
        value={kpis.itemsSold.value.toLocaleString("en-GB")}
        kpi={kpis.itemsSold}
        period={period}
      />
      {best ? (
        <KpiCard
          testId="kpi-best"
          label="Best-selling product"
          value={
            <Link
              href={`/products/${best.productId}`}
              className="flex min-h-11 items-center text-base leading-6 hover:underline sm:block sm:min-h-0 sm:text-lg sm:leading-7"
            >
              {best.name}
            </Link>
          }
          detail={`${best.value.toLocaleString("en-GB")} sold`}
          kpi={best}
          period={period}
        />
      ) : (
        <Card data-testid="kpi-best" className="min-w-0 gap-2 py-4">
          <CardContent className="flex min-w-0 flex-col gap-1 px-4">
            <p className="text-sm text-muted-foreground">Best-selling product</p>
            <p className="text-base font-semibold" data-testid="kpi-value">
              —
            </p>
            <p className="text-xs text-muted-foreground">No sales in this period yet.</p>
          </CardContent>
        </Card>
      )}
    </>
  );
}

export function KpiSkeletons({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => (
    <Card key={i} aria-busy="true" className="gap-2 py-4">
      <CardContent className="flex flex-col gap-2 px-4">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-3 w-24" />
      </CardContent>
    </Card>
  ));
}

// ---------------------------------------------------------------------------
// Revenue trend

export async function TrendCard({
  ctx,
  params,
}: {
  ctx: DashboardContext;
  params: DashboardParams;
}) {
  const { granularity, points } = await getDashboardTrend(params.trend, ctx);
  return (
    <DashCard
      testId="trend-card"
      title={
        <>
          Sales over time{" "}
          <span className="text-xs font-normal text-muted-foreground">
            (money from sales, after discounts)
          </span>
        </>
      }
      action={
        <nav aria-label="Trend range" className="flex rounded-md border p-0.5">
          {/* Plain links (full page load), not next/link: a soft navigation to the same page
              with new search params, clicked while the streamed cards were still loading, was
              sometimes never committed (Next 15.5) — the click did nothing. The page is rendered
              on the server either way. */}
          {TREND_VIEWS.map((view) => (
            <a
              key={view}
              href={dashboardHref({ ...params, trend: view })}
              aria-current={params.trend === view ? "true" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded px-2.5 text-xs font-medium sm:min-h-8",
                params.trend === view
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {TREND_VIEW_LABELS[view]}
            </a>
          ))}
        </nav>
      }
    >
      <RevenueTrendChart points={points} granularity={granularity} />
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Top sellers

export async function TopSellersCard({
  ctx,
  format,
  period,
}: CardProps & { period: DashboardPeriod }) {
  const range = getPeriodRange(period, ctx.timeZone, { now: ctx.now });
  const rows = await getBestSellers(range, { sortBy: "quantity", limit: 5 }, ctx);
  const max = Math.max(1, ...rows.map((r) => r.units));
  return (
    <DashCard
      testId="top-sellers-card"
      title={`Top sellers · ${DASHBOARD_PERIOD_LABELS[period].toLowerCase()}`}
    >
      {rows.length === 0 ? (
        <Empty
          action={can(ctx, "sale.create") && <EmptyLink href="/sales/new">New sale</EmptyLink>}
        >
          No sales in this period yet.
        </Empty>
      ) : (
        <ol className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.productId} className="flex flex-col gap-1" data-testid="top-seller">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <Link href={`/products/${r.productId}`} className={TAP_LINK}>
                  <span className="text-muted-foreground tabular-nums">{r.rank}.</span> {r.name}
                </Link>
                <span className="shrink-0 tabular-nums">
                  {r.units} units · {format.money(r.revenue)}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-1.5 rounded-full bg-[var(--chart-1)]"
                  style={{ width: `${Math.max(4, (r.units / max) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
      <MoreLink href="/reports">View full report →</MoreLink>
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Low stock

export async function LowStockCard({
  ctx,
  canRestock,
}: {
  ctx: DashboardContext;
  /** Owner/Manager: "View all" opens the Stock page, where each product has a Restock button. */
  canRestock: boolean;
}) {
  const { rows, total } = await getLowStock(ctx, 5);
  return (
    <DashCard testId="low-stock-card" title={`Low stock (${total})`}>
      {rows.length === 0 ? (
        <Empty>Nothing is running low.</Empty>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((r) => (
            <li
              key={r.productId}
              className="flex items-center justify-between gap-2 py-2"
              data-testid="low-stock-row"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <Link href={`/products/${r.productId}`} className={cn(TAP_LINK, "text-sm")}>
                  {r.name}
                </Link>
                <span>
                  <StockBadge
                    row={{
                      quantityInStock: r.quantityInStock,
                      stockStatus: stockStatus(r.quantityInStock, r.threshold, r.threshold),
                    }}
                  />
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > 0 && (
        <MoreLink href={canRestock ? "/stock" : "/products?stock=low"}>View all →</MoreLink>
      )}
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Most requested, not in stock

export async function RequestedCard({ ctx, canLog }: { ctx: DashboardContext; canLog: boolean }) {
  const [rows, products] = await Promise.all([
    getRequestedNotInStock(ctx, 5),
    canLog ? listRequestProductOptions() : Promise.resolve([]),
  ]);
  return (
    <DashCard
      testId="requested-card"
      title="Most requested · not in stock"
      action={canLog ? <LogRequestButton products={products} variant="outline" /> : undefined}
    >
      {rows.length === 0 ? (
        <Empty>No open requests for items you don&apos;t have (last 30 days).</Empty>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((r) => (
            <li
              key={r.key}
              className="flex items-center justify-between gap-2 py-2"
              data-testid="requested-row"
            >
              <span className="min-w-0 truncate text-sm">“{r.itemName}”</span>
              <span className="flex shrink-0 items-center gap-2 text-sm tabular-nums">
                asked {r.requests}×
                <Badge variant={r.inCatalogue ? "danger" : "outline"}>
                  {r.inCatalogue ? "Out of stock" : "Not carried"}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
      <MoreLink href="/requests">View all requests →</MoreLink>
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Not selling (30+ days)

export async function NotSellingCard({ ctx }: { ctx: DashboardContext }) {
  const rows = await getNotSelling(ctx, 5);
  return (
    <DashCard testId="not-selling-card" title={`Not selling (${NOT_SELLING_DAYS}+ days)`}>
      {rows.length === 0 ? (
        <Empty>Everything in stock sold in the last {NOT_SELLING_DAYS} days.</Empty>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((r) => (
            <li
              key={r.productId}
              className="flex items-center justify-between gap-2 py-2 text-sm"
              data-testid="not-selling-row"
            >
              <Link href={`/products/${r.productId}`} className={TAP_LINK}>
                {r.name}
              </Link>
              <span className="shrink-0 text-right text-muted-foreground tabular-nums">
                {r.inStock} in stock ·{" "}
                {r.lastSoldAt
                  ? `no sale for ${r.daysSince} days`
                  : `never sold (${r.daysSince} days)`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <MoreLink href="/reports">Slow movers report →</MoreLink>
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Restock suggestions

export async function RestockCard({
  ctx,
  leadTimeDays,
}: {
  ctx: DashboardContext;
  leadTimeDays: number;
}) {
  const rows = (await getRestockSuggestions(ctx, { leadTimeDays })).slice(0, 5);
  return (
    <DashCard testId="restock-card" title="Restock suggestions">
      {rows.length === 0 ? (
        <Empty
          action={
            can(ctx, "product.edit") && <EmptyLink href="/products/new">Add product</EmptyLink>
          }
        >
          No products yet.
        </Empty>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-col gap-1.5 py-2" data-testid="restock-row">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium">
                  {r.productId ? (
                    <Link href={`/products/${r.productId}`} className={TAP_LINK}>
                      {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </span>
                <Badge variant={RESTOCK_ACTION_BADGE[r.action]} data-action={r.action}>
                  {r.actionLabel}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <div
                  className="h-1.5 flex-1 rounded-full bg-muted"
                  role="meter"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={r.score}
                  aria-label={`Restock score for ${r.name}`}
                >
                  <div
                    className="h-1.5 rounded-full bg-[var(--chart-1)]"
                    style={{ width: `${r.score}%` }}
                  />
                </div>
                <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">
                  {r.score}/100
                </span>
              </div>
              <p className="text-xs text-muted-foreground" data-testid="restock-reason">
                {r.reason}
              </p>
            </li>
          ))}
        </ul>
      )}
      <MoreLink href="/reports">All suggestions →</MoreLink>
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Recent sales

export async function RecentSalesCard({ ctx, format }: CardProps) {
  const rows = await getRecentSales(ctx, 5);
  return (
    <DashCard testId="recent-sales-card" title="Recent sales">
      {rows.length === 0 ? (
        <Empty
          action={can(ctx, "sale.create") && <EmptyLink href="/sales/new">New sale</EmptyLink>}
        >
          No sales recorded yet.
        </Empty>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((s) => (
            <li
              key={s.id}
              className="flex items-center justify-between gap-2 py-2 text-sm"
              data-testid="recent-sale"
            >
              <div className="flex min-w-0 flex-col">
                <Link
                  href={`/sales/${s.id}`}
                  className="inline-flex min-h-11 items-center font-medium hover:underline sm:min-h-0"
                >
                  {s.receiptNumber}
                </Link>
                <span className="truncate text-xs text-muted-foreground">
                  {format.dateTime(s.soldAt)} · {s.soldByName} · {s.itemCount}{" "}
                  {s.itemCount === 1 ? "item" : "items"}
                </span>
              </div>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {s.status === "VOIDED" && <Badge variant="danger">Voided</Badge>}
                <span className={cn(s.status === "VOIDED" && "text-muted-foreground line-through")}>
                  {format.money(s.total)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <MoreLink href="/sales">All sales →</MoreLink>
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Sales Staff: my sales today

export async function MySalesTodayCard({
  user,
  ctx,
  format,
}: CardProps & { user: Access & { id: string } }) {
  const mine = await getMySalesToday(user, ctx);
  return (
    <DashCard testId="my-sales-today" title="My sales today">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Sales</p>
          <p className="text-2xl font-bold tabular-nums" data-testid="my-sales-count">
            {mine.count}
          </p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Total</p>
          <p className="text-2xl font-bold tabular-nums" data-testid="my-sales-total">
            {format.money(mine.total)}
          </p>
        </div>
      </div>
      <MoreLink href="/sales">See my sales →</MoreLink>
    </DashCard>
  );
}
