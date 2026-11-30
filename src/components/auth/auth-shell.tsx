import type { ReactNode } from "react";

import { BrandMark } from "@/components/brand-mark";
import { cn } from "@/lib/utils";

/**
 * Sign-in screens layout (UI spec §4.1).
 *
 * - Desktop (≥ 1024px): split screen — a deep-teal brand panel (~45%) with the
 *   business name and a large welcome headline, and the form card centred on a
 *   darker backdrop with a soft glow.
 * - Phones and tablets: no split — a compact brand header, then the card at full width.
 *
 * Colours come from `.auth-theme` (app/globals.css); see the contrast notes there.
 */

export type AuthBrand = { name: string; logoUrl: string | null };

export const AUTH_EYEBROW = "Imports • Inventory • Sales";

/** "Joy Palma Imports Limited" → "Joy Palma Imports": legal suffixes don't belong in a headline. */
export function headlineName(businessName: string): string {
  const trimmed = businessName
    .trim()
    .replace(/[\s,]+(limited|ltd\.?|llc|inc\.?|plc|co\.?)$/i, "")
    .replace(/[.\s]+$/, "");
  return trimmed || businessName.trim();
}

/** First word in white, the rest in gold: "Joy" + " Palma Imports Limited". */
function BrandName({ name, className }: { name: string; className?: string }) {
  const [first, ...rest] = name.trim().split(/\s+/);
  return (
    <span className={cn("font-semibold tracking-tight", className)}>
      {first}
      {rest.length > 0 && <span className="text-(--gold-light)"> {rest.join(" ")}</span>}
    </span>
  );
}

function Logo({ brand, className }: { brand: AuthBrand; className?: string }) {
  if (brand.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={brand.logoUrl}
        alt=""
        className={cn("size-10 shrink-0 rounded-lg bg-white object-contain p-1", className)}
      />
    );
  }
  return (
    <BrandMark
      className={cn(
        "size-10 shrink-0 bg-white/10 text-base text-white shadow-none ring-1 ring-white/20 [&>span]:bottom-1.5 [&>span]:w-4",
        className,
      )}
    />
  );
}

function Eyebrow({ className }: { className?: string }) {
  return (
    <p
      className={cn(
        "text-xs font-semibold tracking-[0.2em] text-(--gold-light) uppercase",
        className,
      )}
    >
      {AUTH_EYEBROW}
    </p>
  );
}

export function AuthShell({ brand, children }: { brand: AuthBrand; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-background text-foreground lg:grid-cols-[45fr_55fr]">
      {/* Desktop brand panel */}
      <aside
        className="relative hidden overflow-hidden bg-(--brand-panel) px-12 py-12 text-(--brand-panel-foreground) lg:flex lg:flex-col xl:px-16"
        data-testid="auth-brand-panel"
      >
        <div className="flex items-center gap-3">
          <Logo brand={brand} />
          <BrandName name={brand.name} className="text-lg" />
        </div>

        <div className="relative z-10 my-auto flex max-w-xl flex-col gap-6 py-12">
          <Eyebrow />
          <p
            className="text-[clamp(2.75rem,4.6vw,5rem)] leading-[0.95] font-extrabold tracking-tight break-words"
            data-testid="auth-headline"
          >
            <span className="block">Welcome</span>
            <span className="block">to</span>
            <span className="block">
              {headlineName(brand.name)}
              <span className="text-gold">.</span>
            </span>
          </p>
          <p className="max-w-md text-lg text-(--brand-panel-muted)">
            Your stock, sales and best sellers — all in one place.
          </p>
        </div>

        <div className="relative z-10 border-t border-white/15 pt-5">
          <p className="text-sm text-(--brand-panel-muted)">
            Secure access for {brand.name} staff only.
          </p>
        </div>

        {/* Decorative arc, partly off the bottom-right edge. */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute -right-[8.75rem] -bottom-[8.75rem] size-[17.5rem] text-gold opacity-60"
          viewBox="0 0 100 100"
          fill="none"
        >
          <circle cx="50" cy="50" r="49" stroke="currentColor" strokeWidth="0.35" />
        </svg>
      </aside>

      {/* Form side */}
      <main className="relative flex min-w-0 flex-col items-center justify-center overflow-hidden px-4 py-8 sm:px-6 lg:py-12">
        {/* Very soft radial glow behind the card. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(224,159,62,0.10),transparent_60%),radial-gradient(ellipse_at_top_left,rgba(15,76,92,0.55),transparent_55%)]"
        />

        {/* Phones and tablets: compact brand header */}
        <header className="relative mb-6 flex w-full max-w-[400px] flex-col gap-3 lg:hidden">
          <div className="flex items-center gap-3">
            <Logo brand={brand} />
            <BrandName name={brand.name} className="min-w-0 text-base break-words" />
          </div>
          <Eyebrow className="text-[0.7rem] tracking-[0.16em]" />
          <p className="text-3xl font-extrabold tracking-tight">
            Welcome back<span className="text-gold">.</span>
          </p>
        </header>

        <div className="relative w-full max-w-[400px]">{children}</div>
      </main>
    </div>
  );
}

/** The form card on the auth screens: rounded, thin border, a shade lighter than the backdrop. */
export function AuthCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-6 rounded-xl border bg-card p-6 text-card-foreground shadow-2xl shadow-black/30 sm:p-8",
        className,
      )}
    >
      {children}
    </div>
  );
}
