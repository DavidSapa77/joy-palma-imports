import { describe, expect, it, vi } from "vitest";

import { makeFormatters } from "@/lib/formatters";
import { createCategorySchema } from "@/lib/validators/categories";
import { isValidTimeZone, settingsSchema, type SettingsInput } from "@/lib/validators/settings";

vi.mock("server-only", () => ({}));
const { sniffImage } = await import("@/server/settings/logo-storage");

const valid: SettingsInput = {
  businessName: "Joy Palma Imports Limited",
  logoUrl: "",
  address: "Spintex Road, Accra",
  phone: "+233 24 123 4567",
  email: "Shop@JoyPalma.example",
  timeZone: "Africa/Accra",
  defaultLowStockThreshold: "5",
  importLeadTimeDays: "90",
  receiptFooter: "  Thank you!  ",
};

const errorsFor = (input: Partial<SettingsInput>) => {
  const result = settingsSchema.safeParse({ ...valid, ...input });
  return result.success
    ? {}
    : Object.fromEntries(result.error.issues.map((i) => [i.path[0], i.message]));
};

describe("settings validation", () => {
  it("accepts and normalises a valid form", () => {
    expect(settingsSchema.parse(valid)).toEqual({
      businessName: "Joy Palma Imports Limited",
      logoUrl: null,
      address: "Spintex Road, Accra",
      phone: "+233 24 123 4567",
      email: "shop@joypalma.example",
      timeZone: "Africa/Accra",
      defaultLowStockThreshold: 5,
      importLeadTimeDays: 90,
      receiptFooter: "Thank you!",
    });
  });

  it("turns empty optional fields into null", () => {
    const parsed = settingsSchema.parse({
      ...valid,
      address: " ",
      phone: "",
      email: "",
      receiptFooter: "",
    });
    expect(parsed).toMatchObject({ address: null, phone: null, email: null, receiptFooter: null });
  });

  it.each<[Partial<SettingsInput>, string]>([
    [{ businessName: "  " }, "businessName"],
    [{ businessName: "x".repeat(101) }, "businessName"],
    [{ timeZone: "Mars/Olympus_Mons" }, "timeZone"],
    [{ defaultLowStockThreshold: "-1" }, "defaultLowStockThreshold"],
    [{ defaultLowStockThreshold: "2.5" }, "defaultLowStockThreshold"],
    [{ defaultLowStockThreshold: "lots" }, "defaultLowStockThreshold"],
    [{ defaultLowStockThreshold: "100001" }, "defaultLowStockThreshold"],
    [{ importLeadTimeDays: "6" }, "importLeadTimeDays"],
    [{ importLeadTimeDays: "366" }, "importLeadTimeDays"],
    [{ importLeadTimeDays: "45.5" }, "importLeadTimeDays"],
    [{ importLeadTimeDays: "" }, "importLeadTimeDays"],
    [{ phone: "call me" }, "phone"],
    [{ email: "not-an-email" }, "email"],
    [{ receiptFooter: "x".repeat(301) }, "receiptFooter"],
    [{ address: "x".repeat(201) }, "address"],
  ])("rejects %j", (input, field) => {
    expect(Object.keys(errorsFor(input))).toEqual([field]);
  });

  it("accepts our own uploaded logo paths and https links only", () => {
    const ok = [
      "/files/logo/logo-0123456789abcdef01234567.png",
      "https://cdn.example.com/logo.webp",
    ];
    for (const logoUrl of ok) expect(errorsFor({ logoUrl })).toEqual({});
    const bad = [
      "http://cdn.example.com/logo.png",
      "javascript:alert(1)",
      "/files/logo/../../.env",
      "/etc/passwd",
      "data:image/png;base64,AAAA",
      'https://x.example/"><script>',
    ];
    for (const logoUrl of bad) expect(Object.keys(errorsFor({ logoUrl }))).toEqual(["logoUrl"]);
  });

  it("has no currency: any currency sent is dropped, never saved", () => {
    expect(Object.keys(settingsSchema.shape)).not.toContain("currencyCode");
    expect(Object.keys(settingsSchema.shape)).not.toContain("currencySymbol");
    const parsed = settingsSchema.parse({ ...valid, currencyCode: "USD", currencySymbol: "$" });
    expect(parsed).not.toHaveProperty("currencyCode");
    expect(parsed).not.toHaveProperty("currencySymbol");
  });

  it("knows real time zones", () => {
    expect(isValidTimeZone("Africa/Accra")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Nowhere/Land")).toBe(false);
  });
});

describe("formatters bound to settings", () => {
  it("use the time zone; money is always in cedis (₵)", () => {
    const at = new Date("2026-11-22T23:30:00Z");
    const accra = makeFormatters({ timeZone: "Africa/Accra" });
    const ny = makeFormatters({ timeZone: "America/New_York" });
    expect(accra.money(125_000)).toBe("₵1,250.00");
    expect(ny.money(125_000)).toBe("₵1,250.00");
    // Even an old settings object that still carries another currency.
    const old = { timeZone: "Africa/Accra", currencySymbol: "$" } as { timeZone: string };
    expect(makeFormatters(old).money(500)).toBe("₵5.00");
    expect(accra.dateTime(at)).toBe("22 Nov 2026, 23:30");
    expect(ny.dateTime(at)).toBe("22 Nov 2026, 18:30");
    expect(ny.date(new Date("2026-11-23T02:00:00Z"))).toBe("22 Nov 2026");
  });
});

describe("category names", () => {
  it("trims and collapses spaces, max 60", () => {
    expect(createCategorySchema.parse({ name: "  Rice   Cookers " })).toEqual({
      name: "Rice Cookers",
    });
    expect(createCategorySchema.safeParse({ name: "   " }).success).toBe(false);
    expect(createCategorySchema.safeParse({ name: "x".repeat(61) }).success).toBe(false);
  });
});

describe("logo file sniffing", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

  it("recognises PNG, JPEG and WebP by content", () => {
    expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.ext).toBe("png");
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0))?.ext).toBe("jpg");
    expect(sniffImage(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))?.ext).toBe(
      "webp",
    );
  });

  it("refuses SVG, HTML and anything else", () => {
    const text = (s: string) => new TextEncoder().encode(s);
    expect(sniffImage(text('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBeNull();
    expect(sniffImage(text("<!doctype html>"))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});
