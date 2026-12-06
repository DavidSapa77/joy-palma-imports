# Security & Performance Review (Task 10.2)

**Product:** Joy Palma Imports — Inventory & Sales Intelligence System
**Date:** 3 Dec 2026 · **Scope:** the whole app at commit `c0a4d7e` plus the fixes below
**Method:** code review of every entry point, plus automated checks that stay in the test suite (listed with each finding).

> **Update (Dec 2026, after the simplification):** the app no longer has cost or profit (selling price only), the Stock-In / Adjustments / Movements pages, staff self-service passwords, or Bank/Card/Other payments for new sales. New since: the Owner can view staff passwords (§8a), owner-managed accounts, Cash/MoMo only, and the top-bar search (`/api/search`). The tables below describe the app as it is now; perf rows for removed pages are kept as history. Hosting will be on OVH (PLAN 11.1b): the Vercel-specific notes (Blob storage, `fra1`) describe code that stays but is unused until the OVH deployment guide is written.

Severity: **High** = could expose or change data without permission · **Medium** = defence-in-depth gap or hardening · **Low / Info** = no direct risk, documented.

---

## 1. Summary

| # | Area | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | Headers | No Content-Security-Policy, framing protection, HSTS, Referrer-Policy or Permissions-Policy | Medium | **Fixed** — nonce-based CSP per request + static headers |
| 2 | Queries | Stock adjustments / movement ledger and the users list relied only on their page guard | Medium | **Fixed** — checked inside the query too |
| 3 | Uploads | Server actions' default 1 MB body limit was hit before our own 1 MB image check, giving a framework error instead of our message | Low | **Fixed** — `serverActions.bodySizeLimit: "2mb"` |
| 7 | Performance | Report bounds re-parsed per row; 4 missing indexes; very large Seasonality markup — dashboard up to 4.1 s cold | Medium | **Fixed** — every page under 1 s on ~50,000 sale lines (§11) |
| 4 | Dependencies | 9 advisories (1 critical, 4 high, 4 moderate), all in build/dev tools | Medium | **6 fixed** with pnpm overrides; 3 remain in dev-only CLIs (explained §9) |
| 5 | Middleware (9.3) | Middleware no longer checks permissions | Info | **Confirmed safe** — every restricted page, export and file route checks itself (§2) |
| 6 | Logo route | `/files/logo/*` is served without sign-in | Info | **By design** — the logo shows on the sign-in page (§6) |
| — | Everything else | Server-side permission checks, overrides, prices, data exposure, cookies, CSRF, rate limit, secrets | — | **No issues found** (each with a test) |

No High findings.

---

## 2. Every entry point checks effective permissions on the server

Effective permissions = role + active per-user extras − removed ones (Task 9.3). The checks use `can(access, …)` / `assertCan` / `requirePermission`, all on the session's re-read permission list.

**Server actions** (all through `server/action-runner.ts` → `requirePermission` → Zod → transaction + audit → revalidate, except where noted):

| Action | Permission |
|---|---|
| createProduct / updateProduct | `product.edit` (+ `product.price.setInitial` / `product.price.change` for the selling price, checked in `manage-products.ts`) |
| changeProductPrice | `product.price.change` (Owner, Manager) |
| archive / restoreProduct | `product.archive` |
| restock | `stock.in` (+ `product.price.change` if the selling price changes) |
| createSale | `sale.create` (+ `sale.discount`, `sale.backdate` for those fields) |
| voidSale | `sale.void` |
| logRequest / markRepliesRead | `request.create` |
| replyToRequests / requestsInStock / registerFromRequest | `request.manage` |
| categories (create, rename, archive, restore) | `category.manage` |
| users (create, update, reset password, show password, deactivate, reactivate) | `user.manage` (Owner only, never grantable); show password also re-checks the Owner's own password, rate-limited and audited (§8a) |
| permissions (save, give Manager, reset) | `user.manage` + service-level `assertCan` |
| saveSettings | `settings.manage` (own runner, same order) |
| login / setPassword / changePassword / signOut | the signed-in session itself (no permission); setPassword only for the Owner's forced first sign-in (production seed); changePassword is Owner-only and needs the current password (staff passwords are set by the Owner) |

**Route handlers:** `/products/export` (`product.view` + `report.export`), `/reports/<report>/export` (`report.export` + the report's own permission), `/files/products/<name>` (`product.view`), `/files/logo/<name>` (public by design, §6), `/api/search` (`product.view`; archived products and receipts filtered by role inside the query), `/api/auth/*` (Auth.js).

**Pages:** every page under `/(app)` that `lib/routes.ts` restricts calls `guardRoute()` in the page or a layout above it, against the freshly re-read session. Since Task 9.3 the middleware only handles signed-out and forced-password redirects (its edge token can be stale), so this matters: `tests/unit/route-guards.test.ts` walks every `page.tsx` / `route.ts` and fails if a restricted one has no guard (pages) or no `requirePermission` (route handlers). None is missing.

**Queries:** report, dashboard, audit, request, sales, product, stock-in queries check the caller's access themselves (no cost or profit is ever selected since Dec 2026). Finding #2: `listAdjustments`, `listMovements` (`stock.view`) and `listUsers` (`user.manage`) relied on the page guard only — not reachable any other way, but now checked inside too (tests in `stock-adjustment.test.ts`, `users.test.ts`). Option lists for forms (product names/prices for New Sale, categories, suppliers) carry no restricted data.

**Proof:** `tests/integration/action-guards.test.ts` (Task 10.1) calls every restricted action and the report export directly as a plain Sales Staff member: all refused, nothing written; with the matching permission given they work, and the Owner-only ones stay refused. `tests/e2e/data-exposure.spec.ts` and `shell.spec.ts` check the 403s over HTTP.

## 3. Per-user overrides

- **Expired grants never apply:** `effectivePermissions` ignores an override from its `expiresAt` on; the session re-reads permissions every minute *and* exactly when the next extra ends (`permissionsUntil`). Tested: `tests/unit/permissions.test.tsx`, `tests/integration/permission-overrides.test.ts` ("right when an extra ends").
- **Owner-only permissions can't be obtained by any path:**
  - *Direct action / crafted form data:* `savePermissionChanges` refuses `user.manage` / `settings.manage` (`NOT_GRANTABLE`); a Manager or a Sales user given everything else is refused by `user.manage` (action-guards and permission-overrides tests).
  - *A row written straight into the table:* `effectivePermissions` drops `NEVER_GRANTABLE` grants anyway (tested).
  - *Tampered session cookie:* the session is an encrypted JWT (JWE, `A256CBC-HS512` with `AUTH_SECRET`); any changed character (header, ciphertext or tag) fails decryption and the user is treated as signed out (`tests/unit/session-token.test.ts`, and over HTTP in `tests/e2e/security.spec.ts`). A token made with any other secret is rejected too. (While writing the HTTP test, a tampered cookie *seemed* accepted 3 runs out of 4: requests still in flight from the open page answered with a fresh `Set-Cookie` and put the valid cookie back. The test now uses a new browser context; decryption itself never accepted a changed token.) Without the secret a cookie with extra permissions can't be made.
  - *Owner targets:* an Owner's permissions can't be changed, so neither can your own.

## 4. Prices, costs and totals never come from the browser

- **Sales:** the action schema accepts only `productId` + `quantity` per line (Zod drops anything else, e.g. a forged `unitPrice`); `recordSale` locks the product rows and copies `sellingPrice` from the database (cost columns are written 0); totals are computed on the server. Discount (`sale.discount`) and back-dating (`sale.backdate`) are permission-checked and validated (discount ≤ subtotal, DB CHECK). Tested in `sales.test.ts` ("price taken from DB, not client").
- **Restock:** only a quantity (whole number > 0) and an optional new selling price; no cost is asked for or stored.
- **Price changes:** `product.price.change` (Owner, Manager), recorded in PriceHistory and the audit log.

## 5. Cost, profit and staff data never reach the browser

`tests/e2e/data-exposure.spec.ts` fetches the **HTML and the React Server Components payload** of every page a Sales Staff member and a Viewer can open, and fails on any cost/profit key with a number (`costPrice`, `unitCost`, `lineCost`, `totalCost`, `cogs`, `profit`, `grossProfit`, `marginPct`, `stockValue`…) for **any** role (selling price only since Dec 2026; a fixture product carries planted old cost data that must never appear), any staff-activity figure for Viewers, and any password hash for anyone. Result: **clean**. It also checks the report and product CSV exports return 403 for Sales Staff and Staff Activity for Viewers.

## 6. Uploads (logo, product photos)

- **Type by content:** the first bytes must be PNG, JPEG or WebP (`server/uploads/image-files.ts`); the browser's MIME type is ignored; SVG is refused (it can carry scripts).
- **Size:** at most 1 MB (checked before reading the type); server actions accept up to 2 MB so the user gets our message (finding #3).
- **No path traversal:** stored names are generated (`logo-<24 hex>.png`); reads only accept names matching `^logo-[a-z0-9]{16,32}\.(png|jpg|webp)$` (products: `product-…`), and the file is sniffed again before it is served.
- **Safe headers:** the served `Content-Type` comes from the sniffed type, with `X-Content-Type-Options: nosniff`.
- **Who can see them:** product photos need a session with `product.view` (`private` cache). The **logo is public by design** — it is shown on the sign-in page and receipts before anyone signs in; it holds nothing confidential.
- Upload actions themselves need `product.edit` / `settings.manage`.
- **Storage (Task 11.1):** `server/uploads/storage.ts` has two drivers: local disk (development, tests) and a **private** Vercel Blob store in production, chosen by `BLOB_READ_WRITE_TOKEN` (or `BLOB_STORE_ID` on Vercel). All the checks above run before the driver is called, and again on every read. The browser never gets a storage URL: the database keeps our own `/files/…` addresses and the routes above fetch from the store, so the session check on product photos still applies (a public Blob URL would be viewable by anyone who had it, even after their account was deactivated). The store is private as defence in depth: its files can't be downloaded without the server's token. Blob writes use `allowOverwrite: false`. On Vercel without a configured store, uploads fail with a clear message instead of writing to the read-only disk. Tested in `tests/unit/storage.test.ts` (fake Blob SDK); the choice is explained in [DEPLOYMENT.md](./DEPLOYMENT.md#reference-how-production-is-set-up-in-the-code).

## 7. Security headers

Set on every response (`next.config.ts`, `lib/security-headers.ts`) and per page request (CSP, `middleware.ts`):

| Header | Value |
|---|---|
| Content-Security-Policy | `default-src 'self'; script-src 'self' 'nonce-<per request>' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
| Strict-Transport-Security | `max-age=63072000; includeSubDomains` (production only) |
| X-Frame-Options | `DENY` |
| X-Content-Type-Options | `nosniff` |
| Referrer-Policy | `strict-origin-when-cross-origin` |
| Permissions-Policy | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()` |
| Cross-Origin-Opener-Policy | `same-origin` |

Notes: Next.js reads the nonce from the request's CSP header and puts it on all its scripts; no inline script runs without it. `style-src` keeps `'unsafe-inline'` because React style props and Recharts set style attributes (a nonce there would disable `'unsafe-inline'`). `img-src https:` because the Owner may point the logo at an https URL. In `next dev` the CSP adds `'unsafe-eval'` (React Refresh) and `ws:` (hot reload). No `upgrade-insecure-requests`: the production build also runs over plain http on the LAN and in tests; on Vercel HTTPS + HSTS cover it. `tests/e2e/security.spec.ts` checks the headers, that every script carries the nonce, a fresh nonce per request, and **no CSP violations** on the dashboard, reports with charts, products and New Sale.

## 8. Sessions, CSRF, sign-in limits, deactivation

- **Session cookie:** Auth.js JWT session, `HttpOnly`, `SameSite=Lax`, `Path=/`; on https (production) Auth.js uses the `__Secure-` prefixed cookie with `Secure`. Checked in `security.spec.ts` (over http it can't be Secure). 12 h inactivity expiry.
- **CSRF on server actions:** Next.js compares the request's `Origin` with the host and refuses other sites (no `serverActions.allowedOrigins` configured). `security.spec.ts` captures a real server action and replays it: from `https://evil.example` → refused, nothing written; from the app's own origin → accepted. Auth.js protects its own endpoints with its CSRF token.
- **Sign-in rate limit:** 5 failed attempts per email + IP in 15 minutes, stored in the database (`auth.spec.ts` "rate limit message on the 6th attempt", `auth.test.ts`).
- **Deactivated users** lose access at the next re-check (at most a minute): `refreshSessionToken` returns null → signed out (`users.test.ts`).
- **Owner password reset** raises `sessionVersion`: the user's open sessions end at their next re-check (`users.test.ts`, `users.spec.ts`).
- Passwords: bcrypt (cost 10) for sign-in; staff passwords also kept encrypted for the Owner's Show password (§8a); never in audit rows or diffs (`audit.ts` redaction + `audit-log.ts` stripping, tested).

## 8a. Owner can view staff passwords (client decision, Activity 7b)

**What:** besides the bcrypt hash used for sign-in, each non-Owner's password is kept encrypted (`User.passwordVault`, AES-256-GCM, random 12-byte IV, full 16-byte tag, the user id as associated data so a value can't be moved to another account). The key is `PASSWORD_VAULT_KEY` in the environment only — never in the database or repo. Written when the Owner creates a user or sets their password; an Owner's password never (code + DB check `user_owner_no_password_vault`; an Owner's own change and a promotion to Owner clear it).

**Trade-off (accepted by the client):** this is reversible encryption, which is weaker than hashing alone. Anyone with **both** a database copy and the key can read every staff password; with only the database (a leaked backup) the copies are unreadable. The Owner can see what staff typed — acceptable here because the Owner sets every staff password anyway (Activity 7) and staff can't change them. Because the Owner chooses (or generates) every staff password, no personal password a staff member uses elsewhere ends up stored.

**Controls:** Owner only, checked against the database role (not the session); the Owner re-enters her own password every time; wrong guesses are rate-limited like sign-in (5 per 15 min per Owner + IP, separate counter so they can't lock her out of signing in); every view writes a `PASSWORD_VIEW` audit row without the password; the value is returned only by that one action, shown for 60 s, kept only in the dialog's state. Lists, CSVs, other pages' RSC payloads, audit rows and error messages never contain it or the ciphertext (`password-vault.test.ts`, `users.spec.ts`). Wrong key, tampering or another user's value → "can't be read", never an exception. No key → feature off, everything else works. Losing the key only means resetting those passwords once.

## 9. Dependencies (`pnpm audit`)

Before: 9 advisories (1 critical, 4 high, 4 moderate) — **all in build/dev tooling**, none in code that handles requests:

| Package (via) | Severity | Fix |
|---|---|---|
| cross-spawn 7.0.x (eslint) | critical (Windows batch-file command injection) | override → 7.1.2 |
| postcss 8.4.31 (next) ×4 | high / moderate | override → 8.5.34 (our own CSS at build time only) |
| effect (prisma CLI config) | high (ReDoS) | override → 3.22.6 |
| deepmerge-ts 7 (prisma CLI config) | high (stack exhaustion on recursive objects) | **remains** — fix needs a major version the Prisma 6 CLI doesn't use; only merges Prisma's own config files at migrate/generate time |
| minimatch 9/10 (shadcn CLI → ts-morph) ×2 | moderate (ReDoS, escape) | **remains** — needs minimatch 11 (major); only runs when a developer adds a UI component |

After: 3 moderate/high advisories left, none reachable at runtime. Revisit when upgrading Prisma (Phase 11 / Prisma 7) and shadcn.

## 10. Secrets (public repository)

- `.env*` is git-ignored; only `.env.example` (placeholders) has ever been committed.
- The full git history was searched for database URLs, `AUTH_SECRET`, the Owner seed password, private keys and GitHub/npm tokens, and **compared against the real values in the local `.env`** (without printing them): **none of the real values appear in any commit.** Matches were placeholders (`.env.example`, README) and the throwaway password of the CI workflow's temporary PostgreSQL container (not reachable from outside, not used anywhere else).
- Uploads (`public/uploads/`) are git-ignored.

## 11. Performance

**Dataset** (`pnpm perf:seed`, test database only): 300 products in 8 categories, 28,199 sales with **49,730 sale lines** over two years (~3 % voided, some with discounts, seasonal products), 25 stock-ins (7,500 lines), 58,771 stock movements (a consistent ledger), 400 customer requests and 31,271 audit rows.

**Method:** a production build (`pnpm perf:build` → `.next-e2e`) on port 3100 against that data (`pnpm perf:start`); `pnpm perf:check` signs in as the Owner and fetches each page *in full* — the HTML including every streamed Suspense section — once cold, then five more times. Same machine as development (Windows laptop, PostgreSQL 17 local, the developer's `pnpm dev` also running), so single runs vary ±50 %.

**Top-bar search** (`pnpm perf:search`, same data, query level; budget 300 ms): searches for products and receipts as Owner and as Sales Staff. One letter, words, a SKU prefix, a full receipt number, a short receipt form, a year, and no match. Every median is 1–32 ms; the worst single run is 46 ms; the first (cold) query is up to 162 ms. Products are filtered by `ILIKE` on 300 rows. Receipts use `ILIKE` on 28k sales for Owner/Manager/Viewer, and Sales Staff go through the `(soldById, soldAt)` index.

**Target:** under 3 s per page (under 1 s preferred). **Result: every page now loads in under 1 s, cold and warm** (before: the dashboard took up to 4.1 s cold, Restock Suggestions and Seasonality over 1 s).

| Page | Before: cold / worst warm (ms) | After: cold / median / worst warm (ms) |
|---|---|---|
| `/dashboard` | 4127 / 2497 | 719 / 192 / 216 |
| `/dashboard?period=thisYear` | 1169 / 1022 | 285 / 304 / 331 |
| `/sales` | 209 / 192 | 99 / 107 / 145 |
| `/sales?page=400` | 266 / 182 | 97 / 139 / 160 |
| `/sales?status=VOIDED` | 205 / 234 | 90 / 119 / 123 |
| `/sales/<id>` (receipt) | 52 / 56 | 50 / 33 / 44 |
| `/products` | 118 / 143 | 144 / 102 / 134 |
| `/products?page=10` | 144 / 139 | 104 / 100 / 112 |
| `/stock/in` *(page removed Dec 2026)* | 142 / 164 | 135 / 110 / 117 |
| `/stock/in/<id>` (300 lines) *(page removed Dec 2026)* | 635 / 638 | 429 / 372 / 405 |
| `/stock/movements` | 230 / 262 | 138 / 102 / 126 |
| `/requests` | 504 / 499 | 294 / 348 / 493 |
| `/admin/audit` | 194 / 222 | 182 / 146 / 161 |
| `/admin/audit?page=1000` | 239 / 200 | 142 / 151 / 193 |
| `/admin/audit?q=…` (search) | 540 / 588 | 266 / 243 / 251 |
| `/reports/best-sellers` | 160 / 184 | 93 / 101 / 116 |
| `/reports/best-sellers?period=last12Months` | 519 / 607 | 345 / 355 / 459 |
| `/reports/slow-movers` | 229 / 283 | 171 / 145 / 245 |
| `/reports/monthly-summary` | 381 / 329 | 165 / 116 / 233 |
| `/reports/seasonality` | 616 / 1183 (another run: 4033 cold) | 238 / 230 / 320 |
| `/reports/categories?period=thisYear` | 197 / 439 | 55 / 58 / 74 |
| `/reports/most-requested?period=last12Months` | 104 / 115 | 71 / 71 / 81 |
| `/reports/restock-suggestions` | 1476 / 1350 | 505 / 403 / 442 |
| `/reports/staff-activity?period=last12Months` | 240 / 147 | 78 / 87 / 198 |
| `/reports/best-sellers/export` (CSV) | 150 / 160 | 57 / 223 / 268 |

**What was changed**

1. **Report date bounds were re-parsed for every row.** Raw SQL passed each period boundary as a text parameter cast to `timestamptz` — only *stable* in PostgreSQL, so it wasn't folded into a constant and was parsed again for every row it was compared with. In the seasons query behind Restock Suggestions (five bounds in `FILTER` clauses, ~24,000 rows) that alone took ~200 ms. `utc()` in `server/queries/reports.ts` now builds bounds with `to_timestamp(epoch)` (*immutable*): `getRestockSuggestions` went from ~620 ms to ~100 ms, and every report using bounds benefits. Report output on the large dataset is byte-for-byte identical before and after (`reports:check`).
2. **Four missing indexes** (migration `20261203171925_perf_indexes`): `SaleItem(saleId)` — every receipt, sale detail, void and item count scanned all sale lines (4.8 ms → 0.18 ms at 50k lines, growing with history); `StockInItem(stockInId)` (1.2 → 0.16 ms); `StockMovement(occurredAt)` — the movement ledger sorted all movements on every view (27 → 0.6 ms); `AuditLog(userId, createdAt)` for the audit log's user filter (3.9 → 2.5 ms).
3. **Seasonality heatmap markup:** 300 products × 12 months of cells, each with utility classes, an inline style and a tooltip — 2.4 MB of HTML + React payload. Cells are now one short class keyed on `data-level` (styles in `globals.css`); the row and column headers still name each number for screen readers. 2.4 MB → 0.77 MB; 1.1 s median → 0.23 s.

**Per-query timings** (`reports:check` on this dataset, worst of 3): every report query ≤ 180 ms (restock 149 ms, seasonality 178 ms).

**Notes / follow-ups**
- Restock Suggestions (300 rows), Requests and a 300-line stock-in render ~1.7–2 MB of HTML before compression; `next start` gzips responses (repetitive markup compresses ~10×), so they stay fast. **Task 10.3:** Restock Suggestions and Most Requested now show the top 50 rows by default with "Show all" (`?show=all`, kept in the URL); the CSV export always has every row. The `/requests` list was already paged (25 items per page).
- Real shipments are 10–60 lines, not 300.
- `pnpm perf:seed` wipes the test database; the next `pnpm test:integration` / `pnpm test:e2e` rebuilds it.

## 12. Remaining risks and follow-ups

- Production file storage: a private Vercel Blob driver exists (§6) but hosting moves to OVH — choose the storage with the OVH plan (PLAN 11.1b).
- Production: `AUTH_SECRET` must be a new value (never the development one); the production seed only creates Settings + the Owner (with a forced password change) and refuses `SEED_DEMO` — see [DEPLOYMENT.md](./DEPLOYMENT.md).
- Middleware edge token can be stale for permissions by design; page guards are authoritative (enforced by `route-guards.test.ts`) — keep adding `guardRoute()` to new restricted pages.
- Switch the GitHub repository to private before handover (PLAN risks table).
- Re-run `pnpm audit` after Prisma/shadcn upgrades.
