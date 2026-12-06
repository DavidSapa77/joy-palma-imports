# Database Model

**Product:** Joy Palma Imports — Inventory & Sales Intelligence System
**Database:** PostgreSQL 15+ · **ORM:** Prisma
**Document version:** 1.0

---

## 1. Design principles

1. **Money as integers.** All money columns are `Int` in **pesewas** (1 GHS = 100 pesewas). `₵12.50` is stored as `1250`. No floats, ever.
2. **Snapshots on transactions.** Each sale line stores the unit price at the time of sale. Changing a product's price never changes history.
   **Cost columns are unused (client decision, Dec 2026: selling price only).** `Product.costPrice`, `PriceHistory.oldCostPrice/newCostPrice`, `StockIn.totalCost`, `StockInItem.unitCost/lineCost`, `Sale.totalCost` and `SaleItem.unitCost/lineCost` stay in the schema (no destructive migration) so old records keep their values, but new records are written with 0 and nothing in the app reads or shows them; the audit log hides cost fields of older entries.
3. **Stock is derived, then cached.** `Product.quantityInStock` is a cached value updated inside the same database transaction as every stock movement. The `StockMovement` ledger is the source of truth and can rebuild the cached value at any time.
4. **Soft state, not deletes.** Sales are voided, products archived, users deactivated.
5. **UTC timestamps.** All `DateTime` values in UTC; the UI converts to `Africa/Accra` (setting).
6. **Everything audited.** Mutations write an `AuditLog` row.
7. **IDs:** `cuid()` strings. Human-friendly numbers (receipt no., SKU) are separate unique columns.

## 2. Entity-relationship diagram

```mermaid
erDiagram
    User ||--o{ Sale : "records"
    User ||--o{ StockIn : "receives"
    User ||--o{ StockAdjustment : "makes"
    User ||--o{ CustomerRequest : "logs"
    User ||--o{ AuditLog : "performs"
    User ||--o{ PriceHistory : "changes"

    Category ||--o{ Product : "groups"

    Product ||--o{ SaleItem : "sold in"
    Product ||--o{ StockInItem : "received in"
    Product ||--o{ StockAdjustment : "adjusted by"
    Product ||--o{ StockMovement : "ledger"
    Product ||--o{ PriceHistory : "price changes"
    Product ||--o{ CustomerRequest : "requested"

    Sale ||--|{ SaleItem : "contains"
    StockIn ||--|{ StockInItem : "contains"
```

## 3. Enums

| Enum | Values |
|---|---|
| `Role` | `OWNER`, `MANAGER`, `SALES`, `VIEWER` |
| `UnitOfMeasure` | `PIECE`, `PACK`, `CARTON`, `DOZEN`, `KG`, `LITRE`, `METRE`, `SET`, `PAIR` |
| `PaymentMethod` | `CASH`, `MOBILE_MONEY`, `BANK_TRANSFER`, `CARD`, `OTHER` — new sales only `CASH` or `MOBILE_MONEY` (client decision, Dec 2026, enforced in `createSale`); the others stay for sales recorded before, unchanged |
| `SaleStatus` | `COMPLETED`, `VOIDED` |
| `MovementType` | `STOCK_IN`, `SALE`, `SALE_VOID`, `ADJUSTMENT` |
| `AdjustmentReason` | `DAMAGED`, `LOST`, `THEFT`, `EXPIRED`, `RECOUNT`, `RETURNED_BY_CUSTOMER`, `OTHER` |
| `RequestStatus` | `OPEN`, `FULFILLED`, `DISMISSED` |
| `LoginOutcome` | `SUCCESS`, `FAILED`, `BLOCKED` |
| `AuditAction` | `CREATE`, `UPDATE`, `ARCHIVE`, `RESTORE`, `VOID`, `LOGIN`, `LOGIN_FAILED`, `PASSWORD_RESET`, `DEACTIVATE`, `PASSWORD_VIEW` (Owner viewed a staff password) |
| `PermissionEffect` | `GRANT`, `REVOKE` (Task 9.3) |

## 4. Tables

### 4.1 `User`
| Column | Type | Notes |
|---|---|---|
| id | String (cuid) | PK |
| name | String | |
| email | String | unique, lower-cased; a login name only (suggested `<firstname>.joypalmaimports@gmail.com`) |
| phone | String? | optional Ghana number, stored without spaces: `0241234567` or `+233241234567` |
| passwordHash | String | bcrypt/argon2 |
| role | Role | default `SALES` |
| isActive | Boolean | default `true`; inactive users cannot log in |
| mustChangePassword | Boolean | default `false`; only ever acted on for an Owner (production seed's first sign-in). Cleared for all non-owners by migration `20261205220000_owner_managed_accounts` |
| passwordVault | String? | encrypted copy of a **non-Owner's** password for Show password: AES-256-GCM, random IV, user id as associated data, key `PASSWORD_VAULT_KEY` (environment only). Written when the Owner creates the user or resets the password; null for Owners (DB check `user_owner_no_password_vault`), for users from before Activity 7b, and when no key is set. Sign-in uses `passwordHash` only |
| sessionVersion | Int | default `0`; raised by an Owner password reset — sessions signed in with an older value end at their next re-check |
| lastLoginAt | DateTime? | |
| createdAt / updatedAt | DateTime | |

### 4.2 `Category`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| name | String | unique |
| description | String? | |
| isActive | Boolean | default `true` |
| createdAt / updatedAt | DateTime | |

### 4.3 `Product`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| sku | String | unique, auto `JPI-00001`, editable by Owner/Manager |
| name | String | indexed |
| description | String? | |
| categoryId | String? | FK → Category |
| unit | UnitOfMeasure | default `PIECE` |
| sellingPrice | Int | pesewas per unit; only Owner can change |
| costPrice | Int | unused, written 0 (§1) |
| quantityInStock | Int | cached; ≥ 0 (CHECK constraint); never edited directly |
| lowStockThreshold | Int? | null → use business default |
| imageUrl | String? | |
| isArchived | Boolean | default `false` |
| createdById | String | FK → User |
| createdAt / updatedAt | DateTime | |

Indexes: `(isArchived, name)`, `(categoryId)`.

### 4.4 `PriceHistory`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| productId | String | FK → Product |
| oldSellingPrice / newSellingPrice | Int | |
| oldCostPrice / newCostPrice | Int | unused, written 0 (§1) |
| changedById | String | FK → User |
| changedAt | DateTime | default now |
| note | String? | |

### 4.5 `StockIn` (a shipment / delivery received)
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| reference | String | unique, auto `SI-2026-0001` |
| receivedAt | DateTime | default now; may be back-dated |
| supplier | String? | |
| note | String? | |
| totalCost | Int | unused, written 0 (§1) |
| receivedById | String | FK → User |
| createdAt | DateTime | |

### 4.6 `StockInItem`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| stockInId | String | FK → StockIn (cascade); indexed (Task 10.2) |
| productId | String | FK → Product |
| quantity | Int | > 0 |
| unitCost | Int | unused, written 0 (§1) |
| lineCost | Int | unused, written 0 (§1) |

### 4.7 `Sale`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| receiptNumber | String | unique, auto `R-2026-000001` |
| soldAt | DateTime | default now; only Owner/Manager may back-date |
| status | SaleStatus | default `COMPLETED` |
| subtotal | Int | Σ lineTotal |
| discount | Int | default 0; Owner/Manager only; ≤ subtotal |
| total | Int | subtotal − discount |
| totalCost | Int | unused, written 0 (§1) |
| paymentMethod | PaymentMethod | default `CASH` |
| customerName | String? | |
| customerPhone | String? | |
| note | String? | |
| soldById | String | FK → User |
| voidedAt | DateTime? | |
| voidedById | String? | FK → User |
| voidReason | String? | required when voided |
| createdAt / updatedAt | DateTime | |

Indexes: `(soldAt)`, `(status, soldAt)`, `(soldById, soldAt)`.

### 4.8 `SaleItem`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| saleId | String | FK → Sale (cascade) |
| productId | String | FK → Product |
| productName | String | snapshot (so receipts stay readable if renamed) |
| quantity | Int | > 0 |
| unitPrice | Int | **snapshot** of Product.sellingPrice at sale time |
| unitCost | Int | unused, written 0 (§1) |
| lineTotal | Int | quantity × unitPrice |
| lineCost | Int | unused, written 0 (§1) |

Index: `(productId)`, `(saleId)` (Task 10.2: the foreign key had no index).

### 4.9 `StockAdjustment`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| productId | String | FK → Product |
| quantityChange | Int | positive or negative, ≠ 0 |
| reason | AdjustmentReason | |
| note | String? | required when reason = `OTHER` |
| adjustedById | String | FK → User |
| adjustedAt | DateTime | default now |

### 4.10 `StockMovement` (ledger — source of truth for stock)
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| productId | String | FK → Product |
| type | MovementType | |
| quantityChange | Int | + for in, − for out |
| balanceAfter | Int | stock after this movement |
| referenceId | String | id of StockIn / Sale / StockAdjustment |
| occurredAt | DateTime | |
| userId | String | FK → User |

Index: `(productId, occurredAt)`, `(occurredAt)` (Task 10.2: the ledger newest first).

### 4.11 `CustomerRequest` (unmet demand)
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| productId | String? | FK → Product, if it's an existing (out-of-stock) product |
| itemName | String | free text; copied from product name when productId set |
| quantityWanted | Int? | |
| note | String? | |
| status | RequestStatus | default `OPEN` |
| requestedAt | DateTime | default now |
| loggedById | String | FK → User |

Index: `(itemName)`, `(productId)`, `(requestedAt)`.

### 4.12 `AuditLog`
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| userId | String? | FK → User (null for failed login with unknown email) |
| action | AuditAction | |
| entityType | String | e.g. `Product`, `Sale` |
| entityId | String? | |
| before | Json? | |
| after | Json? | |
| ipAddress | String? | |
| createdAt | DateTime | |

Index: `(entityType, entityId)`, `(createdAt)`, `(userId, createdAt)` (Task 10.2).

### 4.13 `Setting` (single row)
| Column | Type | Notes |
|---|---|---|
| id | Int | PK, always 1 |
| businessName | String | default "Joy Palma Imports Limited" |
| logoUrl | String? | |
| address / phone / email | String? | for receipts |
| currencyCode | String | always `GHS` (CHECK `setting_currency_ghs`; not editable, the app ignores it) |
| currencySymbol | String | always `₵` (same CHECK) |
| timeZone | String | default `Africa/Accra` |
| defaultLowStockThreshold | Int | default 5 |
| importLeadTimeDays | Int | default 90; 7–365 (CHECK). Days a shipment takes to arrive: restock suggestions look this far ahead for seasonal peaks (§7.1). Added in Phase 8 |
| receiptFooter | String? | |
| updatedAt | DateTime | |

### 4.14 `Counter` (for human-friendly sequential numbers)
| Column | Type | Notes |
|---|---|---|
| key | String | PK, e.g. `receipt:2026`, `stockin:2026`, `sku` |
| value | Int | incremented inside the transaction |

### 4.15 `LoginAttempt` (login rate limiting)
| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| email | String | lower-cased, as typed (may not be a real user) |
| ipAddress | String | client IP, "unknown" if not available |
| outcome | LoginOutcome | `SUCCESS`, `FAILED`, `BLOCKED` |
| createdAt | DateTime | |

Index: `(email, ipAddress, createdAt)`, `(createdAt)`. Rule: 5 `FAILED` rows for the same email + IP within 15 minutes (since the last `SUCCESS`) block further attempts until the oldest of them is 15 minutes old. `BLOCKED` rows don't extend the lockout. Stored in the database so the limit survives restarts. Added in Task 2.1.

### 4.16 `UserPermissionOverride` (per-user permissions, Task 9.3)
The Owner switches single permissions on or off for one user on top of their role (PRD §4.1).

| Column | Type | Notes |
|---|---|---|
| id | String | PK |
| userId | String | FK → User (the person whose permissions change) |
| permission | String | a key from `src/lib/permissions.ts` `PERMISSIONS`, e.g. `sale.void` |
| effect | PermissionEffect | `GRANT` (an extra the role lacks) or `REVOKE` (removes one the role has) |
| expiresAt | DateTime? | null = until changed; ignored from this instant on |
| grantedById | String | FK → User (the Owner who made the last change) |
| createdAt / updatedAt | DateTime | |

Unique: `(userId, permission)` — one row per user and permission, updated in place. Rules:
- **Effective permissions = role permissions + active GRANTs − active REVOKEs** (`effectivePermissions` in `lib/permissions.ts`). Active = `expiresAt` null or in the future; expired rows are ignored automatically, no job needed.
- A GRANT of something the role already has, or a REVOKE of something it lacks, changes nothing.
- `user.manage` and `settings.manage` are never granted (`NEVER_GRANTABLE`), even if a row says so. The `OWNER` role is never changed by overrides, so an Owner can't edit their own.
- Nothing is deleted: "back to the role default" and "Reset to role defaults" end the row (`expiresAt = now`). The history is in the audit log (one `UPDATE` row on the `User` per change, e.g. `after: { permission, access: "extra", until }`; expiries write nothing).
- The session carries the effective list (`session.user.permissions`) and the next expiry; it is re-read at most once a minute and right when an extra ends (`server/auth/refresh-token.ts`), so changes apply without signing out.

## 5. Prisma schema

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
}

enum Role {
  OWNER
  MANAGER
  SALES
  VIEWER
}

enum UnitOfMeasure {
  PIECE
  PACK
  CARTON
  DOZEN
  KG
  LITRE
  METRE
  SET
  PAIR
}

enum PaymentMethod {
  CASH
  MOBILE_MONEY
  BANK_TRANSFER
  CARD
  OTHER
}

enum SaleStatus {
  COMPLETED
  VOIDED
}

enum MovementType {
  STOCK_IN
  SALE
  SALE_VOID
  ADJUSTMENT
}

enum AdjustmentReason {
  DAMAGED
  LOST
  THEFT
  EXPIRED
  RECOUNT
  RETURNED_BY_CUSTOMER
  OTHER
}

enum RequestStatus {
  OPEN
  FULFILLED
  DISMISSED
}

enum AuditAction {
  CREATE
  UPDATE
  ARCHIVE
  RESTORE
  VOID
  LOGIN
  LOGIN_FAILED
  PASSWORD_RESET
  DEACTIVATE
  PASSWORD_VIEW
}

model User {
  id                 String    @id @default(cuid())
  name               String
  email              String    @unique
  phone              String?
  passwordHash       String
  passwordVault      String?   // never for an OWNER (CHECK user_owner_no_password_vault)
  role               Role      @default(SALES)
  isActive           Boolean   @default(true)
  mustChangePassword Boolean   @default(false)
  sessionVersion     Int       @default(0)
  lastLoginAt        DateTime?
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt

  productsCreated  Product[]         @relation("ProductCreatedBy")
  sales            Sale[]            @relation("SoldBy")
  voidedSales      Sale[]            @relation("VoidedBy")
  stockIns         StockIn[]
  adjustments      StockAdjustment[]
  movements        StockMovement[]
  requests         CustomerRequest[]
  priceChanges     PriceHistory[]
  auditLogs        AuditLog[]
}

model Category {
  id          String    @id @default(cuid())
  name        String    @unique
  description String?
  isActive    Boolean   @default(true)
  products    Product[]
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
}

model Product {
  id                String        @id @default(cuid())
  sku               String        @unique
  name              String
  description       String?
  categoryId        String?
  category          Category?     @relation(fields: [categoryId], references: [id])
  unit              UnitOfMeasure @default(PIECE)
  sellingPrice      Int
  costPrice         Int           @default(0)
  quantityInStock   Int           @default(0)
  lowStockThreshold Int?
  imageUrl          String?
  isArchived        Boolean       @default(false)
  createdById       String
  createdBy         User          @relation("ProductCreatedBy", fields: [createdById], references: [id])
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt

  saleItems     SaleItem[]
  stockInItems  StockInItem[]
  adjustments   StockAdjustment[]
  movements     StockMovement[]
  priceHistory  PriceHistory[]
  requests      CustomerRequest[]

  @@index([isArchived, name])
  @@index([categoryId])
}

model PriceHistory {
  id              String   @id @default(cuid())
  productId       String
  product         Product  @relation(fields: [productId], references: [id])
  oldSellingPrice Int
  newSellingPrice Int
  oldCostPrice    Int
  newCostPrice    Int
  changedById     String
  changedBy       User     @relation(fields: [changedById], references: [id])
  changedAt       DateTime @default(now())
  note            String?

  @@index([productId, changedAt])
}

model StockIn {
  id           String        @id @default(cuid())
  reference    String        @unique
  receivedAt   DateTime      @default(now())
  supplier     String?
  note         String?
  totalCost    Int
  receivedById String
  receivedBy   User          @relation(fields: [receivedById], references: [id])
  items        StockInItem[]
  createdAt    DateTime      @default(now())

  @@index([receivedAt])
}

model StockInItem {
  id        String  @id @default(cuid())
  stockInId String
  stockIn   StockIn @relation(fields: [stockInId], references: [id], onDelete: Cascade)
  productId String
  product   Product @relation(fields: [productId], references: [id])
  quantity  Int
  unitCost  Int
  lineCost  Int

  @@index([productId])
  @@index([stockInId]) // Task 10.2: stock-in detail
}

model Sale {
  id             String        @id @default(cuid())
  receiptNumber  String        @unique
  soldAt         DateTime      @default(now())
  status         SaleStatus    @default(COMPLETED)
  subtotal       Int
  discount       Int           @default(0)
  total          Int
  totalCost      Int
  paymentMethod  PaymentMethod @default(CASH)
  customerName   String?
  customerPhone  String?
  note           String?
  soldById       String
  soldBy         User          @relation("SoldBy", fields: [soldById], references: [id])
  voidedAt       DateTime?
  voidedById     String?
  voidedBy       User?         @relation("VoidedBy", fields: [voidedById], references: [id])
  voidReason     String?
  items          SaleItem[]
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt

  @@index([soldAt])
  @@index([status, soldAt])
  @@index([soldById, soldAt])
}

model SaleItem {
  id          String  @id @default(cuid())
  saleId      String
  sale        Sale    @relation(fields: [saleId], references: [id], onDelete: Cascade)
  productId   String
  product     Product @relation(fields: [productId], references: [id])
  productName String
  quantity    Int
  unitPrice   Int
  unitCost    Int
  lineTotal   Int
  lineCost    Int

  @@index([productId])
  @@index([saleId]) // Task 10.2: receipts, sale detail, voids
}

model StockAdjustment {
  id             String           @id @default(cuid())
  productId      String
  product        Product          @relation(fields: [productId], references: [id])
  quantityChange Int
  reason         AdjustmentReason
  note           String?
  adjustedById   String
  adjustedBy     User             @relation(fields: [adjustedById], references: [id])
  adjustedAt     DateTime         @default(now())

  @@index([productId, adjustedAt])
}

model StockMovement {
  id             String       @id @default(cuid())
  productId      String
  product        Product      @relation(fields: [productId], references: [id])
  type           MovementType
  quantityChange Int
  balanceAfter   Int
  referenceId    String
  occurredAt     DateTime     @default(now())
  userId         String
  user           User         @relation(fields: [userId], references: [id])

  @@index([productId, occurredAt])
  @@index([occurredAt]) // Task 10.2: movement ledger, newest first
}

model CustomerRequest {
  id             String        @id @default(cuid())
  productId      String?
  product        Product?      @relation(fields: [productId], references: [id])
  itemName       String
  quantityWanted Int?
  note           String?
  status         RequestStatus @default(OPEN)
  requestedAt    DateTime      @default(now())
  loggedById     String
  loggedBy       User          @relation(fields: [loggedById], references: [id])

  @@index([itemName])
  @@index([productId])
  @@index([requestedAt])
}

model AuditLog {
  id         String      @id @default(cuid())
  userId     String?
  user       User?       @relation(fields: [userId], references: [id])
  action     AuditAction
  entityType String
  entityId   String?
  before     Json?
  after      Json?
  ipAddress  String?
  createdAt  DateTime    @default(now())

  @@index([entityType, entityId])
  @@index([createdAt])
  @@index([userId, createdAt]) // Task 10.2: audit log filtered by user
}

model Setting {
  id                       Int      @id @default(1)
  businessName             String   @default("Joy Palma Imports Limited")
  logoUrl                  String?
  address                  String?
  phone                    String?
  email                    String?
  currencyCode             String   @default("GHS")
  currencySymbol           String   @default("₵")
  timeZone                 String   @default("Africa/Accra")
  defaultLowStockThreshold Int      @default(5)
  importLeadTimeDays       Int      @default(90)
  receiptFooter            String?
  updatedAt                DateTime @updatedAt
}

model Counter {
  key   String @id
  value Int    @default(0)
}

// Task 9.3 (migration 20261203044418_user_permission_overrides); User gains
// permissionOverrides / permissionOverridesMade relations.
enum PermissionEffect {
  GRANT
  REVOKE
}

model UserPermissionOverride {
  id          String           @id @default(cuid())
  userId      String
  user        User             @relation("OverrideUser", fields: [userId], references: [id])
  permission  String
  effect      PermissionEffect
  expiresAt   DateTime?
  grantedById String
  grantedBy   User             @relation("OverrideGrantedBy", fields: [grantedById], references: [id])
  createdAt   DateTime         @default(now())
  updatedAt   DateTime         @updatedAt

  @@unique([userId, permission])
}
```

Add these raw-SQL constraints in a migration (Prisma doesn't express CHECKs):

```sql
ALTER TABLE "Product"     ADD CONSTRAINT product_stock_nonneg   CHECK ("quantityInStock" >= 0);
ALTER TABLE "Product"     ADD CONSTRAINT product_price_nonneg   CHECK ("sellingPrice" >= 0 AND "costPrice" >= 0);
ALTER TABLE "SaleItem"    ADD CONSTRAINT saleitem_qty_pos       CHECK ("quantity" > 0);
ALTER TABLE "StockInItem" ADD CONSTRAINT stockinitem_qty_pos    CHECK ("quantity" > 0);
ALTER TABLE "Sale"        ADD CONSTRAINT sale_discount_valid    CHECK ("discount" >= 0 AND "discount" <= "subtotal");
ALTER TABLE "Setting"     ADD CONSTRAINT setting_single_row     CHECK ("id" = 1);
-- Phase 8 (migration 20261202090000_import_lead_time):
ALTER TABLE "Setting"     ADD CONSTRAINT setting_lead_time_range CHECK ("importLeadTimeDays" BETWEEN 7 AND 365);
```

## 6. Transaction flows

### 6.1 Record a sale (single DB transaction)
1. Validate input (Zod): ≥ 1 line, quantity > 0, discount allowed only for OWNER/MANAGER, `soldAt` only back-datable by OWNER/MANAGER.
2. For each line: `SELECT ... FOR UPDATE` the product row (locks against concurrent sales). Reject if archived or `quantityInStock < quantity`.
3. Copy `sellingPrice` → `unitPrice` and compute `lineTotal` (cost columns are written 0, §1). **Never trust a price sent from the browser.**
4. Compute `subtotal` and `total`.
5. Increment `Counter('receipt:YYYY')` → `receiptNumber`.
6. Insert `Sale` + `SaleItem`s.
7. Decrement `Product.quantityInStock`; insert `StockMovement(type=SALE)` with `balanceAfter`.
8. Insert `AuditLog(CREATE, Sale)`.

### 6.2 Void a sale
Lock sale → must be `COMPLETED` → set `VOIDED`, `voidedAt`, `voidedById`, `voidReason` → for each item increment stock + `StockMovement(SALE_VOID)` → audit.

### 6.3 Stock-in (Restock)
The Stock page's **Restock** dialog writes a one-line stock-in with no supplier (Dec 2026).
Lock products → insert `StockIn` + items → increment stock → `StockMovement(STOCK_IN)` → audit. Costs are written as 0 and `Product.costPrice` is never changed.

### 6.4 Adjustment — removed from the app (Dec 2026)
Past adjustments stay in the database and still count in stock. Former flow: lock product → reject if result < 0 → insert `StockAdjustment` → update stock → `StockMovement(ADJUSTMENT)` → audit.

### 6.5 Change selling price (Owner and Manager, `product.price.change`)
Update product → insert `PriceHistory` → audit.

## 7. Report queries (reference)

Every report excludes `status = 'VOIDED'` sales and filters `soldAt` by the period converted from business time zone to UTC.

**Best sellers by quantity / revenue**
```sql
SELECT si."productId", si."productName",
       SUM(si.quantity)   AS units_sold,
       SUM(si."lineTotal") AS revenue
FROM "SaleItem" si
JOIN "Sale" s ON s.id = si."saleId"
WHERE s.status = 'COMPLETED' AND s."soldAt" >= $1 AND s."soldAt" < $2
GROUP BY si."productId", si."productName"
ORDER BY units_sold DESC   -- or revenue DESC
LIMIT 20;
```

**Monthly summary**
```sql
SELECT date_trunc('month', s."soldAt" AT TIME ZONE 'Africa/Accra') AS month,
       COUNT(*) AS sales_count,
       SUM(s.total) AS revenue,
       SUM(s.discount) AS discounts
FROM "Sale" s
WHERE s.status = 'COMPLETED' AND s."soldAt" >= $1 AND s."soldAt" < $2
GROUP BY 1 ORDER BY 1;
```
> Note: discounts are applied at sale level, so per-product money uses line totals (pre-discount) and the monthly summary uses the sale total (post-discount). Label this clearly in the UI.

**Slow movers / dead stock**: products where `quantityInStock > 0` and units sold in the period ≤ N, ordered by days since last sale (`MAX(soldAt)`).

**Sell-through rate** = units sold in period ÷ (units received in period + opening stock).

**Days of stock left** = `quantityInStock ÷ (units sold in last 30 days ÷ 30)`.

**Most requested**: `GROUP BY lower(trim(itemName))`, count, Σ quantityWanted, status = OPEN.

**Restock score** (0–100, used for "Suggested to import"):
```
velocity_score   = normalised(units sold last 60 days)        weight 0.5
scarcity_score   = 1 − min(days_of_stock_left / 60, 1)         weight 0.3
demand_score     = normalised(open request count last 60 days) weight 0.2
```

### 7.1 Implementation notes (Task 8.1)

Implemented in `src/server/queries/reports.ts` (SQL) and `src/lib/report-math.ts` (pure calculations, unit-tested). Every function takes the viewer's role: reports need `report.revenue` (Most requested: `request.view`; Staff activity: `report.staff`). No report returns cost, profit, COGS, margin or stock value at cost (selling price only, §1); best sellers rank by quantity or money.

- **Time zones.** `DateTime` columns are `timestamp` without time zone holding UTC. Raw SQL passes range bounds as `($1::timestamptz AT TIME ZONE 'UTC')`, never as a bare parameter, because the database session's `TimeZone` may not be UTC (the local dev server runs in `Africa/Lagos`). Day/month buckets use `("soldAt" AT TIME ZONE 'UTC') AT TIME ZONE <business tz>`. Empty days/months are filled with zero.
- **Money basis.** Best sellers, categories: line totals (**before discounts**). KPIs, revenue trend, monthly summary: sale totals (**after discounts**). Share of revenue % is of all rows matching the same period and category filter.
- **KPIs** compare with `getPreviousPeriod`. Change % is `null` when the previous period was 0 (UI shows "new"), 0 when both are 0.
- **Best-selling product** (dashboard box): the product with the most units in the period (ties: more money, then name), compared with its own units in the previous period.
- **Slow movers:** unarchived, in stock, ≤ N units sold in the period (default 2). "Days since" = calendar days since the last completed sale; for a product never sold, since its first stock-in (or creation). Longest idle first.
- **Sell-through:** opening stock = Σ ledger movements before the period start (never below 0); received = stock-in lines in the period.
- **Most requested:** same grouping as the requests list (`lib/request-rules.ts`); default status `OPEN`, or any single status / all.
- **Staff activity:** active users whose role can record sales, plus anyone with activity. Sales, items and revenue count completed sales; "voided sales" are the person's sales in the period that were later voided; "voids performed" are voids they made in the period.

**Restock suggestions** (`getRestockSuggestions`, window = the 60 days ending now). Candidates: every unarchived product, plus items with open requests in the window that aren't carried (free text, or an archived product).

- **Seasons (look-ahead).** Imports take weeks to arrive, so for each unarchived product the query compares the units sold in the **coming L days last year** — L = Settings → **Import lead time (days)**, default 90 — from today's business date one year ago (e.g. now = 1 Dec 2026, L = 90 → 1 Dec 2025 – 1 Mar 2026), with its **normal pace** for L days (units in the last 365 days × L ÷ 365). The product is **seasonal** when that period sold **≥ 8 units and ≥ 2×** the normal pace (`detectSeason`, `SEASON_RULES`; raised from ≥ 5 units and ≥ 1.5× in Phase 9 because the looser bar marked most of the catalogue seasonal). Its *peak* is the best month of that period plus the neighbouring months that sold at least half as much (e.g. "Aug–Sep").
- **Yearly peaks.** Separately, over the **12 complete months before this one** (business months), a product has a **yearly peak** when a month sold **≥ 2× its normal monthly pace** (total ÷ 12), the peak — that best month plus neighbouring months that are also ≥ 2× the pace and sold at least half as much — totals **≥ 8 units** (`detectYearlyPeak`, same `SEASON_RULES`). Its *next peak* is the next time the peak's first calendar month comes round (this month counts). A product with a yearly peak is **never "Consider stopping"**.
- **Expected units** = units sold in the window; for a seasonal product, the larger of that and last year's coming L days scaled to 60 days. Velocity and days of stock left use expected units.
- Normalisation is against the best value in the same list: velocity = expected units ÷ most expected units of any candidate; demand = open requests ÷ most open requests.
- Days of stock left = ⌊stock × 60 ÷ expected units⌋. Out of stock and wanted (sold or requested) = 0 days (scarcity 1). No estimate (nothing sold, or out of stock and nobody asked) = scarcity 0.
- Score = round(100 × (0.5 velocity + 0.3 scarcity + 0.2 demand)).

| Suggested action | Rule |
|---|---|
| **Seasonal — import before ‹month›** | seasonal (look-ahead) **and** stock < units sold in last year's coming L days. The month is the start of the peak ("Seasonal — in season now" when the peak starts this month) |
| **Import more** | score ≥ 40 **and** days of stock left ≤ 60 (out of stock = 0) **and**, if nothing sold or is expected, ≥ 3 open requests |
| **Consider stopping** | **no peak of either kind**, in the catalogue and in stock, **no** open requests, sells at < 25% of the best seller's pace (velocity < 0.25), **and** ≥ 180 days of stock left (or nothing sold in the window) |
| **Hold** | everything else (good sellers with plenty of stock, items with a few requests, seasonal products whose stock already covers last year's season) |
| **Hold** shown as **Seasonal — next peak ‹month›** | a Hold for a product with a yearly peak and no look-ahead season ("Seasonal — peak this month" when the next peak is this month) |

A product with a peak of either kind is never "Consider stopping". The wording is advice, not an order (it was "Stop importing" until Phase 9): the rule only sees a limited sales history. Every suggestion carries a one-line **reason** (`restockReason`), e.g. "Sold 5 in the last 60 days, out of stock, 3 open requests"; "Sold 24 in Aug–Sep last year (about 2.1× its normal pace); 3 in stock"; "Sold 9 in Aug–Sep 2026; next peak in Aug — 2 sold in the last 60 days, 21 in stock (~630 days)"; "Sold 14 in the last 60 days, 54 in stock (~231 days); enough stock for now"; "No sales in the last 60 days, 10 in stock, nobody asking".

Sorted by score, then Import more → Seasonal → Hold → Consider stopping, then units sold. Thresholds live in `RESTOCK_THRESHOLDS` and `SEASON_RULES` (`lib/report-math.ts`); change both places together. Limit: with less than a year of history every month with a burst of sales looks like a peak, so many products show "Seasonal — next peak" at first; the yearly-peak rule only affects Hold vs Consider stopping, never asks to import.

`pnpm reports:check` runs every report against the database in `DATABASE_URL` (the seeded dev data), prints top sellers / slow movers / restock suggestions and fails if any query takes over 300 ms.

## 8. Seed data
- 1 Owner (email/password from env vars `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`).
- Settings row.
- Demo mode only (`SEED_DEMO=true`): 6 categories, ~30 products, 3 stock-ins, ~400 sales spread over 12 months with seasonal variation, ~40 customer requests, 1 manager + 2 sales users.

## 9. Backups & retention
- Daily automated backups — how depends on the OVH hosting plan (to be written in the new deployment guide, see PLAN 11.1b).
- Audit log retained indefinitely (small).
- Monthly CSV export available to the Owner as an extra safety copy.
