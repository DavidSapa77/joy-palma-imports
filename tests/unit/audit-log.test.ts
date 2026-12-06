import type { AuditAction, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { REDACTED, redactSecrets } from "@/lib/audit";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  auditDiff,
  auditEntityHref,
  auditEntityName,
  formatAuditValue,
  summarizeAudit,
  withoutSecrets,
  type AuditEntry,
  type AuditFormat,
} from "@/lib/audit-log";
import { makeFormatters } from "@/lib/formatters";
import { auditListQuery, parseAuditListParams } from "@/lib/validators/audit";
import { roleAccess } from "@/lib/permissions";

/**
 * Audit Log summaries, diffs and links (Task 9.1). The entries copy the exact
 * before/after shapes the app writes (src/server/**: logAudit callers).
 */

const base = makeFormatters({ timeZone: "Africa/Accra" });
const NAMES: Record<string, string> = {
  p1: "Rice Cooker",
  p2: "Blender",
  u1: "Ama",
  c1: "Kitchen",
  c2: "Electronics",
};
const fmt: AuditFormat = { money: base.money, dateTime: base.dateTime, name: (id) => NAMES[id] };

const entry = (
  entityType: string,
  action: AuditAction,
  before: unknown,
  after: unknown,
  entityId: string | null = null,
): AuditEntry => ({ entityType, action, entityId, before, after });

/** [description, entry, expected summary] for every action/entity pair the app writes. */
const CASES: [string, AuditEntry, string][] = [
  // --- User (server/auth, server/users) ---
  ["sign-in", entry("User", "LOGIN", null, null, "u1"), "Signed in"],
  [
    "failed sign-in, wrong password",
    entry("User", "LOGIN_FAILED", null, { email: "x@y.com", reason: "WRONG_PASSWORD" }, "u1"),
    "Failed sign-in for x@y.com (wrong password)",
  ],
  [
    "failed sign-in, unknown email",
    entry("User", "LOGIN_FAILED", null, { email: "nobody@y.com", reason: "UNKNOWN_EMAIL" }),
    "Failed sign-in for nobody@y.com (unknown email)",
  ],
  [
    "failed sign-in, deactivated",
    entry("User", "LOGIN_FAILED", null, { email: "x@y.com", reason: "INACTIVE" }, "u1"),
    "Failed sign-in for x@y.com (account deactivated)",
  ],
  [
    "failed sign-in, rate limited",
    entry("User", "LOGIN_FAILED", null, { email: "x@y.com", reason: "RATE_LIMITED" }),
    "Failed sign-in for x@y.com (too many attempts)",
  ],
  [
    "user created",
    entry(
      "User",
      "CREATE",
      null,
      { id: "u1", name: "Ama", email: "ama@x.com", role: "SALES", isActive: true },
      "u1",
    ),
    "Added user Ama (Sales Staff)",
  ],
  [
    "role changed",
    entry("User", "UPDATE", { name: "Ama", role: "SALES" }, { name: "Ama", role: "MANAGER" }, "u1"),
    "Changed role of Ama from Sales Staff to Manager",
  ],
  [
    "user renamed",
    entry("User", "UPDATE", { name: "Ama", role: "SALES" }, { name: "Ama Mensah", role: "SALES" }),
    "Renamed user Ama to Ama Mensah",
  ],
  [
    "renamed and role changed",
    entry("User", "UPDATE", { name: "Ama", role: "SALES" }, { name: "Ama M", role: "VIEWER" }),
    "Renamed user Ama to Ama M and changed their role from Sales Staff to Viewer",
  ],
  [
    "own password changed",
    entry(
      "User",
      "UPDATE",
      { mustChangePassword: true },
      { mustChangePassword: false, passwordChanged: true },
      "u1",
    ),
    "Changed their own password",
  ],
  [
    "deactivated",
    entry("User", "DEACTIVATE", { isActive: true }, { isActive: false }, "u1"),
    "Deactivated user Ama",
  ],
  [
    "reactivated",
    entry("User", "RESTORE", { isActive: false }, { isActive: true }, "u1"),
    "Reactivated user Ama",
  ],
  [
    "password viewed by the Owner",
    entry("User", "PASSWORD_VIEW", null, null, "u1"),
    "Viewed the password of Ama",
  ],
  [
    "password reset",
    entry("User", "PASSWORD_RESET", null, { passwordReset: true, signedOut: true }, "u1"),
    "Reset the password of Ama",
  ],
  [
    "older password reset (forced change back then)",
    entry(
      "User",
      "PASSWORD_RESET",
      { mustChangePassword: false },
      { mustChangePassword: true, passwordReset: true },
      "u1",
    ),
    "Reset the password of Ama",
  ],
  [
    "phone changed",
    entry(
      "User",
      "UPDATE",
      { name: "Ama", phone: null, role: "SALES" },
      { name: "Ama", phone: "0241234567", role: "SALES" },
      "u1",
    ),
    "Changed the phone number of Ama",
  ],
  // --- Product (server/products, server/stock/receive-stock, scripts/rebuild-stock) ---
  [
    "product created",
    entry(
      "Product",
      "CREATE",
      null,
      { id: "p1", sku: "JPI-00031", name: "Rice Cooker", sellingPrice: 35000, costPrice: 25000 },
      "p1",
    ),
    "Added product Rice Cooker (JPI-00031) at ₵350.00",
  ],
  [
    "selling price changed (Change price dialog)",
    entry(
      "Product",
      "UPDATE",
      { sellingPrice: 35000, costPrice: 25000 },
      { sellingPrice: 38000, costPrice: 25000, note: null, priceHistoryId: "ph1" },
      "p1",
    ),
    "Changed selling price of Rice Cooker from ₵350.00 to ₵380.00",
  ],
  [
    "both prices changed",
    entry(
      "Product",
      "UPDATE",
      { sellingPrice: 35000, costPrice: 25000 },
      { sellingPrice: 38000, costPrice: 26000, note: "Supplier", priceHistoryId: "ph1" },
      "p1",
    ),
    // Older entries may carry a cost price: it is never shown.
    "Changed selling price of Rice Cooker from ₵350.00 to ₵380.00",
  ],
  [
    "cost price changed on the edit form",
    entry("Product", "UPDATE", { costPrice: 25000 }, { costPrice: 24000 }, "p1"),
    "Updated product Rice Cooker",
  ],
  [
    "product renamed",
    entry("Product", "UPDATE", { name: "Rice cooker" }, { name: "Rice Cooker" }, "p1"),
    "Renamed product Rice cooker to Rice Cooker",
  ],
  [
    "product edited",
    entry(
      "Product",
      "UPDATE",
      { name: "Rice cooker", sku: "JPI-1", categoryId: null },
      { name: "Rice Cooker", sku: "JPI-2", categoryId: "c1" },
      "p1",
    ),
    "Edited product Rice Cooker: name, SKU and category",
  ],
  [
    "cost price changed by a stock-in",
    entry(
      "Product",
      "UPDATE",
      { costPrice: 25000 },
      { costPrice: 27000, stockInId: "si1", stockInReference: "SI-2026-0004" },
      "p1",
    ),
    "Updated product Rice Cooker",
  ],
  [
    "stock rebuilt from the ledger",
    entry(
      "Product",
      "UPDATE",
      { quantityInStock: 5 },
      { quantityInStock: 7, rebuiltFromLedger: true },
      "p1",
    ),
    "Corrected the stock of Rice Cooker from the ledger: 5 → 7",
  ],
  [
    "product archived",
    entry("Product", "ARCHIVE", { isArchived: false }, { isArchived: true }, "p1"),
    "Archived product Rice Cooker",
  ],
  [
    "product restored",
    entry("Product", "RESTORE", { isArchived: true }, { isArchived: false }, "p1"),
    "Restored product Rice Cooker",
  ],
  // --- Sale ---
  [
    "sale recorded",
    entry(
      "Sale",
      "CREATE",
      null,
      {
        receiptNumber: "R-2026-000123",
        soldAt: "2026-12-01T10:00:00.000Z",
        backdated: false,
        subtotal: 13500,
        discount: 0,
        total: 13500,
        totalCost: 9000,
        paymentMethod: "CASH",
        customerName: null,
        customerPhone: null,
        note: null,
        lines: [
          {
            productId: "p1",
            productName: "Rice Cooker",
            quantity: 3,
            unitPrice: 4500,
            unitCost: 3000,
            lineTotal: 13500,
          },
        ],
      },
      "s1",
    ),
    "Recorded sale R-2026-000123 — ₵135.00",
  ],
  [
    "back-dated sale",
    entry(
      "Sale",
      "CREATE",
      null,
      { receiptNumber: "R-2026-000124", total: 500, backdated: true },
      "s2",
    ),
    "Recorded sale R-2026-000124 — ₵5.00 (back-dated)",
  ],
  [
    "sale voided",
    entry(
      "Sale",
      "VOID",
      { receiptNumber: "R-2026-000123", status: "COMPLETED" },
      {
        receiptNumber: "R-2026-000123",
        status: "VOIDED",
        voidedAt: "2026-12-02T09:00:00.000Z",
        voidReason: "wrong item",
        total: 13500,
        stockReturned: [{ productId: "p1", productName: "Rice Cooker", quantity: 3 }],
      },
      "s1",
    ),
    "Voided sale R-2026-000123 — reason: wrong item",
  ],
  // --- Stock ---
  [
    "stock-in received",
    entry(
      "StockIn",
      "CREATE",
      null,
      {
        reference: "SI-2026-0004",
        receivedAt: "2026-12-01T08:00:00.000Z",
        backdated: false,
        supplier: "Accra Traders",
        note: null,
        totalCost: 120000,
        updateCostPrice: true,
        lines: [
          { productId: "p1", quantity: 20, unitCost: 5000, lineCost: 100000 },
          { productId: "p2", quantity: 4, unitCost: 5000, lineCost: 20000 },
        ],
      },
      "si1",
    ),
    "Received stock-in SI-2026-0004 from Accra Traders — 24 units",
  ],
  [
    "stock adjusted",
    entry(
      "StockAdjustment",
      "CREATE",
      { productId: "p1", quantityInStock: 10 },
      {
        productId: "p1",
        productName: "Rice Cooker",
        quantityInStock: 8,
        quantityChange: -2,
        mode: "REMOVE",
        enteredQuantity: 2,
        reason: "DAMAGED",
        note: null,
      },
      "a1",
    ),
    "Adjusted stock of Rice Cooker by −2 (Damaged): 10 → 8",
  ],
  // --- Customer requests ---
  [
    "request logged",
    entry(
      "CustomerRequest",
      "CREATE",
      null,
      { itemName: "Air fryer", productId: null, quantityWanted: 2, note: null, status: "PENDING" },
      "r1",
    ),
    "Logged a request for Air fryer (2 wanted)",
  ],
  [
    "request status changed",
    entry(
      "CustomerRequest",
      "UPDATE",
      { itemName: "Air fryer", status: "PENDING" },
      { itemName: "Air fryer", status: "NOT_AVAILABLE" },
      "r1",
    ),
    "Marked the request for Air fryer as Not available",
  ],
  [
    "request replied to",
    entry(
      "CustomerRequest",
      "UPDATE",
      { itemName: "Air fryer", status: "PENDING" },
      { itemName: "Air fryer", status: "COMING_SOON", message: "Arriving 12 Dec" },
      "r1",
    ),
    "Replied to the request for Air fryer: Coming soon",
  ],
  // --- Categories ---
  [
    "category created",
    entry("Category", "CREATE", null, { id: "c1", name: "Kitchen", isActive: true }, "c1"),
    "Added category Kitchen",
  ],
  [
    "category renamed",
    entry("Category", "UPDATE", { name: "Kitchen" }, { name: "Kitchenware" }, "c1"),
    "Renamed category Kitchen to Kitchenware",
  ],
  [
    "category archived",
    entry("Category", "ARCHIVE", { isActive: true }, { isActive: false }, "c1"),
    "Archived category Kitchen",
  ],
  [
    "category restored",
    entry("Category", "RESTORE", { isActive: false }, { isActive: true }, "c1"),
    "Restored category Kitchen",
  ],
  // --- Settings ---
  [
    "settings changed",
    entry(
      "Setting",
      "UPDATE",
      { businessName: "Joy Palma", currencySymbol: "GH₵" },
      { businessName: "Joy Palma Imports", currencySymbol: "₵" },
      "1",
    ),
    "Changed settings: business name and currency symbol",
  ],
];

describe("summaries", () => {
  it.each(CASES)("%s", (_, e, expected) => {
    expect(summarizeAudit(e, fmt)).toBe(expected);
  });

  it("covers every entity type the app writes", () => {
    expect(new Set(CASES.map(([, e]) => e.entityType))).toEqual(new Set(AUDIT_ENTITY_TYPES));
  });

  it("covers every action the app writes", () => {
    expect(new Set(CASES.map(([, e]) => e.action))).toEqual(new Set(AUDIT_ACTIONS));
  });

  it("falls back to a plain sentence for anything unexpected", () => {
    expect(summarizeAudit(entry("Widget", "VOID", null, { name: "W1" }, "w1"), fmt)).toBe(
      "Voided widget W1",
    );
    expect(summarizeAudit(entry("Product", "VOID", null, null, "p1"), fmt)).toBe(
      "Voided product Rice Cooker",
    );
    // A product that no longer resolves by id still has a readable sentence.
    expect(summarizeAudit(entry("Product", "ARCHIVE", null, null, "gone"), fmt)).toBe(
      "Archived product this product",
    );
  });

  it("names the record", () => {
    expect(auditEntityName(CASES.find(([d]) => d === "sale voided")![1], fmt)).toBe(
      "R-2026-000123",
    );
    expect(auditEntityName(entry("Setting", "UPDATE", {}, {}, "1"), fmt)).toBeNull();
    expect(auditEntityName(entry("User", "LOGIN", null, null, "u1"), fmt)).toBe("Ama");
  });
});

describe("diff (changed fields only)", () => {
  it("shows only the fields that changed, with readable values", () => {
    const [, priceChange] = CASES.find(([d]) => d.startsWith("selling price changed"))!;
    expect(auditDiff(priceChange, fmt)).toEqual([
      { key: "sellingPrice", label: "Selling price", before: "₵350.00", after: "₵380.00" },
    ]);
    const [, edited] = CASES.find(([d]) => d === "product edited")!;
    expect(auditDiff(edited, fmt)).toEqual([
      { key: "name", label: "Name", before: "Rice cooker", after: "Rice Cooker" },
      { key: "sku", label: "SKU", before: "JPI-1", after: "JPI-2" },
      { key: "categoryId", label: "Category", before: "None", after: "Kitchen" },
    ]);
  });

  it("shows a created record's values and formats lines, enums and dates", () => {
    const [, sale] = CASES.find(([d]) => d === "sale recorded")!;
    const rows = auditDiff(sale, fmt);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.total).toMatchObject({ before: "—", after: "₵135.00" });
    expect(byKey.paymentMethod?.after).toBe("Cash");
    expect(byKey.lines?.after).toBe("3 × Rice Cooker @ ₵45.00");
    expect(byKey.soldAt?.after).toBe("1 Dec 2026, 10:00");
    // Empty values (no customer, no note) are left out.
    expect(byKey.customerName).toBeUndefined();
    expect(byKey.note).toBeUndefined();

    const [, stockIn] = CASES.find(([d]) => d === "stock-in received")!;
    // Older stock-ins recorded a unit cost: it is never shown.
    const stockInRows = auditDiff(stockIn, fmt);
    expect(stockInRows.find((r) => r.key === "lines")?.after).toBe("20 × Rice Cooker; 4 × Blender");
    expect(stockInRows.map((r) => r.key)).not.toContain("totalCost");
    expect(JSON.stringify(stockInRows)).not.toMatch(/cost/i);
  });

  it("void: status, reason and stock returned", () => {
    const [, voided] = CASES.find(([d]) => d === "sale voided")!;
    const keys = auditDiff(voided, fmt).map((r) => [r.key, r.before, r.after]);
    expect(keys).toContainEqual(["status", "Completed", "Voided"]);
    expect(keys).toContainEqual(["voidReason", "—", "wrong item"]);
    expect(keys).toContainEqual(["stockReturned", "—", "3 × Rice Cooker"]);
    expect(keys.map(([k]) => k)).not.toContain("receiptNumber"); // unchanged
  });

  it("hides ids and formats changes, booleans and adjustment reasons", () => {
    const [, adjusted] = CASES.find(([d]) => d === "stock adjusted")!;
    const rows = auditDiff(adjusted, fmt);
    expect(rows.map((r) => r.key)).not.toContain("productId");
    expect(rows.find((r) => r.key === "quantityChange")?.after).toBe("−2");
    expect(rows.find((r) => r.key === "reason")?.after).toBe("Damaged");
    expect(formatAuditValue("isActive", false, fmt)).toBe("No");
    // Sign-ins change nothing: the summary says it all.
    const [, failed] = CASES.find(([d]) => d === "failed sign-in, wrong password")!;
    expect(auditDiff(failed, fmt)).toEqual([]);
    expect(formatAuditValue("role", "OWNER", fmt)).toBe("Owner");
  });
});

describe("secrets never shown", () => {
  const HASH = "$2b$10$abcdefghijklmnopqrstuuJ8T3P2uX6aYy0r9zZb2Y3QmLwq5K1yW";
  const raw = {
    name: "Ama",
    password: "Hunter2-plain",
    passwordHash: HASH,
    newPassword: "NewPass-plain",
    currentPassword: "Old-plain",
    resetToken: "tok-123-plain",
    apiSecret: "sec-456-plain",
    innocentLooking: HASH, // a hash under an unexpected key
    nested: { password: "Nested-plain", deeper: [{ passwordHash: HASH, token: "tok-789-plain" }] },
  };
  const SECRETS = [
    "Hunter2-plain",
    HASH,
    "$2b$",
    "NewPass-plain",
    "Old-plain",
    "tok-123-plain",
    "sec-456-plain",
    "Nested-plain",
    "tok-789-plain",
    REDACTED,
  ];
  const assertClean = (text: string) => {
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    // No secret field shows up as a diff row either.
    expect(text).not.toMatch(
      /"key":"(password|passwordHash|newPassword|currentPassword|resetToken|apiSecret|token|innocentLooking)"/,
    );
  };

  it.each(AUDIT_ACTIONS)("diff and summary of a User %s entry contain no secrets", (action) => {
    for (const [before, after] of [
      [raw, { ...raw, name: "Ama M" }],
      [null, raw],
      [redactSecrets(raw), redactSecrets({ ...raw, name: "Ama M" })], // as stored
    ] as const) {
      const e = entry("User", action, before, after, "u1");
      assertClean(JSON.stringify(auditDiff(e, fmt)));
      assertClean(summarizeAudit(e, fmt));
    }
  });

  it("strips secrets from every example entry, wherever they are added", () => {
    for (const [, e] of CASES) {
      const spiked = {
        ...e,
        before: e.before === null ? null : { ...(e.before as object), ...raw },
        after: e.after === null ? raw : { ...(e.after as object), ...raw },
      };
      assertClean(JSON.stringify(auditDiff(spiked, fmt)));
      assertClean(summarizeAudit(spiked, fmt));
    }
  });

  it("withoutSecrets removes secret keys and values at any depth", () => {
    expect(withoutSecrets(raw)).toEqual({ name: "Ama", nested: { deeper: [{}] } });
    expect(withoutSecrets(["ok", REDACTED, HASH])).toEqual(["ok"]);
  });
});

describe("links to the record", () => {
  const href = (entityType: string, role: Role, entityId: string | null = "x1", group?: string) =>
    auditEntityHref({ entityType, entityId }, roleAccess(role), { requestGroup: group });

  it("links each record type to its page", () => {
    expect(href("Product", "OWNER")).toBe("/products/x1");
    expect(href("Sale", "OWNER")).toBe("/sales/x1");
    // Stock-in and adjustment pages were removed (Dec 2026): their audit rows have no link.
    expect(href("StockIn", "OWNER")).toBeNull();
    expect(href("StockAdjustment", "OWNER")).toBeNull();
    expect(href("User", "OWNER")).toBe("/admin/users");
    expect(href("Category", "OWNER")).toBe("/admin/categories");
    expect(href("Setting", "OWNER")).toBe("/admin/settings");
    expect(href("CustomerRequest", "OWNER", "r1", "text:air fryer")).toBe(
      "/requests?item=text%3Aair%20fryer",
    );
    expect(href("CustomerRequest", "OWNER", "r1")).toBeNull(); // request no longer found
    expect(href("Widget", "OWNER")).toBeNull();
    expect(href("User", "OWNER", null)).toBeNull(); // failed sign-in, unknown email
  });

  it("only links pages the role may open", () => {
    expect(href("Product", "MANAGER")).toBe("/products/x1");
    expect(href("Sale", "MANAGER")).toBe("/sales/x1");
    expect(href("User", "MANAGER")).toBeNull();
    expect(href("Category", "MANAGER")).toBeNull();
    expect(href("Setting", "MANAGER")).toBeNull();
  });
});

describe("filters in the URL", () => {
  const today = "2026-12-03";
  it("keeps valid filters and drops invalid ones", () => {
    expect(
      parseAuditListParams(
        {
          from: "2026-12-01",
          to: "2026-12-02",
          user: "u1",
          action: "VOID",
          entity: "Sale",
          q: " R-2026 ",
          page: "2",
        },
        { today },
      ),
    ).toEqual({
      from: "2026-12-01",
      to: "2026-12-02",
      user: "u1",
      action: "VOID",
      entity: "Sale",
      q: "R-2026",
      page: 2,
    });
    expect(
      parseAuditListParams(
        { from: "2026-02-30", user: "a b", action: "DELETE", entity: "Secrets", page: "-1" },
        { today },
      ),
    ).toEqual({ from: "", to: "", user: "", action: "", entity: "", q: "", page: 1 });
  });

  it("round-trips through the query string", () => {
    expect(auditListQuery({ action: "LOGIN_FAILED", q: "x@y.com", page: 1 })).toBe(
      "?action=LOGIN_FAILED&q=x%40y.com",
    );
    expect(auditListQuery({ entity: "Product", page: 3 })).toBe("?entity=Product&page=3");
  });
});
