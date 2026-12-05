import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  periodBounds,
  REPORT_PERIOD_LABELS,
  REPORT_PERIODS,
  reportQuery,
  shiftPeriodDate,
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

/**
 * The period choice on every report (client decision, Dec 2026): Daily ·
 * Weekly · Monthly · Yearly · Custom, then the day / month / year to show
 * (default: the current one) with Previous / Next, or a From–To range.
 */
export function PeriodPicker({
  report,
  params,
  path,
  today,
}: {
  report: ReportDefinition;
  params: ReportParams;
  path: string;
  today: string;
}) {
  const href = (changes: Partial<ReportParams>) =>
    `${path}${reportQuery(report, params, { showAll: false, ...changes })}`;
  const options = REPORT_PERIODS.map((p) => ({
    key: p,
    label: REPORT_PERIOD_LABELS[p],
    href:
      p === "custom"
        ? href({ period: p, date: "", ...periodBounds("monthly", params.date || today) })
        : href({ period: p, from: "", to: "" }),
    current: params.period === p,
  }));
  const keep = (
    <KeepChoices
      query={reportQuery(report, params)}
      except={["period", "date", "month", "year", "from", "to", "show"]}
    />
  );
  const link =
    "inline-flex min-h-11 items-center rounded-md border bg-card px-3 text-sm font-medium hover:text-foreground sm:min-h-8";

  if (params.period === "custom") {
    return (
      <div className="flex flex-col gap-2 print:hidden" data-testid="period-picker">
        <OptionPills label="Period" options={options} />
        <form
          method="get"
          action={path}
          aria-label="Custom date range"
          className="flex flex-wrap items-end gap-2"
        >
          <input type="hidden" name="period" value="custom" />
          {keep}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-from">From</Label>
            <Input
              id="report-from"
              name="from"
              type="date"
              max={today}
              defaultValue={params.from}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-to">To</Label>
            <Input
              id="report-to"
              name="to"
              type="date"
              max={today}
              defaultValue={params.to}
              required
            />
          </div>
          <Button type="submit">Show</Button>
        </form>
      </div>
    );
  }

  const period = params.period;
  const date = params.date || today;
  const previous = shiftPeriodDate(period, date, -1);
  const next = shiftPeriodDate(period, date, 1);
  const hasNext = periodBounds(period, next).from <= today;
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[period];
  const thisYear = Number(today.slice(0, 4));
  return (
    <div className="flex flex-col gap-2 print:hidden" data-testid="period-picker">
      <OptionPills label="Period" options={options} />
      <div className="flex flex-wrap items-end gap-2">
        <a href={href({ date: previous })} className={link} aria-label={`Previous ${unit}`}>
          ← Previous
        </a>
        <form
          method="get"
          action={path}
          aria-label={`Choose the ${unit}`}
          className="flex flex-wrap items-end gap-2"
        >
          <input type="hidden" name="period" value={period} />
          {keep}
          <div className="flex flex-col gap-1.5">
            {period === "monthly" ? (
              <>
                <Label htmlFor="report-month">Month</Label>
                <Input
                  id="report-month"
                  name="month"
                  type="month"
                  max={today.slice(0, 7)}
                  defaultValue={date.slice(0, 7)}
                />
              </>
            ) : period === "yearly" ? (
              <>
                <Label htmlFor="report-year">Year</Label>
                <select
                  id="report-year"
                  name="year"
                  defaultValue={date.slice(0, 4)}
                  className="h-11 rounded-md border border-input bg-background px-2.5 text-base sm:h-8 sm:text-sm"
                >
                  {Array.from({ length: 6 }, (_, i) => thisYear - i).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <Label htmlFor="report-date">
                  {period === "daily" ? "Day" : "A day in the week"}
                </Label>
                <Input id="report-date" name="date" type="date" max={today} defaultValue={date} />
              </>
            )}
          </div>
          <Button type="submit" variant="outline">
            Show
          </Button>
        </form>
        {hasNext && (
          <a
            href={href({ date: next >= today ? "" : next })}
            className={link}
            aria-label={`Next ${unit}`}
          >
            Next →
          </a>
        )}
      </div>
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
