import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { ruleFor } from "@/lib/routes";

/**
 * The middleware no longer checks permissions (its edge token can be stale
 * after a permission override changes, Task 9.3), so every page the route
 * rules restrict must check itself against the re-read session:
 * - a page: guardRoute() in the page or in a layout above it;
 * - a route handler (CSV exports): requirePermission().
 */

const APP = join(process.cwd(), "src", "app", "(app)");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** URL of a page/route file: route groups dropped, [param] → a sample value. */
function urlOf(file: string): string {
  const parts = relative(APP, file).split(sep).slice(0, -1);
  const segments = parts
    .filter((p) => !(p.startsWith("(") && p.endsWith(")")))
    .map((p) => (p.startsWith("[") ? "sample-id" : p));
  return `/${segments.join("/")}`;
}

/** The file and every layout.tsx above it, up to (app). */
function chain(file: string): string[] {
  const out = [file];
  let dir = join(file, "..");
  while (dir.length >= APP.length) {
    const layout = join(dir, "layout.tsx");
    if (existsSync(layout)) out.push(layout);
    dir = join(dir, "..");
  }
  return out;
}

const entries = files(APP).filter((f) => /[\\/](page\.tsx|route\.ts)$/.test(f));

describe("every restricted page checks permissions on the server", () => {
  it("finds the app's pages", () => {
    expect(entries.length).toBeGreaterThan(20);
  });

  it.each(entries.map((f) => [relative(APP, f), f]))("%s", (_, file) => {
    const url = urlOf(file);
    if (!ruleFor(url)) return; // open to every signed-in user (e.g. /dashboard, /account)
    if (file.endsWith("route.ts")) {
      expect(readFileSync(file, "utf8"), url).toMatch(/requirePermission\(/);
      return;
    }
    const guarded = chain(file).some((f) => /guardRoute\(/.test(readFileSync(f, "utf8")));
    expect(guarded, `${url} needs guardRoute() in its page or a layout above it`).toBe(true);
  });
});
