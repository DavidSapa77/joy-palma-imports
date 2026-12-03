import NextAuth from "next-auth";
import { NextResponse } from "next/server";

import { authConfig } from "@/lib/auth.config";
import { contentSecurityPolicy } from "@/lib/security-headers";

/**
 * Route protection (edge runtime, no database). Signed-out users are sent to
 * /login; users who must change their password are sent to /set-password.
 * Permissions are checked by the pages themselves (guardRoute), against the
 * re-read session. See the `authorized` callback in lib/auth.config.ts.
 *
 * Requests that get through also get the Content-Security-Policy with a fresh
 * nonce (lib/security-headers.ts). Next.js reads it from the request header
 * and puts the nonce on its scripts; the response carries the same header.
 */
const { auth } = NextAuth(authConfig);

export const middleware = auth((request) => {
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === "development" });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
});

export const config = {
  // Everything except Auth.js endpoints, Next.js internals, static files and the
  // app icons / PWA manifest (needed on the sign-in page to add it to a home screen).
  matcher: [
    "/((?!api/auth|files/logo|_next/static|_next/image|favicon.ico|icon/|apple-icon|manifest\\.webmanifest|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt)$).*)",
  ],
};
