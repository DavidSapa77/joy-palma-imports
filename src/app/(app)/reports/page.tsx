import {
  CalendarDays,
  Hourglass,
  MessageSquareText,
  PackageSearch,
  ReceiptText,
  Shapes,
  Sun,
  Trophy,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Card, CardContent } from "@/components/ui/card";
import { reportsFor, type ReportIcon } from "@/lib/reports";
import { guardRoute } from "@/lib/route-guard.server";

export const metadata: Metadata = { title: "Reports · Joy Palma Imports" };

const ICONS: Record<ReportIcon, LucideIcon> = {
  receipt: ReceiptText,
  trophy: Trophy,
  hourglass: Hourglass,
  calendar: CalendarDays,
  sun: Sun,
  shapes: Shapes,
  message: MessageSquareText,
  package: PackageSearch,
  users: Users,
};

/**
 * Reports hub (UI spec §4.13): a card per report this role may open (Staff
 * Activity needs report.staff, so the Viewer doesn't see it).
 */
export default async function ReportsPage() {
  const { user } = await guardRoute("/reports");
  const reports = reportsFor(user);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Reports</h2>
        <p className="text-sm text-muted-foreground">
          Short one-page reports for a day, week, month or year — a summary, a chart, the top 10 and
          suggestions. Print any of them, or export the full data as CSV.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Reports">
        {reports.map((r) => {
          const Icon = ICONS[r.icon];
          return (
            <li key={r.slug}>
              <Link
                href={`/reports/${r.slug}`}
                className="group block h-full rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                data-testid="report-card"
              >
                <Card className="h-full transition-colors group-hover:border-primary/50">
                  <CardContent className="flex items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">{r.title}</span>
                      <span className="text-sm text-muted-foreground">{r.description}</span>
                    </span>
                  </CardContent>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
