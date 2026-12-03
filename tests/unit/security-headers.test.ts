import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, staticSecurityHeaders } from "@/lib/security-headers";

/** Task 10.2: the CSP and static headers (built per request / in next.config.ts). */

describe("Content-Security-Policy", () => {
  const prod = contentSecurityPolicy("abc123");
  const dev = contentSecurityPolicy("abc123", { dev: true });
  const directive = (csp: string, name: string) =>
    csp.split("; ").find((d) => d.startsWith(`${name} `));

  it("allows scripts only with this request's nonce (plus what they load)", () => {
    expect(directive(prod, "script-src")).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(prod).not.toContain("unsafe-eval");
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'"); // React Refresh in next dev
  });

  it("can't be framed, has no plugins, keeps forms and <base> on this site", () => {
    for (const d of [
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "default-src 'self'",
    ]) {
      expect(prod).toContain(d);
    }
  });

  it("allows inline styles (React/Recharts style attributes) but no script nonce in style-src", () => {
    expect(directive(prod, "style-src")).toBe("style-src 'self' 'unsafe-inline'");
  });

  it("websockets only in development (hot reload)", () => {
    expect(directive(prod, "connect-src")).toBe("connect-src 'self'");
    expect(directive(dev, "connect-src")).toContain("ws:");
  });
});

describe("static headers", () => {
  const keys = (production: boolean) =>
    Object.fromEntries(staticSecurityHeaders({ production }).map((h) => [h.key, h.value]));

  it("deny framing and sniffing, limit referrers and browser features", () => {
    expect(keys(false)).toMatchObject({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    expect(keys(false)["Permissions-Policy"]).toContain("camera=()");
  });

  it("HSTS only in production", () => {
    expect(keys(true)["Strict-Transport-Security"]).toBe("max-age=63072000; includeSubDomains");
    expect(keys(false)).not.toHaveProperty("Strict-Transport-Security");
  });
});
