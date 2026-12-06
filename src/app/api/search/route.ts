import { accessOf, ForbiddenError, UnauthenticatedError } from "@/lib/permissions";
import { requirePermission } from "@/lib/permissions.server";
import { searchEverything } from "@/server/queries/search";
import { getSettings } from "@/server/queries/settings";

/**
 * GET /api/search?q=… → the top-bar search results (UI spec §4.2) as JSON.
 * Every role has product.view; what each one may see is applied by
 * searchEverything on the server. A read, so nothing goes to the audit log.
 */
export async function GET(request: Request): Promise<Response> {
  let viewer;
  try {
    const { user } = await requirePermission("product.view");
    viewer = { ...accessOf(user), id: user.id };
  } catch (error) {
    if (error instanceof UnauthenticatedError) return new Response(error.message, { status: 401 });
    if (error instanceof ForbiddenError) return new Response(error.message, { status: 403 });
    throw error;
  }

  const settings = await getSettings();
  const results = await searchEverything(new URL(request.url).searchParams.get("q") ?? "", viewer, {
    defaultLowStockThreshold: settings.defaultLowStockThreshold,
    timeZone: settings.timeZone,
  });
  return Response.json(results, { headers: { "Cache-Control": "no-store" } });
}
