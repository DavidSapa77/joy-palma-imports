import type { AuditAction } from "@prisma/client";

import { isSecretKey, REDACTED } from "@/lib/audit";
import { permissionLabel } from "@/lib/permission-catalog";
import { type Access, ROLE_LABELS } from "@/lib/permissions";
import { REQUEST_STATUS_LABELS } from "@/lib/request-rules";
import { canAccessPath } from "@/lib/routes";
import { PAYMENT_METHOD_LABELS } from "@/lib/sale-rules";
import { ADJUSTMENT_MODE_LABELS, formatChange, REASON_LABELS } from "@/lib/stock-adjustment-rules";
import { UNIT_LABELS } from "@/lib/units";

/**
 * Audit Log page (UI spec §4.16, Task 9.1): turns stored audit rows into a
 * one-line summary ("Changed selling price of Rice cooker from ₵350.00 to
 * ₵380.00"), a before/after diff of the changed fields only, and a link to
 * the record. Pure: names, money and dates come in through `AuditFormat`.
 *
 * Passwords, hashes and tokens never reach the screen: secret-looking keys,
 * "[redacted]" values and bcrypt hashes are dropped at any depth before
 * anything is formatted (lib/audit.ts already redacts them when stored).
 */

export const AUDIT_ACTIONS = [
  "CREATE",
  "UPDATE",
  "ARCHIVE",
  "RESTORE",
  "VOID",
  "LOGIN",
  "LOGIN_FAILED",
  "PASSWORD_RESET",
  "DEACTIVATE",
] as const satisfies readonly AuditAction[];

export const AUDIT_ACTION_LABELS: Readonly<Record<AuditAction, string>> = {
  CREATE: "Created",
  UPDATE: "Updated",
  ARCHIVE: "Archived",
  RESTORE: "Restored",
  VOID: "Voided",
  LOGIN: "Signed in",
  LOGIN_FAILED: "Failed sign-in",
  PASSWORD_RESET: "Password reset",
  DEACTIVATE: "Deactivated",
};

/** Every entityType the app writes (lib/audit.ts callers). */
export const AUDIT_ENTITY_TYPES = [
  "Product",
  "Sale",
  "StockIn",
  "StockAdjustment",
  "CustomerRequest",
  "Category",
  "User",
  "Setting",
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export const AUDIT_ENTITY_LABELS: Readonly<Record<AuditEntityType, string>> = {
  Product: "Product",
  Sale: "Sale",
  StockIn: "Stock-in",
  StockAdjustment: "Stock adjustment",
  CustomerRequest: "Customer request",
  Category: "Category",
  User: "User",
  Setting: "Settings",
};

export function isAuditEntityType(value: string): value is AuditEntityType {
  return (AUDIT_ENTITY_TYPES as readonly string[]).includes(value);
}

export function entityTypeLabel(entityType: string): string {
  return isAuditEntityType(entityType) ? AUDIT_ENTITY_LABELS[entityType] : entityType;
}

/** Why a sign-in failed (server/auth/authenticate.ts). */
export const LOGIN_FAILURE_LABELS: Readonly<Record<string, string>> = {
  WRONG_PASSWORD: "wrong password",
  UNKNOWN_EMAIL: "unknown email",
  INACTIVE: "account deactivated",
  RATE_LIMITED: "too many attempts",
};

export type AuditEntry = {
  action: AuditAction;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
};

export type AuditFormat = {
  money: (pesewas: number) => string;
  dateTime: (instant: Date) => string;
  /** Current name of a product, user or category by id, when known. */
  name: (id: string) => string | undefined;
};

// ---------------------------------------------------------------------------
// Secrets

const BCRYPT_HASH = /^\$2[abxy]?\$\d{2}\$/;

function isSecretValue(value: unknown): boolean {
  return value === REDACTED || (typeof value === "string" && BCRYPT_HASH.test(value));
}

/** Deep copy without secret keys or secret-looking values. */
export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((v) => !isSecretValue(v)).map(withoutSecrets);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (isSecretKey(key) || isSecretValue(v)) continue;
      out[key] = withoutSecrets(v);
    }
    return out;
  }
  return value;
}

type Json = Record<string, unknown>;

/** The JSON snapshot as an object, secrets removed ({} for null / non-objects). */
function snapshot(value: unknown): Json {
  const clean = withoutSecrets(value);
  return clean !== null && typeof clean === "object" && !Array.isArray(clean)
    ? (clean as Json)
    : {};
}

const str = (o: Json, key: string) => {
  const v = o[key];
  return typeof v === "string" && v !== "" ? v : undefined;
};
const num = (o: Json, key: string) => {
  const v = o[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};
const list = (o: Json, key: string): Json[] => {
  const v = o[key];
  return Array.isArray(v) ? v.filter((x): x is Json => x !== null && typeof x === "object") : [];
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------
// Field labels and values

const FIELD_LABELS: Readonly<Record<string, string>> = {
  name: "Name",
  sku: "SKU",
  description: "Description",
  categoryId: "Category",
  unit: "Unit",
  sellingPrice: "Selling price",
  costPrice: "Cost price",
  lowStockThreshold: "Low-stock threshold",
  imageUrl: "Image",
  isArchived: "Archived",
  quantityInStock: "Stock",
  startingQuantity: "Starting quantity",
  rebuiltFromLedger: "Rebuilt from the ledger",
  stockInReference: "Stock-in",
  email: "Email",
  role: "Role",
  isActive: "Active",
  mustChangePassword: "Must change password",
  passwordChanged: "Password changed",
  passwordReset: "Password reset",
  status: "Status",
  itemName: "Item",
  quantityWanted: "Quantity wanted",
  message: "Message",
  expectedDate: "Expected date",
  replyId: "Reply",
  note: "Note",
  receiptNumber: "Receipt",
  soldAt: "Sold at",
  backdated: "Back-dated",
  subtotal: "Subtotal",
  discount: "Discount",
  total: "Total",
  totalCost: "Total cost",
  paymentMethod: "Payment",
  customerName: "Customer",
  customerPhone: "Customer phone",
  lines: "Items",
  voidedAt: "Voided at",
  voidReason: "Void reason",
  stockReturned: "Stock returned",
  reference: "Reference",
  receivedAt: "Received at",
  supplier: "Supplier",
  updateCostPrice: "Update cost price",
  productName: "Product",
  quantityChange: "Change",
  mode: "How",
  enteredQuantity: "Quantity entered",
  reason: "Reason",
  businessName: "Business name",
  logoUrl: "Logo",
  address: "Address",
  phone: "Phone",
  currencyCode: "Currency code",
  currencySymbol: "Currency symbol",
  timeZone: "Time zone",
  defaultLowStockThreshold: "Default low-stock threshold",
  importLeadTimeDays: "Import lead time (days)",
  receiptFooter: "Receipt footer",
  permission: "Permission",
  permissions: "Permissions",
  access: "Access",
  until: "Until",
  grantedRole: "Permissions of",
  permissionsReset: "Reset to role defaults",
};

const MONEY_FIELDS = new Set([
  "sellingPrice",
  "costPrice",
  "subtotal",
  "discount",
  "total",
  "totalCost",
  "unitPrice",
  "unitCost",
  "lineTotal",
  "lineCost",
]);
const DATE_FIELDS = new Set(["soldAt", "receivedAt", "voidedAt", "until"]);

/** Ids are links, not facts: hidden from the diff (except the category, shown by name). */
const isHiddenField = (key: string) => key === "id" || (key.endsWith("Id") && key !== "categoryId");

export function fieldLabel(key: string): string {
  const known = FIELD_LABELS[key];
  if (known) return known;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function lookup(labels: Readonly<Record<string, string>>, value: string) {
  return Object.hasOwn(labels, value) ? labels[value] : undefined;
}

function enumLabel(key: string, value: string): string {
  const byField: Record<string, Readonly<Record<string, string>>[]> = {
    role: [ROLE_LABELS],
    grantedRole: [ROLE_LABELS],
    access: [{ "role default": "Role default", extra: "Extra", removed: "Removed" }],
    status: [REQUEST_STATUS_LABELS, { COMPLETED: "Completed", VOIDED: "Voided" }],
    paymentMethod: [PAYMENT_METHOD_LABELS],
    reason: [REASON_LABELS, LOGIN_FAILURE_LABELS],
    unit: [UNIT_LABELS],
    mode: [ADJUSTMENT_MODE_LABELS],
  };
  for (const labels of byField[key] ?? []) {
    const label = lookup(labels, value);
    if (label) return label;
  }
  return value;
}

/** One line per sale / stock-in line: "2 × Rice cooker @ ₵350.00". */
function formatLines(lines: Json[], fmt: AuditFormat): string {
  return lines
    .map((line) => {
      const productId = str(line, "productId");
      const name =
        str(line, "productName") ?? (productId && fmt.name(productId)) ?? "Unknown product";
      const quantity = num(line, "quantity") ?? 0;
      const price = num(line, "unitPrice") ?? num(line, "unitCost");
      return `${quantity} × ${name}${price === undefined ? "" : ` @ ${fmt.money(price)}`}`;
    })
    .join("; ");
}

export function formatAuditValue(key: string, value: unknown, fmt: AuditFormat): string {
  if (value === null || value === undefined || value === "") {
    return key === "categoryId" ? "None" : "—";
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    if (MONEY_FIELDS.has(key)) return fmt.money(value);
    if (key === "quantityChange") return formatChange(value);
    return value.toLocaleString("en-GB");
  }
  if (typeof value === "string") {
    if (key === "categoryId") return fmt.name(value) ?? "Unknown category";
    if (key === "permission") return permissionLabel(value);
    if (DATE_FIELDS.has(key)) {
      const time = Date.parse(value);
      return Number.isNaN(time) ? value : fmt.dateTime(new Date(time));
    }
    return enumLabel(key, value);
  }
  if (Array.isArray(value)) {
    if (key === "permissions") {
      const names = value.filter((x): x is string => typeof x === "string").map(permissionLabel);
      return names.length > 0 ? names.join(", ") : "—";
    }
    const rows = value.filter((x): x is Json => x !== null && typeof x === "object");
    return rows.length > 0 ? formatLines(rows, fmt) : "—";
  }
  return JSON.stringify(withoutSecrets(value));
}

// ---------------------------------------------------------------------------
// Diff

export type AuditDiffRow = { key: string; label: string; before: string; after: string };

/**
 * The fields that changed, with display values. A created record shows its
 * new values (before "—"); a field recorded on one side only counts as
 * changed. Ids, secrets and rows that are "—" on both sides are left out;
 * sign-ins have no diff.
 */
export function auditDiff(entry: AuditEntry, fmt: AuditFormat): AuditDiffRow[] {
  // A sign-in changes nothing; its summary already says who and why.
  if (entry.action === "LOGIN" || entry.action === "LOGIN_FAILED") return [];
  const before = snapshot(entry.before);
  const after = snapshot(entry.after);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const rows: AuditDiffRow[] = [];
  for (const key of keys) {
    if (isHiddenField(key)) continue;
    if (same(before[key], after[key])) continue;
    const row = {
      key,
      label: fieldLabel(key),
      before: formatAuditValue(key, before[key], fmt),
      after: formatAuditValue(key, after[key], fmt),
    };
    if (key === "categoryId" && before[key] === undefined) row.before = "—";
    if (row.before === "—" && row.after === "—") continue;
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Summary

/** "a", "a and b", "a, b and c". */
function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const lower = (label: string) => (label === "SKU" ? label : label.toLowerCase());

function changedKeys(before: Json, after: Json, ignore: readonly string[] = []): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => !ignore.includes(k) && !isHiddenField(k) && k in before && !same(before[k], after[k]),
  );
}

/** "Changed selling price of X from ₵350.00 to ₵380.00 and cost price from … to …". */
function priceChanges(name: string, before: Json, after: Json, fmt: AuditFormat): string {
  const parts = (["sellingPrice", "costPrice"] as const).flatMap((k) => {
    const from = num(before, k);
    const to = num(after, k);
    return from === undefined || to === undefined || from === to
      ? []
      : [{ label: lower(fieldLabel(k)), from: fmt.money(from), to: fmt.money(to) }];
  });
  if (parts.length === 0) return `Updated product ${name}`;
  return `Changed ${parts
    .map((p, i) => `${p.label}${i === 0 ? ` of ${name}` : ""} from ${p.from} to ${p.to}`)
    .join(" and ")}`;
}

function summarizeProduct(
  entry: AuditEntry,
  name: string,
  before: Json,
  after: Json,
  fmt: AuditFormat,
) {
  switch (entry.action) {
    case "CREATE": {
      const sku = str(after, "sku");
      const price = num(after, "sellingPrice");
      return `Added product ${str(after, "name") ?? name}${sku ? ` (${sku})` : ""}${
        price === undefined ? "" : ` at ${fmt.money(price)}`
      }`;
    }
    case "ARCHIVE":
      return `Archived product ${name}`;
    case "RESTORE":
      return `Restored product ${name}`;
    case "UPDATE": {
      if (after.rebuiltFromLedger === true) {
        return `Corrected the stock of ${name} from the ledger: ${num(before, "quantityInStock") ?? "?"} → ${num(after, "quantityInStock") ?? "?"}`;
      }
      const stockIn = str(after, "stockInReference");
      if (
        stockIn &&
        num(before, "costPrice") !== undefined &&
        num(after, "costPrice") !== undefined
      ) {
        return `Stock-in ${stockIn} changed the cost price of ${name} from ${fmt.money(num(before, "costPrice")!)} to ${fmt.money(num(after, "costPrice")!)}`;
      }
      const keys = changedKeys(before, after, ["note"]);
      if (keys.length > 0 && keys.every((k) => k === "sellingPrice" || k === "costPrice")) {
        return priceChanges(name, before, after, fmt);
      }
      if (keys.length === 1 && keys[0] === "name") {
        return `Renamed product ${str(before, "name") ?? "?"} to ${str(after, "name") ?? name}`;
      }
      if (keys.length === 0) return `Updated product ${name}`;
      return `Edited product ${name}: ${joinWords(keys.map((k) => lower(fieldLabel(k))))}`;
    }
    default:
      return undefined;
  }
}

/** Per-user permission changes (Task 9.3): "Gave Ama 'Void sales' until 5 Dec 2026, 18:00". */
function summarizePermissions(name: string, before: Json, after: Json, fmt: AuditFormat) {
  const when = (iso: string | undefined) => {
    const time = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(time) ? "" : ` until ${fmt.dateTime(new Date(time))}`;
  };
  const grantedRole = str(after, "grantedRole");
  if (grantedRole) {
    const label = lookup(ROLE_LABELS, grantedRole) ?? grantedRole;
    return `Gave ${name} ${label} permissions${when(str(after, "until"))}`;
  }
  if (after.permissionsReset === true) {
    const role = str(after, "role");
    return `Reset ${name} to ${role ? (lookup(ROLE_LABELS, role) ?? role) : "role"} defaults`;
  }
  const permission = str(after, "permission");
  if (!permission) return undefined;
  const label = `'${permissionLabel(permission)}'`;
  switch (str(after, "access")) {
    case "extra":
      return `Gave ${name} ${label}${when(str(after, "until"))}`;
    case "removed":
      return `Removed ${label} from ${name}`;
    default:
      return str(before, "access") === "removed"
        ? `Gave back ${label} to ${name}`
        : `Took back ${label} from ${name}`;
  }
}

function summarizeUser(
  entry: AuditEntry,
  name: string,
  before: Json,
  after: Json,
  fmt: AuditFormat,
) {
  switch (entry.action) {
    case "LOGIN":
      return "Signed in";
    case "LOGIN_FAILED": {
      const email = str(after, "email");
      const reasonCode = str(after, "reason");
      const reason = reasonCode
        ? (lookup(LOGIN_FAILURE_LABELS, reasonCode) ?? reasonCode)
        : undefined;
      return `Failed sign-in${email ? ` for ${email}` : ""}${reason ? ` (${reason})` : ""}`;
    }
    case "CREATE": {
      const role = str(after, "role");
      const roleLabel = role ? lookup(ROLE_LABELS, role) : undefined;
      return `Added user ${str(after, "name") ?? name}${roleLabel ? ` (${roleLabel})` : ""}`;
    }
    case "DEACTIVATE":
      return `Deactivated user ${name}`;
    case "RESTORE":
      return `Reactivated user ${name}`;
    case "PASSWORD_RESET":
      return `Reset the password of ${name}`;
    case "UPDATE": {
      const permissions = summarizePermissions(name, before, after, fmt);
      if (permissions) return permissions;
      if (after.passwordChanged === true) return "Changed their own password";
      const parts: string[] = [];
      const oldName = str(before, "name");
      const newName = str(after, "name");
      const renamed = oldName !== undefined && newName !== undefined && oldName !== newName;
      const oldRole = str(before, "role");
      const newRole = str(after, "role");
      const roleChanged = oldRole !== undefined && newRole !== undefined && oldRole !== newRole;
      if (renamed) parts.push(`Renamed user ${oldName} to ${newName}`);
      if (roleChanged) {
        const from = lookup(ROLE_LABELS, oldRole) ?? oldRole;
        const to = lookup(ROLE_LABELS, newRole) ?? newRole;
        parts.push(
          renamed
            ? `changed their role from ${from} to ${to}`
            : `Changed role of ${name} from ${from} to ${to}`,
        );
      }
      return parts.length > 0 ? parts.join(" and ") : `Updated user ${name}`;
    }
    default:
      return undefined;
  }
}

function summarizeOther(
  entry: AuditEntry,
  name: string,
  before: Json,
  after: Json,
  fmt: AuditFormat,
) {
  const key = `${entry.entityType}:${entry.action}`;
  switch (key) {
    case "Sale:CREATE": {
      const total = num(after, "total");
      return `Recorded sale ${str(after, "receiptNumber") ?? ""}${
        total === undefined ? "" : ` — ${fmt.money(total)}`
      }${after.backdated === true ? " (back-dated)" : ""}`;
    }
    case "Sale:VOID": {
      const receipt = str(after, "receiptNumber") ?? str(before, "receiptNumber") ?? "";
      const reason = str(after, "voidReason");
      return `Voided sale ${receipt}${reason ? ` — reason: ${reason}` : ""}`;
    }
    case "StockIn:CREATE": {
      const lines = list(after, "lines");
      const units = lines.reduce((sum, l) => sum + (num(l, "quantity") ?? 0), 0);
      const supplier = str(after, "supplier");
      const cost = num(after, "totalCost");
      if (after?.restock === true) {
        return `Restocked ${str(after, "productName") ?? "a product"} — ${units.toLocaleString("en-GB")} unit${units === 1 ? "" : "s"} (${str(after, "reference") ?? ""})`;
      }
      return `Received stock-in ${str(after, "reference") ?? ""}${supplier ? ` from ${supplier}` : ""} — ${units.toLocaleString("en-GB")} unit${units === 1 ? "" : "s"}${
        cost === undefined ? "" : `, ${fmt.money(cost)}`
      }`;
    }
    case "StockAdjustment:CREATE": {
      const change = num(after, "quantityChange");
      const reason = str(after, "reason");
      const from = num(before, "quantityInStock");
      const to = num(after, "quantityInStock");
      const product = str(after, "productName") ?? name;
      return `Adjusted stock of ${product}${change === undefined ? "" : ` by ${formatChange(change)}`}${
        reason ? ` (${enumLabel("reason", reason)})` : ""
      }${from !== undefined && to !== undefined ? `: ${from} → ${to}` : ""}`;
    }
    case "CustomerRequest:CREATE": {
      const qty = num(after, "quantityWanted");
      return `Logged a request for ${str(after, "itemName") ?? name}${qty ? ` (${qty} wanted)` : ""}`;
    }
    case "CustomerRequest:UPDATE": {
      const status = str(after, "status");
      const label = status ? enumLabel("status", status) : "updated";
      const item = str(after, "itemName") ?? name;
      return str(after, "message")
        ? `Replied to the request for ${item}: ${label}`
        : `Marked the request for ${item} as ${label}`;
    }
    case "Category:CREATE":
      return `Added category ${str(after, "name") ?? name}`;
    case "Category:UPDATE":
      return `Renamed category ${str(before, "name") ?? "?"} to ${str(after, "name") ?? name}`;
    case "Category:ARCHIVE":
      return `Archived category ${name}`;
    case "Category:RESTORE":
      return `Restored category ${name}`;
    case "Setting:UPDATE": {
      const keys = changedKeys(before, after);
      return keys.length > 0
        ? `Changed settings: ${joinWords(keys.map((k) => lower(fieldLabel(k))))}`
        : "Changed settings";
    }
    default:
      return undefined;
  }
}

/** The record's display name: current name by id, else what the snapshot says. */
export function auditEntityName(entry: AuditEntry, fmt: Pick<AuditFormat, "name">): string | null {
  const before = snapshot(entry.before);
  const after = snapshot(entry.after);
  const byId = entry.entityId ? fmt.name(entry.entityId) : undefined;
  switch (entry.entityType) {
    case "Sale":
      return str(after, "receiptNumber") ?? str(before, "receiptNumber") ?? null;
    case "StockIn":
      return str(after, "reference") ?? null;
    case "StockAdjustment":
      return str(after, "productName") ?? null;
    case "CustomerRequest":
      return str(after, "itemName") ?? str(before, "itemName") ?? null;
    case "Setting":
      return null;
    default:
      return byId ?? str(after, "name") ?? str(before, "name") ?? null;
  }
}

/** One readable line for the list. */
export function summarizeAudit(entry: AuditEntry, fmt: AuditFormat): string {
  const before = snapshot(entry.before);
  const after = snapshot(entry.after);
  const name =
    auditEntityName(entry, fmt) ?? `this ${entityTypeLabel(entry.entityType).toLowerCase()}`;
  const summary =
    entry.entityType === "Product"
      ? summarizeProduct(entry, name, before, after, fmt)
      : entry.entityType === "User"
        ? summarizeUser(entry, name, before, after, fmt)
        : summarizeOther(entry, name, before, after, fmt);
  return (
    summary ??
    `${AUDIT_ACTION_LABELS[entry.action]} ${entityTypeLabel(entry.entityType).toLowerCase()} ${name}`
  );
}

// ---------------------------------------------------------------------------
// Links

/**
 * Where the record lives, if this role may open that page (lib/routes.ts):
 * e.g. a Manager sees no link to Admin → Users. `requestGroup` is the
 * request's group key ("product:<id>" / "text:<name>") for request rows.
 */
export function auditEntityHref(
  entry: Pick<AuditEntry, "entityType" | "entityId">,
  role: Access,
  { requestGroup }: { requestGroup?: string } = {},
): string | null {
  const id = entry.entityId ? encodeURIComponent(entry.entityId) : null;
  const href = (() => {
    switch (entry.entityType) {
      case "Product":
        return id && `/products/${id}`;
      case "Sale":
        return id && `/sales/${id}`;
      case "CustomerRequest":
        return requestGroup ? `/requests?item=${encodeURIComponent(requestGroup)}` : null;
      case "User":
        return id && "/admin/users";
      case "Category":
        return "/admin/categories";
      case "Setting":
        return "/admin/settings";
      default:
        return null;
    }
  })();
  if (!href) return null;
  return canAccessPath(role, href.split("?")[0]!) ? href : null;
}
