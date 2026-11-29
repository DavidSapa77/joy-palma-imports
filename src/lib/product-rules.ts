import type { Role } from "@prisma/client";

import { can } from "@/lib/permissions";

/**
 * Who may set which price on the product form (PRD §4.1, UI spec §4.9).
 * Pure, so the form (to show fields as required / read-only / hidden) and the
 * server (to enforce them) use the very same rules.
 *
 * Create:
 * - Selling price: required for roles with product.price.setInitial (Owner, Manager).
 * - Cost price: roles with product.cost.setInitial set it. It is required
 *   unless the role can also correct it later (product.cost.change, Owner
 *   only) — so it is required for the Manager and optional (default 0) for
 *   the Owner.
 *
 * Edit:
 * - Selling price: editable only with product.price.change (Owner); read-only
 *   for everyone else.
 * - Cost price: editable only with product.cost.change (Owner); read-only for
 *   roles that may see it, hidden for the rest.
 *
 * Price edits are recorded in PriceHistory and the audit log.
 */

export type PriceFieldRule = "required" | "optional" | "readOnly" | "hidden";
export type ProductFormMode = "create" | "edit";
export type ProductPriceRules = { sellingPrice: PriceFieldRule; costPrice: PriceFieldRule };

export function productPriceRules(
  role: Role | null | undefined,
  mode: ProductFormMode,
): ProductPriceRules {
  const costVisible = can(role, "product.cost.view");
  if (mode === "create") {
    return {
      sellingPrice: can(role, "product.price.setInitial") ? "required" : "hidden",
      costPrice: !can(role, "product.cost.setInitial")
        ? "hidden"
        : can(role, "product.cost.change")
          ? "optional"
          : "required",
    };
  }
  return {
    sellingPrice: can(role, "product.price.change") ? "required" : "readOnly",
    costPrice: can(role, "product.cost.change") ? "required" : costVisible ? "readOnly" : "hidden",
  };
}

/** Can this rule's field be written by the user? */
export function isEditable(rule: PriceFieldRule): boolean {
  return rule === "required" || rule === "optional";
}

/**
 * Gross margin as a percentage of the selling price, rounded to one decimal
 * place: price 45000, cost 30000 → 33.3. Null when the price is 0 (no margin
 * can be expressed). Integer maths on pesewas; only the final ratio is a float.
 */
export function marginPercent(sellingPrice: number, costPrice: number): number | null {
  if (!Number.isSafeInteger(sellingPrice) || !Number.isSafeInteger(costPrice)) {
    throw new RangeError("Prices must be whole pesewas");
  }
  if (sellingPrice <= 0) return null;
  return Math.round(((sellingPrice - costPrice) * 1000) / sellingPrice) / 10;
}

/** "33.3%", "-5.0%", or "—" when there is no margin to show. */
export function formatMarginPercent(margin: number | null): string {
  return margin === null ? "—" : `${margin.toFixed(1)}%`;
}
