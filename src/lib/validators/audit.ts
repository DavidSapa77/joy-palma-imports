import { z } from "zod";

import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, type AuditEntityType } from "@/lib/audit-log";
import { parseDateRange } from "@/lib/date-filter";
import {
  firstValue,
  idParam,
  pageParam,
  textParam,
  toQuery,
  type ParseOptions,
  type RawParams,
} from "@/lib/validators/list-params";

/**
 * Audit Log filters (UI spec §4.16), kept in the URL. Anything invalid falls
 * back to "no filter"; the date range uses the shared parser.
 */

/** `user` value for rows nobody signed in did (failed sign-ins with an unknown email, scripts). */
export const AUDIT_NO_USER = "none";

export type AuditListParams = {
  /** Inclusive "yyyy-MM-dd" in the business time zone, or "". */
  from: string;
  to: string;
  /** A user id, AUDIT_NO_USER, or "" for everyone. */
  user: string;
  action: (typeof AUDIT_ACTIONS)[number] | "";
  entity: AuditEntityType | "";
  /** Product, receipt, stock-in, user, category, request or email text. */
  q: string;
  page: number;
};

const schema = z.object({
  user: idParam,
  action: z.preprocess(firstValue, z.union([z.enum(AUDIT_ACTIONS), z.literal("")])).catch(""),
  entity: z.preprocess(firstValue, z.union([z.enum(AUDIT_ENTITY_TYPES), z.literal("")])).catch(""),
  q: textParam(100),
  page: pageParam,
});

export function parseAuditListParams(input: RawParams, options: ParseOptions): AuditListParams {
  const { from, to } = parseDateRange(input.from, input.to, options);
  return { from, to, ...schema.parse(input) };
}

export function auditListQuery(params: Partial<AuditListParams>): string {
  return toQuery({
    from: params.from ?? "",
    to: params.to ?? "",
    user: params.user ?? "",
    action: params.action ?? "",
    entity: params.entity ?? "",
    q: params.q ?? "",
    page: params.page ?? 1,
  });
}

export function isAuditFiltered(params: AuditListParams): boolean {
  return Boolean(
    params.from || params.to || params.user || params.action || params.entity || params.q,
  );
}
