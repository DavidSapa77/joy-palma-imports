import { type Access, can } from "@/lib/permissions";

/**
 * Who may set the selling price on the product form (PRD §4.1, UI spec §4.9).
 * Pure, so the form (to show the field as required / read-only / hidden) and
 * the server (to enforce it) use the very same rules.
 *
 * - Create: required for roles with product.price.setInitial (Owner, Manager).
 * - Edit: editable with product.price.change (Owner, Manager); read-only for
 *   everyone else.
 *
 * There is no cost price (client decision, Dec 2026: the business only records
 * the price it sells at). Price edits are recorded in PriceHistory and the
 * audit log.
 */

export type PriceFieldRule = "required" | "readOnly" | "hidden";
export type ProductFormMode = "create" | "edit";
export type ProductPriceRules = { sellingPrice: PriceFieldRule };

export function productPriceRules(
  access: Access | null | undefined,
  mode: ProductFormMode,
): ProductPriceRules {
  if (mode === "create") {
    return { sellingPrice: can(access, "product.price.setInitial") ? "required" : "hidden" };
  }
  return { sellingPrice: can(access, "product.price.change") ? "required" : "readOnly" };
}

/** Can this rule's field be written by the user? */
export function isEditable(rule: PriceFieldRule): boolean {
  return rule === "required";
}
