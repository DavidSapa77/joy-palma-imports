import type { MetadataRoute } from "next";

import { BRAND_TEAL } from "@/lib/app-icon";

/**
 * PWA manifest: staff can "Add to Home Screen" on their phones; it opens on the
 * dashboard without the browser bars (standalone). Icons come from app/icon.tsx.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Joy Palma Imports",
    short_name: "Joy Palma",
    description: "Inventory & Sales — stock, sales and best sellers in one place.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: BRAND_TEAL,
    theme_color: BRAND_TEAL,
    icons: [
      { src: "/icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
