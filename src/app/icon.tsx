import { ImageResponse } from "next/og";

import { AppIconMark } from "@/lib/app-icon";

/**
 * Favicon and app icons (PNG), served at /icon/<id>:
 * 32 (browser tab), 192 and 512 (PWA manifest), and 512 maskable (Android).
 */
const ICONS = [
  { id: "32", size: 32, maskable: false },
  { id: "192", size: 192, maskable: false },
  { id: "512", size: 512, maskable: false },
  { id: "maskable-512", size: 512, maskable: true },
] as const;

export function generateImageMetadata() {
  return ICONS.map(({ id, size }) => ({
    id,
    size: { width: size, height: size },
    contentType: "image/png",
  }));
}

export default async function Icon({ id }: { id: Promise<string> | string }) {
  const key = await id;
  const icon = ICONS.find((i) => i.id === key) ?? ICONS[0];
  return new ImageResponse(<AppIconMark size={icon.size} maskable={icon.maskable} />, {
    width: icon.size,
    height: icon.size,
  });
}
