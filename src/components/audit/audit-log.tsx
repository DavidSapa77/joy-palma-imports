import { ChevronRight, Search, X } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyAction, Pager, ResponsiveList, type Column } from "@/components/ui/responsive-list";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  AUDIT_ENTITY_LABELS,
  AUDIT_ENTITY_TYPES,
  type AuditDiffRow,
} from "@/lib/audit-log";
import type { Formatters } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { AUDIT_NO_USER, auditListQuery, type AuditListParams } from "@/lib/validators/audit";
import type { AuditPage, AuditRow } from "@/server/queries/audit";

/**
 * Audit Log (UI spec §4.16): filters in a plain GET form (works before
 * JavaScript loads), then a read-only list — a table from 640px up, cards on
 * phones. Rows with changes expand (native <details>) to a before/after table.
 */

const PATH = "/admin/audit";

const selectClass =
  "h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-8 sm:text-sm";

const LINK =
  "inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-0";

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export function AuditFilters({
  params,
  users,
  filtered,
}: {
  params: AuditListParams;
  users: { id: string; name: string; isActive: boolean }[];
  filtered: boolean;
}) {
  return (
    <Card>
      <CardContent>
        <form
          method="get"
          action={PATH}
          aria-label="Filters"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[9.5rem_9.5rem_repeat(3,minmax(0,1fr))] lg:items-end"
        >
          <Field id="filter-from" label="From">
            <Input id="filter-from" name="from" type="date" defaultValue={params.from} />
          </Field>
          <Field id="filter-to" label="To">
            <Input id="filter-to" name="to" type="date" defaultValue={params.to} />
          </Field>
          <Field id="filter-user" label="User">
            <select id="filter-user" name="user" defaultValue={params.user} className={selectClass}>
              <option value="">Everyone</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.isActive ? u.name : `${u.name} (deactivated)`}
                </option>
              ))}
              <option value={AUDIT_NO_USER}>Nobody signed in</option>
            </select>
          </Field>
          <Field id="filter-action" label="Action">
            <select
              id="filter-action"
              name="action"
              defaultValue={params.action}
              className={selectClass}
            >
              <option value="">All actions</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {AUDIT_ACTION_LABELS[a]}
                </option>
              ))}
            </select>
          </Field>
          <Field id="filter-entity" label="Record">
            <select
              id="filter-entity"
              name="entity"
              defaultValue={params.entity}
              className={selectClass}
            >
              <option value="">All records</option>
              {AUDIT_ENTITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {AUDIT_ENTITY_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <div className="sm:col-span-2 lg:col-span-4">
            <Field id="filter-q" label="Search">
              <Input
                id="filter-q"
                name="q"
                type="search"
                placeholder="Product, receipt, stock-in, user or email"
                maxLength={100}
                defaultValue={params.q}
              />
            </Field>
          </div>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
            <Button type="submit" className="flex-1">
              <Search aria-hidden="true" />
              Filter
            </Button>
            {filtered && (
              <Button asChild variant="outline" className="flex-1">
                <Link href={PATH}>
                  <X aria-hidden="true" />
                  Clear
                </Link>
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function DiffTable({ rows }: { rows: AuditDiffRow[] }) {
  return (
    <table className="mt-2 w-full table-fixed border-collapse text-xs" data-testid="audit-diff">
      <thead>
        <tr className="border-b text-muted-foreground">
          <th scope="col" className="w-[30%] py-1 pr-2 text-left font-medium">
            Field
          </th>
          <th scope="col" className="py-1 pr-2 text-left font-medium">
            Before
          </th>
          <th scope="col" className="py-1 text-left font-medium">
            After
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b align-top last:border-0" data-field={r.key}>
            <th scope="row" className="py-1 pr-2 text-left font-medium break-words">
              {r.label}
            </th>
            <td className="py-1 pr-2 break-words text-muted-foreground" data-side="before">
              {r.before}
            </td>
            <td className="py-1 break-words" data-side="after">
              {r.after}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Summary({ row }: { row: AuditRow }) {
  if (row.diff.length === 0) {
    return (
      <p className="text-left whitespace-normal" data-testid="audit-summary">
        {row.summary}
      </p>
    );
  }
  const n = row.diff.length;
  return (
    <details className="group text-left whitespace-normal">
      <summary className="flex min-h-11 cursor-pointer list-none items-start gap-1.5 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-0 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="min-w-0">
          <span className="block" data-testid="audit-summary">
            {row.summary}
          </span>
          <span className="block text-xs font-normal text-muted-foreground">
            <span className="group-open:hidden">Show</span>
            <span className="hidden group-open:inline">Hide</span> {n} change{n === 1 ? "" : "s"}
          </span>
        </span>
      </summary>
      <DiffTable rows={row.diff} />
    </details>
  );
}

function Entity({ row }: { row: AuditRow }) {
  const text = row.entityName ? `${row.entityLabel} · ${row.entityName}` : row.entityLabel;
  if (!row.href) return <span className="break-words whitespace-normal">{text}</span>;
  return (
    <Link href={row.href} className={cn(LINK, "break-words whitespace-normal")}>
      {text}
    </Link>
  );
}

export function AuditLogList({
  params,
  result,
  format,
  filtered,
}: {
  params: AuditListParams;
  result: AuditPage;
  format: Formatters;
  filtered: boolean;
}) {
  const top = "align-top";
  const columns: Column<AuditRow>[] = [
    {
      id: "when",
      header: "When",
      cell: (r) => <span className="tabular-nums">{format.dateTime(r.createdAt)}</span>,
      cellClassName: top,
    },
    {
      id: "who",
      header: "Who",
      cell: (r) => r.userName ?? <span className="text-muted-foreground">Nobody signed in</span>,
      cellClassName: top,
    },
    {
      id: "action",
      header: "Action",
      cell: (r) => AUDIT_ACTION_LABELS[r.action],
      cellClassName: top,
    },
    {
      id: "entity",
      header: "Record",
      cell: (r) => <Entity row={r} />,
      cellClassName: cn(top, "max-w-64 min-w-44"),
    },
    {
      id: "summary",
      header: "Summary",
      primary: true,
      cell: (r) => <Summary row={r} />,
      cellClassName: cn(top, "min-w-72"),
    },
  ];
  const { total } = result;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="audit-count">
        {total === 0
          ? filtered
            ? "No audit entries match these filters."
            : "Nothing has been recorded yet."
          : `${total.toLocaleString("en-GB")} entr${total === 1 ? "y" : "ies"}, newest first`}
      </p>
      <ResponsiveList
        rows={result.rows}
        columns={columns}
        empty={
          filtered ? "No audit entries match these filters." : "Nothing has been recorded yet."
        }
        emptyAction={
          filtered && (
            <EmptyAction href={PATH} variant="outline">
              Clear filters
            </EmptyAction>
          )
        }
        testId="audit"
      />
      <Pager
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => `${PATH}${auditListQuery({ ...params, page })}`}
        label="Audit log pages"
      />
    </div>
  );
}
