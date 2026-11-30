import type { NextConfig } from "next";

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
  // Enables forbidden() + forbidden.tsx for the friendly 403 page (lib/route-guard.server.ts).
  experimental: { authInterrupts: true },
};

export default nextConfig;
