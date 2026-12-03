import { describe, expect, it } from "vitest";

import { saleScope, scopeAllows } from "@/lib/sale-history";
import {
  hasSaleFilters,
  parseSaleListParams,
  saleListQuery,
  voidSaleSchema,
} from "@/lib/validators/sale-history";
import { roleAccess } from "@/lib/permissions";

/** Sales history visibility (PRD §4.1) and the list URL / void form (UI spec §4.5). */

const TZ = "Africa/Accra";
// 1 Dec 2026, 10:00 in Accra (UTC+0).
const NOW = new Date("2026-12-01T10:00:00Z");

describe("saleScope", () => {
  it("Owner, Manager and Viewer see every sale", () => {
    for (const role of ["OWNER", "MANAGER", "VIEWER"] as const) {
      expect(saleScope({ id: "u1", ...roleAccess(role) }, { now: NOW, timeZone: TZ })).toEqual({
        kind: "all",
      });
    }
  });

  it("Sales Staff see only their own sales from today (business time zone)", () => {
    const scope = saleScope({ id: "me", ...roleAccess("SALES") }, { now: NOW, timeZone: TZ });
    expect(scope).toEqual({
      kind: "ownToday",
      userId: "me",
      today: { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-02T00:00:00Z") },
    });
    const sale = (soldById: string, iso: string) => ({ soldById, soldAt: new Date(iso) });
    expect(scopeAllows(scope, sale("me", "2026-12-01T00:00:00Z"))).toBe(true);
    expect(scopeAllows(scope, sale("me", "2026-12-01T23:59:59Z"))).toBe(true);
    expect(scopeAllows(scope, sale("me", "2026-11-30T23:59:59Z"))).toBe(false); // yesterday
    expect(scopeAllows(scope, sale("me", "2026-12-02T00:00:00Z"))).toBe(false); // tomorrow
    expect(scopeAllows(scope, sale("someone-else", "2026-12-01T09:00:00Z"))).toBe(false);
  });

  it("'today' follows the business time zone, not UTC", () => {
    // 1 Dec 2026 01:30 in Tokyo = 30 Nov 16:30 UTC.
    const scope = saleScope(
      { id: "me", ...roleAccess("SALES") },
      { now: new Date("2026-11-30T16:30:00Z"), timeZone: "Asia/Tokyo" },
    );
    expect(scope.kind === "ownToday" && scope.today.start).toEqual(
      new Date("2026-11-30T15:00:00Z"),
    );
  });

  it("no role or an unknown role sees nothing", () => {
    expect(saleScope({ id: "x", role: "SALES", permissions: [] })).toEqual({ kind: "none" });
    expect(scopeAllows({ kind: "none" }, { soldById: "x", soldAt: NOW })).toBe(false);
  });
});

const TODAY = "2026-12-01";
const parse = (raw: Record<string, string | string[]>) =>
  parseSaleListParams(raw, { today: TODAY });

describe("parseSaleListParams", () => {
  it("reads valid filters", () => {
    expect(
      parse({
        from: "2026-11-01",
        to: "2026-11-30",
        staff: "user1",
        payment: "MOBILE_MONEY",
        status: "VOIDED",
        q: " R-2026 ",
        page: "3",
      }),
    ).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      staff: "user1",
      payment: "MOBILE_MONEY",
      status: "VOIDED",
      q: "R-2026",
      page: 3,
    });
  });

  it("drops bad values instead of failing", () => {
    expect(
      parse({
        from: "yesterday",
        to: "2026-02-30",
        payment: "BITCOIN",
        status: "DELETED",
        page: "-2",
      }),
    ).toEqual({ from: "", to: "", staff: "", payment: "", status: "", q: "", page: 1 });
  });

  it("resets a reversed date range and takes the first of repeated values", () => {
    const params = parse({ from: "2026-11-30", to: "2026-11-01", q: ["a", "b"] });
    expect(params).toMatchObject({ from: "", to: "", q: "a" });
  });
});

describe("saleListQuery / hasSaleFilters", () => {
  it("builds a query with only the set values", () => {
    expect(saleListQuery({ status: "COMPLETED", q: "Ama", page: 2 })).toBe(
      "?status=COMPLETED&q=Ama&page=2",
    );
    expect(saleListQuery({ page: 1 })).toBe("");
  });

  it("round-trips through the parser", () => {
    const params = parse({ from: "2026-11-01", payment: "CARD", page: "4" });
    const again = parse(Object.fromEntries(new URLSearchParams(saleListQuery(params).slice(1))));
    expect(again).toEqual(params);
  });

  it("knows when the list is filtered", () => {
    expect(hasSaleFilters(parse({}))).toBe(false);
    expect(hasSaleFilters(parse({ page: "2" }))).toBe(false);
    expect(hasSaleFilters(parse({ status: "VOIDED" }))).toBe(true);
  });
});

describe("voidSaleSchema", () => {
  it("requires a reason", () => {
    expect(voidSaleSchema.safeParse({ saleId: "s1", reason: "   " }).success).toBe(false);
    expect(voidSaleSchema.safeParse({ saleId: "s1" }).success).toBe(false);
    expect(voidSaleSchema.parse({ saleId: "s1", reason: " Returned " })).toEqual({
      saleId: "s1",
      reason: "Returned",
    });
  });

  it("limits the reason length", () => {
    expect(voidSaleSchema.safeParse({ saleId: "s1", reason: "x".repeat(501) }).success).toBe(false);
  });
});
