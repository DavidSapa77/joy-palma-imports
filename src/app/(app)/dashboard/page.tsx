import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import {
  CardSkeleton,
  KpiCards,
  KpiSkeletons,
  LowStockCard,
  MySalesTodayCard,
  NotSellingCard,
  RecentSalesCard,
  RequestedCard,
  RestockCard,
  TopSellersCard,
  TrendCard,
} from "@/components/dashboard/dashboard-cards";
import { LogRequestButton } from "@/components/requests/log-request-dialog";
import { MyReplies } from "@/components/requests/my-replies";
import { NewRequestsAlert } from "@/components/requests/new-requests-alert";
import { Button } from "@/components/ui/button";
import {
  DASHBOARD_PERIOD_LABELS,
  DASHBOARD_PERIODS,
  dashboardHref,
  firstName,
  greeting,
  parseDashboardParams,
} from "@/lib/dashboard";
import { guardRoute } from "@/lib/route-guard.server";
import { cn } from "@/lib/utils";
import { dashboardAccess, type DashboardContext } from "@/server/queries/dashboard";
import {
  listMyReplies,
  listRequestProductOptions,
  listUnseenRequests,
} from "@/server/queries/requests";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { accessOf, can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Dashboard · Joy Palma Imports" };

/**
 * Dashboard (UI spec §4.3). Owner, Manager and Viewer (report.revenue) get
 * the business dashboard — the Viewer read-only, without action buttons.
 * Sales Staff get the simplified one: New Sale, their own sales today, low
 * stock and Log request; no business figures are ever loaded for them. Nobody
 * sees cost, profit or margin (client decision, Dec 2026).
 *
 * The period (?period=) and the trend range (?trend=) live in the URL. Each
 * card streams in its own <Suspense>, so a slow card never blocks the page.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await guardRoute("/dashboard");
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const params = parseDashboardParams(await searchParams);
  const access = dashboardAccess(user);
  const now = new Date();
  const ctx: DashboardContext = {
    ...accessOf(user),
    timeZone: settings.timeZone,
    now,
    defaultLowStockThreshold: settings.defaultLowStockThreshold,
  };
  const hello = `${greeting(now, settings.timeZone)}, ${firstName(user.name)}`;
  // Requests: new ones for Owner/Manager (alert), replies for whoever logged them.
  const [unseen, replies] = await Promise.all([
    can(user, "request.manage") ? listUnseenRequests(accessOf(user)) : null,
    can(user, "request.create") ? listMyReplies(user.id) : [],
  ]);

  if (!access.business) {
    const products = access.logRequest ? await listRequestProductOptions() : [];
    return (
      <div className="flex flex-col gap-4" data-testid="sales-dashboard">
        <h2 className="text-lg font-semibold">{hello}</h2>
        <MyReplies rows={replies} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {access.newSale && (
            <Button asChild className="h-14 text-base sm:h-12 sm:px-6">
              <Link href="/sales/new">
                <Plus aria-hidden="true" className="size-5" />
                New Sale
              </Link>
            </Button>
          )}
          {access.logRequest && <LogRequestButton products={products} variant="outline" />}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {access.newSale && (
            <Suspense fallback={<CardSkeleton title="My sales today" rows={2} />}>
              <MySalesTodayCard user={user} ctx={ctx} format={format} />
            </Suspense>
          )}
          <Suspense fallback={<CardSkeleton title="Low stock" />}>
            <LowStockCard ctx={ctx} canRestock={access.restock} />
          </Suspense>
        </div>
      </div>
    );
  }

  const { period } = params;
  return (
    <div className="flex flex-col gap-4" data-testid="business-dashboard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{hello}</h2>
        <nav aria-label="Period" className="flex flex-wrap gap-1">
          {/* Plain links (full page load), not next/link: a soft navigation to the same page
              with new search params, clicked while the streamed cards were still loading, was
              sometimes never committed (Next 15.5) — the click did nothing. The page is rendered
              on the server either way. */}
          {DASHBOARD_PERIODS.map((p) => (
            <a
              key={p}
              href={dashboardHref({ ...params, period: p })}
              aria-current={p === period ? "true" : undefined}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center rounded-md border px-3 text-sm font-medium whitespace-nowrap sm:min-h-8",
                p === period
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {DASHBOARD_PERIOD_LABELS[p]}
            </a>
          ))}
        </nav>
      </div>

      {unseen && <NewRequestsAlert rows={unseen.rows} total={unseen.total} />}
      <MyReplies rows={replies} />

      <section
        aria-label="Key figures"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        data-testid="kpi-grid"
      >
        <Suspense key={period} fallback={<KpiSkeletons count={4} />}>
          <KpiCards ctx={ctx} format={format} period={period} />
        </Suspense>
      </section>

      <Suspense
        key={`${period}-${params.trend}`}
        fallback={<CardSkeleton title="Sales over time" rows={6} />}
      >
        <TrendCard ctx={ctx} params={params} />
      </Suspense>

      <div className="grid gap-4 lg:grid-cols-2">
        <Suspense key={period} fallback={<CardSkeleton title="Top sellers" />}>
          <TopSellersCard ctx={ctx} format={format} period={period} />
        </Suspense>
        <Suspense fallback={<CardSkeleton title="Low stock" />}>
          <LowStockCard ctx={ctx} canRestock={access.restock} />
        </Suspense>
        {access.requests && (
          <Suspense fallback={<CardSkeleton title="Most requested · not in stock" />}>
            <RequestedCard ctx={ctx} canLog={access.logRequest} />
          </Suspense>
        )}
        <Suspense fallback={<CardSkeleton title="Not selling" />}>
          <NotSellingCard ctx={ctx} />
        </Suspense>
        <Suspense fallback={<CardSkeleton title="Restock suggestions" />}>
          <RestockCard ctx={ctx} leadTimeDays={settings.importLeadTimeDays} />
        </Suspense>
        {access.recentSales && (
          <Suspense fallback={<CardSkeleton title="Recent sales" />}>
            <RecentSalesCard ctx={ctx} format={format} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
