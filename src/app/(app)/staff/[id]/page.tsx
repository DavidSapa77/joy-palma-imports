import { ArrowLeft, MessageSquareText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AutoRefresh } from "@/components/staff/auto-refresh";
import { PrintReportButton } from "@/components/staff/print-report-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResponsiveList, type Column } from "@/components/ui/responsive-list";
import { businessToday } from "@/lib/dates";
import { accessOf, ROLE_LABELS } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { PAYMENT_METHOD_LABELS } from "@/lib/sale-rules";
import {
  parseStaffPeriod,
  STAFF_PERIOD_LABELS,
  staffPeriodLabel,
  staffPeriodQuery,
  staffPeriodRange,
  type StaffPeriodKey,
} from "@/lib/staff-period";
import { cn } from "@/lib/utils";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { getStaffMemberReport, type StaffSaleRow } from "@/server/queries/staff";

export const metadata: Metadata = { title: "Staff · Joy Palma Imports" };

const PRESETS: StaffPeriodKey[] = ["today", "thisWeek", "thisMonth", "monthToDate"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-05" → "5 Dec 2026" (a calendar day, no time zone involved). */
const formatDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
};

/**
 * One person's sales for a period (Today by default): totals of completed
 * sales, each sale, voided sales separately (not in the totals), a printable
 * report and a link to the requests they logged. Owner and Manager (report.staff).
 */
export default async function StaffMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { user } = await guardRoute(`/staff/${id}`);
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const now = new Date();
  const today = businessToday(now, settings.timeZone);
  const period = parseStaffPeriod(await searchParams, { today });
  const range = staffPeriodRange(period, settings.timeZone, now);
  const data = await getStaffMemberReport(id, range, accessOf(user));
  if (!data) notFound();
  const { user: person, totals } = data;
  const periodLabel = staffPeriodLabel(period, formatDay);
  const title = `Sales report — ${person.name} — ${periodLabel}`;

  const columns: Column<StaffSaleRow>[] = [
    {
      id: "time",
      header: "Time",
      cell: (r) => (
        <span className="tabular-nums">
          {period.key === "today" ? format.time(r.soldAt) : format.dateTime(r.soldAt)}
        </span>
      ),
    },
    {
      id: "receipt",
      header: "Receipt no.",
      primary: true,
      cell: (r) => (
        <Link
          href={`/sales/${r.id}`}
          className="inline-flex min-h-11 items-center font-medium text-primary tabular-nums hover:underline sm:min-h-0 print:min-h-0 print:text-foreground"
        >
          {r.receiptNumber}
        </Link>
      ),
    },
    {
      id: "items",
      header: "Items",
      align: "right",
      cell: (r) => <span className="tabular-nums">{r.items.toLocaleString("en-GB")}</span>,
    },
    {
      id: "total",
      header: "Total",
      align: "right",
      cell: (r) => <span className="font-medium tabular-nums">{format.money(r.total)}</span>,
    },
    { id: "payment", header: "Payment", cell: (r) => PAYMENT_METHOD_LABELS[r.paymentMethod] },
  ];

  const periodHref = (key: StaffPeriodKey) =>
    `/staff/${person.id}${staffPeriodQuery({ key, from: "", to: "" })}`;

  return (
    <div className="flex flex-col gap-4 print:gap-3" data-testid="staff-report">
      {period.key === "today" && <AutoRefresh />}
      <Link
        href="/staff"
        className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-primary hover:underline sm:min-h-0 print:hidden"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All staff
      </Link>

      {/* Print header */}
      <p className="hidden text-sm font-semibold print:block" data-testid="print-business">
        {settings.businessName}
      </p>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words" data-testid="staff-report-title">
            {title}
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {ROLE_LABELS[person.role]}
            {!person.isActive && <Badge variant="secondary">Deactivated</Badge>}
            <span className="hidden print:inline">· Printed {format.dateTime(now)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintReportButton />
          {data.requestCount > 0 ? (
            <Button asChild variant="outline" className="min-h-11 sm:min-h-0">
              <Link href={`/requests?by=${encodeURIComponent(person.id)}`}>
                <MessageSquareText aria-hidden="true" />
                Requests from {person.name} ({data.requestCount.toLocaleString("en-GB")})
              </Link>
            </Button>
          ) : (
            <Button variant="outline" disabled className="min-h-11 sm:min-h-0">
              <MessageSquareText aria-hidden="true" />
              No requests
            </Button>
          )}
        </div>
      </div>

      {/* Period */}
      <Card className="print:hidden">
        <CardContent className="flex flex-col gap-3">
          <nav aria-label="Period" className="flex flex-wrap gap-1">
            {PRESETS.map((key) => (
              // Plain <a>: same-page soft navigations with new search params can be dropped.
              <a
                key={key}
                href={periodHref(key)}
                aria-current={period.key === key ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium sm:min-h-8",
                  period.key === key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "hover:bg-muted",
                )}
              >
                {STAFF_PERIOD_LABELS[key]}
              </a>
            ))}
          </nav>
          <form
            method="get"
            action={`/staff/${person.id}`}
            aria-label="Custom range"
            className="flex flex-wrap items-end gap-3"
          >
            <input type="hidden" name="period" value="custom" />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="staff-from">From</Label>
              <Input
                id="staff-from"
                name="from"
                type="date"
                max={today}
                defaultValue={period.key === "custom" ? period.from : ""}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="staff-to">To</Label>
              <Input
                id="staff-to"
                name="to"
                type="date"
                max={today}
                defaultValue={period.key === "custom" ? period.to : ""}
              />
            </div>
            <Button
              type="submit"
              variant={period.key === "custom" ? "default" : "outline"}
              className="min-h-11 sm:min-h-0"
            >
              Show custom range
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Totals */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="staff-totals">
        <Total label="Number of sales" testId="total-sales">
          {totals.salesCount.toLocaleString("en-GB")}
        </Total>
        <Total label="Items sold" testId="total-items">
          {totals.itemsSold.toLocaleString("en-GB")}
        </Total>
        <Total label="Money from sales" testId="total-money">
          {format.money(totals.salesTotal)}
        </Total>
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="text-base font-semibold">Sales</h3>
        <ResponsiveList
          rows={data.sales}
          columns={columns}
          empty={`No sales by ${person.name} in this period.`}
          testId="staff-sale"
        />
      </section>

      {data.voided.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="staff-voided">
          <h3 className="text-base font-semibold">Voided sales (not in the totals)</h3>
          <ResponsiveList
            rows={data.voided}
            columns={[
              ...columns,
              {
                id: "reason",
                header: "Void reason",
                cell: (r) => (r as (typeof data.voided)[number]).voidReason ?? "—",
              },
            ]}
            empty=""
            testId="staff-voided-sale"
          />
        </section>
      )}
    </div>
  );
}

function Total({
  label,
  testId,
  children,
}: {
  label: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="gap-1 py-4 print:border print:py-2 print:shadow-none">
      <CardContent className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tabular-nums print:text-lg" data-testid={testId}>
          {children}
        </p>
      </CardContent>
    </Card>
  );
}
