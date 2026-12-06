# Product Requirements Document (PRD)

**Product:** Joy Palma Imports — Inventory & Sales Intelligence System
**Client:** Joy Palma Imports Limited (Ghana operations, owner based in the United States)
**Document version:** 1.0
**Status:** Approved for build

---

## 1. Background

Joy Palma Imports Limited imports a wide variety of goods into Ghana and resells them locally for profit. The business does not specialise in one product line; it brings in many different items per shipment.

Today every product, stock count, sale and calculation is recorded by hand in a physical book. This causes three problems:

1. **No visibility into what sells.** The owner cannot easily tell which products move fast and which sit on the shelf, so money is tied up importing goods that customers don't buy.
2. **Manual arithmetic.** Sale totals, daily and monthly takings are calculated by hand, which is slow and error-prone.
3. **No remote oversight.** The owner lives in the United States and cannot see what is happening in the Ghana shop in real time.

## 2. Product vision

A simple, professional, web-based system that replaces the physical book. Staff record stock and sales on any device; the system does every calculation automatically and turns the records into clear answers to the owner's key question:

> **"Which products should I import more of, and which should I stop buying?"**

## 3. Goals and success metrics

| Goal | Success metric |
|---|---|
| Replace the physical book | 100% of sales and restocks recorded in the system within 30 days of launch |
| Eliminate manual calculation | Zero hand-calculated totals; every sale total and report computed by the system |
| Identify best-selling products | Owner can see top 10 products by quantity and by revenue for any period in ≤ 2 clicks |
| Capture unmet demand | Staff log customer requests for out-of-stock / not-carried items; owner sees most-requested items |
| Monthly financial record | Owner sees money from sales, number of sales and items sold per month, per product (selling price only — no cost or profit, client decision Dec 2026) |
| Protect data integrity | Prices and stock can only be changed by authorised roles; every change is in the audit log |
| Remote access | Owner can log in securely from the US on phone or laptop |

## 4. Users and roles

The system will be used by roughly 4–10 people, each with their own login. Access is controlled by role.

| Role | Who | Summary |
|---|---|---|
| **Owner (Admin)** | The business owner | Full access: users, prices, products, stock, sales, reports, settings, audit log |
| **Manager** | Trusted shop lead | Manage products and stock, record and void sales, view all reports. Sets and changes selling prices. Cannot manage users, cannot change settings |
| **Sales Staff** | Shop attendants | Record sales and customer requests, view product list and stock levels. Cannot change prices, edit products, adjust stock, void sales, or see business-wide money figures |
| **Viewer** (optional) | Accountant / partner | Read-only access to reports and records |

### 4.1 Permission matrix

| Action | Owner | Manager | Sales Staff | Viewer |
|---|:-:|:-:|:-:|:-:|
| Log in / see own account details | ✅ | ✅ | ✅ | ✅ |
| Change own password | ✅ | ❌ | ❌ | ❌ |
| View products & stock levels | ✅ | ✅ | ✅ | ✅ |
| Create / edit product details (name, category, SKU) | ✅ | ✅ | ❌ | ❌ |
| **Set initial selling price** (when creating a product) | ✅ | ✅ | ❌ | ❌ |
| **Change selling price** of an existing product | ✅ | ✅ | ❌ | ❌ |
| Archive a product | ✅ | ✅ | ❌ | ❌ |
| View stock history (movements tab on product pages) | ✅ | ✅ | ❌ | ✅ (read-only) |
| Stock page: restock products, starting quantity on new products | ✅ | ✅ | ❌ | ❌ |
| **Record a sale** | ✅ | ✅ | ✅ | ❌ |
| Change price on a sale line | ❌ (price comes from product) | ❌ | ❌ | ❌ |
| Apply a discount on a sale | ✅ | ✅ | ❌ | ❌ |
| Back-date a sale | ✅ | ✅ | ❌ (today only) | ❌ |
| Void a sale | ✅ | ✅ | ❌ | ❌ |
| Log a customer request | ✅ | ✅ | ✅ | ❌ |
| View sales history | ✅ (all) | ✅ (all) | ✅ (own, today) | ✅ (all) |
| View revenue reports | ✅ | ✅ | ❌ | ✅ |
| Export reports (CSV / PDF) | ✅ | ✅ | ❌ | ✅ |
| View Staff Activity report and the Staff page | ✅ | ✅ | ❌ | ❌ |
| Manage users & roles | ✅ | ❌ | ❌ | ❌ |
| Business settings (name, time zone, low-stock threshold) | ✅ | ❌ | ❌ | ❌ |
| View audit log | ✅ | ✅ | ❌ | ❌ |

**Principle:** sales staff can *record what happened* but cannot *change the rules* (prices, stock, history).

**Selling price (client decision, Dec 2026):** the Owner and the Manager set prices — when creating a product (`product.price.setInitial`) and afterwards (`product.price.change`: Change price, the edit form, Restock). Anyone else only if the Owner grants `product.price.change` (§4.2). Every change is recorded in price history and the audit log.

**Selling price only (client decision, Dec 2026):** the app has no buying/cost price. No screen, form, CSV, receipt, report or dashboard shows or asks for a cost, gross profit, COGS, margin or stock value at cost, for any role; the `product.cost.*` and `report.profit` permissions were removed (old per-user overrides for them are ignored). The cost columns stay in the database for old records; new records get 0 (DATABASE_MODEL §1).

**Stock (client decision, Dec 2026):** stock is kept simple. The Owner and Manager use one **Stock** page (`stock.in`) that lists what needs restocking and a **Restock** button per product (§5.1 F3). The former Stock-In, Adjustments and Movements pages, and manual adjustments, were removed; their records stay in the database. Viewers see the stock movements tab on product pages read-only (`stock.view`). Sales Staff see stock levels on products only.

**Implementation:** the matrix is encoded in `src/lib/permissions.ts` (one permission key per row) and pinned cell by cell in `tests/unit/permissions.test.tsx`. Where this matrix was ambiguous, the stricter reading was chosen:
- *Price on Restock:* the Restock dialog shows the selling price; changing it there needs `product.price.change` (Owner, Manager) and is recorded in price history and the audit log; for anyone else the price is read-only.
- *Categories:* Owner only (`category.manage`) — UI spec §3.1 places Categories under Admin, where the Manager sees only the Audit Log.
- *Requests list:* Owner, Manager and Viewer can view it (`request.view`); Sales Staff log requests but don't browse the list. Replying to requests and marking them in stock (`request.manage`) is Owner/Manager.
- *Sales history:* Sales Staff get `sale.viewOwnToday` only.
- *Staff Activity report* (owner decision, F8 "Owner/Manager"): needs `report.staff` (Owner, Manager); the route `/reports/staff-activity` is guarded by it. Viewers see every other report.
- Only the Owner can still be asked to change their password (the production seed's first sign-in); until they do, every action is refused. Staff passwords are set by the Owner, never forced or self-changed.

### 4.2 Per-user permission overrides (client decision, Task 9.3)
Every user still has a role (required when the user is created), and the matrix above is each role's **default**. On top of that, the **Owner** can switch individual permissions **on** ("Extra") or **off** ("Removed") for one person — e.g. give a Sales Staff member Manager powers while the manager is away. Admin → Users → user → **Permissions**:

- **Effective permissions = role permissions + active extras − removed ones.** An extra may end at a date and time (business time zone); it then stops by itself. "Give Manager permissions until…" adds everything a Manager has that the person lacks, until that time. "Reset to role defaults" ends all of them.
- Every check uses the effective permissions: server actions (`requirePermission`), pages and menus (`lib/routes.ts`), reports and queries, and the `<Can>` / `useCan` UI. The list is in the session and re-read at most once a minute (and right when an extra ends), so changes apply without signing out.
- **Never given to anyone:** managing users and permissions (`user.manage`) and business settings (`settings.manage`) stay Owner-only. The Owner role always has every permission and can't have any removed, so an Owner can't edit their own.
- Only the Owner can change permissions (checked on the server). Every change is in the audit log with a readable summary ("Gave Ama 'Void sales' until 5 Dec 2026, 18:00", "Removed 'View reports' from Kofi", "Reset Ama to Sales Staff defaults"); expiries write nothing. The Users list marks people with custom permissions (and "temporary" ones).

## 5. Scope

### 5.1 In scope (v1)

**F1 — Authentication & user management**
- Email + password login, one account per person.
- **Accounts are only ever created by the Owner** (client decision, Dec 2026). There is **no sign-up**, no self-registration and no public website: the Owner adds each person under Admin → Users and hands the email and password to them. The sign-in page tells new staff to ask the owner for an account.
- **Owner-managed accounts** (client decision, Dec 2026). Add user asks for Name, Phone (optional, Ghana format `024 123 4567` or `+233 24 123 4567`), Role, Email and Password. The email is only a login name (the app never sends email); it is pre-filled from the first name as `<firstname>.joypalmaimports@gmail.com` (lower case, letters only, editable, unique). The Owner types a password (min. 10 characters) or presses **Generate**; it is shown once afterwards to copy and hand over. Staff sign in with it straight away: there is no forced first-login change, and staff can't change their own password (the server refuses).
- What each person may do = their **role** (§4.1) plus any **per-user permission overrides** the Owner sets (§4.2).
- The site's address leads straight into the app: visiting `/` signed out shows the sign-in page; signed in, it opens the dashboard.
- Owner assigns roles, deactivates users (never hard-deletes, to preserve history).
- **Owner can view staff passwords** (client decision, Dec 2026): when the Owner creates a non-Owner or sets their password, an encrypted copy is kept as well as the sign-in hash. Admin → Users → **Show password** (Owner only) asks for the Owner's own current password (wrong guesses rate-limited like sign-in), then shows it with Copy for 60 seconds. Every view is in the audit log ("Viewed the password of Ama"), never the password. An Owner's password is never kept. Older accounts show "Password not stored — reset it once to make it viewable." Without the `PASSWORD_VAULT_KEY` setting the feature is off; everything else works. Trade-off: docs/SECURITY_REVIEW.md §8a.
- Password reset by the Owner only: they type or generate the new password (shown once to hand over), and the person's open sessions end within a minute. Only the Owner changes their own password (Account page); everyone else's Account page shows their details only.
- Sessions expire after inactivity (default 12 hours).

**F2 — Product catalogue**
- Fields: name, SKU/code (auto-generated, editable), category, unit of measure (piece, carton, pack, kg…), selling price per unit, low-stock threshold, optional image and description.
- A new product is registered with its **starting quantity** and price in one step (Owner/Manager).
- Current quantity in stock is shown but **never edited directly** afterwards — it changes only through Restock, sales and voids.
- Products can be archived (hidden from sale screens) but not deleted once they have history.
- Categories managed by Owner/Manager.

**F3 — Stock and Restock (simplified, client decision Dec 2026)**
- One **Stock** page (Owner, Manager) automatically lists products that are **out of stock** or **low** (at or below their low-stock threshold, else the default from Settings), out-of-stock first, with name, current quantity and price. The "Stock" menu item shows how many there are. When nothing is low: "All products are well stocked."
- **Restock** (on each row and on the product page): quantity arriving (required, > 0), selling price pre-filled with the current price (change it only if the price has changed; Owner and Manager; recorded in price history and the audit log), optional note. Saving adds the quantity; the product leaves the list when it is no longer low. Internally this is recorded as a stock-in with no supplier and no cost.
- An **All products** view lists every product with its quantity and a Restock button.
- Removed: the Stock-In form and history (suppliers, several lines, cost updates, back-dating), the Adjustments page and the Movements ledger page. Existing records are kept.

**F4 — Sales recording**
- Date and time set automatically to now (Owner/Manager may back-date for entries copied from the old book).
- Add one or more products; for each, enter **quantity**. The system fills in the **unit price from the product record** and calculates **line total = unit price × quantity** and **sale total = sum of lines − discount**.
- Shows available quantity while selling; prevents selling more than is in stock.
- Payment method: **Cash** (default) or **MoMo** (Mobile Money) — the only two the business takes (client decision, Dec 2026). The server refuses anything else. Sales recorded earlier with Bank transfer, Card or Other keep that method and still show it (e.g. "Card (old)") on receipts, the sales history, reports and CSVs, and still count in every total.
- Optional: customer name/phone.
- On save, stock is reduced automatically and a receipt number is issued.
- Printable / shareable receipt.
- Voiding (Owner/Manager only) requires a reason, returns stock, and keeps the original record marked as void.

**F5 — Customer requests (unmet demand)**
- Staff log when a customer asks for something the shop doesn't have: either an existing product that is out of stock, or a free-text item the shop does not carry.
- Fields: date (auto), product or free-text item name, quantity wanted (optional), note.
- Feeds the "Most requested" report so the owner knows what to import next.
- Statuses in plain words (client decision, Dec 2026): **Pending** (new), **Being reviewed**, **Coming soon**, **Now in stock**, **Not available**. (Old data: Open → Pending, Fulfilled → Now in stock, Dismissed → Not available.) "Still open" = Pending, Being reviewed or Coming soon.
- Owner/Manager see new requests in an alert at the top of their dashboard and a count of Pending requests on the Requests menu item; opening a request marks it seen.
- Owner/Manager **reply**: a status and a short message (an optional expected date for Coming soon). Every reply is kept as history (who, when, status, message) and audited.
- The person who logged a request sees **Replies to your requests** on their dashboard (Sales Staff also on New Sale), newest first, unread ones highlighted — only their own.
- **Now in stock**: for a catalogue item, enter the quantity arriving (and price if changed), as with Restock; for a new item, **Register product** (the product form, pre-filled with the requested name, with the quantity arriving). The request is linked to the product and the requester gets an automatic message: "<Product> is now in stock — <N> available at ₵<price>. You can start selling it." Sales Staff still cannot register products.

**F6 — Stock adjustments** — removed (client decision, Dec 2026). Past adjustments stay in the database and in product stock history; new corrections are not entered in the app.

**F7 — Dashboard**
- **Simple dashboard (client decision, Dec 2026)** for the Owner, Manager and Viewer: a period choice — **Today** (default), This week, This month, This year — and 4 boxes: **Money from sales** (₵, after discounts), **Number of sales**, **Items sold** and **Best-selling product** (name and quantity). Each box shows up/down against the previous period (yesterday, last week, last month, last year).
- Below them one chart, **Sales over time** (money by day for 30 days, or by month for 12 months).
- Then the cards: Top sellers, Low stock, Requests alerts (most-requested items not in stock), Not selling, Restock suggestions and Recent sales. No cost or profit anywhere; Sales Staff keep their simple dashboard (New Sale, my sales today, low stock).

**F8 — Reports & insights**
- **Simple one-page reports (client decision, Dec 2026):** every report has the period choice **Daily** (pick a day, default today), **Weekly** (Monday–Sunday), **Monthly**, **Yearly** or **Custom**, in the business time zone and in the URL. Each report is one page: a 2–3 sentence plain-English summary from the data, one chart, one short table (top 10 + "Show all") and 2–3 rule-based suggestions (no AI; from the report queries and restock logic, e.g. "Bring more X — best seller and only 3 left", "X hasn't sold in 120 days — consider a discount", "X was asked for 7 times — think about stocking it"). No long lists of every sale; CSV export has the full data. Prints as one clean page. Restock Suggestions has no period (always the last 60 days).
- **Daily report** (first in the hub; Owner/Manager, `report.staff`): the end-of-day closing sheet — business name and date; money from sales, number of sales, items sold; totals by payment method (Cash and MoMo always, even at ₵0.00; an old method only on a day that has one) and by staff member; products sold (quantity, money); voided sales listed separately and not in the totals.
- **Best sellers:** ranked by quantity sold or by money for the chosen period.
- **Slow movers / dead stock:** products with high stock and few or no sales in the period; days since last sale.
- **Sell-through rate:** units sold ÷ units received in the period.
- **Monthly summary:** money from sales, number of sales, units and discounts per month. Per-month totals are **after discounts**; per-product money is **before discounts** (discounts apply to the whole sale) — the UI labels each figure accordingly.
- **Category performance.**
- **Seasonality:** month-by-month sales per product over the year, so seasonal patterns are visible.
- **Most requested:** customer requests ranked by count.
- **Restock suggestions:** products ranked by a simple score combining sales velocity, stock remaining (days of stock left) and request count.
- **Staff activity:** sales recorded per staff member (Owner/Manager). Names link to the Staff page (F11).
- Defaults: Daily report → today; Monthly Summary and Seasonality → this year; every other report → this month.

**F11 — Staff page (client decision, Dec 2026; Owner/Manager, `report.staff`)**
- Lists every user (name, role, active/deactivated) with today's number of sales and sales total, refreshed automatically every 30 seconds while open and when the window gets focus.
- Each person's page: their sales for Today (default), This week, This month or a custom range — number of sales, items sold and money from sales (completed sales only; voided sales listed separately, not in the totals), and each sale (time, receipt number linking to the sale, items, total, payment method).
- **Print report:** a one-page "Sales report — <name> — <period>" with the business name, totals and the sales table.
- **Requests from <name> (n)** opens the Requests list filtered to that person (`/requests?by=<userId>`); "No requests" when there are none.
- The Staff Activity report stays: it compares everyone over any period, counts voids performed and exports CSV; its names open the Staff page.
- Export any report as CSV; print/PDF view.

**F9 — Audit log**
- Every create/update/void/delete of products, prices, stock, sales and users is recorded with who, what, when, old value and new value.

**F10 — Settings**
- Business name, logo, address, phone (shown on receipts).
- Currency: always **Ghana cedi (GHS, ₵)** (client decision, Dec 2026). Not a setting: nobody can change it, not even the Owner; Settings shows it as plain text, the server ignores any currency sent, and money is always shown with ₵.
- Default low-stock threshold.
- Import lead time in days (default 90): how far ahead restock suggestions look for seasonal peaks.
- Time zone (default Africa/Accra).

### 5.2 Out of scope (v1)
- A public website or landing page, and public sign-up (client decision, Dec 2026 — see F1).
- Online store / customer-facing ordering.
- Multiple shop branches (data model is designed so this can be added later).
- Multi-currency conversion and import duty/shipping cost allocation.
- Credit sales / debtor tracking.
- Barcode scanner hardware integration (SKU search works; scanner support can come later).
- Native mobile apps (the web app is mobile-responsive).

## 6. Key business rules

1. **Price lock:** the unit price on a sale line is copied from the product at the moment of sale and stored on the sale. Later price changes never alter past sales.
2. **No cost (client decision, Dec 2026):** sale lines and stock-ins store a cost of 0; nothing reads or shows it.
3. **Stock integrity:** product quantity = sum of stock-ins (starting quantities and restocks) − sum of (non-voided) sales + sum of past adjustments. Quantity can never go below zero.
4. **No silent deletes:** sales are voided, products archived, users deactivated. History is permanent.
5. **Automatic dates:** every record gets the current date/time automatically; only Owner/Manager can set an earlier date.
6. **Money precision:** all money stored as integers in the smallest unit (pesewas) to avoid rounding errors.
7. **Price changes** are recorded in a price history table.

## 7. Non-functional requirements

| Area | Requirement |
|---|---|
| Usability | A new sales attendant can record a sale within 5 minutes of first training. A sale takes ≤ 30 seconds. |
| Devices | Fully responsive: phone (360px+), tablet, desktop. |
| Performance | Pages load in < 2 s on a 3G/4G connection in Ghana; reports for a year of data in < 3 s. |
| Security | HTTPS only, hashed passwords (bcrypt/argon2), role checks enforced **on the server** for every action, rate-limited login. |
| Reliability | Daily automated database backups; 99.5% uptime target. |
| Data | All timestamps stored in UTC, displayed in business time zone. |
| Look & feel | Clean, modern, professional; consistent with the UI/UX specification. |
| Maintainability | TypeScript throughout, automated tests for calculation and permission logic. |

## 8. Recommended technology

| Layer | Choice | Reason |
|---|---|---|
| Framework | Next.js (App Router) + TypeScript | One codebase for UI and API, easy hosting |
| UI | Tailwind CSS + shadcn/ui, Recharts for charts, lucide-react icons | Professional look quickly |
| Database | PostgreSQL (local in development; in production, hosted with the app on OVH — exact setup decided with the OVH plan) | Reliable, relational, good for reports |
| ORM | Prisma | Type-safe schema & migrations |
| Auth | Auth.js (NextAuth) credentials provider | Email/password with roles |
| Validation | Zod | Shared client/server validation |
| Hosting | OVH (client decision, Dec 2026; plan type still to be chosen — see PLAN) | Hosting the business already uses |
| Testing | Vitest + Playwright | Unit + end-to-end |

## 9. Release plan
- **v1.0 (MVP):** F1–F10 as above.
- **v1.1:** barcode scanning, WhatsApp receipt sharing, email monthly report to owner.
- **v2.0:** multiple branches, credit sales, landed-cost (shipping + duty) allocation per shipment.

## 10. Open questions
1. Should Sales Staff see each other's sales for the day? (Default: own sales only.)
2. Are discounts used in practice? (Default: allowed for Owner/Manager only.)
3. Will historical data from the physical book be entered? (Back-dating is supported for this.)
4. Is a printed receipt needed, or is a digital/WhatsApp receipt enough?

## 11. Related documents
- [Database Model](./DATABASE_MODEL.md)
- [UI/UX Specification](./UI_UX_SPEC.md)
- [Build Plan](./PLAN.md)
