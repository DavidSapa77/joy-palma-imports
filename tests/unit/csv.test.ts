import { describe, expect, it } from "vitest";

import { csvCell, toCsv } from "@/lib/csv";
import { formatDecimal } from "@/lib/money";
import { productsCsv, productsCsvFilename, type ProductCsvRow } from "@/lib/products-csv";

describe("csvCell", () => {
  it("leaves plain values alone", () => {
    expect(csvCell("Rice cooker")).toBe("Rice cooker");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("Yes");
    expect(csvCell(false)).toBe("No");
  });

  it("quotes commas, quotes, line breaks and surrounding spaces", () => {
    expect(csvCell("Pan, 3 pcs")).toBe('"Pan, 3 pcs"');
    expect(csvCell('12" tray')).toBe('"12"" tray"');
    expect(csvCell("line 1\nline 2")).toBe('"line 1\nline 2"');
    expect(csvCell(" padded ")).toBe('" padded "');
  });

  it("defuses text a spreadsheet would run as a formula", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("+233 24 000 0000")).toBe("'+233 24 000 0000");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell(-5)).toBe("-5"); // real numbers are never prefixed
  });

  it("refuses NaN and Infinity", () => {
    expect(() => csvCell(Number.NaN)).toThrow(RangeError);
    expect(() => csvCell(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe("toCsv", () => {
  it("starts with a UTF-8 BOM and uses CRLF line endings", () => {
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("﻿a,b\r\n1,x\r\n");
  });
});

describe("formatDecimal", () => {
  it("writes pesewas as a plain decimal with no symbol or separators", () => {
    expect(formatDecimal(125000)).toBe("1250.00");
    expect(formatDecimal(5)).toBe("0.05");
    expect(formatDecimal(0)).toBe("0.00");
    expect(formatDecimal(-550)).toBe("-5.50");
    expect(() => formatDecimal(1.5)).toThrow(RangeError);
  });
});

const rows: ProductCsvRow[] = [
  {
    sku: "JPI-00001",
    name: "Non-stick frying pan set, 3 pcs",
    categoryName: "Kitchenware",
    unit: "SET",
    sellingPrice: 35000,
    costPrice: 21550,
    quantityInStock: 12,
    lowStockThreshold: 5,
    stockStatus: "IN_STOCK",
    soldLast30Days: 7,
    isArchived: false,
  },
  {
    sku: "JPI-00002",
    name: "Rice (5 kg)",
    categoryName: null,
    unit: "KG",
    sellingPrice: 125005,
    costPrice: 0,
    quantityInStock: 0,
    lowStockThreshold: 3,
    stockStatus: "OUT",
    soldLast30Days: 0,
    isArchived: true,
  },
];

describe("productsCsv", () => {
  it("writes every column, with money as plain decimals in the business currency", () => {
    const csv = productsCsv(rows, { showCost: true, currencyCode: "GHS" });
    expect(csv.split("\r\n")).toEqual([
      "﻿SKU,Name,Category,Unit,Selling price (GHS),Cost price (GHS),In stock,Low-stock threshold,Stock status,Sold (30 days),Archived",
      'JPI-00001,"Non-stick frying pan set, 3 pcs",Kitchenware,Set,350.00,215.50,12,5,In stock,7,No',
      "JPI-00002,Rice (5 kg),,kg,1250.05,0.00,0,3,Out of stock,0,Yes",
      "",
    ]);
  });

  it("has no cost column at all without product.cost.view", () => {
    const withoutCost = rows.map((row) => {
      const copy: ProductCsvRow = { ...row };
      delete copy.costPrice;
      return copy;
    });
    const csv = productsCsv(withoutCost, { showCost: false, currencyCode: "GHS" });
    const [header, first] = csv.replace("﻿", "").split("\r\n");
    expect(header).toBe(
      "SKU,Name,Category,Unit,Selling price (GHS),In stock,Low-stock threshold,Stock status,Sold (30 days),Archived",
    );
    expect(first).toBe(
      'JPI-00001,"Non-stick frying pan set, 3 pcs",Kitchenware,Set,350.00,12,5,In stock,7,No',
    );
    expect(csv).not.toMatch(/cost/i);
    expect(csv).not.toContain("215.50");
  });

  it("never writes a cost when showCost is off, even if a row carried one", () => {
    const csv = productsCsv(rows, { showCost: false, currencyCode: "GHS" });
    expect(csv).not.toContain("215.50");
  });

  it("has just the header for an empty list", () => {
    expect(productsCsv([], { showCost: false, currencyCode: "GHS" }).split("\r\n")).toHaveLength(2);
  });

  it("names the file after the business date", () => {
    expect(productsCsvFilename("2026-11-28")).toBe("products-2026-11-28.csv");
  });
});
