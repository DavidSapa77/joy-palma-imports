/**
 * The "JP" monogram used for the favicon, home-screen icons and the PWA
 * manifest (same style as components/brand-mark.tsx): white JP with a gold
 * underline on brand teal. Rendered to PNG by next/og's ImageResponse.
 *
 * `maskable`: full-bleed square (Android may crop it to a circle, so the mark
 * stays in the central safe zone); otherwise a rounded square.
 */
export const BRAND_TEAL = "#0F4C5C";
export const BRAND_GOLD = "#E09F3E";

export function AppIconMark({
  size,
  maskable = false,
  markScale,
}: {
  size: number;
  maskable?: boolean;
  /** Share of the icon the mark fills; default 0.86, or 0.6 for maskable (safe zone). */
  markScale?: number;
}) {
  // The letters are drawn as thick strokes (no font needed, crisp at 32px).
  const mark = Math.round(size * (markScale ?? (maskable ? 0.6 : 0.86)));
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: BRAND_TEAL,
        borderRadius: maskable ? 0 : Math.round(size * 0.22),
      }}
    >
      <svg width={mark} height={mark} viewBox="0 0 100 100">
        {/* J */}
        <path
          d="M43 26 V58 Q43 71 31 71 Q25 71 22 66"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* P */}
        <path
          d="M56 71 V26 H66 A11.5 11.5 0 0 1 66 49 H56"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Gold underline */}
        <path d="M33 84 H67" stroke={BRAND_GOLD} strokeWidth="6" strokeLinecap="round" />
      </svg>
    </div>
  );
}
