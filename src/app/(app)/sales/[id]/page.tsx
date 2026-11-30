import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PagePlaceholder } from "@/components/layout/page-placeholder";
import { Button } from "@/components/ui/button";
import { prisma } from "@/lib/db";
import { toBusinessDate } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Receipt · Joy Palma Imports" };

/**
 * Receipt page — placeholder until Task 6.3/6.5 (sale detail + printable
 * receipt). Sales Staff (sale.viewOwnToday) only see their own sales from today.
 */
export default async function SaleReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await guardRoute("/sales");
  const { id } = await params;
  const sale = await prisma.sale.findUnique({
    where: { id },
    select: { receiptNumber: true, total: true, soldAt: true, soldById: true },
  });
  if (!sale) notFound();

  if (!can(user.role, "sale.viewAll")) {
    const { timeZone } = await getSettings();
    const sameDay =
      JSON.stringify(toBusinessDate(sale.soldAt, timeZone)) ===
      JSON.stringify(toBusinessDate(new Date(), timeZone));
    if (sale.soldById !== user.id || !sameDay) notFound();
  }
  const format = await getFormatters();

  return (
    <PagePlaceholder
      heading={`Receipt ${sale.receiptNumber}`}
      description={`${format.money(sale.total)} · ${format.dateTime(sale.soldAt)}. The printable receipt is coming next.`}
      plannedFor="Phase 6"
    >
      <Button asChild>
        <Link href="/sales/new">New sale</Link>
      </Button>
    </PagePlaceholder>
  );
}
