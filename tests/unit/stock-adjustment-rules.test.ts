import { describe, expect, it } from "vitest";

import { formatChange, MOVEMENT_LABELS, REASON_LABELS } from "@/lib/stock-adjustment-rules";

describe("stock history labels", () => {
  it("formats changes with a sign", () => {
    expect(formatChange(3)).toBe("+3");
    expect(formatChange(-2)).toBe("−2");
    expect(formatChange(0)).toBe("0");
  });

  it("labels every movement type and adjustment reason", () => {
    expect(MOVEMENT_LABELS.STOCK_IN).toBeTruthy();
    expect(Object.values(REASON_LABELS).every(Boolean)).toBe(true);
  });
});
