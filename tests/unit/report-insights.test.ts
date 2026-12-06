import { describe, expect, it } from "vitest";

import { formatMoney } from "@/lib/money";
import {
  NOTHING_TO_SUGGEST,
  reportSuggestions,
  reportSummary,
  type InsightContext,
  type ReportAdvice,
} from "@/lib/report-insights";
import type {
  BestSellerRow,
  DailyReport,
  MostRequestedRow,
  RestockSuggestion,
  SlowMoverRow,
} from "@/server/queries/reports";

const ctx = (phrase: string): InsightContext => ({
  phrase,
  money: (p) => formatMoney(p),
});

const best = (productId: string, name: string, units: number, revenue: number): BestSellerRow => ({
  rank: 0,
  productId,
  name,
  sku: productId,
  categoryName: null,
  units,
  revenue,
  sharePct: null,
});

const restock = (productId: string, name: string, stockLeft: number): RestockSuggestion =>
  ({
    key: `product:${productId}`,
    productId,
    name,
    sku: productId,
    inCatalogue: true,
    unitsSold: 20,
    expectedUnits: 20,
    stockLeft,
    daysLeft: null,
    openRequests: 0,
    score: 50,
    velocity: 0,
    scarcity: 0,
    demand: 0,
    action: "HOLD",
    actionLabel: "Hold",
    reason: "Selling steadily.",
    season: null,
    yearlyPeak: null,
  }) as RestockSuggestion;

const idle = (name: string, daysSince: number): SlowMoverRow => ({
  productId: name,
  name,
  sku: name,
  categoryName: null,
  inStock: 6,
  unitsSold: 0,
  lastSoldAt: null,
  daysSince,
});

const asked = (itemName: string, requests: number): MostRequestedRow =>
  ({
    key: `text:${itemName}`,
    itemName,
    productId: null,
    inCatalogue: false,
    inStock: null,
    requests,
    quantityWanted: requests,
    lastRequestedAt: new Date("2026-11-20T10:00:00Z"),
    statusCounts: {},
  }) as MostRequestedRow;

/** The fixed fixture: two best sellers running out, one idle product, one wanted item. */
const ADVICE: ReportAdvice = {
  restock: [
    restock("p1", "Braiding hair", 3),
    restock("p2", "Blender", 0),
    restock("p3", "Fan", 40),
  ],
  idle: [idle("Kettle", 40), idle("Wall clock", 120)],
  requested: [asked("Hair dryer", 7), asked("Iron", 2)],
};

const BEST_SELLERS = [
  best("p2", "Blender", 52, 2_600_000),
  best("p1", "Braiding hair", 68, 1_020_000),
  best("p3", "Fan", 30, 1_210_000),
];

describe("reportSummary", () => {
  it("best sellers: totals, best seller and runner-up", () => {
    expect(
      reportSummary({ slug: "best-sellers", rows: BEST_SELLERS }, ctx("In November 2026")),
    ).toEqual([
      "In November 2026 you sold 150 items for ₵48,300.00.",
      "Braiding hair was your best seller with 68 sold.",
      "Blender came next with 52.",
    ]);
    expect(reportSummary({ slug: "best-sellers", rows: [] }, ctx("In 2026"))).toEqual([
      "In 2026 nothing was sold.",
    ]);
  });

  const daily = (over: Partial<DailyReport> = {}): DailyReport => ({
    totals: { money: 125_000, salesCount: 3, items: 7, discounts: 500 },
    payments: [
      { method: "CASH", salesCount: 2, money: 80_000 },
      { method: "MOBILE_MONEY", salesCount: 1, money: 45_000 },
    ],
    staff: [{ userId: "u1", name: "Ama", salesCount: 3, items: 7, money: 125_000 }],
    products: [
      { productId: "p1", name: "Braiding hair", quantity: 4, money: 60_000 },
      { productId: "p3", name: "Fan", quantity: 3, money: 65_500 },
    ],
    voided: [],
    ...over,
  });
  const voided = [
    {
      id: "v1",
      receiptNumber: "R-0001",
      soldAt: new Date(),
      soldByName: "Ama",
      total: 10_000,
      voidReason: "Wrong item",
    },
    {
      id: "v2",
      receiptNumber: "R-0002",
      soldAt: new Date(),
      soldByName: "Kofi",
      total: 5_000,
      voidReason: null,
    },
  ];

  it("daily: money taken, top product, and the main payment method", () => {
    expect(reportSummary({ slug: "daily", daily: daily() }, ctx("On 2 December 2026"))).toEqual([
      "On 2 December 2026 you took ₵1,250.00 from 3 sales (7 items sold).",
      "Braiding hair sold most: 4 for ₵600.00.",
      "Most money came by cash (₵800.00).",
    ]);
  });

  it("daily: MoMo keeps its spelling; a ₵0.00 row or a single method gives no payment line", () => {
    const momo = daily({
      payments: [
        { method: "CASH", salesCount: 1, money: 20_000 },
        { method: "MOBILE_MONEY", salesCount: 2, money: 105_000 },
      ],
    });
    expect(reportSummary({ slug: "daily", daily: momo }, ctx("Today"))[2]).toBe(
      "Most money came by MoMo (₵1,050.00).",
    );
    const cashOnly = daily({
      payments: [
        { method: "CASH", salesCount: 3, money: 125_000 },
        { method: "MOBILE_MONEY", salesCount: 0, money: 0 },
      ],
    });
    expect(reportSummary({ slug: "daily", daily: cashOnly }, ctx("Today"))).toHaveLength(2);
  });

  it("daily: voided sales are mentioned and said not to count", () => {
    expect(
      reportSummary({ slug: "daily", daily: daily({ voided }) }, ctx("On 2 December 2026"))[2],
    ).toBe("2 sales were voided (₵150.00) and are not counted.");
    const empty = daily({
      totals: { money: 0, salesCount: 0, items: 0, discounts: 0 },
      payments: [],
      staff: [],
      products: [],
      voided: voided.slice(0, 1),
    });
    expect(reportSummary({ slug: "daily", daily: empty }, ctx("On 2 December 2026"))).toEqual([
      "On 2 December 2026 no sales were recorded.",
      "1 sale was voided (₵100.00) and is not counted.",
    ]);
  });

  describe("reportSuggestions", () => {
    it("best sellers: one line from each rule, at most three", () => {
      expect(reportSuggestions({ slug: "best-sellers", rows: BEST_SELLERS }, ADVICE)).toEqual([
        "Bring more Braiding hair — best seller and only 3 left.",
        "Hair dryer was asked for 7 times — think about stocking it.",
        "Wall clock hasn't sold in 120 days — consider a discount.",
      ]);
    });

    it("sold-out best sellers and voids on the daily report", () => {
      const products = [
        { productId: "p2", name: "Blender", quantity: 2, money: 100_000 },
        ...daily().products,
      ];
      expect(
        reportSuggestions({ slug: "daily", daily: daily({ products, voided }) }, ADVICE),
      ).toEqual([
        "Bring more Blender — a best seller, and it's sold out.",
        "2 sales were voided — check the reasons with your staff.",
        "Hair dryer was asked for 7 times — think about stocking it.",
      ]);
    });

    it("says so when nothing needs attention", () => {
      const calm: ReportAdvice = { restock: [restock("p3", "Fan", 40)], idle: [], requested: [] };
      expect(reportSuggestions({ slug: "best-sellers", rows: BEST_SELLERS }, calm)).toEqual([
        NOTHING_TO_SUGGEST,
      ]);
    });
  });
});
