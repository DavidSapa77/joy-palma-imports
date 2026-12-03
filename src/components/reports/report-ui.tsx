import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  REPORT_PERIOD_LABELS,
  REPORT_PERIODS,
  reportQuery,
  type ReportDefinition,
  type ReportParams,
} from "@/lib/reports";
import { cn } from "@/lib/utils";

/**
 * Report controls and table pieces (UI spec §4.13). The controls are plain
 * links and GET forms — a full page load per choice, like the dashboard
 * selectors — so the choice is always in the URL and a click is never lost
 * to a half-finished client navigation. Hidden when printing.
 */

const pill = (current: boolean) =>
  cn(
    "inline-flex min-h-11 shrink-0 items-center rounded-md border px-3 text-sm font-medium whitespace-nowrap sm:min-h-8",
    current
      ? "border-primary bg-primary text-primary-foreground"
      : "bg-card text-muted-foreground hover:text-foreground",
  );

export type PillOption = { key: string; label: string; href: string; current: boolean };

/** A row of choices as links (aria-current on the chosen one). */
export function OptionPills({ label, options }: { label: string; options: PillOption[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1 print:hidden">
      {options.map((o) => (
        <a
          key={o.key}
          href={o.href}
          aria-current={o.current ? "true" : undefined}
          className={pill(o.current)}
        >
          {o.label}
        </a>
      ))}
    </nav>
  );
}

/** Inputs that keep the report's other choices when a GET form is submitted. */
function KeepChoices({ query, except }: { query: string; except: string[] }) {
  const entries = [...new URLSearchParams(query)].filter(([key]) => !except.includes(key));
  return entries.map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />);
}

/** Presets (This week … Last 12 months) plus a custom date range. */
export function PeriodPicker({
  report,
  params,
  path,
}: {
  report: ReportDefinition;
  params: ReportParams;
  path: string;
}) {
  const presets = REPORT_PERIODS.filter((p) => p !== "custom");
  const options = presets.map((p) => ({
    key: p,
    label: REPORT_PERIOD_LABELS[p],
    href: `${path}${reportQuery(report, params, { period: p, from: "", to: "" })}`,
    current: params.period === p,
  }));
  const custom = params.period === "custom";
  return (
    <div className="flex flex-col gap-2 print:hidden">
      <OptionPills label="Period" options={options} />
      <details open={custom} className="text-sm">
        <summary
          className={cn(
            "flex min-h-11 w-fit cursor-pointer items-center sm:min-h-0",
            custom ? "font-medium text-primary" : "text-muted-foreground hover:text-foreground",
          )}
        >
          Custom range{custom ? " (chosen)" : ""}
        </summary>
        <form
          method="get"
          action={path}
          aria-label="Custom date range"
          className="mt-2 flex flex-wrap items-end gap-2"
        >
          <input type="hidden" name="period" value="custom" />
          <KeepChoices query={reportQuery(report, params)} except={["period", "from", "to"]} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-from">From</Label>
            <Input id="report-from" name="from" type="date" defaultValue={params.from} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-to">To</Label>
            <Input id="report-to" name="to" type="date" defaultValue={params.to} required />
          </div>
          <Button type="submit">Apply</Button>
        </form>
      </details>
    </div>
  );
}

/** Category filter (best sellers, slow movers, seasonality): a GET form keeping the other choices. */
export function CategoryFilter({
  report,
  params,
  path,
  categories,
}: {
  report: ReportDefinition;
  params: ReportParams;
  path: string;
  categories: { id: string; name: string }[];
}) {
  return (
    <form
      method="get"
      action={path}
      aria-label="Filter by category"
      className="flex flex-wrap items-end gap-2 print:hidden"
    >
      <KeepChoices query={reportQuery(report, params)} except={["category"]} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="report-category">Category</Label>
        <select
          id="report-category"
          name="category"
          defaultValue={params.category}
          className="h-11 min-w-44 rounded-md border border-input bg-background px-2.5 text-base sm:h-8 sm:text-sm"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="outline">
        Apply
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Tables: scroll sideways inside their card on phones, never the page.

export function ScrollTable({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div
      className="report-scroll relative -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="w-full min-w-max text-sm" data-testid="report-table">
        {children}
      </table>
    </div>
  );
}

export const th = "px-2 py-2 text-left text-xs font-medium whitespace-nowrap text-muted-foreground";
export const thNum = cn(th, "text-right");
export const td = "px-2 py-2 align-top";
export const tdNum = cn(td, "text-right whitespace-nowrap tabular-nums");

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p
      className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
      data-testid="report-empty"
    >
      {children}
    </p>
  );
}

/** "37.8%" or "—". */
export function percent(value: number | null | undefined): string {
  return value === null || value === undefined
    ? "—"
    : `${value.toLocaleString("en-GB", { maximumFractionDigits: 1 })}%`;
}
