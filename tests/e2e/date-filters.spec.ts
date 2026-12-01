import { expect, test } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, signIn } from "./helpers";

/**
 * Every list with a date filter shares one parser (lib/date-filter.ts): an
 * impossible date, a reversed range or a future-only range is ignored and the
 * date filter reset — the page never crashes.
 */

const LISTS = ["/stock/in", "/stock/adjustments", "/stock/movements", "/sales", "/requests"];

const BAD_QUERIES = [
  "from=2026-02-30",
  "from=2026-11-30&to=2026-11-01",
  "from=2999-01-01",
  "to=2026-13-45",
];

test("lists ignore bad date filters instead of crashing", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  for (const path of LISTS) {
    for (const query of BAD_QUERIES) {
      const response = await page.goto(`${path}?${query}`);
      expect(response?.status(), `${path}?${query}`).toBe(200);
      await expect(page.getByLabel("From", { exact: true }), `${path}?${query}`).toHaveValue("");
      await expect(page.getByLabel("To", { exact: true }), `${path}?${query}`).toHaveValue("");
    }
    await expectNoHorizontalScroll(page);
  }
});

test("a valid date filter is kept", async ({ page }) => {
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  for (const path of LISTS) {
    await page.goto(`${path}?from=2026-01-01&to=2026-01-31`);
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-01-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-01-31");
  }
});
