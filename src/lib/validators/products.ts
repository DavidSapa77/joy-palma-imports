import { z } from "zod";

/**
 * Products list (UI spec §4.7) filters, sorting and page, kept in the URL so
 * the list can be shared, reloaded and paged on the server. Anything invalid
 * in the URL falls back to its default instead of failing.
 */

/** "all" means every product that isn't archived; "archived" shows only archived ones. */
export const PRODUCT_STOCK_FILTERS = ["all", "in", "low", "out", "archived"] as const;
export type ProductStockFilter = (typeof PRODUCT_STOCK_FILTERS)[number];

export const PRODUCT_STOCK_FILTER_LABELS: Readonly<Record<ProductStockFilter, string>> = {
  all: "All",
  in: "In stock",
  low: "Low",
  out: "Out",
  archived: "Archived",
};

export const PRODUCT_SORT_KEYS = ["name", "sku", "price", "stock"] as const;
export type ProductSortKey = (typeof PRODUCT_SORT_KEYS)[number];

/** Category filter value for products without a category. */
export const NO_CATEGORY = "none";

export type ProductListParams = {
  /** Search text, matched against name and SKU. */
  q: string;
  /** Category id, NO_CATEGORY, or "" for all categories. */
  category: string;
  stock: ProductStockFilter;
  sort: ProductSortKey;
  dir: "asc" | "desc";
  /** 1-based. */
  page: number;
};

export const DEFAULT_PRODUCT_LIST_PARAMS: Readonly<ProductListParams> = {
  q: "",
  category: "",
  stock: "all",
  sort: "name",
  dir: "asc",
  page: 1,
};

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const D = DEFAULT_PRODUCT_LIST_PARAMS;

const paramsSchema = z.object({
  q: z.preprocess(first, z.string().trim().max(100)).catch(D.q),
  category: z.preprocess(first, z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).catch(D.category),
  stock: z.preprocess(first, z.enum(PRODUCT_STOCK_FILTERS)).catch(D.stock),
  sort: z.preprocess(first, z.enum(PRODUCT_SORT_KEYS)).catch(D.sort),
  dir: z.preprocess(first, z.enum(["asc", "desc"])).catch(D.dir),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(D.page),
});

export type SearchParamsInput = URLSearchParams | Record<string, string | string[] | undefined>;

export function parseProductListParams(input: SearchParamsInput): ProductListParams {
  const record = input instanceof URLSearchParams ? Object.fromEntries(input) : input;
  return paramsSchema.parse(record);
}

/** True when any filter (not sorting or paging) narrows the list. */
export function hasProductFilters(params: ProductListParams): boolean {
  return params.q !== "" || params.category !== "" || params.stock !== "all";
}

/** Query string for the given params, leaving defaults out: "?q=rice&stock=low". */
export function productListQuery(params: ProductListParams): string {
  const query = new URLSearchParams();
  for (const key of Object.keys(D) as (keyof ProductListParams)[]) {
    if (params[key] !== D[key]) query.set(key, String(params[key]));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}
