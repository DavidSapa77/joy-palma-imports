import { describe, expect, it } from "vitest";

import { reportCsv } from "@/lib/report-csv";

const OPTIONS = { currencyCode: "GHS", timeZone: "Africa/Accra" };
const lines = (csv: string) => csv.replace("﻿", "").trimEnd().split("\r\n");

const bestRow = {
  rank: 1,
  name: "Blender",
  sku: "JPI-00001",
  categoryName: "Kitchen",
  units: 14,
  revenue: 140000,
  sharePct: 62.2,
};

describe("reportCsv", () => {
  it("best sellers: units and money (before discounts); no profit or margin", () => {
    const csv = reportCsv({ slug: "best-sellers", rows: [bestRow] }, OPTIONS);
    expect(lines(csv)).toEqual([
      'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)",Share of revenue %',
      "1,Blender,JPI-00001,Kitchen,14,1400.00,62.2",
    ]);
    expect(csv).not.toMatch(/profit|margin|cost/i);
  });

  it("slow movers: no stock value at cost", () => {
    const row = {
      name: "Fan",
      sku: "JPI-00005",
      categoryName: null,
      inStock: 10,
      unitsSold: 0,
      lastSoldAt: new Date("2023-02-27T16:00:00Z"),
      daysSince: 2,
    };
    expect(lines(reportCsv({ slug: "slow-movers", rows: [row] }, OPTIONS))).toEqual([
      "Product,SKU,Category,In stock,Units sold (period),Last sold,Days since",
      "Fan,JPI-00005,,10,0,2023-02-27,2",
    ]);
  });

  it("monthly summary: after discounts, with a total row; no COGS or profit", () => {
    const month = { salesCount: 3, units: 17, revenue: 123000, discounts: 2000 };
    const csv = reportCsv(
      {
        slug: "monthly-summary",
        summary: { months: [{ month: "2023-02", ...month }], totals: month },
      },
      OPTIONS,
    );
    expect(lines(csv)).toEqual([
      'Month,Sales,Units,"Revenue (GHS, after discounts)",Discounts (GHS)',
      "2023-02,3,17,1230.00,20.00",
      "Total,3,17,1230.00,20.00",
    ]);
    expect(csv).not.toMatch(/COGS|profit|margin/i);
  });

  it("categories: units and money; no profit columns", () => {
    const row = {
      name: "Kitchen",
      productsSold: 3,
      units: 22,
      revenue: 195000,
      sharePct: 86.7,
    };
    expect(lines(reportCsv({ slug: "categories", rows: [row] }, OPTIONS))).toEqual([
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
