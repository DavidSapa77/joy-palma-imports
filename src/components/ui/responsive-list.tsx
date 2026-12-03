import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * A list shown as a table from 640px up and as a card list on phones
 * (UI spec: mobile-first), plus a newer/older pager. Server-renderable.
 */

export type Column<Row> = {
  id: string;
  header: string;
  cell: (row: Row) => ReactNode;
  align?: "right";
  /** Shown in the phone card's top line instead of as a labelled line. */
  primary?: boolean;
  /** Extra classes for this column's table cells (desktop), e.g. "align-top". */
  cellClassName?: string;
};

/**
 * An optional totals row: `cells` by column id under the table (desktop), and
 * `card` as a last card on phones.
 */
export type ListFooter = { cells: Partial<Record<string, ReactNode>>; card: ReactNode };

export function ResponsiveList<Row extends { id: string }>({
  rows,
  columns,
  empty,
  emptyAction,
  testId,
  footer,
}: {
  rows: Row[];
  columns: Column<Row>[];
  empty: string;
  /** The primary action under the empty message (UI spec §5), e.g. "New sale" or "Clear filters". */
  emptyAction?: ReactNode;
  testId: string;
  footer?: ListFooter;
}) {
  if (rows.length === 0) {
    return (
      <div
        className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center"
        data-testid={`${testId}-empty`}
      >
        <p className="text-sm text-muted-foreground">{empty}</p>
        {emptyAction}
      </div>
    );
  }
  const primary = columns.filter((c) => c.primary);
  const rest = columns.filter((c) => !c.primary);
  return (
    <>
      <Card className="hidden py-0 sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead
                  key={c.id}
                  className={cn("first:pl-4 last:pr-4", c.align === "right" && "text-right")}
                >
                  {c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} data-testid={`${testId}-row`}>
                {columns.map((c) => (
                  <TableCell
                    key={c.id}
                    data-column={c.id}
                    className={cn(
                      "first:pl-4 last:pr-4",
                      c.align === "right" && "text-right tabular-nums",
                      c.cellClassName,
                    )}
                  >
                    {c.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          {footer && (
            <TableFooter>
              <TableRow data-testid={`${testId}-footer`}>
                {columns.map((c) => (
                  <TableCell
                    key={c.id}
                    data-column={c.id}
                    className={cn(
                      "font-semibold first:pl-4 last:pr-4",
                      c.align === "right" && "text-right tabular-nums",
                    )}
                  >
                    {footer.cells[c.id]}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </Card>
      <ul className="flex flex-col gap-2 sm:hidden">
        {rows.map((row) => (
          <li key={row.id} data-testid={`${testId}-card`}>
            <Card className="gap-1.5 px-4 py-3 text-sm">
              <div className="flex items-start justify-between gap-3 font-medium">
                {primary.map((c) => (
                  <span key={c.id} data-column={c.id} className="min-w-0 last:text-right">
                    {c.cell(row)}
                  </span>
                ))}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {rest.map((c) => (
                  <div key={c.id} className="contents">
                    <dt className="text-muted-foreground">{c.header}</dt>
                    <dd data-column={c.id} className="min-w-0 text-right break-words tabular-nums">
                      {c.cell(row)}
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          </li>
        ))}
        {footer && (
          <li data-testid={`${testId}-footer-card`}>
            <Card className="gap-1.5 bg-muted/50 px-4 py-3 text-sm">{footer.card}</Card>
          </li>
        )}
      </ul>
    </>
  );
}

/** A link button for an empty list: "Clear filters" (outline) or the page's main action. */
export function EmptyAction({
  href,
  children,
  variant = "default",
}: {
  href: string;
  children: ReactNode;
  variant?: "default" | "outline";
}) {
  return (
    <Button asChild variant={variant}>
      <Link href={href}>{children}</Link>
    </Button>
  );
}

export function Pager({
  page,
  pageCount,
  href,
  label = "Pages",
}: {
  page: number;
  pageCount: number;
  href: (p: number) => string;
  label?: string;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-3">
      {page > 1 ? (
        <Button asChild variant="outline">
          <Link href={href(page - 1)} scroll={false}>
            <ChevronLeft aria-hidden="true" />
            Newer
          </Link>
        </Button>
      ) : (
        <Button variant="outline" disabled>
          <ChevronLeft aria-hidden="true" />
          Newer
        </Button>
      )}
      <p className="text-sm text-muted-foreground tabular-nums">
        Page {page} of {pageCount}
      </p>
      {page < pageCount ? (
        <Button asChild variant="outline">
          <Link href={href(page + 1)} scroll={false}>
            Older
            <ChevronRight aria-hidden="true" />
          </Link>
        </Button>
      ) : (
        <Button variant="outline" disabled>
          Older
          <ChevronRight aria-hidden="true" />
        </Button>
      )}
    </nav>
  );
}
