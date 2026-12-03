import type { NextConfig } from "next";

import { staticSecurityHeaders } from "./src/lib/security-headers";

/**
 * `pnpm dev` listens on every interface (-H 0.0.0.0) so a phone on the same
 * Wi-Fi can open http://<computer-IP>:3000. Next.js only serves its dev
 * resources (/_next/*, hot reload) to listed origins: allow the private LAN
 * ranges (a `*` matches one address segment). Development only.
 */
const PRIVATE_LAN_ORIGINS = [
  "192.168.*.*",
  "10.*.*.*",
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
];

const nextConfig: NextConfig = {
  // E2E tests build into their own folder so they never clash with `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  allowedDevOrigins: PRIVATE_LAN_ORIGINS,
  experimental: {
    // Enables forbidden() + forbidden.tsx for the friendly 403 page (lib/route-guard.server.ts).
    authInterrupts: true,
    // Images may be up to 1 MB (server/uploads/image-files.ts) plus the form's other
    // fields; above the default 1 MB the user would get a framework error, not our message.
    serverActions: { bodySizeLimit: "2mb" },
  },
  // Security headers (docs/SECURITY_REVIEW.md). The CSP is set per request in middleware.ts.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: staticSecurityHeaders({ production: process.env.NODE_ENV === "production" }),
      },
    ];
  },
};

export default nextConfig;
