import type { Metadata } from "next";
import Link from "next/link";

import { AutoRefresh } from "@/components/staff/auto-refresh";
import { Badge } from "@/components/ui/badge";
import { ResponsiveList, type Column } from "@/components/ui/responsive-list";
import { getPeriodRange } from "@/lib/dates";
import { accessOf, ROLE_LABELS } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { listStaffToday, type StaffTodayRow } from "@/server/queries/staff";

export const metadata: Metadata = { title: "Staff · Joy Palma Imports" };

/**
 * Staff (client decision, Dec 2026; Owner and Manager, report.staff): every
 * user with today's number of sales and sales total, refreshed every 30
 * seconds and on focus. A name opens that person's page.
 */
export default async function StaffPage() {
  const { user } = await guardRoute("/staff");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const now = new Date();
  const rows = await listStaffToday(getPeriodRange("today", settings.timeZone, { now }), {
    ...accessOf(user),
  });

  const columns: Column<StaffTodayRow>[] = [
    {
      id: "name",
      header: "Name",
      primary: true,
      cell: (r) => (
        <Link
          href={`/staff/${r.id}`}
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-0"
          data-testid="staff-name"
        >
          {r.name}
        </Link>
      ),
    },
    { id: "role", header: "Role", cell: (r) => ROLE_LABELS[r.role] },
    {
      id: "status",
      header: "Status",
      cell: (r) =>
        r.isActive ? (
          <Badge variant="success">Active</Badge>
        ) : (
          <Badge variant="secondary">Deactivated</Badge>
        ),
    },
    {
      id: "count",
      header: "Sales today",
      align: "right",
      cell: (r) => (
        <span className="tabular-nums" data-testid="staff-today-count">
          {r.salesCount.toLocaleString("en-GB")}
        </span>
      ),
    },
    {
      id: "total",
      header: "Total today",
      align: "right",
      cell: (r) => (
        <span className="font-medium tabular-nums" data-testid="staff-today-total">
          {format.money(r.salesTotal)}
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <AutoRefresh />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Today&apos;s sales by person</h2>
          <p className="text-sm text-muted-foreground">
            Completed sales only (voided sales don&apos;t count). Updates every 30 seconds · last{" "}
            <span data-testid="staff-updated">{format.time(now)}</span>.
          </p>
        </div>
        <Link
          href="/reports/staff-activity"
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline sm:min-h-0"
        >
          Compare periods (Staff Activity report) →
        </Link>
      </div>
      <ResponsiveList rows={rows} columns={columns} empty="No users yet." testId="staff" />
    </div>
  );
}
