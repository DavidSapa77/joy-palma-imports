import { ForbiddenError, UnauthenticatedError } from "@/lib/permissions";
import { requirePermission } from "@/lib/permissions.server";
import { readProductImage } from "@/server/products/product-images";

/**
 * Serves uploaded product images to signed-in users who may view products.
 * (The middleware skips image file extensions, so the check happens here.)
 */
export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requirePermission("product.view");
  } catch (error) {
    if (error instanceof UnauthenticatedError) return new Response("Sign in", { status: 401 });
    if (error instanceof ForbiddenError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const image = await readProductImage((await params).name);
  if (!image) return new Response("Not found", { status: 404 });
  return new Response(image.bytes, {
    headers: {
      "Content-Type": image.contentType,
      // Names are random and never reused; private because only signed-in users may see them.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
