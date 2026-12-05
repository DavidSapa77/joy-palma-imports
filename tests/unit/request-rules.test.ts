import { describe, expect, it } from "vitest";

import {
  cleanItemName,
  groupRequests,
  groupStatusSummary,
  emptyStatusCounts,
  expectedDateText,
  hasUnreadReply,
  inStockMessage,
  itemKey,
  REQUEST_STATUS_LABELS,
  requestStatusCondition,
  type GroupProduct,
  type RequestRowForGrouping,
} from "@/lib/request-rules";
import {
  logRequestSchema,
  parseRequestListParams,
  replyRequestSchema,
  requestInStockSchema,
  requestListQuery,
} from "@/lib/validators/request";

/** Customer request grouping and form rules (UI spec §4.12). */

let n = 0;
function row(
  itemName: string,
  overrides: Partial<RequestRowForGrouping> = {},
): RequestRowForGrouping {
  n += 1;
  return {
    id: `r${String(n).padStart(3, "0")}`,
    itemName,
    productId: null,
    quantityWanted: null,
    note: null,
    status: "PENDING",
    requestedAt: new Date(Date.UTC(2026, 10, n)),
    loggedByName: "Sam",
    ...overrides,
  };
}

const none = new Map<string, GroupProduct>();

describe("item names", () => {
  it("are stored trimmed with single spaces, and grouped case-insensitively", () => {
    expect(cleanItemName("  Rice   cooker \t")).toBe("Rice cooker");
    expect(itemKey(" rice Cooker ")).toBe("rice cooker");
    expect(itemKey("RICE COOKER")).toBe(itemKey("Rice cooker"));
  });
});

describe("groupRequests", () => {
  it('puts "Rice cooker", " rice Cooker" and "RICE  COOKER" in one group', () => {
    const groups = groupRequests(
      [
        row("Rice cooker", { quantityWanted: 2 }),
        row(" rice Cooker ", { quantityWanted: 1 }),
        row("RICE  COOKER"),
        row("Blender", { quantityWanted: 4 }),
      ],
      none,
    );
    expect(groups.map((g) => [g.itemName, g.times, g.quantityWanted])).toEqual([
      ["Rice cooker", 3, 3], // most requested first; three spellings tie → the earliest
      ["Blender", 1, 4],
    ]);
    expect(groups[0]!.key).toBe("text:rice cooker");
  });

  it("counts statuses, first and last dates; requests newest first", () => {
    const a = row("Fan", { status: "IN_STOCK" });
    const b = row("fan", { status: "PENDING" });
    const c = row("FAN ", { status: "COMING_SOON" });
    const [group] = groupRequests([a, c, b], none);
    expect(group).toMatchObject({
      times: 3,
      firstAt: a.requestedAt,
      lastAt: c.requestedAt,
      statusCounts: { PENDING: 1, REVIEWING: 0, COMING_SOON: 1, IN_STOCK: 1, NOT_AVAILABLE: 0 },
    });
    expect(group!.requests.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect(groupStatusSummary(group!.statusCounts)).toBe(
      "1 pending · 1 coming soon · 1 now in stock",
    );
    expect(groupStatusSummary({ ...emptyStatusCounts(), IN_STOCK: 2 })).toBe("Now in stock");
  });

  it("groups by linked product, and typed names matching that product join it", () => {
    const products = new Map<string, GroupProduct>([
      ["p1", { id: "p1", name: "Kettle 1.7L", quantityInStock: 0, isArchived: false }],
    ]);
    const groups = groupRequests(
      [
        row("Kettle 1.7L", { productId: "p1" }),
        row("old name of the kettle", { productId: "p1" }), // product renamed since
        row(" kettle 1.7l "), // free text, same name
        row("Kettle"), // different item
      ],
      products,
    );
    expect(groups.map((g) => [g.key, g.itemName, g.times, g.product?.id ?? null])).toEqual([
      ["product:p1", "Kettle 1.7L", 3, "p1"],
      ["text:kettle", "Kettle", 1, null],
    ]);
  });

  it("names a free-text group after its most used spelling", () => {
    const [group] = groupRequests([row("solar FAN"), row("Solar fan"), row("Solar  fan ")], none);
    expect(group!.itemName).toBe("Solar fan");
  });

  it("orders equally requested items by the most recent request", () => {
    const groups = groupRequests([row("Older"), row("Newer")], none);
    expect(groups.map((g) => g.itemName)).toEqual(["Newer", "Older"]);
  });
});

describe("logRequestSchema", () => {
  it("needs a product or a typed item; trims; optional quantity and note", () => {
    expect(logRequestSchema.safeParse({ itemName: "   " }).success).toBe(false);
    expect(logRequestSchema.parse({ itemName: "  Solar fan " })).toEqual({
      productId: null,
      itemName: "Solar fan",
      quantityWanted: null,
      note: null,
    });
    expect(logRequestSchema.parse({ productId: "p1", quantityWanted: 3, note: " blue " })).toEqual({
      productId: "p1",
      itemName: "",
      quantityWanted: 3,
      note: "blue",
    });
    expect(logRequestSchema.safeParse({ itemName: "x", quantityWanted: 0 }).success).toBe(false);
    expect(logRequestSchema.safeParse({ itemName: "x", quantityWanted: 1.5 }).success).toBe(false);
    expect(logRequestSchema.safeParse({ itemName: "x".repeat(121) }).success).toBe(false);
  });
});

describe("request list params", () => {
  const today = { today: "2026-12-01" };
  it("reads filters and drops bad ones (dates via the shared parser)", () => {
    expect(
      parseRequestListParams(
        { from: "2026-11-01", status: "IN_STOCK", catalogue: "out", page: "2" },
        today,
      ),
    ).toEqual({
      from: "2026-11-01",
      to: "",
      status: "IN_STOCK",
      catalogue: "out",
      page: 2,
      item: "",
      by: "",
      request: "",
    });
    expect(
      parseRequestListParams({ from: "2026-02-30", status: "LOST", catalogue: "maybe" }, today),
    ).toEqual({
      from: "",
      to: "",
      status: "",
      catalogue: "",
      page: 1,
      item: "",
      by: "",
      request: "",
    });
    // Old status names in saved links are ignored; OPEN means "Still open".
    expect(parseRequestListParams({ status: "FULFILLED" }, today).status).toBe("");
    expect(parseRequestListParams({ status: "OPEN" }, today).status).toBe("OPEN");
    // One request (dashboard alert).
    expect(parseRequestListParams({ request: "ckreq_1" }, today).request).toBe("ckreq_1");
    expect(parseRequestListParams({ request: "../x" }, today).request).toBe("");
    expect(requestListQuery({ request: "ckreq_1" })).toBe("?request=ckreq_1");
    // Requests logged by one person (from the Staff page); anything odd is ignored.
    expect(parseRequestListParams({ by: "cku1abc_2-x" }, today).by).toBe("cku1abc_2-x");
    expect(parseRequestListParams({ by: "a b" }, today).by).toBe("");
    expect(parseRequestListParams({ by: "x".repeat(65) }, today).by).toBe("");
    expect(requestListQuery({ by: "u1", status: "OPEN" })).toBe("?status=OPEN&by=u1");
    // One item's group (from the Most Requested report); anything else is ignored.
    expect(parseRequestListParams({ item: "text:rice cooker" }, today).item).toBe(
      "text:rice cooker",
    );
    expect(parseRequestListParams({ item: "product:abc123" }, today).item).toBe("product:abc123");
    expect(parseRequestListParams({ item: "rice cooker" }, today).item).toBe("");
    expect(parseRequestListParams({ item: "text:" }, today).item).toBe("");
    expect(requestListQuery({ item: "text:rice cooker", status: "OPEN" })).toBe(
      "?status=OPEN&item=text%3Arice+cooker",
    );
    expect(requestListQuery({ status: "OPEN", catalogue: "in", page: 1 })).toBe(
      "?status=OPEN&catalogue=in",
    );
  });
});

describe("statuses and replies (client decision, Dec 2026)", () => {
  it("use plain words", () => {
    expect(REQUEST_STATUS_LABELS).toEqual({
      PENDING: "Pending",
      REVIEWING: "Being reviewed",
      COMING_SOON: "Coming soon",
      IN_STOCK: "Now in stock",
      NOT_AVAILABLE: "Not available",
    });
  });

  it('"Still open" is pending, being reviewed and coming soon', () => {
    expect(requestStatusCondition("OPEN")).toEqual({
      in: ["PENDING", "REVIEWING", "COMING_SOON"],
    });
    expect(requestStatusCondition("NOT_AVAILABLE")).toBe("NOT_AVAILABLE");
  });

  it("a reply needs a status and a short message; the date only counts for Coming soon", () => {
    const ok = replyRequestSchema.parse({
      requestIds: ["r1", "r1", "r2"],
      status: "COMING_SOON",
      message: "  Arriving 12 Dec ",
      expectedDate: "2026-12-12",
    });
    expect(ok).toEqual({
      requestIds: ["r1", "r2"],
      status: "COMING_SOON",
      message: "Arriving 12 Dec",
      expectedDate: "2026-12-12",
    });
    expect(
      replyRequestSchema.parse({
        requestIds: ["r1"],
        status: "NOT_AVAILABLE",
        message: "Sorry",
        expectedDate: "2026-12-12",
      }).expectedDate,
    ).toBeNull();
    const bad = replyRequestSchema.safeParse({
      requestIds: ["r1"],
      status: "IN_STOCK",
      message: " ",
      expectedDate: "2026-02-30",
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      "expectedDate",
      "message",
      "status",
    ]);
  });

  it("Now in stock takes a quantity arriving (blank = already on the shelf) and the price", () => {
    expect(
      requestInStockSchema.parse({
        requestIds: ["r1"],
        productId: "p1",
        quantity: "",
        sellingPrice: "1,250",
      }),
    ).toMatchObject({ quantity: 0, sellingPrice: 125_000 });
    expect(
      requestInStockSchema.safeParse({
        requestIds: ["r1"],
        productId: "p1",
        quantity: "-2",
        sellingPrice: "10",
      }).success,
    ).toBe(false);
  });

  it("the automatic message, unread replies and expected dates", () => {
    expect(inStockMessage("Air fryer", 6, "₵850.00")).toBe(
      "Air fryer is now in stock — 6 available at ₵850.00. You can start selling it.",
    );
    const at = new Date("2026-12-05T10:00:00Z");
    expect(hasUnreadReply({ lastReplyAt: null, replyReadAt: null })).toBe(false);
    expect(hasUnreadReply({ lastReplyAt: at, replyReadAt: null })).toBe(true);
    expect(hasUnreadReply({ lastReplyAt: at, replyReadAt: new Date(at.getTime() - 1) })).toBe(true);
    expect(hasUnreadReply({ lastReplyAt: at, replyReadAt: at })).toBe(false);
    expect(expectedDateText(new Date("2026-12-12T00:00:00Z"))).toBe("12 Dec 2026");
    expect(Object.values(emptyStatusCounts())).toEqual([0, 0, 0, 0, 0]);
  });
});
