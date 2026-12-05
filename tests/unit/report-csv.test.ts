import { describe, expect, it } from "vitest";

import { reportCsv, type CsvAccess } from "@/lib/report-csv";

const OPTIONS = { currencyCode: "GHS", timeZone: "Africa/Accra" };
const FULL: CsvAccess = { profit: true, cost: true };
const NONE: CsvAccess = { profit: false, cost: false };
const lines = (csv: string) => csv.replace("﻿", "").trimEnd().split("\r\n");

const bestRow = {
  rank: 1,
  name: "Blender",
  sku: "JPI-00001",
  categoryName: "Kitchen",
  units: 14,
  revenue: 140000,
  sharePct: 62.2,
  profit: 56000,
  marginPct: 40,
};

describe("reportCsv", () => {
  it("best sellers: profit and margin (before discounts) only with profit access", () => {
    expect(lines(reportCsv({ slug: "best-sellers", rows: [bestRow] }, FULL, OPTIONS))).toEqual([
      'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)","Profit (GHS, before discounts)",Margin %,Share of revenue %',
      "1,Blender,JPI-00001,Kitchen,14,1400.00,560.00,40,62.2",
    ]);
    // A role without profit gets rows without profit fields (stripped by the query).
    const { profit: _p, marginPct: _m, ...stripped } = bestRow;
    expect(lines(reportCsv({ slug: "best-sellers", rows: [stripped] }, NONE, OPTIONS))).toEqual([
      'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)",Share of revenue %',
      "1,Blender,JPI-00001,Kitchen,14,1400.00,62.2",
    ]);
  });

  it("slow movers: stock value at cost only with cost access", () => {
    const row = {
      name: "Fan",
      sku: "JPI-00005",
      categoryName: null,
      inStock: 10,
      unitsSold: 0,
      lastSoldAt: new Date("2023-02-27T16:00:00Z"),
      daysSince: 2,
      stockValueAtCost: 120000,
    };
    expect(lines(reportCsv({ slug: "slow-movers", rows: [row] }, FULL, OPTIONS))).toEqual([
      "Product,SKU,Category,In stock,Units sold (period),Last sold,Days since,Stock value at cost (GHS)",
      "Fan,JPI-00005,,10,0,2023-02-27,2,1200.00",
    ]);
    const { stockValueAtCost: _c, ...noCost } = row;
    expect(lines(reportCsv({ slug: "slow-movers", rows: [noCost] }, NONE, OPTIONS))[0]).toBe(
      "Product,SKU,Category,In stock,Units sold (period),Last sold,Days since",
    );
  });

  it("monthly summary: after discounts, COGS and profit only with profit access, total row", () => {
    const month = { salesCount: 3, units: 17, revenue: 123000, discounts: 2000 };
    const withProfit = { ...month, cogs: 76500, grossProfit: 46500, marginPct: 37.8 };
    const full = lines(
      reportCsv(
        {
          slug: "monthly-summary",
          summary: { months: [{ month: "2023-02", ...withProfit }], totals: withProfit },
        },
        FULL,
        OPTIONS,
      ),
    );
    expect(full).toEqual([
      'Month,Sales,Units,"Revenue (GHS, after discounts)",Discounts (GHS),COGS (GHS),"Gross profit (GHS, after discounts)",Margin %',
      "2023-02,3,17,1230.00,20.00,765.00,465.00,37.8",
      "Total,3,17,1230.00,20.00,765.00,465.00,37.8",
    ]);
    const none = lines(
      reportCsv(
        {
          slug: "monthly-summary",
          summary: { months: [{ month: "2023-02", ...month }], totals: month },
        },
        NONE,
        OPTIONS,
      ),
    );
    expect(none[0]).not.toMatch(/COGS|profit|Margin/i);
    expect(none[1]).toBe("2023-02,3,17,1230.00,20.00");
  });

  it("categories: profit columns only with profit access", () => {
    const row = {
      name: "Kitchen",
      productsSold: 3,
      units: 22,
      revenue: 195000,
      sharePct: 86.7,
    };
    expect(lines(reportCsv({ slug: "categories", rows: [row] }, NONE, OPTIONS))).toEqual([
      'Category,Products sold,Units,"Revenue (GHS, before discounts)",Share of revenue %',
      "Kitchen,3,22,1950.00,86.7",
    ]);
  });

  it("is safe against formula injection in names typed by staff", () => {
    const csv = reportCsv(
      {
        slug: "most-requested",
        rows: [
          {
            itemName: '=HYPERLINK("http://evil","click")',
            requests: 2,
            quantityWanted: 0,
            inCatalogue: false,
            inStock: null,
            lastRequestedAt: new Date("2023-02-10T10:00:00Z"),
            statusCounts: {
              PENDING: 2,
              REVIEWING: 0,
              COMING_SOON: 0,
              IN_STOCK: 0,
              NOT_AVAILABLE: 0,
            },
          },
        ],
      },
      NONE,
      OPTIONS,
    );
    expect(lines(csv)[1]).toBe(
      '"\'=HYPERLINK(""http://evil"",""click"")",2,0,No,,2,0,0,0,0,2023-02-10',
    );
  });

  it("seasonality, restock and staff columns", () => {
    expect(
      lines(
        reportCsv(
          {
            slug: "seasonality",
            seasonality: {
              months: ["2023-01", "2023-02"],
              rows: [{ name: "Lotion", categoryName: "Beauty", units: [10, 5], total: 15 }],
            },
          },
          NONE,
          OPTIONS,
        ),
      ),
    ).toEqual(["Product,Category,2023-01,2023-02,Total", "Lotion,Beauty,10,5,15"]);

    expect(
      lines(
        reportCsv(
          {
            slug: "restock-suggestions",
            rows: [
              {
                name: "Heater",
                sku: "JPI-00007",
                inCatalogue: true,
                score: 0,
                action: "HOLD",
                actionLabel: "Seasonal — next peak July",
                reason: "Sold 8 in Jul 2022; next peak in Jul — none sold in 60 days, 3 in stock",
                unitsSold: 0,
                stockLeft: 3,
                daysLeft: null,
                openRequests: 0,
              },
            ],
          },
          NONE,
          OPTIONS,
        ),
      )[1],
    ).toBe(
      'Heater,JPI-00007,Yes,0,Seasonal — next peak July,"Sold 8 in Jul 2022; next peak in Jul — none sold in 60 days, 3 in stock",0,3,,0',
    );

    expect(
      lines(
        reportCsv(
          {
            slug: "staff-activity",
            rows: [
              {
                name: "Sam Sales",
                role: "SALES",
                isActive: true,
                salesCount: 3,
                itemsSold: 11,
                revenue: 85000,
                voidedSales: 1,
                voidedAmount: 50000,
                voidsPerformed: 0,
              },
            ],
          },
          FULL,
          OPTIONS,
        ),
      ),
    ).toEqual([
      'Staff,Role,Active,Sales,Items sold,"Revenue (GHS, after discounts)",Voided sales,Voided amount (GHS),Voids performed',
      "Sam Sales,Sales Staff,Yes,3,11,850.00,1,500.00,0",
    ]);
  });
});

describe("reportCsv daily", () => {
  it("lists totals, payment methods, staff, products and voided sales in sections", () => {
    const csv = reportCsv(
      {
        slug: "daily",
        daily: {
          totals: { money: 125000, salesCount: 3, items: 7, discounts: 500 },
          payments: [{ method: "MOBILE_MONEY", salesCount: 1, money: 45000 }],
          staff: [{ name: "Ama", salesCount: 3, items: 7, money: 125000 }],
          products: [{ name: "Fan", quantity: 3, money: 65500 }],
          voided: [
            {
              receiptNumber: "R-0002",
              soldAt: new Date("2026-12-02T10:00:00Z"),
              soldByName: "Kofi",
              total: 5000,
              voidReason: "Wrong item",
            },
          ],
        },
      },
      FULL,
      OPTIONS,
    );
    expect(lines(csv)).toEqual([
      "Section,Name,Sales,Items,Money (GHS),Note",
      "Total,Completed sales,3,7,1250.00,",
      "Total,Discounts given,,,5.00,",
      "Payment method,Mobile Money,1,,450.00,",
      "Staff,Ama,3,7,1250.00,",
      "Product (before discounts),Fan,,3,655.00,",
      "Voided (not in totals),R-0002,,,50.00,Kofi — Wrong item",
    ]);
  });
});
