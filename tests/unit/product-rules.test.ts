import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { isEditable, productPriceRules, type ProductPriceRules } from "@/lib/product-rules";
import {
  changePriceSchema,
  productFormSchema,
  withPriceRules,
} from "@/lib/validators/product-form";
import { roleAccess } from "@/lib/permissions";

/** Role defaults as access (no per-user overrides); null/undefined stay signed out. */
const acc = (role: Role | null | undefined) => (role ? roleAccess(role) : role);

/** PRD §4.1 price rows, field by field (the server applies the same rules). */
// prettier-ignore
const RULES: Record<Role, { create: ProductPriceRules; edit: ProductPriceRules }> = {
  OWNER:   { create: { sellingPrice: "required"},
             edit:   { sellingPrice: "required"} },
  MANAGER: { create: { sellingPrice: "required"},
             edit:   { sellingPrice: "required"} },
  SALES:   { create: { sellingPrice: "hidden"},
             edit:   { sellingPrice: "readOnly"} },
  VIEWER:  { create: { sellingPrice: "hidden"},
             edit:   { sellingPrice: "readOnly"} },
};

describe("productPriceRules", () => {
  const cells = (Object.keys(RULES) as Role[]).flatMap((role) =>
    (["create", "edit"] as const).map((mode) => ({ role, mode, expected: RULES[role][mode] })),
  );
  it.each(cells)("$role · $mode", ({ role, mode, expected }) => {
    expect(productPriceRules(acc(role), mode)).toEqual(expected);
  });

  it("gives signed-out users nothing to edit", () => {
    expect(productPriceRules(acc(null), "create")).toEqual({
      sellingPrice: "hidden",
    });
  });

  it("only required fields are editable", () => {
    expect(isEditable("required")).toBe(true);
    expect(isEditable("readOnly")).toBe(false);
    expect(isEditable("hidden")).toBe(false);
  });
});

const blank = {
  name: "Rice cooker",
  sku: "",
  suggestedSku: "",
  categoryId: "",
  unit: "PIECE",
  sellingPrice: "",
  lowStockThreshold: "",
  description: "",
};

describe("productFormSchema", () => {
  it("turns typed text into pesewas and nulls", () => {
    expect(
      productFormSchema.parse({
        ...blank,
        name: "  Rice   cooker ",
        sku: " JPI-00042 ",
        sellingPrice: "₵1,250.50",
        lowStockThreshold: "0",
        removeImage: "on",
      }),
    ).toEqual({
      name: "Rice cooker",
      sku: "JPI-00042",
      suggestedSku: null,
      categoryId: null,
      unit: "PIECE",
      sellingPrice: 125050,
      lowStockThreshold: 0,
      startingQuantity: 0,
      description: null,
      removeImage: true,
    });
  });

  it("rejects bad money, SKUs, thresholds and units", () => {
    const issues = (input: Partial<typeof blank>) => {
      const result = productFormSchema.safeParse({ ...blank, ...input });
      return result.success ? [] : result.error.issues.map((i) => i.path[0]);
    };
    expect(issues({ sellingPrice: "12.345" })).toEqual(["sellingPrice"]);
    expect(issues({ sellingPrice: "-5" })).toEqual(["sellingPrice"]);
    expect(issues({ sellingPrice: "1.5e3" })).toEqual(["sellingPrice"]);
    expect(issues({ sku: "has space" })).toEqual(["sku"]);
    expect(issues({ sku: "-leading" })).toEqual(["sku"]);
    expect(issues({ lowStockThreshold: "2.5" })).toEqual(["lowStockThreshold"]);
    expect(issues({ lowStockThreshold: "-1" })).toEqual(["lowStockThreshold"]);
    expect(issues({ lowStockThreshold: "100001" })).toEqual(["lowStockThreshold"]);
    expect(issues({ unit: "TONNE" })).toEqual(["unit"]);
    expect(issues({ name: "   " })).toEqual(["name"]);
  });

  it("has no quantity field: stock only arrives through a stock-in", () => {
    expect(Object.keys(productFormSchema.shape)).not.toContain("quantityInStock");
    const parsed = productFormSchema.parse({ ...blank, quantityInStock: "50" });
    expect(parsed).not.toHaveProperty("quantityInStock");
  });
});

describe("withPriceRules", () => {
  it("requires the selling price for roles that set it; there is no cost price", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      const rules = withPriceRules(productPriceRules(acc(role), "create"));
      const result = rules.safeParse(blank);
      expect(result.error?.issues.map((i) => [i.path[0], i.message])).toEqual([
        ["sellingPrice", "Enter the selling price"],
      ]);
      expect(rules.safeParse({ ...blank, sellingPrice: "450" }).success).toBe(true);
    }
    expect(Object.keys(productFormSchema.shape)).not.toContain("costPrice");
  });
});

describe("changePriceSchema", () => {
  it("needs the new selling price; the note is optional", () => {
    expect(changePriceSchema.parse({ productId: "p1", sellingPrice: "499", note: "" })).toEqual({
      productId: "p1",
      sellingPrice: 49900,
      note: null,
    });
    const result = changePriceSchema.safeParse({ productId: "p1", sellingPrice: "" });
    expect(result.error?.issues.map((i) => i.path[0])).toEqual(["sellingPrice"]);
    expect(Object.keys(changePriceSchema.shape)).not.toContain("costPrice");
  });
});
