import "server-only";

import type { AuditAction, Prisma } from "@prisma/client";

import {
  auditDiff,
  auditEntityHref,
  auditEntityName,
  entityTypeLabel,
  summarizeAudit,
  type AuditDiffRow,
  type AuditEntry,
  type AuditFormat,
} from "@/lib/audit-log";
import { prisma } from "@/lib/db";
import { dateRangeWhere } from "@/lib/date-filter";
import type { Formatters } from "@/lib/formatters";
import { type Access, assertCan } from "@/lib/permissions";
import { itemKey } from "@/lib/request-rules";
import { AUDIT_NO_USER, type AuditListParams } from "@/lib/validators/audit";
import { pageWindow } from "@/lib/validators/list-params";

/**
 * Audit Log page (UI spec §4.16, PRD F9): read-only, newest first, filtered
 * and paged in the database. Needs audit.view (Owner, Manager) — checked here
 * as well as by the page guard, so no other caller can read it by accident.
 */

export const AUDIT_PAGE_SIZE = 25;
/** Records per entity type that a search may match (keeps the query bounded). */
const SEARCH_MATCH_LIMIT = 200;

export type AuditRow = {
  id: string;
  createdAt: Date;
  /** Who did it; null for a failed sign-in with an unknown email or a script. */
  userName: string | null;
  action: AuditAction;
  entityType: string;
  entityLabel: string;
  /** Product / user / category name, receipt or reference; null for settings. */
  entityName: string | null;
  /** The record's page, when this role may open it. */
  href: string | null;
  summary: string;
  /** Changed fields only; never passwords or hashes. */
  diff: AuditDiffRow[];
  ipAddress: string | null;
};

export type AuditPage = { rows: AuditRow[]; total: number; page: number; pageCount: number };

type Context = Access & { timeZone: string; today: string; format: Formatters };

const contains = (q: string) => ({ contains: q, mode: "insensitive" as const });

/** Ids of the records whose name / number matches the search text. */
async function matchingEntityIds(q: string): Promise<string[]> {
  const take = SEARCH_MATCH_LIMIT;
  const select = { id: true } as const;
  const groups = await Promise.all([
    prisma.product.findMany({
      where: { OR: [{ name: contains(q) }, { sku: contains(q) }] },
      select,
      take,
    }),
    prisma.sale.findMany({ where: { receiptNumber: contains(q) }, select, take }),
    prisma.stockIn.findMany({ where: { reference: contains(q) }, select, take }),
    prisma.user.findMany({
      where: { OR: [{ name: contains(q) }, { email: contains(q) }] },
      select,
      take,
    }),
    prisma.category.findMany({ where: { name: contains(q) }, select, take }),
    prisma.customerRequest.findMany({ where: { itemName: contains(q) }, select, take }),
    prisma.stockAdjustment.findMany({ where: { product: { name: contains(q) } }, select, take }),
  ]);
  return groups.flat().map((r) => r.id);
}

export async function auditWhere(
  params: AuditListParams,
  context: Pick<Context, "timeZone" | "today">,
): Promise<Prisma.AuditLogWhereInput> {
  const and: Prisma.AuditLogWhereInput[] = [];
  const range = dateRangeWhere(params, context);
  if (range) and.push({ createdAt: range });
  if (params.user === AUDIT_NO_USER) and.push({ userId: null });
  else if (params.user) and.push({ userId: params.user });
  if (params.action) and.push({ action: params.action });
  if (params.entity) and.push({ entityType: params.entity });
  if (params.q) {
    const ids = await matchingEntityIds(params.q);
    and.push({
      OR: [
        { entityId: params.q },
        ...(ids.length > 0 ? [{ entityId: { in: ids } }] : []),
        { user: { OR: [{ name: contains(params.q) }, { email: contains(params.q) }] } },
        // Failed sign-ins keep the typed email (lower-cased) in `after`.
        { after: { path: ["email"], string_contains: params.q.toLowerCase() } },
        { ipAddress: { contains: params.q } },
      ],
    });
  }
  return { AND: and };
}

/** Product, user and category names, and request groups, for the rows on this page. */
async function lookups(entries: (AuditEntry & { id: string })[]) {
  const ids = { product: new Set<string>(), user: new Set<string>(), category: new Set<string>() };
  const requestIds: string[] = [];
  const addLines = (json: unknown) => {
    if (json === null || typeof json !== "object" || Array.isArray(json)) return;
    const o = json as Record<string, unknown>;
    for (const key of ["lines", "stockReturned"]) {
      const lines = o[key];
      if (!Array.isArray(lines)) continue;
      for (const l of lines) {
        const pid = (l as Record<string, unknown> | null)?.productId;
        if (typeof pid === "string") ids.product.add(pid);
      }
    }
    if (typeof o.categoryId === "string") ids.category.add(o.categoryId);
  };
  for (const e of entries) {
    if (e.entityId) {
      if (e.entityType === "Product") ids.product.add(e.entityId);
      if (e.entityType === "User") ids.user.add(e.entityId);
      if (e.entityType === "Category") ids.category.add(e.entityId);
      if (e.entityType === "CustomerRequest") requestIds.push(e.entityId);
    }
    addLines(e.before);
    addLines(e.after);
  }
  const [products, users, categories, requests] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: [...ids.product] } },
      select: { id: true, name: true },
    }),
    prisma.user.findMany({
      where: { id: { in: [...ids.user] } },
      select: { id: true, name: true },
    }),
    prisma.category.findMany({
      where: { id: { in: [...ids.category] } },
      select: { id: true, name: true },
    }),
    prisma.customerRequest.findMany({
      where: { id: { in: requestIds } },
      select: { id: true, productId: true, itemName: true },
    }),
  ]);
  const names = new Map<string, string>();
  for (const r of [...products, ...users, ...categories]) names.set(r.id, r.name);
  const requestGroups = new Map(
    requests.map((r) => [
      r.id,
      r.productId ? `product:${r.productId}` : `text:${itemKey(r.itemName)}`,
    ]),
  );
  return { names, requestGroups };
}

export async function listAuditLog(params: AuditListParams, context: Context): Promise<AuditPage> {
  assertCan(context, "audit.view");
  const where = await auditWhere(params, context);
  const total = await prisma.auditLog.count({ where });
  const { page, pageCount, skip, take } = pageWindow(total, params.page, AUDIT_PAGE_SIZE);
  const entries = await prisma.auditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
    select: {
      id: true,
      createdAt: true,
      action: true,
      entityType: true,
      entityId: true,
      before: true,
      after: true,
      ipAddress: true,
      user: { select: { name: true } },
    },
  });

  const { names, requestGroups } = await lookups(entries);
  const fmt: AuditFormat = {
    money: context.format.money,
    dateTime: context.format.dateTime,
    name: (id) => names.get(id),
  };

  return {
    rows: entries.map((e) => ({
      id: e.id,
      createdAt: e.createdAt,
      userName: e.user?.name ?? null,
      action: e.action,
      entityType: e.entityType,
      entityLabel: entityTypeLabel(e.entityType),
      entityName: auditEntityName(e, fmt),
      href: auditEntityHref(e, context, {
        requestGroup: e.entityId ? requestGroups.get(e.entityId) : undefined,
      }),
      summary: summarizeAudit(e, fmt),
      diff: auditDiff(e, fmt),
      ipAddress: e.ipAddress,
    })),
    total,
    page,
    pageCount,
  };
}

/** Everyone who could appear in the log, for the "User" filter (deactivated users included). */
export async function listAuditUsers(access: Access) {
  assertCan(access, "audit.view");
  return prisma.user.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, isActive: true },
  });
}
