# UI/UX Specification

**Product:** Joy Palma Imports — Inventory & Sales Intelligence System
**Document version:** 1.0

---

## 1. Design goals

1. **Simple enough for a shop attendant, polished enough for an owner abroad.** Recording a sale should feel like using a calculator; the dashboard should feel like a modern business app.
2. **Answers first.** The owner's main question — *what sells?* — is answered on the first screen she sees.
3. **Mobile-first.** Many staff will use a phone at the counter. Every screen works at 360 px wide.
4. **Show only what the role can do.** Buttons a user can't use are hidden, not greyed out (exception: price field shown read-only to staff so they can see it).
5. **Forgiving.** Clear confirmation for destructive actions, friendly errors, no data lost on a slow connection.

## 2. Brand & visual language

### 2.1 Colour palette
| Token | Hex | Use |
|---|---|---|
| `primary` | `#0F4C5C` (deep teal) | Primary buttons, active nav, headings accent |
| `primary-foreground` | `#FFFFFF` | Text on primary |
| `accent` | `#E09F3E` (warm gold) | Highlights, "top seller" badges, chart series 2 |
| `success` | `#2E7D32` | Completed, in stock, sales up |
| `warning` | `#ED8936` | Low stock |
| `danger` | `#C53030` | Out of stock, void, errors |
| `background` | `#F7F8FA` | App background |
| `surface` | `#FFFFFF` | Cards, tables |
| `border` | `#E3E6EA` | Dividers |
| `text` | `#1A202C` | Body text |
| `muted` | `#6B7280` | Secondary text, labels |

Dark mode: optional for v1.1; tokens are defined so it can be added.

### 2.2 Typography
- Font: **Inter** (fallback: system-ui). Numbers use `font-variant-numeric: tabular-nums` so money columns align.
- Scale: Page title 24/32 semibold · Section title 18/28 semibold · Body 14/20 · Small/labels 12/16 · KPI figures 28/36 bold.

### 2.3 Spacing, shape, elevation
- 4 px base grid; card padding 16 (mobile) / 24 (desktop).
- Radius: 8 px cards & inputs, 6 px buttons, full for badges.
- Shadows: single soft shadow on cards (`0 1px 3px rgba(0,0,0,.06)`).

### 2.4 Components (shadcn/ui)
Button, Input, Select, Combobox (product search), Dialog, Sheet (mobile drawer), Table/DataTable (sort, filter, paginate), Card, Badge, Tabs, Toast, DatePicker / DateRangePicker, Tooltip, Skeleton, Avatar, DropdownMenu, AlertDialog (confirm).

### 2.5 Iconography
lucide-react, 20 px in nav, 16 px inline.

### 2.6 Money & dates
- Money: `₵1,250.00` — symbol from settings, 2 decimals, thousands separator. Input fields accept `1250` or `1,250.50`.
- Dates: `22 Nov 2026`, times `14:05`. Relative ("2 hours ago") only in activity feeds.

## 3. Information architecture

```
Login
└── App shell (sidebar on desktop, bottom nav + drawer on mobile)
    ├── Dashboard
    ├── New Sale            ← primary action, always one tap away
    ├── Sales               (history, receipt view, void)
    ├── Products            (list, detail, create/edit)
    ├── Stock               (what needs restocking; Restock; All products)
    ├── Requests            (customer requests / unmet demand)
    ├── Reports
    │   ├── Best Sellers
    │   ├── Slow Movers
    │   ├── Monthly Summary
    │   ├── Seasonality
    │   ├── Categories
    │   ├── Most Requested
    │   ├── Restock Suggestions
    │   └── Staff Activity
    ├── Staff               (Owner/Manager: today's sales per person → person's report)
    └── Admin (Owner)
        ├── Users
        ├── Categories
        ├── Settings
        └── Audit Log
```

### 3.1 Navigation by role
| Item | Owner | Manager | Sales | Viewer |
|---|:-:|:-:|:-:|:-:|
| Dashboard | full | full | simplified (today's own sales, low stock) | full (read-only) |
| New Sale | ✅ | ✅ | ✅ | — |
| Sales | ✅ | ✅ | own today | ✅ |
| Products | ✅ edit | ✅ edit (no price) | view | view |
| Stock (badge: products to restock) | ✅ | ✅ | — | — |
| Requests | ✅ | ✅ | ✅ log | view |
| Reports | ✅ | ✅ | — | ✅ |
| Staff | ✅ | ✅ | — | — |
| Admin | ✅ | Audit Log only | — | — |

**Mobile bottom nav (Sales role):** Home · Products · **+ Sale** (raised centre button) · Requests · Menu.
**Mobile bottom nav (Owner/Manager):** Home · Products · **+ Sale** · Reports · Menu.
**Mobile bottom nav (Viewer, can't sell):** Home · Products · Sales · Reports · Menu.

Menus and route guards share one source of truth (`src/lib/routes.ts`): an item is shown exactly when its page lets the role in. Opening a page the role can't use (e.g. `/admin`, `/stock`, `/reports` as Sales Staff) shows a friendly 403 page inside the app shell, checked on the server.

## 4. Screen specifications

### 4.1 Login
Brand colours only (§2.1: deep teal `#0F4C5C`, gold `#E09F3E`) on a dark teal backdrop; business name and logo come from Settings.

- **Desktop (≥1024px) — split screen:**
  - *Left brand panel* (~45% width, full height, deep teal): logo + business name (first word white, rest gold); small uppercase letter-spaced eyebrow "IMPORTS • INVENTORY • SALES"; very large bold headline on three lines "Welcome / to / {business name}." (the full business name from Settings; full stop in gold; responsive `clamp()` size so it never overflows); subtitle "Your stock, sales and best sellers — all in one place."; thin divider, then muted "Secure access for {business name} staff only."; a thin decorative gold circle partly off the bottom-right edge (`aria-hidden`).
  - *Right side* (darker, very soft radial glow): centred card (~400 px, rounded, thin border, a shade lighter than the backdrop) with title **Sign in**; "Email address" (mail icon, placeholder `you@joypalma.com`); "Password" with **Forgot password?** on the same row (lock icon, show/hide eye); tall full-width gold **Sign in** button with dark text and a spinner while signing in; thin divider, then "New staff member? Ask the owner to create your account."
- **Phones and tablets (<1024px):** no split. Compact brand header, centred: logo on top, business name below it, then the eyebrow line, with balanced space above the card; the card (max ~400 px) is centred below. No greeting: the sign-in page stays neutral for first-time users, so "Welcome back" appears nowhere before sign-in (the desktop panel keeps "Welcome to {business name}."). Checked at 360, 390 and 768 px; fields and buttons ≥ 44 px; no sideways scroll.
- **Forgot password?** opens a small dialog: "For security, passwords are set by the business owner. Please ask the owner for a new password." (No email reset; the Owner resets passwords under Admin → Users.)
- Errors: generic "Email or password is incorrect" (don't reveal which). After 5 failures: "Too many attempts, try again in 15 minutes." Deactivated accounts: "This account has been deactivated. Please ask the owner to reactivate it."
- If the Owner must change their password (production seed, first sign-in only), redirect to **Set new password**, which uses the same layout and card style. Staff are never sent there. A signed-in visit to /login goes on into the app (checked by the page against the re-checked session, so a session just ended by a reset or deactivation shows the form instead of looping).
- Accessibility: every input has a visible label; icons are `aria-hidden`; gold focus ring; AA contrast on both panels (small gold text uses the lighter gold `#F2C57C`; full gold only for large text and the button background with dark text); the spinner stops when the user prefers reduced motion.

### 4.2 App shell
- **Desktop (≥1024px):** left sidebar 240 px (collapsible to 72 px icons), top bar with page title, global search (Ctrl+K / ⌘K, see below), "New Sale" button, user menu (name, role badge, "Account & password" for the Owner / "Account details" for everyone else, sign out).
- **Mobile:** top bar (title + search button + avatar), bottom nav, drawer for other sections.
- Business name and logo from Settings in sidebar header.
- **Global search** (every role; server-side via `GET /api/search`, permission-filtered, no cost data):
  - From 1 character, debounced ~200 ms. **Products** by name or SKU: case-insensitive, partial, every word must match. Best first (exact, then starts with, then a word starts with it, then contains), active before archived, max 8. Each shows name, SKU, price and stock badge.
  - Archived products appear only for Owner, Manager and Viewer, with an "Archived" badge. Sales Staff never see them.
  - **Receipts** group (max 5, newest first, exact number on top; only when the text has a digit). "R-2026-15" finds R-2026-000015. Owner/Manager/Viewer: any sale. Sales Staff: their own sales from today.
  - Choosing a product opens its page; a receipt opens the sale. Anyone who can sell also gets **Add to sale** on each product: it opens New Sale with the product in the cart, or adds it to the cart already on screen. Disabled when out of stock; none on archived products.
  - Keys: Ctrl+K / ⌘K and "/" focus it ("/" stays with the cart search on New Sale); arrows move; Enter opens; Esc closes. No match: "No products match “…”".
  - ≥640 px: a search box with a dropdown. <640 px: a search icon opens a full-screen search with the same results and touch targets of at least 56 px.

### 4.3 Dashboard (Owner/Manager/Viewer)
Layout (desktop, 12-col grid):

```
┌──────────────────────────────────────────────────────────────┐
│ Good morning, Joy   [Today] [This week] [This month] [This year] │
├──────────┬──────────┬──────────┬──────────────────────────────┤
│ Money    │ Number   │ Items    │ Best-selling product         │
│ from     │ of sales │ sold     │ Rice cooker                  │
│ sales    │ 38       │ 112      │ 14 sold                      │
│ ₵12,450  │ ▲ 5%     │ ▼ 3%     │ ▲ 8% vs yesterday            │
├──────────┴──────────┴──────────┴──────────────────────────────┤
│ Sales over time (money; 30 days by day | 12 months by month)  │
├───────────────────────────────┬──────────────────────────────┤
│ 🏆 Top sellers this month      │ ⚠ Low stock (n)              │
│ 1 Product A  · 84 units · ₵…  │ Product X — 2 left           │
│ 2 …  (bar per row)            │ …                            │
│ [View full report →]          │ [View all →]                 │
├───────────────────────────────┼──────────────────────────────┤
│ 🔎 Most requested (not stocked)│ 💤 Not selling (30+ days)    │
│ "Rice cooker" — asked 9×      │ Product Y · 40 in stock      │
├───────────────────────────────┴──────────────────────────────┤
│ Recent sales (last 5) …                                       │
└──────────────────────────────────────────────────────────────┘
```
- Simple dashboard (client decision, Dec 2026): the period opens on **Today**; 4 boxes — Money from sales (after discounts), Number of sales, Items sold, Best-selling product (name links to the product, quantity, "No sales in this period yet." when empty). Each shows ▲/▼ vs the previous period ("vs yesterday / last week / last month / last year").
- No cost, profit or margin anywhere, for any role.
- Then the cards: Top sellers, Low stock, Requests alerts, Not selling, Restock suggestions, Recent sales.
- Mobile: cards stack in single column; the 4 boxes in a 2×2 grid.

**Sales-role dashboard:** big "+ New Sale" button, "My sales today" (count + total), low-stock list, quick "Log a request" button.

### 4.4 New Sale (most important screen)
Goal: a sale in ≤ 30 seconds.

**Desktop:** two columns — left: product search & cart; right: summary & payment.
**Mobile:** single column; summary sticky at bottom with total and "Complete sale".

Elements:
1. **Date/time** — shows "Now · 22 Nov 2026 09:14". Owner/Manager see a small "Change" link to back-date.
2. **Product search** — combobox; type name or SKU; results show name, SKU, price, stock badge (`12 in stock` green, `2 left` orange, `Out of stock` red & disabled). Recently/frequently sold products shown as quick-add chips under the search.
3. **Cart lines** — each row: product name, unit price (read-only), **quantity stepper** (− [ 3 ] +, also typeable), line total (auto), remove ✕.
   - Quantity can't exceed stock: input caps and shows "Only 5 available".
   - Line total updates instantly: `₵45.00 × 3 = ₵135.00`.
4. **Summary** — Subtotal, Discount (Owner/Manager only; amount or %), **Total** (large, bold).
5. **Payment method** — two big buttons side by side (≥ 56 px tall): **Cash** (selected by default) · **MoMo**. No other methods (client decision, Dec 2026); the server refuses others with "Choose Cash or MoMo".
6. **Customer (optional)** — collapsible: name, phone.
7. **Complete sale** — primary button, disabled until ≥ 1 line. Shows spinner; prevents double-submit.
8. **Success** — dialog/sheet: ✅ "Sale recorded — Receipt R-2026-000123 · ₵135.00" with buttons **Print receipt**, **Share** (WhatsApp/copy link — v1.1), **New sale** (focus returns to search).

Errors: if stock changed meanwhile ("Only 1 Product A left now"), highlight the row and keep the cart.

Keyboard (desktop): `/` focus search, `Enter` add highlighted product, `+`/`-` adjust qty, `Ctrl+Enter` complete.

### 4.5 Sales history
- DataTable: Receipt #, Date/time, Items (count), Total, Payment, Sold by, Status badge.
- Filters: date range, staff, payment method, status, search receipt # / customer. Payment choices: Any, Cash, MoMo — plus an old method ("Card (old)", "Bank transfer (old)", "Other (old)") only when the chosen period and people contain such sales (or it is the current filter). Old sales show their method as recorded, with "(old)".
- Footer row: count and total of filtered (non-voided) sales.
- Row click → **Sale detail** (receipt layout): lines, totals, who/when, customer, buttons Print, **Void** (Owner/Manager; AlertDialog with required reason). Voided sales show red "VOID" stamp + reason.

### 4.6 Receipt (print view)
A6/80mm-thermal-friendly layout: logo, business name, address, phone; receipt #, date, served by; table of items (qty × price = total); subtotal, discount, total; payment method; footer message. Uses `@media print`.

### 4.7 Products list
- Toolbar: search, category filter, stock filter (All / In stock / Low / Out / Archived), "+ Add product" (Owner/Manager), Export CSV.
- Desktop table: Image thumb, Name + SKU, Category, Unit, Price, In stock (badge colour-coded), Sold (30 days), Actions (⋯).
- Mobile: card list — name, price, stock badge; tap for detail.

### 4.8 Product detail
- Header: name, SKU, category, archive status, Edit button.
- Stat cards: In stock, Selling price, Units sold (30d), Days of stock left, Last sold.
- Tabs: **Sales** (chart of units/month for 12 months + recent lines) · **Stock movements** (ledger with running balance) · **Price history** · **Requests**.
- Actions (Owner/Manager): **Restock** button (dialog, §4.10), Edit, Archive/Restore. Change price (dialog shows the selling price old → new, note).

### 4.9 Product form (create/edit)
Fields: Name*, SKU (auto, editable), Category (select + "new"), Unit*, Selling price* (Owner and Manager can set it when **creating** a product; on **edit** Owner and Manager may change it too, also with the Change price dialog), **Starting quantity** (create only, whole number ≥ 0, blank = 0; Owner/Manager), Low-stock threshold, Description, Image upload.
A product is registered with its quantity and price in one step: the starting quantity is recorded internally as the product's first stock-in (no cost), so the stock ledger stays complete. After saving, the product page opens. The quantity is never edited on this form afterwards.

### 4.10 Stock and Restock (client decision, Dec 2026)
The separate Stock-In, Adjustments and Movements pages were removed to keep stock simple. Past stock-ins, adjustments and movements stay in the database (product pages still show the **Stock movements** tab; the audit log keeps them).
- **Stock page** (`/stock`, Owner and Manager, permission `stock.in`). The menu item shows a count badge: how many products need restocking.
  - **Needs restock** (default): every active product that is **out of stock** or **low** (quantity at or below its own low-stock threshold, else the default from Settings), out-of-stock first, then fewest units. Each row: name (links to the product), stock badge, quantity, current selling price, **Restock** button. Empty state: "All products are well stocked."
  - **All products**: every active product A–Z with quantity and a Restock button, searchable by name/SKU, 50 per page.
- **Restock dialog** (Stock page rows and the product page): product name, current quantity (read-only), **Quantity arriving*** (whole number > 0), **Selling price** pre-filled with the current price — change it only if the price has changed (Owner and Manager, as with Change price; read-only for anyone else); price changes go to price history and the audit log — and an optional note. Save adds the quantity (recorded internally as a stock-in, no cost, no supplier), shows a toast ("Added 10 to Kettle — now 12 in stock"), and the product leaves the list once it is no longer low.
- Sales still write stock movements internally; a void returns the stock.

### 4.12 Requests (unmet demand)
- **Log request** (quick dialog, Sales can use): "What did the customer ask for?" — combobox that matches existing products *or* accepts free text; quantity (optional); note. One-tap save. Banner when chosen product is in stock: "This item is in stock (12) — record a sale instead?"
- List: Item, times requested, last requested, qty wanted, linked product, status. Grouped by item name (case-insensitive). Status filter: Still open, or one status (Pending · Being reviewed · Coming soon · Now in stock · Not available). Each request shows its replies (status, time, who, message, expected date) and a **New** badge until an Owner/Manager opens it.
- **Reply** (Owner/Manager; per request, or **Reply to all N open** per item): status radios, Message * (≤300), Expected date (Coming soon only). **Now in stock**: catalogue item → In stock now (plain text), Quantity arriving (blank = already on the shelf), Selling price (editable for Owner/Manager) → **Mark now in stock**; new item → **Register product** swaps the dialog to the product form (name pre-filled, "Quantity arriving *" ≥ 1) → **Register and mark in stock**. Both send the automatic "<Product> is now in stock — N available at ₵price. You can start selling it." message.
- **Dashboard alert** (Owner/Manager): "N new requests" banner listing unseen ones — "New request from Kojo: Rice cooker ×2 — View" → `/requests?request=<id>` (that item's group, expanded, the request highlighted; opening marks it seen). **Requests** menu item: count of Pending requests.
- **Replies to your requests** card (requester's dashboard; Sales Staff also under the New Sale cart): per request the latest status badge, message (+ expected date), who/when; unread ones highlighted with "New" until shown once.

### 4.13 Reports hub
- Landing grid of report cards with icon, title, one-line description.
- Every report page: **period picker** (Daily · Weekly · Monthly · Yearly · Custom pills; then a day / month / year with ← Previous / Next →, or From–To), category filter where relevant, **Export CSV**, **Print**.
- **One-page layout (client decision, Dec 2026):** summary card (2–3 sentences, `report-summary`) → one chart (`report-chart`) → one table showing the top 10 with "Show all N" (`?show=all`) → **Suggestions** (2–3 rule-based lines, `report-suggestions`). No per-sale lists. Print fits one A4 page (print rules in globals.css; controls `print:hidden`, business name shown). Restock Suggestions has no period picker (last 60 days).
- **Daily report** (`/reports/daily`, first card, Owner/Manager): three totals (money from sales, number of sales, items sold), bar chart of money by payment method, tables by payment method (rows: Cash, MoMo — always, ₵0.00 when none — then an old method only if that day has one) and by staff member, products sold (top 10), and voided sales in their own table marked "not in the totals".
- Implementation (Task 8.3, periods reworked Dec 2026): one page per report at `/reports/<report>` (hub cards filtered by role; Daily and Staff Activity need `report.staff`). Choices (`period`, `date` / `month` / `year`, `from`/`to`) live in the URL and are plain links / GET forms (full page load). Export CSV is `/reports/<report>/export` with the same query (`report.export`; never a cost, profit or margin column). Most Requested items link to their group in the requests list (`/requests?item=<group key>`). Tables scroll sideways inside their card on phones.

| Report | Visual | Table columns |
|---|---|---|
| Best Sellers | Horizontal bar chart top 10; toggle *By quantity / By money* | Rank, Product, Units, Money (before discounts), Share of sales % |
| Slow Movers | — | Product, In stock, Units sold (period), Last sold, Days since |
| Monthly Summary | Bar: money from sales per month (after discounts) | Month, Sales, Units, Money from sales, Discounts |
| Seasonality | Heatmap: products (rows) × months (cols), colour = units sold | Same, numeric |
| Categories | Donut / bar | Category, Units, Money (before discounts), % |
| Most Requested | Bar chart | Item, Requests, Qty wanted, In catalogue?, Status |
| Restock Suggestions | Score bar per row | Product, Score, Units sold (60d), Stock left, Days left, Open requests, Suggested action ("Import more", "Hold", "Consider stopping") |
| Staff Activity | Bar | Staff, Sales, Revenue, Voids |

Each chart has an accessible table alternative and tooltips with exact values.

**Money labelling:** discounts are applied to the whole sale, not to lines. Any per-product or per-category money (Best Sellers, Categories) is computed from line totals and must be labelled **"before discounts"**. Sale-level figures (Monthly Summary, dashboard Money from sales) use the sale total and must be labelled **"after discounts"**. Show the label in the column header and in chart tooltips.

### 4.13a Staff (client decision, Dec 2026)
- `/staff` (`report.staff`): every user — name (links to their page), role, status badge, **Sales today**, **Total today** (completed sales). Table from 640px, cards on phones. Refreshes itself every 30 s while visible and on window focus; shows "last updated" time. Link to the Staff Activity report for comparing periods.
- `/staff/<userId>`: title "Sales report — <name> — <period>". Period links Today (default) · This week · This month, plus a From/To custom range (shared date parser; a bad range falls back to Today). Three totals (Number of sales, Items sold, Money from sales — completed only), the sales list (Time, Receipt no. → sale, Items, Total, Payment), then "Voided sales (not in the totals)" with the void reason. Buttons: **Print report** (window.print; the print view hides the shell, period picker and buttons and adds the business name and print time) and **Requests from <name> (n)** → `/requests?by=<userId>` (the list shows "Requests logged by <name> · Show everyone's"), or a disabled **No requests**.

### 4.14 Admin — Users
Table: Name, Email, Phone, Role badge, Status, Last login (cards on phones). Actions: **Add user** (Name, Phone (optional), Role, Email — pre-filled `<firstname>.joypalmaimports@gmail.com` until edited, hint "Their login name … The app never sends email" — and Password: plain-text field with **Generate**, min. 10 characters), **Edit** (name, phone, role), **Permissions**, **Reset password** (dialog with the same password field + Generate; ends the person's sessions within a minute), **Show password** (non-Owners only: dialog "Your password" + **Show their password**; wrong → "That isn't your password", rate-limited like sign-in; then the password in large monospace with **Copy**, "Hides in N s", **Hide**; closes itself after 60 s and drops the value; without a stored copy: "Password not stored — reset it once to make it viewable."; without the server key: "Showing passwords is turned off: PASSWORD_VAULT_KEY is not set on the server."), Deactivate/Reactivate. After Add user or Reset password a **sign-in details** dialog shows the email and password once, with **Copy details** ("Email: … / Password: …"); it closes only via "I've copied it — close". Phone check: `0XXXXXXXXX` or `+233XXXXXXXXX` (spaces and dashes ignored), error "Enter a Ghana number like 024 123 4567 or +233 24 123 4567". Owner cannot deactivate themselves or remove the last Owner. A badge marks users with **Custom permissions** ("· temporary" when one ends at a set time; the tooltip says when).

**Permissions** (`/admin/users/<id>/permissions`, Owner only; PRD §4.2): the person's name and role badge, then
- a **"Covering for the manager?"** card (only when a Manager could do something this person can't): Until (date and time, default tomorrow 18:00) + **Give Manager permissions**;
- permissions grouped by area — Sales, Stock, Products, Requests, Reports, Admin — one row each: plain label, one-line description, "(Sales Staff: on/off)" role default, and a switch. A switch that differs from the role is marked **Extra** (gold) or **Removed** (amber); an extra shows "until …" and an optional **Until** date/time field. Owner-only permissions (users, settings) are shown off and can't be switched on;
- a bar that stays above the bottom nav: "N unsaved changes", **Reset to role defaults** (AlertDialog: "Reset Ama to Sales Staff defaults?") and **Save changes**.

Each row's label is the 44 px touch target for its switch; at 360 px rows stack the Until field under the label. An Owner's page says "Owners always have every permission" instead. Changes reach the person within a minute without signing out.

### 4.15 Admin — Settings
Sections: Business profile (name, logo, address, phone, email), Regional (currency as plain read-only text "Currency: Ghana cedi (GHS, ₵)" — not a field; time zone), Inventory (default low-stock threshold, import lead time in days — how far restock suggestions look ahead for seasonal peaks, default 90), Receipt (footer text, preview).

### 4.16 Admin — Audit Log
Filterable list: When, Who, Action, Entity, summary ("Changed price of Product A from ₵40.00 to ₵45.00"). Expand for before/after JSON diff.

### 4.17 Account (every role)
`/account`, inside the app shell. **Your details** as plain text: name, email, phone, role badge, last sign-in (changed only by the Owner under Admin → Users). Manager, Sales Staff and Viewer open it as "Account details" and see only that, with "Ask the owner if any of these need changing, or if you need a new password." The Owner opens it as "Account & password" and also gets **Change password** (current password, new password ≥ 10 characters, confirm; errors under each field, typed values kept when the server refuses; success toast "Password changed", stays signed in). The server refuses a password change from anyone but the Owner. `/set-password` is only the Owner's forced first sign-in step; anyone else opening it is sent to `/account`.

### 4.18 Install on a phone (PWA)
Web app manifest: name "Joy Palma Imports", short name "Joy Palma", start URL `/dashboard`, `display: standalone` (opens without the browser bars), theme and background colour `#0F4C5C`. Icons are the "JP" monogram (white letters, gold underline, brand teal): favicon 32 px, 192/512 px, a maskable 512 px for Android and a 180 px Apple touch icon. Icons and manifest load without signing in. Page titles: "<Page> · Joy Palma Imports" (e.g. "New Sale · Joy Palma Imports").

## 5. States & feedback
- **Loading:** skeletons for tables/cards; buttons show spinner and disable. Skeletons stream inside a page with `<Suspense>` *after* its permission check (dashboard cards, report pages); there is no route-level `loading.tsx`, which would stream every page and turn the 403/404 pages into HTTP 200. A page that fails to load shows "This page didn't load" with **Try again** inside the shell; an unknown record shows a friendly "Not found" (HTTP 404).
- **Empty states:** friendly illustration/icon + one-line explanation + primary action (e.g. "No products yet — Add your first product").
- **Success:** toast bottom-right (desktop) / top (mobile), 4 s.
- **Errors:** inline under fields for validation; toast for server errors with "Try again". Never lose form data on error.
- **Confirmations:** AlertDialog for void, archive, deactivate.
- **Offline:** banner "You're offline — changes can't be saved right now." under the top bar while the browser is offline (no offline queue in v1).
- **Empty lists:** one line plus the primary action the role can take (e.g. "New sale", "Add product"), or "Clear filters" when filters hide everything.

## 6. Accessibility
- WCAG 2.1 AA contrast; focus rings visible; all inputs labelled; charts have data-table fallback; touch targets ≥ 44 px; works with keyboard only.

## 7. Responsive breakpoints
| Name | Width | Layout |
|---|---|---|
| sm | < 640 | single column, bottom nav, cards instead of tables |
| md | 640–1023 | two-column forms, drawer nav |
| lg | ≥ 1024 | sidebar, multi-column dashboard |
| xl | ≥ 1280 | max content width 1280 px, centred |

## 8. Microcopy guidelines
- Plain, friendly, short. "Sale recorded" not "Transaction successfully persisted".
- Use the business's words: "Restock", "Customer asked for", "Best sellers".
- Money always with the cedi symbol ₵ (the currency is fixed, not a setting).

## 9. Related documents
- [PRD](./PRD.md) · [Database Model](./DATABASE_MODEL.md) · [Build Plan](./PLAN.md)
