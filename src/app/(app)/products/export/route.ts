import { type Access, accessOf, ForbiddenError, UnauthenticatedError } from "@/lib/permissions";
import { requirePermission } from "@/lib/permissions.server";
import { productsCsv, productsCsvFilename } from "@/lib/products-csv";
import { toBusinessDate } from "@/lib/dates";
import { parseProductListParams } from "@/lib/validators/products";
import { listAllProducts } from "@/server/queries/products";
import { getSettings } from "@/server/queries/settings";

/**
 * GET /products/export?…same filters as the list… → CSV of every matching
 * product (not just the visible page). Needs product.view and report.export;
 * the cost column follows product.cost.view (server/queries/products.ts).
 * A read, so nothing is written to the audit log.
 */
export async function GET(request: Request): Promise<Response> {
  let access: Access;
  try {
    await requirePermission("product.view");
    access = accessOf((await requirePermission("report.export")).user);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return new Response(error.message, { status: 401 });
    if (error instanceof ForbiddenError) return new Response(error.message, { status: 403 });
    throw error;
  }

  const params = parseProductListParams(new URL(request.url).searchParams);
  const settings = await getSettings();
  const { rows, showCost } = await listAllProducts(params, {
    ...access,
    defaultLowStockThreshold: settings.defaultLowStockThreshold,
  });
  const { year, month, day } = toBusinessDate(new Date(), settings.timeZone);
  const isoDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return new Response(productsCsv(rows, { showCost, currencyCode: settings.currencyCode }), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${productsCsvFilename(isoDate)}"`,
      "Cache-Control": "no-store",
    },
  });
}
