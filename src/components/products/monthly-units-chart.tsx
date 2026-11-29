"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { formatMonth, type MonthUnits } from "@/lib/product-stats";

/**
 * Units sold per month, last 12 months (UI spec §4.8, Sales tab). One series,
 * so no legend: the heading names it. Brand colour (--chart-1, ≥ 3:1 against
 * the card in light and dark mode), thin rounded columns, recessive grid,
 * hover tooltip, and the same numbers as a table underneath.
 */
export function MonthlyUnitsChart({ data, unitLabel }: { data: MonthUnits[]; unitLabel: string }) {
  const total = data.reduce((sum, d) => sum + d.units, 0);
  const first = data[0];
  const last = data.at(-1);
  const summary =
    first && last
      ? `Units sold per month from ${formatMonth(first.month)} to ${formatMonth(last.month)}: ${total} in total.`
      : "Units sold per month.";

  return (
    <div className="flex flex-col gap-3">
      {total === 0 ? (
        <p
          className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
          data-testid="monthly-chart-empty"
        >
          No sales in the last 12 months.
        </p>
      ) : (
        <div
          className="h-56 w-full sm:h-64"
          role="img"
          aria-label={summary}
          data-testid="monthly-chart"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="month"
                tickFormatter={(m: MonthUnits["month"]) => formatMonth(m, true)}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                interval="preserveStartEnd"
                minTickGap={8}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                width={40}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
              />
              <Tooltip
                cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as MonthUnits | undefined;
                  if (!active || !point) return null;
                  return (
                    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
                      <p className="font-medium">{formatMonth(point.month)}</p>
                      <p className="tabular-nums">
                        {point.units.toLocaleString("en-GB")} {unitLabel} sold
                      </p>
                    </div>
                  );
                }}
              />
              <Bar
                dataKey="units"
                name="Units sold"
                fill="var(--chart-1)"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground sm:min-h-0">
          Show as a table
        </summary>
        <table className="mt-2 w-full max-w-sm text-sm" data-testid="monthly-table">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="py-1 text-left font-medium">
                Month
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Units sold
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.month} className="border-t">
                <th scope="row" className="py-1 text-left font-normal">
                  {formatMonth(d.month)}
                </th>
                <td className="py-1 text-right tabular-nums">{d.units}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
