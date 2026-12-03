import { PERMISSIONS, type Permission } from "@/lib/permissions";

/**
 * Plain-language names for the Permissions screen (Admin → Users → user →
 * Permissions) and the audit log: every permission, its area, a short label
 * and one line on what it allows. Pinned to PERMISSIONS by
 * tests/unit/permission-overrides.test.ts.
 */

export const PERMISSION_AREAS = [
  "Sales",
  "Stock",
  "Products",
  "Requests",
  "Reports",
  "Admin",
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export type PermissionInfo = { area: PermissionArea; label: string; description: string };

export const PERMISSION_INFO: Readonly<Record<Permission, PermissionInfo>> = {
  "sale.create": {
    area: "Sales",
    label: "Record sales",
    description: "Open New Sale and record what was sold.",
  },
  "sale.discount": {
    area: "Sales",
    label: "Give discounts",
    description: "Take an amount or percentage off a sale.",
  },
  "sale.backdate": {
    area: "Sales",
    label: "Back-date sales and stock-ins",
    description: "Enter an earlier date, e.g. when copying from the old book.",
  },
  "sale.void": {
    area: "Sales",
    label: "Void sales",
    description: "Cancel a sale (with a reason); its stock comes back.",
  },
  "sale.viewAll": {
    area: "Sales",
    label: "See all sales",
    description: "Everyone's sales history, any date.",
  },
  "sale.viewOwnToday": {
    area: "Sales",
    label: "See own sales today",
    description: "Only the sales this person recorded today.",
  },
  "stock.view": {
    area: "Stock",
    label: "See stock history",
    description: "Stock-ins, adjustments and the movement ledger (read-only).",
  },
  "stock.in": {
    area: "Stock",
    label: "Receive stock",
    description: "Record a new shipment (stock-in).",
  },
  "stock.in.updateCost": {
    area: "Stock",
    label: "Update cost from a stock-in",
    description: "Let a stock-in set the product's cost price to the new unit cost.",
  },
  "stock.adjust": {
    area: "Stock",
    label: "Adjust stock",
    description: "Correct stock for damage, loss, theft or a recount.",
  },
  "product.view": {
    area: "Products",
    label: "See products",
    description: "The product list, prices and stock levels.",
  },
  "product.edit": {
    area: "Products",
    label: "Add and edit products",
    description: "Name, category, SKU, unit and description.",
  },
  "product.archive": {
    area: "Products",
    label: "Archive products",
    description: "Hide a product from sale screens (and restore it).",
  },
  "product.price.setInitial": {
    area: "Products",
    label: "Set the price of a new product",
    description: "Only when the product is created.",
  },
  "product.price.change": {
    area: "Products",
    label: "Change selling prices",
    description: "Change the price of an existing product.",
  },
  "product.cost.view": {
    area: "Products",
    label: "See cost prices",
    description: "Cost prices, margins and stock value at cost.",
  },
  "product.cost.setInitial": {
    area: "Products",
    label: "Set the cost of a new product",
    description: "Only when the product is created.",
  },
  "product.cost.change": {
    area: "Products",
    label: "Change cost prices",
    description: "Edit the cost price of an existing product directly.",
  },
  "category.manage": {
    area: "Products",
    label: "Manage categories",
    description: "Add, rename and archive product categories.",
  },
  "request.create": {
    area: "Requests",
    label: "Log customer requests",
    description: "Note what a customer asked for that the shop doesn't have.",
  },
  "request.view": {
    area: "Requests",
    label: "See the requests list",
    description: "Everything customers asked for, grouped by item.",
  },
  "request.manage": {
    area: "Requests",
    label: "Mark requests fulfilled or dismissed",
    description: "Change the status of customer requests.",
  },
  "report.revenue": {
    area: "Reports",
    label: "View reports",
    description: "Reports and the full dashboard: revenue, best sellers, restock suggestions.",
  },
  "report.profit": {
    area: "Reports",
    label: "See profit and cost figures",
    description: "Gross profit, cost of goods and margins in reports.",
  },
  "report.export": {
    area: "Reports",
    label: "Export reports",
    description: "Download reports and the product list as CSV.",
  },
  "report.staff": {
    area: "Reports",
    label: "See Staff Activity",
    description: "Sales, revenue and voids per staff member.",
  },
  "audit.view": {
    area: "Admin",
    label: "See the audit log",
    description: "Who changed what and when.",
  },
  "user.manage": {
    area: "Admin",
    label: "Manage users and permissions",
    description: "Owner only — can't be given to anyone else.",
  },
  "settings.manage": {
    area: "Admin",
    label: "Change business settings",
    description: "Owner only — can't be given to anyone else.",
  },
};

/** Permissions grouped by area, in PERMISSION_AREAS order (each group in PERMISSIONS order). */
export function permissionsByArea(): { area: PermissionArea; permissions: Permission[] }[] {
  return PERMISSION_AREAS.map((area) => ({
    area,
    permissions: PERMISSIONS.filter((p) => PERMISSION_INFO[p].area === area),
  }));
}

export function permissionLabel(permission: string): string {
  return (
    (PERMISSION_INFO as Record<string, PermissionInfo | undefined>)[permission]?.label ?? permission
  );
}
