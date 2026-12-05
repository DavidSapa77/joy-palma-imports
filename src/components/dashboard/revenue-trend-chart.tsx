"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useFormatters } from "@/components/settings/settings-provider";
import { trendKeyLabel } from "@/lib/dashboard";
import type { Granularity } from "@/lib/report-math";

export type TrendChartPoint = { key: string; revenue: number; salesCount: number };

/**
 * Sales over time (UI spec §4.3): one series, so no legend — the card title
 * names it. Brand colour (--chart-1), 2px line over a light fill, recessive
 * grid, crosshair tooltip with exact ₵ values, and the same numbers as a table.
 */
export function RevenueTrendChart({
  points,
  granularity,
}: {
  points: TrendChartPoint[];
  granularity: Granularity;
}) {
  const format = useFormatters();
  const total = points.reduce((sum, p) => sum + p.revenue, 0);
  const first = points[0];
  const last = points.at(-1);
  const summary =
    first && last
      ? `Money from sales per ${granularity} from ${trendKeyLabel(first.key)} to ${trendKeyLabel(last.key)}: ${format.money(total)} in total.`
      : "Sales over time.";
  // Compact axis ticks: whole cedis with k/M suffixes.
  const tick = (pesewas: number) => {
    const cedis = pesewas / 100;
    if (cedis >= 1_000_000)
      return `${(cedis / 1_000_000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}M`;
    if (cedis >= 1000)
      return `${(cedis / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}k`;
    return cedis.toLocaleString("en-GB", { maximumFractionDigits: 0 });
  };

  return (
    <div className="flex flex-col gap-3">
      {total === 0 ? (
        <p
          className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
          data-testid="trend-empty"
        >
          No sales in this period.
        </p>
      ) : (
        <div
          className="h-56 w-full sm:h-64"
          role="img"
          aria-label={summary}
          data-testid="trend-chart"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="key"
                tickFormatter={(key: string) => trendKeyLabel(key, true)}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                interval="preserveStartEnd"
                minTickGap={16}
              />
              <YAxis
                tickFormatter={tick}
                tickLine={false}
                axisLine={false}
                width={44}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
              />
              <Tooltip
                cursor={{
                  stroke: "var(--muted-foreground)",
                  strokeWidth: 1,
                  strokeDasharray: "3 3",
                }}
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as TrendChartPoint | undefined;
                  if (!active || !point) return null;
                  return (
                    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
                      <p className="font-medium">{trendKeyLabel(point.key)}</p>
                      <p className="tabular-nums">{format.money(point.revenue)} from sales</p>
                      <p className="text-muted-foreground tabular-nums">
                        {point.salesCount} {point.salesCount === 1 ? "sale" : "sales"}
                      </p>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="revenue"
                name="Money from sales"
                stroke="var(--chart-1)"
                strokeWidth={2}
                fill="var(--chart-1)"
                fillOpacity={0.12}
                activeDot={{ r: 4, stroke: "var(--card)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground sm:min-h-0">
          Show as table
        </summary>
        <div className="mt-2 max-h-72 overflow-y-auto">
          <table className="w-full max-w-md text-sm" data-testid="trend-table">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="py-1 text-left font-medium">
                  {granularity === "day" ? "Day" : "Month"}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Sales
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Money
                </th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key} className="border-t">
                  <th scope="row" className="py-1 text-left font-normal">
                    {trendKeyLabel(p.key)}
                  </th>
                  <td className="py-1 text-right tabular-nums">{p.salesCount}</td>
                  <td className="py-1 text-right tabular-nums">{format.money(p.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
