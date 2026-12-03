import NextAuth from "next-auth";

import { authConfig } from "@/lib/auth.config";

/**
 * Route protection (edge runtime, no database). Signed-out users are sent to
 * /login; users who must change their password are sent to /set-password;
 * roles without access to a page (lib/routes.ts) get the 403 page. See the
 * `authorized` callback in lib/auth.config.ts.
 */
export const { auth: middleware } = NextAuth(authConfig);

export const config = {
  // Everything except Auth.js endpoints, Next.js internals, static files and the
  // app icons / PWA manifest (needed on the sign-in page to add it to a home screen).
  matcher: [
    "/((?!api/auth|files/logo|_next/static|_next/image|favicon.ico|icon/|apple-icon|manifest\\.webmanifest|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt)$).*)",
  ],
};
