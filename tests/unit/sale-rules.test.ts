import type { PaymentMethod, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  businessDateTimeLocal,
  capQuantity,
  checkDiscount,
  discountFromPercent,
  isSalePaymentMethod,
  PAYMENT_METHOD_LABELS,
  paymentMethodInSentence,
  resolveSoldAt,
  SALE_PAYMENT_METHODS,
  withCurrentPaymentMethods,
} from "@/lib/sale-rules";
import { createSaleSchema } from "@/lib/validators/sale";
import { roleAccess } from "@/lib/permissions";

/** Role defaults as access (no per-user overrides); null/undefined stay signed out. */
const acc = (role: Role | null | undefined) => (role ? roleAccess(role) : role);

/** New Sale rules (UI spec §4.4, PRD §4.1): discount, back-dating, quantities, input. */

const TZ = "Africa/Accra"; // UTC+0 all year
const NOW = new Date("2026-11-30T09:14:30Z");

describe("discountFromPercent", () => {
  it("works in integer pesewas, rounding half up", () => {
    expect(discountFromPercent(13_500, 1_000)).toBe(1_350); // 10 % of ₵135.00
    expect(discountFromPercent(999, 1_250)).toBe(125); // 12.5 % of ₵9.99 = 124.875
    expect(discountFromPercent(10_000, 10_000)).toBe(10_000); // 100 %
    expect(discountFromPercent(0, 5_000)).toBe(0);
  });

  it("refuses fractions and negatives", () => {
    expect(() => discountFromPercent(10.5, 100)).toThrow(RangeError);
    expect(() => discountFromPercent(100, -1)).toThrow(RangeError);
  });
});

describe("checkDiscount by role", () => {
  it("no discount is fine for everyone who sells", () => {
    for (const role of ["OWNER", "MANAGER", "SALES"] as const) {
      expect(checkDiscount(acc(role), 0, 5_000)).toEqual({ ok: true });
    }
  });

  it("Owner and Manager may discount up to the subtotal", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(checkDiscount(acc(role), 5_000, 5_000)).toEqual({ ok: true });
      expect(checkDiscount(acc(role), 5_001, 5_000)).toMatchObject({
        ok: false,
        code: "DISCOUNT_TOO_LARGE",
      });
    }
  });

  it("Sales Staff and Viewers may not discount", () => {
    for (const role of ["SALES", "VIEWER", null] as const) {
      expect(checkDiscount(acc(role), 100, 5_000)).toMatchObject({
        ok: false,
        code: "DISCOUNT_FORBIDDEN",
      });
    }
  });
});

describe("resolveSoldAt", () => {
  const opts = { now: NOW, timeZone: TZ };

  it("nothing or the current minute means now, for everyone", () => {
    for (const role of ["OWNER", "MANAGER", "SALES"] as const) {
      expect(resolveSoldAt(acc(role), null, opts)).toEqual({
        ok: true,
        soldAt: NOW,
        backdated: false,
      });
      expect(resolveSoldAt(acc(role), "2026-11-30T09:14", opts)).toEqual({
        ok: true,
        soldAt: NOW,
        backdated: false,
      });
    }
  });

  it("Owner and Manager may back-date to an earlier minute", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(resolveSoldAt(acc(role), "2026-03-02T16:05", opts)).toEqual({
        ok: true,
        soldAt: new Date("2026-03-02T16:05:00Z"),
        backdated: true,
      });
      expect(resolveSoldAt(acc(role), "2026-11-30T09:13", opts)).toMatchObject({ backdated: true });
    }
  });

  it("Sales Staff may not back-date, even by a minute", () => {
    expect(resolveSoldAt(acc("SALES"), "2026-11-30T09:13", opts)).toMatchObject({
      ok: false,
      code: "BACKDATE_FORBIDDEN",
    });
  });

  it("nobody may use a future time", () => {
    for (const role of ["OWNER", "MANAGER", "SALES"] as const) {
      expect(resolveSoldAt(acc(role), "2026-11-30T09:15", opts)).toMatchObject({
        ok: false,
        code: "FUTURE_DATE",
      });
      expect(resolveSoldAt(acc(role), "2027-01-01T00:00", opts)).toMatchObject({
        code: "FUTURE_DATE",
      });
    }
  });

  it("refuses malformed, impossible and absurdly old dates", () => {
    for (const text of ["2026-11-30", "30/11/2026 09:00", "2026-02-30T10:00", "1999-12-31T23:59"]) {
      expect(resolveSoldAt(acc("OWNER"), text, opts)).toMatchObject({
        ok: false,
        code: "INVALID_DATE",
      });
    }
  });

  it("reads the time in the business time zone", () => {
    const lagos = resolveSoldAt(acc("OWNER"), "2026-11-30T08:00", {
      now: NOW,
      timeZone: "Africa/Lagos",
    });
    expect(lagos).toEqual({ ok: true, soldAt: new Date("2026-11-30T07:00:00Z"), backdated: true });
    expect(businessDateTimeLocal(NOW, "Africa/Lagos")).toBe("2026-11-30T10:14");
  });
});

describe("capQuantity", () => {
  it("never goes above what is available or below zero", () => {
    expect(capQuantity(3, 5)).toBe(3);
    expect(capQuantity(9, 5)).toBe(5);
    expect(capQuantity(1, 0)).toBe(0);
  });
});

describe("createSaleSchema", () => {
  const base = { lines: [{ productId: "p1", quantity: 2 }], paymentMethod: "CASH" };

  it("keeps only products and quantities — prices sent by the browser are dropped", () => {
    const parsed = createSaleSchema.parse({
      ...base,
      lines: [{ productId: "p1", quantity: 2, unitPrice: 1, lineTotal: 2 }],
      total: 2,
      subtotal: 2,
    });
    expect(parsed.lines).toEqual([{ productId: "p1", quantity: 2 }]);
    expect(parsed).not.toHaveProperty("total");
    expect(parsed).toMatchObject({ discount: 0, soldAt: null, customerName: null });
  });

  it("needs at least one line with a whole quantity above 0", () => {
    expect(createSaleSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
    for (const quantity of [0, -1, 1.5, "2"]) {
      expect(
        createSaleSchema.safeParse({ ...base, lines: [{ productId: "p1", quantity }] }).success,
      ).toBe(false);
    }
  });

  it("discount must be whole, non-negative pesewas", () => {
    expect(createSaleSchema.safeParse({ ...base, discount: 12.5 }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...base, discount: -1 }).success).toBe(false);
    expect(createSaleSchema.parse({ ...base, discount: 500 }).discount).toBe(500);
  });

  it("accepts Cash and MoMo only", () => {
    for (const paymentMethod of ["CASH", "MOBILE_MONEY"]) {
      expect(createSaleSchema.safeParse({ ...base, paymentMethod }).success).toBe(true);
    }
    for (const paymentMethod of ["BANK_TRANSFER", "CARD", "OTHER", "CREDIT", "", undefined]) {
      const parsed = createSaleSchema.safeParse({ ...base, paymentMethod });
      expect(parsed.success, String(paymentMethod)).toBe(false);
      expect(parsed.error?.issues[0]?.message).toBe("Choose Cash or MoMo");
    }
  });

  it("trims customer details and checks the phone", () => {
    const parsed = createSaleSchema.parse({
      ...base,
      customerName: "  Ama  ",
      customerPhone: " +233 24 123 4567 ",
    });
    expect(parsed).toMatchObject({ customerName: "Ama", customerPhone: "+233 24 123 4567" });
    expect(createSaleSchema.safeParse({ ...base, customerPhone: "call me" }).success).toBe(false);
  });
});

describe("payment methods: Cash and MoMo only (client decision)", () => {
  it("offers exactly Cash and MoMo, in that order", () => {
    expect(SALE_PAYMENT_METHODS).toEqual(["CASH", "MOBILE_MONEY"]);
    expect(SALE_PAYMENT_METHODS.map((m) => PAYMENT_METHOD_LABELS[m])).toEqual(["Cash", "MoMo"]);
    expect(isSalePaymentMethod("CASH")).toBe(true);
    for (const m of ["BANK_TRANSFER", "CARD", "OTHER", "cash", undefined]) {
      expect(isSalePaymentMethod(m)).toBe(false);
    }
  });

  it("old methods keep a readable label marked (old)", () => {
    expect(PAYMENT_METHOD_LABELS.BANK_TRANSFER).toBe("Bank transfer (old)");
    expect(PAYMENT_METHOD_LABELS.CARD).toBe("Card (old)");
    expect(PAYMENT_METHOD_LABELS.OTHER).toBe("Other (old)");
    expect(paymentMethodInSentence("CASH")).toBe("cash");
    expect(paymentMethodInSentence("MOBILE_MONEY")).toBe("MoMo");
    expect(paymentMethodInSentence("CARD")).toBe("card (old)");
  });

  it("report rows: Cash and MoMo always, old ones only when present", () => {
    type Row = { method: PaymentMethod; money: number };
    const empty = (method: PaymentMethod): Row => ({ method, money: 0 });
    expect(withCurrentPaymentMethods([], empty)).toEqual([
      { method: "CASH", money: 0 },
      { method: "MOBILE_MONEY", money: 0 },
    ]);
    expect(
      withCurrentPaymentMethods(
        [
          { method: "CARD", money: 9 },
          { method: "MOBILE_MONEY", money: 5 },
        ] satisfies Row[],
        empty,
      ),
    ).toEqual([
      { method: "CASH", money: 0 },
      { method: "MOBILE_MONEY", money: 5 },
      { method: "CARD", money: 9 },
    ]);
  });
});
