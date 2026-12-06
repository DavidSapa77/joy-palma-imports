import type { NextAuthConfig } from "next-auth";

/**
 * Edge-safe Auth.js config (no Prisma, no bcrypt), shared by middleware.ts and
 * lib/auth.ts. Database-backed pieces (the Credentials provider and the
 * user re-check in the jwt callback) are added in lib/auth.ts.
 */

/** PRD F1: sessions expire after 12 hours of inactivity. */
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

export const LOGIN_PATH = "/login";
export const SET_PASSWORD_PATH = "/set-password";
/** Your own profile and voluntary password change (inside the app shell). */
export const ACCOUNT_PATH = "/account";

export const authConfig = {
  pages: { signIn: LOGIN_PATH },
  // JWT sessions are re-issued with a fresh expiry whenever they're used, so
  // maxAge works as an inactivity timeout.
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS },
  trustHost: true,
  providers: [],
  callbacks: {
    /**
     * Route protection, run by middleware.ts: signed-out → /login, pending
     * password change (the Owner's first production sign-in only) → /set-password. Permissions (role + per-user
     * overrides) are checked by each page with guardRoute() against the
     * freshly re-read session, which shows the friendly 403 page.
     */
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;
      const user = auth?.user;

      if (pathname === LOGIN_PATH) {
        // Always let /login through. The login page itself sends signed-in users on,
        // using the re-checked session: this edge token can't tell that a session
        // was just ended (deactivation, password reset), and bouncing such a user
        // back into the app here would loop between the app and /login.
        return true;
      }
      if (!user) {
        // → /login?callbackUrl=/the/page. A relative callback, not Auth.js's absolute
        // one: in `next dev` that carries the server's bind address (localhost,
        // 0.0.0.0), which would send a phone on the LAN to its own localhost.
        const login = new URL(LOGIN_PATH, request.nextUrl);
        login.search = new URLSearchParams({
          callbackUrl: `${pathname}${request.nextUrl.search}`,
        }).toString();
        // Same host as the request, so Next.js sends a relative Location header.
        return Response.redirect(login);
      }

      if (user.mustChangePassword && pathname !== SET_PASSWORD_PATH) {
        return Response.redirect(new URL(SET_PASSWORD_PATH, request.nextUrl));
      }
      // No permission check here: this edge token is only refreshed when the
      // app writes the cookie, so a permission given or taken away a moment
      // ago would be judged on old data. Every page and layout checks with
      // guardRoute() against the freshly re-read session (tests/unit/route-guards.test.ts).
      return true;
    },

    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.name = user.name;
        token.email = user.email;
        token.role = user.role;
        token.permissions = user.permissions;
        token.permissionsUntil = user.permissionsUntil;
        token.mustChangePassword = user.mustChangePassword;
        token.sessionVersion = user.sessionVersion;
        token.checkedAt = Date.now();
      }
      return token;
    },

    session({ session, token }) {
      session.user.id = token.id;
      session.user.name = token.name;
      session.user.email = token.email;
      session.user.role = token.role;
      // Older tokens (signed in before Task 9.3) have no list until their next re-check.
      session.user.permissions = token.permissions ?? [];
      session.user.mustChangePassword = token.mustChangePassword;
      return session;
    },
  },
} satisfies NextAuthConfig;
