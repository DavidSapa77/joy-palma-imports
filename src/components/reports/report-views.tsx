import Link from "next/link";
import type { ReactNode } from "react";

import { HorizontalBarChart, MonthlyChart } from "@/components/reports/report-charts";
import {
  CategoryFilter,
  Empty,
  OptionPills,
  percent,
  ScrollTable,
  td,
  tdNum,
  th,
  thNum,
} from "@/components/reports/report-ui";
import { RESTOCK_ACTION_BADGE } from "@/components/reports/restock-action-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { trendKeyLabel } from "@/lib/dashboard";
import type { Formatters } from "@/lib/formatters";
import { ROLE_LABELS } from "@/lib/permissions";
import { RESTOCK_ACTION_LABELS, RESTOCK_ACTIONS } from "@/lib/report-math";
import {
  previewRows,
  REPORT_PREVIEW_ROWS,
  reportQuery,
  type BestSellerSortParam,
  type ReportDefinition,
  type ReportParams,
} from "@/lib/reports";
import {
  groupStatusSummary,
  REQUEST_STATUS_FILTER_LABELS,
  REQUEST_STATUS_FILTERS,
} from "@/lib/request-rules";
import { requestListQuery } from "@/lib/validators/request";
import { cn } from "@/lib/utils";
import { SLOW_MOVER_MAX_UNITS } from "@/server/queries/reports";
import type { LoadedReport } from "@/server/reports/load-report";

/**
 * One view per report (UI spec §4.13): chart (where the spec has one), the
 * full table, empty state. Profit and cost columns are rendered only when
 * the loaded rows carry them (server/queries/reports.ts strips them for
 * roles without report.profit / product.cost.view).
 */

export type ViewProps = {
  report: ReportDefinition;
  params: ReportParams;
  path: string;
  loaded: LoadedReport;
  format: Formatters;
  categories: { id: string; name: string }[];
  /** "yyyy-MM-dd" range of the report, for links into other lists. */
  fromDate: string;
  toDate: string;
  leadTimeDays: number;
  thisYear: number;
};

function Section({
  title,
  children,
  testId,
  action,
}: {
  title: ReactNode;
  children: ReactNode;
  testId: string;
  action?: ReactNode;
}) {
  return (
    <Card data-testid={testId} className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <span className="text-xs font-normal text-muted-foreground">({children})</span>
);

const ProductLink = ({ id, name }: { id: string; name: string }) => (
  // 44px tall on phones (UI spec §6); a normal line from 640px.
  <Link
    href={`/products/${id}`}
    className="inline-flex min-h-11 items-center hover:underline sm:min-h-0"
  >
    {name}
  </Link>
);

export function ReportView(props: ViewProps) {
  const { data } = props.loaded;
  switch (data.slug) {
    case "best-sellers":
      return <BestSellers {...props} rows={data.rows} />;
    case "slow-movers":
      return <SlowMovers {...props} rows={data.rows} />;
    case "monthly-summary":
      return <MonthlySummaryView {...props} summary={data.summary} />;
    case "seasonality":
      return <SeasonalityView {...props} seasonality={data.seasonality} />;
    case "categories":
      return <Categories {...props} rows={data.rows} />;
    case "most-requested":
      return <MostRequested {...props} rows={data.rows} />;
    case "restock-suggestions":
      return <Restock {...props} rows={data.rows} />;
    case "staff-activity":
      return <Staff {...props} rows={data.rows} />;
  }
}

type DataOf<S extends LoadedReport["data"]["slug"]> = Extract<LoadedReport["data"], { slug: S }>;

/**
 * Under a long table (Task 10.3): "Showing the top 50 of 300 · Show all 300",
 * or "Showing all 300 · Show the top 50 only". A plain link (full load, like
 * the option pills) that keeps every other choice; the CSV export has all rows
 * either way. Nothing when the list fits in the preview.
 */
function RowPreviewToggle({
  report,
  params,
  path,
  total,
}: Pick<ViewProps, "report" | "params" | "path"> & { total: number }) {
  if (total <= REPORT_PREVIEW_ROWS) return null;
  const link =
    "inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0";
  return (
    <p
      className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
      data-testid="row-preview"
    >
      <span>
        {params.showAll
          ? `Showing all ${total}.`
          : `Showing the top ${REPORT_PREVIEW_ROWS} of ${total}.`}
      </span>
      <a
        href={`${path}${reportQuery(report, params, { showAll: !params.showAll })}`}
        className={cn(link, "print:hidden")}
        data-testid="row-preview-toggle"
      >
        {params.showAll ? `Show the top ${REPORT_PREVIEW_ROWS} only` : `Show all ${total}`}
      </a>
    </p>
  );
}

// ---------------------------------------------------------------------------

function BestSellers({
  report,
  params,
  path,
  loaded,
  format,
  categories,
  rows,
}: ViewProps & { rows: DataOf<"best-sellers">["rows"] }) {
  const profit = loaded.access.profit;
  const sort = params.sort === "profit" && !profit ? "quantity" : params.sort;
  const sorts: { key: BestSellerSortParam; label: string }[] = [
    { key: "quantity", label: "By quantity" },
    { key: "revenue", label: "By revenue" },
    ...(profit ? [{ key: "profit" as const, label: "By profit" }] : []),
  ];
  const top = rows.slice(0, 10);
  const chart = {
    quantity: {
      label: "Units sold",
      kind: "number" as const,
      value: (r: (typeof rows)[0]) => r.units,
    },
    revenue: {
      label: "Revenue (before discounts)",
      kind: "money" as const,
      value: (r: (typeof rows)[0]) => r.revenue,
    },
    profit: {
      label: "Profit (before discounts)",
      kind: "money" as const,
      value: (r: (typeof rows)[0]) => r.profit ?? 0,
    },
  }[sort];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <OptionPills
          label="Rank by"
          options={sorts.map((s) => ({
            key: s.key,
            label: s.label,
            href: `${path}${reportQuery(report, params, { sort: s.key })}`,
            current: sort === s.key,
          }))}
        />
        <CategoryFilter report={report} params={params} path={path} categories={categories} />
      </div>
      <Section testId="report-chart" title={`Top 10 · ${chart.label.toLowerCase()}`}>
        {top.length === 0 ? (
          <Empty>No sales in this period.</Empty>
        ) : (
          <HorizontalBarChart
            data={top.map((r) => ({ key: r.productId, label: r.name, value: chart.value(r) }))}
            kind={chart.kind}
            valueLabel={chart.label}
            summary={`Top ${top.length} products by ${chart.label.toLowerCase()}: first ${top[0]!.name}.`}
          />
        )}
      </Section>
      <Section testId="report-table-card" title={`All products sold (${rows.length})`}>
        {rows.length === 0 ? (
          <Empty>No sales in this period.</Empty>
        ) : (
          <ScrollTable label="Best sellers">
            <thead>
              <tr className="border-b">
                <th className={thNum}>Rank</th>
                <th className={th}>Product</th>
                <th className={th}>Category</th>
                <th className={thNum}>Units</th>
                <th className={thNum}>
                  Revenue <Note>before discounts</Note>
                </th>
                {profit && (
                  <th className={thNum}>
                    Profit <Note>before discounts</Note>
                  </th>
                )}
                {profit && <th className={thNum}>Margin</th>}
                <th className={thNum}>Share of revenue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.productId} className="border-b last:border-0">
                  <td className={tdNum}>{r.rank}</td>
                  <td className={td}>
                    <ProductLink id={r.productId} name={r.name} />
                    <span className="block text-xs text-muted-foreground">{r.sku}</span>
                  </td>
                  <td className={td}>{r.categoryName ?? "—"}</td>
                  <td className={tdNum}>{r.units.toLocaleString("en-GB")}</td>
                  <td className={tdNum}>{format.money(r.revenue)}</td>
                  {profit && <td className={tdNum}>{format.money(r.profit ?? 0)}</td>}
                  {profit && <td className={tdNum}>{percent(r.marginPct)}</td>}
                  <td className={tdNum}>{percent(r.sharePct)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function SlowMovers({
  report,
  params,
  path,
  loaded,
  format,
  categories,
  rows,
}: ViewProps & { rows: DataOf<"slow-movers">["rows"] }) {
  const cost = loaded.access.cost;
  const tiedUp = rows.reduce((sum, r) => sum + (r.stockValueAtCost ?? 0), 0);
  return (
    <>
      <CategoryFilter report={report} params={params} path={path} categories={categories} />
      <Section
        testId="report-table-card"
        title={`In stock, ${SLOW_MOVER_MAX_UNITS} or fewer sold in the period (${rows.length})`}
      >
        <p className="text-sm text-muted-foreground">
          Longest without a sale first. For a product never sold, &quot;days since&quot; counts from
          when it was first received.
          {cost && rows.length > 0 && (
            <>
              {" "}
              Money tied up at cost:{" "}
              <strong className="text-foreground tabular-nums" data-testid="tied-up">
                {format.money(tiedUp)}
              </strong>
              .
            </>
          )}
        </p>
        {rows.length === 0 ? (
          <Empty>Everything in stock is selling.</Empty>
        ) : (
          <ScrollTable label="Slow movers">
            <thead>
              <tr className="border-b">
                <th className={th}>Product</th>
                <th className={th}>Category</th>
                <th className={thNum}>In stock</th>
                <th className={thNum}>Units sold (period)</th>
                <th className={th}>Last sold</th>
                <th className={thNum}>Days since</th>
                {cost && <th className={thNum}>Stock value at cost</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.productId} className="border-b last:border-0">
                  <td className={td}>
                    <ProductLink id={r.productId} name={r.name} />
                  </td>
                  <td className={td}>{r.categoryName ?? "—"}</td>
                  <td className={tdNum}>{r.inStock}</td>
                  <td className={tdNum}>{r.unitsSold}</td>
                  <td className={td}>{r.lastSoldAt ? format.date(r.lastSoldAt) : "Never"}</td>
                  <td className={tdNum}>{r.daysSince}</td>
                  {cost && <td className={tdNum}>{format.money(r.stockValueAtCost ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function MonthlySummaryView({
  loaded,
  format,
  summary,
}: ViewProps & { summary: DataOf<"monthly-summary">["summary"] }) {
  const profit = loaded.access.profit;
  const any = summary.totals.salesCount > 0;
  const row = (label: ReactNode, m: (typeof summary)["totals"], total = false) => (
    <>
      <th
        scope="row"
        className={cn(td, "text-left whitespace-nowrap", total ? "font-semibold" : "font-normal")}
      >
        {label}
      </th>
      <td className={tdNum}>{m.salesCount.toLocaleString("en-GB")}</td>
      <td className={tdNum}>{m.units.toLocaleString("en-GB")}</td>
      <td className={tdNum}>{format.money(m.revenue)}</td>
      <td className={tdNum}>{format.money(m.discounts)}</td>
      {profit && <td className={tdNum}>{format.money(m.cogs ?? 0)}</td>}
      {profit && <td className={tdNum}>{format.money(m.grossProfit ?? 0)}</td>}
      {profit && <td className={tdNum}>{percent(m.marginPct)}</td>}
    </>
  );
  return (
    <>
      <Section
        testId="report-chart"
        title={
          <>
            {profit ? "Revenue vs cost of goods, with gross profit" : "Revenue per month"}{" "}
            <Note>after discounts</Note>
          </>
        }
      >
        {any ? (
          <MonthlyChart
            showProfit={profit}
            data={summary.months.map((m) => ({
              month: m.month,
              revenue: m.revenue,
              cogs: m.cogs,
              grossProfit: m.grossProfit,
            }))}
          />
        ) : (
          <Empty>No sales in this period.</Empty>
        )}
      </Section>
      <Section testId="report-table-card" title="Per month">
        <ScrollTable label="Monthly summary">
          <thead>
            <tr className="border-b">
              <th className={th}>Month</th>
              <th className={thNum}>Sales</th>
              <th className={thNum}>Units</th>
              <th className={thNum}>
                Revenue <Note>after discounts</Note>
              </th>
              <th className={thNum}>Discounts</th>
              {profit && <th className={thNum}>COGS</th>}
              {profit && (
                <th className={thNum}>
                  Gross profit <Note>after discounts</Note>
                </th>
              )}
              {profit && <th className={thNum}>Margin</th>}
            </tr>
          </thead>
          <tbody>
            {summary.months.map((m) => (
              <tr key={m.month} className="border-b">
                {row(trendKeyLabel(m.month), m)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2" data-testid="total-row">
              {row("Total", summary.totals, true)}
            </tr>
          </tfoot>
        </ScrollTable>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

/** 0 = no sales; 1–5 = share of the busiest cell, in fifths. */
function heatLevel(units: number, max: number): number {
  if (units <= 0 || max <= 0) return 0;
  return Math.min(5, Math.max(1, Math.ceil((units / max) * 5)));
}

function SeasonalityView({
  report,
  params,
  path,
  categories,
  thisYear,
  seasonality,
}: ViewProps & { seasonality: DataOf<"seasonality">["seasonality"] }) {
  const { months, rows } = seasonality;
  const max = Math.max(0, ...rows.flatMap((r) => r.units));
  const years = [0, thisYear, thisYear - 1, thisYear - 2];
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <OptionPills
          label="Year"
          options={years.map((y) => ({
            key: String(y),
            label: y === 0 ? "Last 12 months" : String(y),
            href: `${path}${reportQuery(report, params, { year: y })}`,
            current: params.year === y,
          }))}
        />
        <CategoryFilter report={report} params={params} path={path} categories={categories} />
      </div>
      <Section testId="report-table-card" title="Units sold per product and month">
        {rows.length === 0 ? (
          <Empty>No sales in this period.</Empty>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Darker = more units sold. Each cell shows the number; products sorted by total.
            </p>
            <ScrollTable label="Seasonality heatmap">
              <caption className="sr-only">
                Units sold per product (rows) and month (columns), with totals
              </caption>
              <thead>
                <tr>
                  <th className={cn(th, "sticky left-0 z-10 bg-card")}>Product</th>
                  {months.map((m) => (
                    <th key={m} className={cn(thNum, "px-1 text-center")}>
                      {trendKeyLabel(m, true)}
                      <span className="sr-only"> {m.slice(0, 4)}</span>
                    </th>
                  ))}
                  <th className={thNum}>Total</th>
                </tr>
              </thead>
              <tbody data-testid="heatmap">
                {rows.map((r) => (
                  <tr key={r.productId}>
                    <th
                      scope="row"
                      className={cn(
                        td,
                        "sticky left-0 z-10 max-w-40 truncate bg-card text-left font-normal",
                      )}
                      title={r.name}
                    >
                      {r.name}
                    </th>
                    {/* Kept tiny on purpose: 300 products × 12 months of cells. Styling is in
                        globals.css (.heat-cell, keyed on data-level); the row and column
                        headers name each number for screen readers. */}
                    {r.units.map((u, i) => (
                      <td key={months[i]} className="heat-cell" data-level={heatLevel(u, max)}>
                        {u}
                      </td>
                    ))}
                    <td className={cn(tdNum, "font-medium")}>{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </ScrollTable>
            <div
              className="flex items-center gap-1 text-xs text-muted-foreground"
              aria-hidden="true"
            >
              Fewer
              {[0, 1, 2, 3, 4, 5].map((l) => (
                <span key={l} className="heat-swatch" data-level={l} />
              ))}
              More
            </div>
          </>
        )}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function Categories({ loaded, format, rows }: ViewProps & { rows: DataOf<"categories">["rows"] }) {
  const profit = loaded.access.profit;
  const withSales = rows.filter((r) => r.revenue > 0);
  return (
    <>
      <Section
        testId="report-chart"
        title={
          <>
            Revenue by category <Note>before discounts</Note>
          </>
        }
      >
        {withSales.length === 0 ? (
          <Empty>No sales in this period.</Empty>
        ) : (
          <HorizontalBarChart
            data={withSales.map((r) => ({
              key: r.categoryId ?? "none",
              label: r.name,
              value: r.revenue,
            }))}
            kind="money"
            valueLabel="Revenue (before discounts)"
            summary={`Revenue by category: ${withSales[0]!.name} sold most.`}
          />
        )}
      </Section>
      <Section testId="report-table-card" title={`Categories (${rows.length})`}>
        <ScrollTable label="Category performance">
          <thead>
            <tr className="border-b">
              <th className={th}>Category</th>
              <th className={thNum}>Products sold</th>
              <th className={thNum}>Units</th>
              <th className={thNum}>
                Revenue <Note>before discounts</Note>
              </th>
              {profit && (
                <th className={thNum}>
                  Profit <Note>before discounts</Note>
                </th>
              )}
              {profit && <th className={thNum}>Margin</th>}
              <th className={thNum}>Share of revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.categoryId ?? "none"} className="border-b last:border-0">
                <td className={td}>{r.name}</td>
                <td className={tdNum}>{r.productsSold}</td>
                <td className={tdNum}>{r.units.toLocaleString("en-GB")}</td>
                <td className={tdNum}>{format.money(r.revenue)}</td>
                {profit && <td className={tdNum}>{format.money(r.profit ?? 0)}</td>}
                {profit && <td className={tdNum}>{percent(r.marginPct)}</td>}
                <td className={tdNum}>{percent(r.sharePct)}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function MostRequested({
  report,
  params,
  path,
  format,
  fromDate,
  toDate,
  rows,
}: ViewProps & { rows: DataOf<"most-requested">["rows"] }) {
  const statuses = [...REQUEST_STATUS_FILTERS, "ALL"] as const;
  const top = rows.slice(0, 10);
  const { shown } = previewRows(rows, params.showAll);
  const groupHref = (key: string) =>
    `/requests${requestListQuery({
      from: fromDate,
      to: toDate,
      status: params.status === "ALL" ? "" : params.status,
      item: key,
    })}`;
  return (
    <>
      <OptionPills
        label="Status"
        options={statuses.map((s) => ({
          key: s,
          label: s === "ALL" ? "Any status" : REQUEST_STATUS_FILTER_LABELS[s],
          href: `${path}${reportQuery(report, params, { status: s })}`,
          current: params.status === s,
        }))}
      />
      <Section testId="report-chart" title="Most requested items">
        {top.length === 0 ? (
          <Empty>No customer requests in this period.</Empty>
        ) : (
          <HorizontalBarChart
            data={top.map((r) => ({ key: r.key, label: r.itemName, value: r.requests }))}
            kind="number"
            valueLabel="Requests"
            summary={`Most requested: ${top[0]!.itemName}, ${top[0]!.requests} times.`}
          />
        )}
      </Section>
      <Section testId="report-table-card" title={`Requested items (${rows.length})`}>
        {rows.length === 0 ? (
          <Empty>No customer requests in this period.</Empty>
        ) : (
          <ScrollTable label="Most requested">
            <thead>
              <tr className="border-b">
                <th className={th}>Item</th>
                <th className={thNum}>Requests</th>
                <th className={thNum}>Qty wanted</th>
                <th className={th}>In catalogue?</th>
                <th className={th}>Status</th>
                <th className={th}>Last asked</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-b last:border-0" data-testid="requested-row">
                  <td className={td}>
                    <Link
                      href={groupHref(r.key)}
                      className="inline-flex min-h-11 items-center hover:underline sm:min-h-0"
                      data-testid="request-group-link"
                    >
                      {r.itemName}
                    </Link>
                  </td>
                  <td className={tdNum}>{r.requests}</td>
                  <td className={tdNum}>{r.quantityWanted || "—"}</td>
                  <td className={td}>
                    {r.inCatalogue ? (
                      <Badge variant={r.inStock ? "success" : "danger"}>
                        Yes · {r.inStock ? `${r.inStock} in stock` : "out of stock"}
                      </Badge>
                    ) : (
                      <Badge variant="outline">No</Badge>
                    )}
                  </td>
                  <td className={cn(td, "whitespace-nowrap")}>
                    {groupStatusSummary(r.statusCounts)}
                  </td>
                  <td className={cn(td, "whitespace-nowrap")}>{format.date(r.lastRequestedAt)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
        <RowPreviewToggle report={report} params={params} path={path} total={rows.length} />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function Restock({
  report,
  params,
  path,
  leadTimeDays,
  rows,
}: ViewProps & { rows: DataOf<"restock-suggestions">["rows"] }) {
  const { shown } = previewRows(rows, params.showAll);
  return (
    <>
      <OptionPills
        label="Suggested action"
        options={[
          { key: "all", label: "All", value: "" as const },
          ...RESTOCK_ACTIONS.map((a) => ({ key: a, label: RESTOCK_ACTION_LABELS[a], value: a })),
        ].map((o) => ({
          key: o.key,
          label: o.label,
          href: `${path}${reportQuery(report, params, { action: o.value })}`,
          current: params.action === o.value,
        }))}
      />
      <Section testId="report-table-card" title={`Suggestions (${rows.length})`}>
        <p className="text-sm text-muted-foreground">
          Score 0–100 from sales in the last 60 days (50%), how soon stock runs out (30%) and open
          customer requests (20%), looking {leadTimeDays} days ahead for seasonal peaks (import lead
          time in Settings).
        </p>
        {rows.length === 0 ? (
          <Empty>No suggestions with this action.</Empty>
        ) : (
          <ScrollTable label="Restock suggestions">
            <thead>
              <tr className="border-b">
                <th className={th}>Product</th>
                <th className={cn(th, "hidden sm:table-cell")}>Score</th>
                <th className={cn(th, "hidden sm:table-cell")}>Suggested action</th>
                <th className={thNum}>Sold (60 days)</th>
                <th className={thNum}>Stock left</th>
                <th className={thNum}>Days left</th>
                <th className={thNum}>Open requests</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-b last:border-0" data-testid="restock-row">
                  <td className={cn(td, "max-w-72 min-w-56")}>
                    <span className="font-medium">
                      {r.productId ? <ProductLink id={r.productId} name={r.name} /> : r.name}
                    </span>
                    {!r.inCatalogue && (
                      <span className="text-xs text-muted-foreground"> · not carried</span>
                    )}
                    <span
                      className="block text-xs whitespace-normal text-muted-foreground"
                      data-testid="restock-reason"
                    >
                      {r.reason}
                    </span>
                    {/* Phones: the action and score next to the name, not off to the right. */}
                    <span className="mt-1.5 flex flex-wrap items-center gap-2 sm:hidden">
                      <Badge variant={RESTOCK_ACTION_BADGE[r.action]}>{r.actionLabel}</Badge>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Score {r.score}/100
                      </span>
                    </span>
                  </td>
                  <td className={cn(td, "hidden sm:table-cell")}>
                    <div className="flex w-28 items-center gap-2">
                      <div
                        className="h-1.5 flex-1 rounded-full bg-muted"
                        role="meter"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={r.score}
                        aria-label={`Restock score for ${r.name}`}
                      >
                        <div
                          className="print-exact h-1.5 rounded-full bg-[var(--chart-1)]"
                          style={{ width: `${r.score}%` }}
                        />
                      </div>
                      <span className="w-7 text-right text-xs tabular-nums">{r.score}</span>
                    </div>
                  </td>
                  <td className={cn(td, "hidden sm:table-cell")}>
                    <Badge variant={RESTOCK_ACTION_BADGE[r.action]} data-action={r.action}>
                      {r.actionLabel}
                    </Badge>
                  </td>
                  <td className={tdNum}>{r.unitsSold}</td>
                  <td className={tdNum}>{r.stockLeft}</td>
                  <td className={tdNum}>{r.daysLeft ?? "—"}</td>
                  <td className={tdNum}>{r.openRequests}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
        <RowPreviewToggle report={report} params={params} path={path} total={rows.length} />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function Staff({ format, rows }: ViewProps & { rows: DataOf<"staff-activity">["rows"] }) {
  const sold = rows.filter((r) => r.revenue > 0);
  return (
    <>
      <Section
        testId="report-chart"
        title={
          <>
            Revenue per staff member <Note>after discounts</Note>
          </>
        }
      >
        {sold.length === 0 ? (
          <Empty>No sales in this period.</Empty>
        ) : (
          <HorizontalBarChart
            data={sold.map((r) => ({ key: r.userId, label: r.name, value: r.revenue }))}
            kind="money"
            valueLabel="Revenue (after discounts)"
            summary={`Revenue per staff member: ${sold[0]!.name} recorded the most.`}
          />
        )}
      </Section>
      <Section testId="report-table-card" title={`Staff (${rows.length})`}>
        <ScrollTable label="Staff activity">
          <thead>
            <tr className="border-b">
              <th className={th}>Staff</th>
              <th className={th}>Role</th>
              <th className={thNum}>Sales</th>
              <th className={thNum}>Items</th>
              <th className={thNum}>
                Revenue <Note>after discounts</Note>
              </th>
              <th className={thNum}>Voided sales</th>
              <th className={thNum}>Voids performed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} className="border-b last:border-0">
                <td className={td}>
                  <Link
                    href={`/staff/${r.userId}`}
                    className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0 print:text-foreground"
                  >
                    {r.name}
                  </Link>
                  {!r.isActive && (
                    <span className="text-xs text-muted-foreground"> · deactivated</span>
                  )}
                </td>
                <td className={td}>{ROLE_LABELS[r.role]}</td>
                <td className={tdNum}>{r.salesCount}</td>
                <td className={tdNum}>{r.itemsSold}</td>
                <td className={tdNum}>{format.money(r.revenue)}</td>
                <td className={tdNum}>
                  {r.voidedSales}
                  {r.voidedSales > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {format.money(r.voidedAmount)}
                    </span>
                  )}
                </td>
                <td className={tdNum}>{r.voidsPerformed}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      </Section>
    </>
  );
}
