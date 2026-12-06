import type { Role } from "@prisma/client";

/** Throwaway users that exist only in the test database (see global-setup.ts). */
export const E2E_PASSWORD = "E2e-Password-123";

export const e2eUsers = {
  active: "e2e-active@test.local",
  inactive: "e2e-inactive@test.local",
  /** One per project, because the test changes the password. */
  /** An Owner who must choose a new password at first sign-in (production seed). */
  mustChange: (project: string) => `e2e-newbie-${project}@test.local`,
  /** Sales Staff with a leftover mustChangePassword flag: signs in normally. */
  legacyFlagged: (project: string) => `e2e-legacy-${project}@test.local`,
  /** One ready-to-use account per role, for the app shell tests. */
  role: (role: Role) => `e2e-${role.toLowerCase()}@test.local`,
};

export const ROLE_USER_NAMES: Record<Role, string> = {
  OWNER: "Olu Owner",
  MANAGER: "Mara Manager",
  SALES: "Sam Sales",
  VIEWER: "Vic Viewer",
};

export const PROJECTS = ["mobile-360", "desktop-1280"] as const;

/** Products created by global-setup.ts for the products list tests (prices in pesewas). */
export const e2eProducts = {
  kitchenCategory: "E2E Kitchen",
  bulkCategory: "E2E Bulk",
  /** 20 received, 3 sold → "17 in stock", Sold (30 days) 3. */
  riceCooker: { name: "E2E Rice cooker", price: 45000, received: 20, sold: 3 },
  /** 3 received, default threshold 5 → "3 left". */
  blender: { name: "E2E Blender", price: 32000, received: 3 },
  /** Never received → "Out of stock". */
  kettle: { name: "E2E Kettle", price: 15000 },
  /** Archived. */
  radio: { name: "E2E Old radio", price: 9000 },
  /**
   * Sales history for the product page (Task 4.3), no category. 40 received
   * 200 days ago; completed sales of 6 (150 days ago), 4 (60), 2 (10, by the
   * Owner) and 1 (2 days ago); a sale of 5 a day ago that was voided; 1
   * damaged 1.5 days ago → 26 in stock, 3 sold in 30 days, 260 days left.
   * Price changed 3 days ago from 250/160 to 275/170; one open request for 2.
   */
  toaster: {
    name: "E2E Toaster",
    price: 25000,
    newPrice: 27500,
    received: 40,
    inStock: 26,
    priceNote: "Supplier raised prices",
  },
};
/** "E2E Spare part 01…" products (sorted after the named ones), so the list (25 per page) has a second page. */
export const E2E_BULK_PRODUCT_COUNT = 26;
/** Products that aren't archived: rice cooker, blender, kettle, toaster + bulk items. */
export const E2E_ACTIVE_PRODUCT_COUNT = 4 + E2E_BULK_PRODUCT_COUNT;
