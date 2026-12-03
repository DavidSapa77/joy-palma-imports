import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eProducts, e2eUsers, E2E_PASSWORD } from "./fixtures";
import { signIn } from "./helpers";

/**
 * Layout pass (Task 9.2, UI spec §6–§7): every page at 360, 390, 768 and
 * 1280px — no sideways scrolling, every visible control labelled, touch
 * targets ≥ 44px under 640px, and nothing hidden behind the fixed bottom bars
 * (bottom nav, New Sale summary). Runs once (desktop project) and sets the
 * width itself.
 */

const WIDTHS = [360, 390, 768, 1280] as const;
const REPORTS = [
  "best-sellers",
  "slow-movers",
  "monthly-summary",
  "seasonality",
  "categories",
  "most-requested",
  "restock-suggestions",
  "staff-activity",
];

/** Problems on the current page at the current width (empty = fine). */
async function layoutIssues(page: Page, width: number): Promise<string[]> {
  return page.evaluate((w) => {
    const out: string[] = [];
    const de = document.documentElement;
    const visible = (el: Element) => {
      const b = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40)}"`;

    if (de.scrollWidth > de.clientWidth + 1) {
      const wide = [...document.querySelectorAll("main *")]
        .filter((el) => el.getBoundingClientRect().right > de.clientWidth + 1 && visible(el))
        .slice(0, 2)
        .map(describe);
      out.push(`sideways scroll (${de.scrollWidth}px > ${de.clientWidth}px): ${wide.join(", ")}`);
    }

    const named = (el: Element) => {
      if (["aria-label", "aria-labelledby", "title"].some((a) => el.getAttribute(a))) return true;
      if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return true;
      if (el.closest("label")) return true;
      return (
        ["button", "a", "summary"].includes(el.tagName.toLowerCase()) && !!el.textContent?.trim()
      );
    };
    for (const el of document.querySelectorAll(
      "input:not([type=hidden]), select, textarea, button, [role=combobox], [role=checkbox], [role=switch]",
    )) {
      if (!visible(el) || el.closest("[aria-hidden=true]")) continue;
      if (!named(el)) out.push(`unlabelled ${describe(el)} ${el.outerHTML.slice(0, 80)}`);
    }

    if (w < 640) {
      const seen = new Set<string>();
      for (const el of document.querySelectorAll(
        "a[href], button:not([role=checkbox]):not([role=switch]), input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, summary, [role=tab], [role=combobox]",
      )) {
        if (!visible(el) || el.closest("[aria-hidden=true], .sr-only")) continue;
        const h = el.getBoundingClientRect().height;
        const key = `${describe(el)} is ${Math.round(h)}px tall`;
        if (h < 43.5 && !seen.has(key)) {
          seen.add(key);
          out.push(`small touch target: ${key}`);
        }
      }
      // A checkbox or switch counts with its label row.
      for (const el of document.querySelectorAll(
        "[role=checkbox], [role=switch], input[type=checkbox]",
      )) {
        // Radix renders a hidden native input next to each switch/checkbox for forms.
        if (!visible(el) || el.closest("[aria-hidden=true]")) continue;
        const label =
          el.closest("label") ??
          (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
        const h = Math.max(
          el.getBoundingClientRect().height,
          label?.getBoundingClientRect().height ?? 0,
        );
        if (h < 43.5) out.push(`small touch target: checkbox ${el.id} is ${Math.round(h)}px tall`);
      }
    }

    // Scrolled to the bottom, nothing visible may sit behind a fixed bottom bar.
    window.scrollTo(0, de.scrollHeight);
    const bars = [...document.querySelectorAll("body *")].filter((el) => {
      if (getComputedStyle(el).position !== "fixed" || !visible(el)) return false;
      const b = el.getBoundingClientRect();
      return b.bottom >= innerHeight - 2 && b.top > innerHeight / 2 && b.width > innerWidth / 2;
    });
    if (bars.length > 0) {
      const top = Math.min(...bars.map((b) => b.getBoundingClientRect().top));
      // What of an element is really on screen: clipped by scrolling / overflow-hidden ancestors.
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        let top = r.top;
        let bottom = r.bottom;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.overflowY !== "visible" || s.overflowX !== "visible") {
            const pr = p.getBoundingClientRect();
            top = Math.max(top, pr.top);
            bottom = Math.min(bottom, pr.bottom);
          }
        }
        return { top, bottom: Math.min(bottom, innerHeight) };
      };
      const hidden = [...document.querySelectorAll("main *")].filter((el) => {
        if (!visible(el) || el.closest(".sr-only") || el.children.length > 0) return false;
        if (bars.some((bar) => bar.contains(el))) return false;
        const { top: t, bottom: b } = shown(el);
        return b - t > 1 && b > top + 1;
      });
      const where = (el: Element) => {
        const host = el.closest("[data-testid], [aria-label], li, section, form");
        const b = el.getBoundingClientRect();
        return `${describe(el)} in ${host ? describe(host).slice(0, 50) : "?"} (${Math.round(b.top)}–${Math.round(b.bottom)}, bar at ${Math.round(top)})`;
      };
      if (hidden.length > 0)
        out.push(`behind the bottom bar: ${hidden.slice(0, 2).map(where).join("; ")}`);
    }
    window.scrollTo(0, 0);
    return out;
  }, width);
}

async function checkPages(browser: Browser, email: string, paths: string[]) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const problems: string[] = [];
  for (const path of paths) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const response = await page.goto(path);
      expect(response?.status(), path).toBeLessThan(400);
      await page.waitForLoadState("networkidle");
      for (const issue of await layoutIssues(page, width))
        problems.push(`${path} @${width}px: ${issue}`);
    }
  }
  await context.close();
  expect(problems, problems.join("\n")).toEqual([]);
}

let ids: { product: string; sale: string; stockIn: string; salesUser: string };

test.beforeAll(async () => {
  const prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
  const product = await prisma.product.findFirstOrThrow({
    where: { name: e2eProducts.toaster.name },
    select: { id: true },
  });
  const sale = await prisma.sale.findFirstOrThrow({
    where: { items: { some: { productId: product.id } } },
    orderBy: { soldAt: "desc" },
    select: { id: true },
  });
  const stockIn = await prisma.stockIn.findFirstOrThrow({
    where: { items: { some: { productId: product.id } } },
    select: { id: true },
  });
  const salesUser = await prisma.user.findUniqueOrThrow({
    where: { email: e2eUsers.role("SALES") },
    select: { id: true },
  });
  ids = { product: product.id, sale: sale.id, stockIn: stockIn.id, salesUser: salesUser.id };
  await prisma.$disconnect();
});

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1280", "sets every width itself");
  test.setTimeout(240_000);
});

test("Owner: every page at 360, 390, 768 and 1280px", async ({ browser }) => {
  await checkPages(browser, e2eUsers.role("OWNER"), [
    "/dashboard",
    "/sales/new",
    "/sales",
    `/sales/${ids.sale}`,
    "/products",
    `/products/${ids.product}`,
    "/products/new",
    `/products/${ids.product}/edit`,
    "/stock/in",
    "/stock/in/new",
    `/stock/in/${ids.stockIn}`,
    "/stock/adjustments",
    "/stock/movements",
    "/requests",
    "/reports",
    ...REPORTS.map((r) => `/reports/${r}`),
    "/admin/users",
    `/admin/users/${ids.salesUser}/permissions`,
    "/admin/categories",
    "/admin/settings",
    "/admin/audit",
    "/account",
  ]);
});

test("Sales Staff and Viewer: their pages at every width", async ({ browser }) => {
  await checkPages(browser, e2eUsers.role("SALES"), [
    "/dashboard",
    "/sales/new",
    "/sales",
    "/products",
    `/products/${ids.product}`,
    "/requests",
    "/account",
  ]);
  await checkPages(browser, e2eUsers.role("VIEWER"), ["/dashboard", "/sales", "/stock/in"]);
});
