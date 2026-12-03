import type { PaymentMethod } from "@prisma/client";

import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { type Access, can } from "@/lib/permissions";

/**
 * New Sale rules (PRD F4, DATABASE_MODEL §6.1, UI spec §4.4). Pure, so the
 * screen (date limits, discount, payment buttons) and the server action use
 * the very same rules. Money is integer pesewas.
 */

/** Payment methods offered on the New Sale screen, in button order. */
export const SALE_PAYMENT_METHODS = ["CASH", "MOBILE_MONEY", "BANK_TRANSFER", "CARD"] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];

/** Short labels for the segmented buttons. */
export const PAYMENT_METHOD_SHORT_LABELS: Readonly<Record<SalePaymentMethod, string>> = {
  CASH: "Cash",
  MOBILE_MONEY: "MoMo",
  BANK_TRANSFER: "Bank",
  CARD: "Card",
};

/** Full names for receipts and the sales history (every stored method, incl. OTHER). */
export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  CASH: "Cash",
  MOBILE_MONEY: "Mobile Money",
  BANK_TRANSFER: "Bank Transfer",
  CARD: "Card",
  OTHER: "Other",
};

// ---------------------------------------------------------------------------
// Discount

export type DiscountMode = "amount" | "percent";

/**
 * Discount in pesewas from what was typed: an amount (already pesewas) or a
 * percentage in hundredths of a percent (12.5 % → 1250, as parseMoneyInput
 * reads "12.5"), rounded half up to whole pesewas with integer arithmetic.
 */
export function discountFromPercent(subtotal: number, hundredthsOfPercent: number): number {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    throw new RangeError(`Subtotal must be whole pesewas ≥ 0, got ${subtotal}`);
  }
  if (!Number.isSafeInteger(hundredthsOfPercent) || hundredthsOfPercent < 0) {
    throw new RangeError(`Percentage must be ≥ 0, got ${hundredthsOfPercent}`);
  }
  // subtotal ≤ 2^31 and hundredths ≤ 10 000, so the product stays a safe integer.
  return Math.floor((subtotal * hundredthsOfPercent + 5_000) / 10_000);
}

export type DiscountCheck =
  { ok: true } | { ok: false; code: "DISCOUNT_FORBIDDEN" | "DISCOUNT_TOO_LARGE"; message: string };

/** A discount above 0 needs sale.discount and can't be more than the subtotal. */
export function checkDiscount(
  role: Access | null | undefined,
  discount: number,
  subtotal: number,
): DiscountCheck {
  if (discount === 0) return { ok: true };
  if (!can(role, "sale.discount")) {
    return {
      ok: false,
      code: "DISCOUNT_FORBIDDEN",
      message: "Only an owner or manager can give a discount",
    };
  }
  if (discount > subtotal) {
    return {
      ok: false,
      code: "DISCOUNT_TOO_LARGE",
      message: "The discount can't be more than the subtotal",
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Date and time of a sale

/** "yyyy-MM-ddTHH:mm" in the business time zone (a datetime-local value). */
export function businessDateTimeLocal(instant: Date, timeZone = DEFAULT_TIME_ZONE): string {
  return formatInTimeZone(instant, timeZone, "yyyy-MM-dd'T'HH:mm");
}

/** Back-dating further than this is almost certainly a typo. */
export const EARLIEST_SALE_DATE = "2000-01-01T00:00";

export type SoldAtResult =
  | { ok: true; soldAt: Date; backdated: boolean }
  | {
      ok: false;
      code: "INVALID_DATE" | "FUTURE_DATE" | "BACKDATE_FORBIDDEN";
      message: string;
    };

/**
 * Turns the sale's date/time ("yyyy-MM-ddTHH:mm" in the business time zone,
 * or nothing) into the stored instant:
 * - nothing, or the current minute → now (anyone who can sell);
 * - an earlier minute → that minute (needs sale.backdate: Owner/Manager);
 * - a later minute → refused for everyone.
 */
export function resolveSoldAt(
  role: Access | null | undefined,
  local: string | null | undefined,
  { now = new Date(), timeZone = DEFAULT_TIME_ZONE }: { now?: Date; timeZone?: string } = {},
): SoldAtResult {
  if (!local) return { ok: true, soldAt: now, backdated: false };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) || local < EARLIEST_SALE_DATE) {
    return { ok: false, code: "INVALID_DATE", message: "Choose a valid date and time" };
  }
  const instant = fromZonedTime(`${local}:00`, timeZone);
  // Round-trip check catches impossible dates such as 2026-02-30.
  if (Number.isNaN(instant.getTime()) || businessDateTimeLocal(instant, timeZone) !== local) {
    return { ok: false, code: "INVALID_DATE", message: "Choose a valid date and time" };
  }
  const current = businessDateTimeLocal(now, timeZone);
  if (local === current) return { ok: true, soldAt: now, backdated: false };
  if (local > current) {
    return { ok: false, code: "FUTURE_DATE", message: "The sale date can't be in the future" };
  }
  if (!can(role, "sale.backdate")) {
    return {
      ok: false,
      code: "BACKDATE_FORBIDDEN",
      message: "Only an owner or manager can record a sale for an earlier date",
    };
  }
  return { ok: true, soldAt: instant, backdated: true };
}

// ---------------------------------------------------------------------------
// Cart quantities

/** "Only 5 available" — the most of a product one sale can take. */
export function capQuantity(quantity: number, available: number): number {
  return Math.max(0, Math.min(quantity, available));
}
