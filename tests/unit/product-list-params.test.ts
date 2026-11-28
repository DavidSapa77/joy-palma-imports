import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRODUCT_LIST_PARAMS,
  hasProductFilters,
  parseProductListParams,
  productListQuery,
  type ProductListParams,
} from "@/lib/validators/products";

describe("parseProductListParams", () => {
  it("gives the defaults for an empty URL", () => {
    expect(parseProductListParams({})).toEqual(DEFAULT_PRODUCT_LIST_PARAMS);
  });

  it("reads every parameter", () => {
    expect(
      parseProductListParams(
        new URLSearchParams("q=+rice+&category=ckabc123&stock=low&sort=price&dir=desc&page=3"),
      ),
    ).toEqual({
      q: "rice",
      category: "ckabc123",
      stock: "low",
      sort: "price",
      dir: "desc",
      page: 3,
    });
  });

  it("falls back to defaults for invalid values instead of failing", () => {
    expect(
      parseProductListParams({
        stock: "lots",
        sort: "costPrice",
        dir: "up",
        page: "-2",
        category: "x'; DROP TABLE",
        q: "a".repeat(101),
      }),
    ).toEqual(DEFAULT_PRODUCT_LIST_PARAMS);
    expect(parseProductListParams({ page: "2.5" }).page).toBe(1);
  });

  it("takes the first value of repeated parameters", () => {
    expect(parseProductListParams({ stock: ["out", "low"] }).stock).toBe("out");
  });
});

describe("productListQuery", () => {
  it("leaves defaults out and round-trips", () => {
    expect(productListQuery(DEFAULT_PRODUCT_LIST_PARAMS)).toBe("");
    const params: ProductListParams = {
      ...DEFAULT_PRODUCT_LIST_PARAMS,
      q: "rice cooker",
      stock: "out",
      page: 2,
    };
    const query = productListQuery(params);
    expect(query).toBe("?q=rice+cooker&stock=out&page=2");
    expect(parseProductListParams(new URLSearchParams(query.slice(1)))).toEqual(params);
  });
});

describe("hasProductFilters", () => {
  const D = DEFAULT_PRODUCT_LIST_PARAMS;
  it("counts search, category and stock — not sorting or paging", () => {
    expect(hasProductFilters(D)).toBe(false);
    expect(hasProductFilters({ ...D, sort: "price", page: 4 })).toBe(false);
    expect(hasProductFilters({ ...D, q: "x" })).toBe(true);
    expect(hasProductFilters({ ...D, category: "none" })).toBe(true);
    expect(hasProductFilters({ ...D, stock: "archived" })).toBe(true);
  });
});
