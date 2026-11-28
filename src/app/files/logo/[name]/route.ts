import { readLogo } from "@/server/settings/logo-storage";

/** Serves uploaded logos (public: shown on the login page and receipts). */
export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const logo = await readLogo((await params).name);
  if (!logo) return new Response("Not found", { status: 404 });
  return new Response(logo.bytes, {
    headers: {
      "Content-Type": logo.contentType,
      // File names are random and never reused, so they can be cached forever.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
