import { describe, expect, it } from "vitest";

import { auditDiff, summarizeAudit, type AuditEntry, type AuditFormat } from "@/lib/audit-log";
import { makeFormatters } from "@/lib/formatters";
import {
  PERMISSION_AREAS,
  PERMISSION_INFO,
  permissionLabel,
  permissionsByArea,
} from "@/lib/permission-catalog";
import { NEVER_GRANTABLE, PERMISSIONS } from "@/lib/permissions";

/** Permission catalogue and the audit log's wording for permission changes (Task 9.3). */

describe("permission catalogue", () => {
  it("describes every permission, in one of the six areas", () => {
    expect(Object.keys(PERMISSION_INFO).sort()).toEqual([...PERMISSIONS].sort());
    for (const p of PERMISSIONS) {
      const info = PERMISSION_INFO[p];
      expect(PERMISSION_AREAS, p).toContain(info.area);
      expect(info.label.length, p).toBeGreaterThan(3);
      expect(info.description.length, p).toBeGreaterThan(10);
    }
    expect(PERMISSION_AREAS).toEqual([
      "Sales",
      "Stock",
      "Products",
      "Requests",
      "Reports",
      "Admin",
    ]);
  });

  it("groups every permission exactly once", () => {
    const grouped = permissionsByArea().flatMap((g) => g.permissions);
    expect(grouped.sort()).toEqual([...PERMISSIONS].sort());
  });

  it("labels are unique and owner-only ones say so", () => {
    const labels = PERMISSIONS.map((p) => PERMISSION_INFO[p].label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const p of NEVER_GRANTABLE) expect(PERMISSION_INFO[p].description).toMatch(/Owner only/);
    expect(permissionLabel("sale.void")).toBe("Void sales");
    expect(permissionLabel("no.such")).toBe("no.such");
  });
});

describe("audit summaries for permission changes", () => {
  const base = makeFormatters({ currencySymbol: "₵", timeZone: "Africa/Accra" });
  const fmt: AuditFormat = {
    money: base.money,
    dateTime: base.dateTime,
    name: (id) => ({ u1: "Ama", u2: "Kofi" })[id],
  };
  const row = (entityId: string, before: unknown, after: unknown): AuditEntry => ({
    action: "UPDATE",
    entityType: "User",
    entityId,
    before,
    after,
  });
  const UNTIL = "2026-12-05T18:00:00.000Z";

  it.each([
    [
      row(
        "u1",
        { permission: "sale.void", access: "role default", until: null },
        { permission: "sale.void", access: "extra", until: UNTIL },
      ),
      "Gave Ama 'Void sales' until 5 Dec 2026, 18:00",
    ],
    [
      row(
        "u1",
        { permission: "sale.void", access: "role default", until: null },
        { permission: "sale.void", access: "extra", until: null },
      ),
      "Gave Ama 'Void sales'",
    ],
    [
      row(
        "u2",
        { permission: "report.revenue", access: "role default", until: null },
        { permission: "report.revenue", access: "removed", until: null },
      ),
      "Removed 'View reports' from Kofi",
    ],
    [
      row(
        "u2",
        { permission: "report.revenue", access: "removed", until: null },
        { permission: "report.revenue", access: "role default", until: null },
      ),
      "Gave back 'View reports' to Kofi",
    ],
    [
      row(
        "u1",
        { permission: "sale.void", access: "extra", until: UNTIL },
        { permission: "sale.void", access: "role default", until: null },
      ),
      "Took back 'Void sales' from Ama",
    ],
    [
      row("u1", { permissions: ["sale.void"] }, { permissionsReset: true, role: "SALES" }),
      "Reset Ama to Sales Staff defaults",
    ],
    [
      row("u1", null, {
        grantedRole: "MANAGER",
        until: UNTIL,
        permissions: ["sale.void", "stock.in"],
      }),
      "Gave Ama Manager permissions until 5 Dec 2026, 18:00",
    ],
  ])("%#: %s", (entry, expected) => {
    expect(summarizeAudit(entry, fmt)).toBe(expected);
  });

  it("the diff names the permission and the access in plain words", () => {
    const diff = auditDiff(
      row(
        "u1",
        { permission: "sale.void", access: "role default", until: null },
        { permission: "sale.void", access: "extra", until: UNTIL },
      ),
      fmt,
    );
    expect(diff).toEqual([
      { key: "access", label: "Access", before: "Role default", after: "Extra" },
      { key: "until", label: "Until", before: "—", after: "5 Dec 2026, 18:00" },
    ]);
    const shortcut = auditDiff(
      row("u1", null, {
        grantedRole: "MANAGER",
        until: UNTIL,
        permissions: ["sale.void", "stock.in"],
      }),
      fmt,
    );
    expect(shortcut.find((r) => r.key === "permissions")?.after).toBe(
      "Void sales, Restock products",
    );
    expect(shortcut.find((r) => r.key === "grantedRole")?.after).toBe("Manager");
  });
});
