import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  formatMarginPercent,
  isEditable,
  marginPercent,
  productPriceRules,
  type ProductPriceRules,
} from "@/lib/product-rules";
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
  OWNER:   { create: { sellingPrice: "required", costPrice: "required" },
             edit:   { sellingPrice: "required", costPrice: "required" } },
  MANAGER: { create: { sellingPrice: "required", costPrice: "required" },
             edit:   { sellingPrice: "readOnly", costPrice: "readOnly" } },
  SALES:   { create: { sellingPrice: "hidden",   costPrice: "hidden" },
             edit:   { sellingPrice: "readOnly", costPrice: "hidden" } },
  VIEWER:  { create: { sellingPrice: "hidden",   costPrice: "hidden" },
             edit:   { sellingPrice: "readOnly", costPrice: "readOnly" } },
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
      costPrice: "hidden",
    });
  });

  it("only required fields are editable", () => {
    expect(isEditable("required")).toBe(true);
    expect(isEditable("readOnly")).toBe(false);
    expect(isEditable("hidden")).toBe(false);
  });
});

describe("marginPercent", () => {
  it("is (price − cost) ÷ price, to one decimal place", () => {
    expect(marginPercent(45000, 30000)).toBe(33.3);
    expect(marginPercent(32000, 21000)).toBe(34.4);
    expect(marginPercent(100, 0)).toBe(100);
    expect(marginPercent(1000, 1050)).toBe(-5);
  });

  it("has no margin for a zero price, and refuses fractional pesewas", () => {
    expect(marginPercent(0, 500)).toBeNull();
    expect(() => marginPercent(10.5, 1)).toThrow(RangeError);
  });

  it("formats with one decimal", () => {
    expect(formatMarginPercent(33.3)).toBe("33.3%");
    expect(formatMarginPercent(-5)).toBe("-5.0%");
    expect(formatMarginPercent(null)).toBe("—");
  });
});

const blank = {
  name: "Rice cooker",
  sku: "",
  suggestedSku: "",
  categoryId: "",
  unit: "PIECE",
  sellingPrice: "",
  costPrice: "",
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
        costPrice: "800",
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
      costPrice: 80000,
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
    expect(issues({ costPrice: "-5" })).toEqual(["costPrice"]);
    expect(issues({ costPrice: "1.5e3" })).toEqual(["costPrice"]);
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
  it("requires the role's required price fields", () => {
    const manager = withPriceRules(productPriceRules(acc("MANAGER"), "create"));
    const result = manager.safeParse({ ...blank, sellingPrice: "450" });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => [i.path[0], i.message])).toEqual([
      ["costPrice", "Enter the cost price"],
    ]);
    // The Owner too: no product is created with a ₵0 cost by accident.
    const owner = withPriceRules(productPriceRules(acc("OWNER"), "create"));
    expect(owner.safeParse({ ...blank, sellingPrice: "450" }).success).toBe(false);
    expect(owner.safeParse({ ...blank, sellingPrice: "450", costPrice: "300" }).success).toBe(true);
    expect(owner.safeParse({ ...blank, sellingPrice: "450", costPrice: "0" }).success).toBe(true);
  });
});

describe("changePriceSchema", () => {
  it("needs both new prices", () => {
    expect(
      changePriceSchema.parse({ productId: "p1", sellingPrice: "499", costPrice: "320", note: "" }),
    ).toEqual({ productId: "p1", sellingPrice: 49900, costPrice: 32000, note: null });
    const result = changePriceSchema.safeParse({
      productId: "p1",
      sellingPrice: "",
      costPrice: "",
    });
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      "costPrice",
      "sellingPrice",
    ]);
  });
});
