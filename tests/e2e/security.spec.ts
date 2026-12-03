import { PrismaClient } from "@prisma/client";
import { expect, test, type Page, type Request } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { SERVER_ACTION_TIMEOUT, signIn } from "./helpers";

/**
 * Task 10.2 — security checks against the production build: headers and the
 * nonce-based CSP (no violations, even on chart pages), session cookie flags,
 * a tampered session cookie, and server actions refusing a foreign Origin
 * (CSRF). Runs once (desktop project).
 */

let prisma: PrismaClient;
test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  await prisma.$disconnect();
});
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1280", "server behaviour, not layout");
});

/** CSP violations reported in the browser console while `work` runs. */
async function cspViolations(page: Page, work: () => Promise<void>) {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|violates the following/i.test(m.text())) violations.push(m.text());
  });
  await work();
  return violations;
}

test("security headers and a nonce-based CSP that the app keeps to", async ({ page }) => {
  const res = await page.goto("/login");
  const h = res!.headers();
  const csp = h["content-security-policy"]!;
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).not.toContain("unsafe-eval"); // production build
  for (const directive of [
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ]) {
    expect(csp).toContain(directive);
  }
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["permissions-policy"]).toContain("camera=()");
  expect(h["strict-transport-security"]).toContain("max-age=");

  // Every script on the page carries this response's nonce.
  const nonce = csp.match(/'nonce-([^']+)'/)![1];
  const scripts = await page
    .locator("script")
    .evaluateAll((els) => els.map((el) => (el as HTMLScriptElement).nonce));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.every((n) => n === nonce)).toBe(true);
  // A fresh nonce per request.
  const again = (await page.request.get("/login")).headers()["content-security-policy"]!;
  expect(again.match(/'nonce-([^']+)'/)![1]).not.toBe(nonce);

  // No violations while using the app, including Recharts charts and dialogs.
  const violations = await cspViolations(page, async () => {
    await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
    await expect(page).toHaveURL("/dashboard");
    await page.waitForLoadState("networkidle"); // dashboard cards and the revenue chart
    for (const path of [
      "/reports/best-sellers",
      "/reports/monthly-summary",
      "/products",
      "/sales/new",
    ]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
    }
  });
  expect(violations).toEqual([]);
});

test("session cookie: HttpOnly, SameSite=Lax; a tampered cookie is not accepted", async ({
  page,
  context,
}) => {
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const cookie = (await context.cookies()).find((c) => /session-token$/.test(c.name))!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  // Over plain http (this test server) it can't be Secure; on https Auth.js uses
  // the __Secure- prefixed, Secure cookie (docs/SECURITY_REVIEW.md).
  expect(cookie.secure).toBe(false);

  // Change one character of the encrypted token. A fresh browser context holds
  // only that cookie: in the old one, requests still in flight from the
  // dashboard could answer with a Set-Cookie and put the valid cookie back.
  const i = Math.floor(cookie.value.length / 2);
  const tampered =
    cookie.value.slice(0, i) + (cookie.value[i] === "A" ? "B" : "A") + cookie.value.slice(i + 1);
  const browser = context.browser()!;
  const fresh = await browser.newContext();
  await fresh.addCookies([{ ...cookie, value: tampered }]);
  const other = await fresh.newPage();
  expect(await (await other.request.get("/api/auth/session")).json()).toBeNull();
  await other.goto("/admin/users");
  await expect(other).toHaveURL(/\/login\?callbackUrl=/);
  await fresh.close();
});

test("server actions refuse a request from another site (CSRF); the same request from here works", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/sales/new");

  // Log a real request through the UI and capture the server action call.
  const tag = Date.now().toString(36);
  const original = `CSRF fan ${tag}`;
  let action: Request | undefined;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"] && r.postData()?.includes(original))
      action = r;
  });
  await page.getByRole("button", { name: "Customer asked for something we don't have?" }).click();
  const dialog = page.getByRole("dialog", { name: "Log a customer request" });
  await page.getByRole("combobox", { name: "What did the customer ask for?" }).fill(original);
  await dialog.getByRole("button", { name: "Save request" }).click();
  await expect(dialog).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  expect(action).toBeDefined();

  const replay = async (origin: string, item: string) => {
    const headers = { ...action!.headers() };
    for (const h of ["origin", "host", "content-length", "cookie"]) delete headers[h];
    return page.request.post(action!.url(), {
      headers: { ...headers, origin },
      data: action!.postData()!.replace(original, item),
    });
  };
  const count = (item: string) => prisma.customerRequest.count({ where: { itemName: item } });

  const fromElsewhere = `CSRF evil ${tag}`;
  const refused = await replay("https://evil.example", fromElsewhere);
  expect(refused.ok()).toBe(false);
  expect(await count(fromElsewhere)).toBe(0);

  // The replay itself is sound: from this site's own origin it goes through.
  const fromHere = `CSRF here ${tag}`;
  const accepted = await replay(new URL(page.url()).origin, fromHere);
  expect(accepted.ok()).toBe(true);
  expect(await count(fromHere)).toBe(1);
});
