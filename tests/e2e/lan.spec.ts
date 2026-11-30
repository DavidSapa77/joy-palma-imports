import { networkInterfaces } from "node:os";

import { expect, test, type Page } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { SIGNED_IN_TIMEOUT } from "./helpers";

/**
 * Opening the app from another device on the network (a phone on the same
 * Wi-Fi): every sign-in redirect must stay on the address the browser used,
 * never send it to the server's own "localhost".
 *
 * Uses this machine's LAN IPv4 address. Without one (e.g. a CI box), 127.0.0.1
 * still checks the rule: it is a different host from the "localhost" baseURL.
 */
function lanAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "127.0.0.1";
}

/** The app on this machine's LAN address, same port as the test server. */
const lanOrigin = (baseURL: string | undefined) =>
  `http://${lanAddress()}:${new URL(baseURL ?? "http://localhost:3100").port}`;

async function signInHere(page: Page) {
  await page.getByLabel("Email address").fill(e2eUsers.role("OWNER"));
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("sign-in from the LAN address stays on that address", async ({ page, baseURL }) => {
  const origin = lanOrigin(baseURL);

  // A protected page → login with a relative callback, on the same host.
  await page.goto(`${origin}/products?q=rice`);
  await expect(page).toHaveURL(`${origin}/login?callbackUrl=%2Fproducts%3Fq%3Drice`);
  await signInHere(page);
  await expect(page).toHaveURL(`${origin}/products?q=rice`, { timeout: SIGNED_IN_TIMEOUT });

  // Signed in: /login sends you home, still on the LAN address.
  await page.goto(`${origin}/login`);
  await expect(page).toHaveURL(`${origin}/dashboard`);
});

test("signing in on the LAN login page lands on /dashboard at that address", async ({
  page,
  baseURL,
}) => {
  const origin = lanOrigin(baseURL);
  await page.goto(`${origin}/login`);
  await signInHere(page);
  await expect(page).toHaveURL(`${origin}/dashboard`, { timeout: SIGNED_IN_TIMEOUT });
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
});

test("a callback pointing at another host is ignored", async ({ page, baseURL }) => {
  const origin = lanOrigin(baseURL);
  // e.g. an old link carrying the server's own name, or someone else's site.
  await page.goto(
    `${origin}/login?callbackUrl=${encodeURIComponent(`http://localhost:${new URL(origin).port}/sales`)}`,
  );
  await signInHere(page);
  await expect(page).toHaveURL(`${origin}/dashboard`, { timeout: SIGNED_IN_TIMEOUT });
});
