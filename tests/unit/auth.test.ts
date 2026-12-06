import type { Session } from "next-auth";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { redactSecrets, REDACTED } from "@/lib/audit";
import { authConfig, SESSION_MAX_AGE_SECONDS } from "@/lib/auth.config";
import {
  loginSchema,
  requestOrigin,
  safeCallbackUrl,
  setPasswordSchema,
} from "@/lib/validators/auth";
import { roleAccess } from "@/lib/permissions";

describe("loginSchema", () => {
  it("lower-cases and trims the email", () => {
    expect(loginSchema.parse({ email: "  Joy@Example.COM ", password: "x" })).toEqual({
      email: "joy@example.com",
      password: "x",
    });
  });

  it("rejects empty or malformed input", () => {
    expect(loginSchema.safeParse({ email: "not-an-email", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "joy@example.com", password: "" }).success).toBe(false);
    expect(loginSchema.safeParse({}).success).toBe(false);
  });
});

describe("setPasswordSchema", () => {
  const parse = (newPassword: string, confirmPassword = newPassword) =>
    setPasswordSchema.safeParse({ newPassword, confirmPassword });

  it("needs at least 10 characters", () => {
    expect(parse("123456789").success).toBe(false);
    expect(parse("1234567890").success).toBe(true);
  });

  it("needs a matching confirmation", () => {
    const result = parse("1234567890", "1234567899");
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["confirmPassword"]);
  });

  it("caps the length", () => {
    expect(parse("x".repeat(129)).success).toBe(false);
  });
});

describe("safeCallbackUrl", () => {
  const LAN = "http://192.168.100.7:3000";

  it.each([
    ["/sales", "/sales"],
    ["/sales/new?x=1#top", "/sales/new?x=1#top"],
  ])("relative %s → %s", (input, expected) => {
    expect(safeCallbackUrl(input)).toBe(expected);
    expect(safeCallbackUrl(input, "/", LAN)).toBe(expected);
  });

  it("accepts an absolute URL only on the request's own origin, reduced to its path", () => {
    expect(safeCallbackUrl(`${LAN}/products?q=a`, "/", LAN)).toBe("/products?q=a");
    expect(safeCallbackUrl("http://localhost:3000/products", "/", "http://localhost:3000")).toBe(
      "/products",
    );
  });

  it.each([
    "http://localhost:3000/dashboard", // the server's own name, seen from a phone on the LAN
    "http://0.0.0.0:3000/dashboard", // the dev server's bind address
    "https://192.168.100.7:3000/dashboard", // other scheme
    "http://192.168.100.7:3001/dashboard", // other port
    "https://evil.example/phish",
  ])("refuses other origins: %s", (input) => {
    expect(safeCallbackUrl(input, "/dashboard", LAN)).toBe("/dashboard");
  });

  it("refuses absolute URLs when the request origin is unknown", () => {
    expect(safeCallbackUrl(`${LAN}/sales`)).toBe("/");
  });

  it.each([
    undefined,
    "",
    "sales",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "data:text/html,hi",
    "/login",
    "/login?callbackUrl=/x",
    "/api/auth/signout",
    "/ok\r\nSet-Cookie: x",
    42,
  ])("rejects %j", (input) => {
    expect(safeCallbackUrl(input, "/", LAN)).toBe("/");
  });

  it("takes the first of repeated query values", () => {
    expect(safeCallbackUrl(["/a", "/b"])).toBe("/a");
  });
});

describe("requestOrigin", () => {
  const h = (init: Record<string, string>) => new Headers(init);

  it("is the host the browser used", () => {
    expect(requestOrigin(h({ host: "192.168.100.7:3000" }))).toBe("http://192.168.100.7:3000");
    expect(requestOrigin(h({ host: "localhost:3000" }))).toBe("http://localhost:3000");
  });

  it("follows a proxy's forwarded host and protocol", () => {
    expect(
      requestOrigin(
        h({
          host: "internal:3000",
          "x-forwarded-host": "shop.example",
          "x-forwarded-proto": "https",
        }),
      ),
    ).toBe("https://shop.example");
  });

  it.each([
    {},
    { host: "evil.example/x" },
    { host: "a@b" },
    { host: "ok", "x-forwarded-proto": "ftp" },
  ])("is null for missing or odd headers: %j", (init) => {
    expect(requestOrigin(h(init as Record<string, string>))).toBeNull();
  });
});

describe("redactSecrets", () => {
  it("redacts secret-looking keys at any depth", () => {
    expect(
      redactSecrets({
        email: "a@b.c",
        password: "p",
        passwordHash: "h",
        newPassword: "n",
        nested: { authToken: "t", apiSecret: "s", ok: 1 },
        list: [{ confirmPassword: "c" }],
        passwordChanged: true,
        mustChangePassword: true,
      }),
    ).toEqual({
      email: "a@b.c",
      password: REDACTED,
      passwordHash: REDACTED,
      newPassword: REDACTED,
      nested: { authToken: REDACTED, apiSecret: REDACTED, ok: 1 },
      list: [{ confirmPassword: REDACTED }],
      passwordChanged: true,
      mustChangePassword: true,
    });
  });
});

describe("session settings", () => {
  it("expires after 12 hours of inactivity (PRD F1)", () => {
    expect(SESSION_MAX_AGE_SECONDS).toBe(43_200);
    expect(authConfig.session).toEqual({ strategy: "jwt", maxAge: 43_200 });
  });
});

describe("route protection (authorized callback)", () => {
  const user = (mustChangePassword: boolean): Session => ({
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: { id: "u1", name: "Ama", email: "a@b.c", ...roleAccess("SALES"), mustChangePassword },
  });
  const check = (path: string, session: Session | null) =>
    authConfig.callbacks.authorized({
      auth: session,
      request: new NextRequest(new URL(path, "http://localhost:3000")),
    });
  const location = (result: ReturnType<typeof check>) =>
    result instanceof Response ? new URL(result.headers.get("location")!).pathname : result;

  it("sends signed-out users to the login page with a relative callback", () => {
    for (const [path, callback] of [
      ["/", "/"],
      ["/set-password", "/set-password"],
      ["/products?q=rice&page=2", "/products?q=rice&page=2"],
    ] as const) {
      const result = check(path, null);
      expect(result).toBeInstanceOf(Response);
      const target = new URL((result as Response).headers.get("location")!);
      expect(target.pathname).toBe("/login");
      // A path, never "http://localhost:3000/…" (the server's own name).
      expect(target.searchParams.get("callbackUrl")).toBe(callback);
    }
    expect(check("/login", null)).toBe(true);
  });

  it("forces users who must change their password to /set-password", () => {
    expect(location(check("/", user(true)))).toBe("/set-password");
    expect(location(check("/sales", user(true)))).toBe("/set-password");
    expect(check("/login", user(true))).toBe(true); // the login page itself sends them on
    expect(check("/set-password", user(true))).toBe(true);
  });

  it("lets signed-in users through and away from /login", () => {
    expect(check("/", user(false))).toBe(true);
    // /login always renders; the page redirects using the re-checked session.
    expect(check("/login", user(false))).toBe(true);
  });

  it("lets a sign-in form POST through even when already signed in (second tab)", () => {
    const post = authConfig.callbacks.authorized({
      auth: user(false),
      request: new NextRequest(new URL("/login", "http://localhost:3000"), { method: "POST" }),
    });
    expect(post).toBe(true);
  });

  it("leaves permissions to the pages: no role check in the middleware (Task 9.3)", () => {
    // The edge token can be stale (a permission given or taken away a moment
    // ago), so pages check with guardRoute() against the re-read session
    // (tests/unit/route-guards.test.ts makes sure every restricted page does).
    for (const path of [
      "/admin",
      "/admin/users",
      "/stock",
      "/stock/in",
      "/reports",
      "/dashboard",
    ]) {
      expect(check(path, user(false)), path).toBe(true);
    }
  });
});
