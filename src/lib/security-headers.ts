/**
 * Security headers (Task 10.2, docs/SECURITY_REVIEW.md).
 *
 * The Content-Security-Policy is built per request in middleware.ts with a
 * fresh nonce: Next.js reads it from the request's CSP header and puts the
 * nonce on its own <script> tags, so no inline script runs without it
 * ('strict-dynamic' lets those scripts load the app's chunks). Styles keep
 * 'unsafe-inline': React style props and Recharts set style attributes, and
 * a nonce would switch 'unsafe-inline' off. Edge-safe (no Node APIs).
 */

export function contentSecurityPolicy(nonce: string, { dev = false }: { dev?: boolean } = {}) {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'unsafe-eval' only for React Refresh in `next dev`.
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    // https: — the Owner may point the logo at an https URL (Settings).
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    // ws: — hot reload in `next dev` (also from a phone on the LAN).
    "connect-src": ["'self'", ...(dev ? ["ws:", "wss:"] : [])],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  // No upgrade-insecure-requests: the production build also runs over plain http
  // (E2E, a phone on the shop's Wi-Fi); on Vercel, HTTPS + HSTS cover it.
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

/** Static headers on every response (next.config.ts). HSTS only in production. */
export function staticSecurityHeaders({ production }: { production: boolean }) {
  return [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      // Nothing in the app uses these; clipboard-write stays allowed (copy temporary password).
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    ...(production
      ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
      : []),
  ];
}
