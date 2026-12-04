import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";
import { distantTimeZone } from "../support/business-clock";

import { e2eProducts, e2eUsers, E2E_PASSWORD } from "./fixtures";
import { signIn } from "./helpers";

/**
 * No React hydration errors on the main pages (#418 "server rendered text
 * didn't match the client", #423, #425…).
 *
 * The browser's clock is set an hour and a bit ahead of the server's and its
 * time zone is about half a day away from the business one (this run's
 * E2E_TIME_ZONE, tests/support/business-clock.ts), so anything that
 * reads the clock or the browser's zone while rendering produces different
 * text on the server and in the browser, every time — not only when a minute
 * happens to tick over between the HTML arriving and the page hydrating.
 *
 * One framework race is told apart and not counted (Next.js 15.5 / React 19):
 * when the browser is slow, React hydrates in several passes; Next's router
 * commits first and appends its <next-route-announcer> to <body>, and React,
 * reaching the end of <body> later, finds that extra element and reports an
 * element ("HTML") mismatch, then re-renders. It is recognised by comparing
 * the page as parsed from the server (at DOMContentLoaded) with what React
 * rendered after recovering: if the two element trees are identical once that
 * announcer is removed, our HTML matched and only the race happened. The
 * same slowness can make React start hydrating before the browser has parsed
 * the whole page; such an element mismatch gets one reload of the page and
 * fails if it happens again (our own mismatches happen every time). Any text
 * mismatch fails at once.
 */

test.use({
  timezoneId: distantTimeZone(process.env.E2E_TIME_ZONE ?? "Africa/Accra"),
  locale: "en-US",
});

const HYDRATION_ERROR =
  /hydrat|Minified React error #(418|423|425)\b|react\.dev\/errors\/(418|423|425)/i;
/** An element (not text) mismatch, minified or not. */
const ELEMENT_MISMATCH = /418\?args\[\]=HTML|server rendered HTML didn't match/;

type ProbeEntry = { message: string; frameworkRace: boolean };

/** Runs in every page before its scripts: records the parsed DOM and classifies #418s. */
function hydrationProbe() {
  const w = window as unknown as { __hydBefore?: string; __hydErrors?: ProbeEntry[] };
  w.__hydErrors = [];
  const elementTree = () => {
    const names: string[] = [];
    const walk = (el: Element) => {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "next-route-announcer") return;
      names.push(tag);
      for (const child of Array.from(el.children)) walk(child);
      names.push(`/${tag}`);
    };
    walk(document.body);
    return names.join(" ");
  };
  document.addEventListener("DOMContentLoaded", () => (w.__hydBefore = elementTree()), {
    once: true,
  });
  window.addEventListener(
    "error",
    (event) => {
      const message = String(event.message ?? "");
      if (!/418/.test(message)) return;
      const elementMismatch = /418\?args\[\]=HTML|server rendered HTML didn't match/.test(message);
      const before = w.__hydBefore;
      const after = elementTree();
      let detail = before === undefined ? "error before DOMContentLoaded" : "trees equal";
      if (before !== undefined && before !== after) {
        const x = before.split(" ");
        const y = after.split(" ");
        let i = 0;
        while (i < x.length && x[i] === y[i]) i++;
        detail = `differ at ${i}: before ${x.slice(i - 3, i + 5).join(" ")} | after ${y.slice(i - 3, i + 5).join(" ")}`;
      }
      w.__hydErrors!.push({
        message: `${message} [${detail}]`,
        frameworkRace: elementMismatch && before !== undefined && before === after,
      });
    },
    true,
  );
}

/** Collects hydration errors; framework races (see above) are logged, not counted. */
async function watchHydrationErrors(page: Page) {
  const errors: string[] = [];
  await page.addInitScript(hydrationProbe);
  page.on("console", (message) => {
    if (message.type() === "error" && HYDRATION_ERROR.test(message.text())) {
      if (ELEMENT_MISMATCH.test(message.text())) return; // classified by the probe
      errors.push(`${page.url()}: ${message.text().slice(0, 400)}`);
    }
  });
  page.on("pageerror", (error) => {
    if (HYDRATION_ERROR.test(error.message)) {
      if (ELEMENT_MISMATCH.test(error.message)) return; // classified by the probe
      errors.push(`${page.url()}: ${error.message.slice(0, 400)}`);
    }
  });
  /** Element mismatches on the current page that aren't the proven route-announcer race. */
  const unexplained = async () => {
    const entries = await page.evaluate(
      () => (window as unknown as { __hydErrors?: ProbeEntry[] }).__hydErrors ?? [],
    );
    const races = entries.filter((e) => e.frameworkRace).length;
    if (races > 0) {
      console.log(`[hydration] ${page.url()}: Next.js route-announcer race, not counted`);
    }
    return entries.filter((e) => !e.frameworkRace).map((e) => `${page.url()}: ${e.message}`);
  };
  /**
   * Opens a page and checks it. An element mismatch that can't be proven to
   * be the framework race (e.g. React started hydrating before the browser
   * had finished parsing the page) gets one reload: a mismatch caused by our
   * markup happens every time, a timing race doesn't come back.
   */
  const visit = async (path: string) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const first = await unexplained();
    if (first.length === 0) return;
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const again = await unexplained();
    if (again.length === 0) {
      console.log(`[hydration] ${first.join(" | ").slice(0, 300)} — not repeated on reload`);
    } else {
      errors.push(...again.map((e) => e.slice(0, 500)));
    }
  };
  return { errors, visit };
}

let prisma: PrismaClient;
test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("main pages hydrate without errors (Owner)", async ({ page }) => {
  test.setTimeout(120_000);
  const toaster = await prisma.product.findFirstOrThrow({
    where: { name: e2eProducts.toaster.name },
  });
  const stockIn = await prisma.stockIn.findFirstOrThrow({ orderBy: { receivedAt: "desc" } });
  const sale = await prisma.sale.findFirstOrThrow({ orderBy: { soldAt: "desc" } });

  await page.clock.install({ time: new Date(Date.now() + 65 * 60 * 1000) });
  const { errors, visit } = await watchHydrationErrors(page);
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);

  const paths = [
    "/dashboard",
    "/sales/new",
    "/sales",
    `/sales/${sale.id}`,
    "/products",
    `/products/${toaster.id}`,
    `/products/${toaster.id}/edit`,
    "/products/new",
    "/stock",
    "/stock/in",
    "/stock/in/new",
    `/stock/in/${stockIn.id}`,
    "/stock/adjustments",
    "/stock/movements",
    "/admin/settings",
    "/admin/users",
    "/admin/audit",
  ];
  for (const path of paths) {
    await visit(path);
  }
  expect(errors).toEqual([]);
});

test("New Sale and sales history hydrate without errors (Sales Staff)", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.now() + 65 * 60 * 1000) });
  const { errors, visit } = await watchHydrationErrors(page);
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  for (const path of ["/dashboard", "/sales/new", "/sales", "/products"]) {
    await visit(path);
  }
  expect(errors).toEqual([]);
});
