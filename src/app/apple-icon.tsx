import { ImageResponse } from "next/og";

import { AppIconMark } from "@/lib/app-icon";

/** iPhone "Add to Home Screen" icon (iOS rounds the corners itself, so full-bleed). */
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<AppIconMark size={180} maskable markScale={0.8} />, size);
}
