"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useFormatters, useSettings } from "@/components/settings/settings-provider";
import { trendKeyLabel } from "@/lib/dashboard";

/**
 * Report charts (UI spec §4.13). Single-series charts use the brand colour
 * (--chart-1) and need no legend; the Monthly Summary's revenue / COGS /
 * profit use the validated --viz-1…3 with a legend. Every chart has a hover
 * tooltip with exact values and a "Show as table" alternative.
 */

const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };

/** Whole cedis with k/M suffixes, for axes and bar-end labels. */
function compactMoney(pesewas: number, symbol: string): string {
  const cedis = pesewas / 100;
  const abs = Math.abs(cedis);
  const fmt = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
  if (abs >= 1_000_000) return `${symbol}${fmt(cedis / 1_000_000)}M`;
  if (abs >= 1000) return `${symbol}${fmt(cedis / 1000)}k`;
  return `${symbol}${cedis.toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
}

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function TableToggle({ children }: { children: React.ReactNode }) {
  return (
    <details className="text-sm print:hidden">
      <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground sm:min-h-0">
        Show as table
      </summary>
      <div className="report-scroll mt-2 max-h-80 overflow-auto">{children}</div>
    </details>
  );
}

export type BarDatum = { key: string; label: string; value: number };

/** Horizontal bars, one series (best sellers, categories, requests, staff). */
export function HorizontalBarChart({
  data,
  kind,
  valueLabel,
  summary,
}: {
  data: BarDatum[];
  /** Money values are pesewas. */
  kind: "money" | "number";
  /** "Units sold", "Revenue (before discounts)"… for the tooltip and table. */
  valueLabel: string;
  /** One sentence for screen readers. */
  summary: string;
}) {
  const format = useFormatters();
  const symbol = useSettings().currencySymbol;
  const exact = (v: number) => (kind === "money" ? format.money(v) : v.toLocaleString("en-GB"));
  const short = (v: number) =>
    kind === "money" ? compactMoney(v, symbol) : v.toLocaleString("en-GB");
  const height = Math.max(120, data.length * 36 + 16);

  return (
    <div className="flex flex-col gap-3">
      <div style={{ height }} className="w-full" role="img" aria-label={summary} data-chart="bar">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout="vertical"
            margin={{ top: 4, right: 56, bottom: 4, left: 4 }}
          >
            <CartesianGrid horizontal={false} stroke="var(--border)" />
            <XAxis type="number" hide domain={[0, "dataMax"]} />
            <YAxis
              type="category"
              dataKey="label"
              width={112}
              tickLine={false}
              axisLine={false}
              tick={axisTick}
              tickFormatter={(label: string) => truncate(label, 16)}
              interval={0}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={({ active, payload }) => {
                const d = payload?.[0]?.payload as BarDatum | undefined;
                if (!active || !d) return null;
                return (
                  <div className="max-w-64 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
                    <p className="font-medium">{d.label}</p>
                    <p className="tabular-nums">
                      {valueLabel}: {exact(d.value)}
                    </p>
                  </div>
                );
              }}
            />
            <Bar
              dataKey="value"
              name={valueLabel}
              fill="var(--chart-1)"
              radius={[0, 4, 4, 0]}
              maxBarSize={22}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="value"
                position="right"
                className="fill-foreground text-xs tabular-nums"
                formatter={(v: unknown) => (typeof v === "number" ? short(v) : "")}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableToggle>
        <table className="w-full max-w-lg text-sm" data-testid="chart-table">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="py-1 text-left font-medium">
                Name
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                {valueLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key} className="border-t">
                <th scope="row" className="py-1 pr-2 text-left font-normal">
                  {d.label}
                </th>
                <td className="py-1 text-right tabular-nums">{exact(d.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableToggle>
    </div>
  );
}

export type MonthlyDatum = {
  month: string;
  revenue: number;
  cogs?: number;
  grossProfit?: number;
};

/** Monthly Summary: revenue vs COGS bars + gross profit line (after discounts). */
export function MonthlyChart({ data, showProfit }: { data: MonthlyDatum[]; showProfit: boolean }) {
  const format = useFormatters();
  const symbol = useSettings().currencySymbol;
  type Series = { key: "revenue" | "cogs" | "grossProfit"; name: string; color: string };
  const profitSeries: Series[] = [
    { key: "cogs", name: "Cost of goods (COGS)", color: "var(--viz-2)" },
    { key: "grossProfit", name: "Gross profit", color: "var(--viz-3)" },
  ];
  const series: Series[] = [
    { key: "revenue", name: "Revenue", color: "var(--viz-1)" },
    ...(showProfit ? profitSeries : []),
  ];
  const total = data.reduce((sum, d) => sum + d.revenue, 0);
  const summary = showProfit
    ? `Revenue, cost of goods and gross profit per month, after discounts: ${format.money(total)} revenue in total.`
    : `Revenue per month, after discounts: ${format.money(total)} in total.`;

  return (
    <div className="flex flex-col gap-3">
      <div className="h-64 w-full sm:h-72" role="img" aria-label={summary} data-chart="monthly">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -4 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="month"
              tickFormatter={(m: string) => trendKeyLabel(m, true)}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              tick={axisTick}
              interval="preserveStartEnd"
              minTickGap={8}
            />
            <YAxis
              tickFormatter={(v: number) => compactMoney(v, symbol)}
              tickLine={false}
              axisLine={false}
              width={52}
              tick={axisTick}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.5 }}
              content={({ active, payload }) => {
                const d = payload?.[0]?.payload as MonthlyDatum | undefined;
                if (!active || !d) return null;
                return (
                  <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
                    <p className="font-medium">{trendKeyLabel(d.month)} · after discounts</p>
                    {series.map((s) => (
                      <p key={s.key} className="flex items-center gap-1.5 tabular-nums">
                        <span
                          aria-hidden="true"
                          className="inline-block size-2 rounded-full"
                          style={{ background: s.color }}
                        />
                        {s.name}: {format.money(d[s.key] ?? 0)}
                      </p>
                    ))}
                  </div>
                );
              }}
            />
            {showProfit && (
              <Legend
                verticalAlign="top"
                height={28}
                iconType="circle"
                iconSize={8}
                wrapperStyle={{ fontSize: 12, color: "var(--foreground)" }}
              />
            )}
            <Bar
              dataKey="revenue"
              name="Revenue"
              fill="var(--viz-1)"
              radius={[4, 4, 0, 0]}
              maxBarSize={18}
              isAnimationActive={false}
            />
            {showProfit && (
              <Bar
                dataKey="cogs"
                name="Cost of goods (COGS)"
                fill="var(--viz-2)"
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
                isAnimationActive={false}
              />
            )}
            {showProfit && (
              <Line
                dataKey="grossProfit"
                name="Gross profit"
                stroke="var(--viz-3)"
                strokeWidth={2}
                dot={{ r: 4, fill: "var(--viz-3)", stroke: "var(--card)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
