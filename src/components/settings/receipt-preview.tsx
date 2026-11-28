import { BrandMark } from "@/components/brand-mark";
import { makeFormatters } from "@/lib/formatters";

/** Sample lines so the Owner can see money formatting and the footer in place. */
const SAMPLE_LINES = [
  { name: "Rice cooker 1.8L", qty: 1, unitPrice: 45_000 },
  { name: "Plastic chairs", qty: 4, unitPrice: 12_500 },
];

/** Live 80 mm-style receipt preview for the settings form (UI spec §4.6, §4.15). */
export function ReceiptPreview({
  businessName,
  logoSrc,
  address,
  phone,
  currencySymbol,
  timeZone,
  footer,
  now,
}: {
  businessName: string;
  logoSrc: string | null;
  address: string;
  phone: string;
  currencySymbol: string;
  timeZone: string;
  footer: string;
  now: Date;
}) {
  // An invalid time zone while typing shouldn't crash the preview.
  let format = makeFormatters({ currencySymbol: currencySymbol || "₵", timeZone });
  try {
    format.dateTime(now);
  } catch {
    format = makeFormatters({ currencySymbol: currencySymbol || "₵", timeZone: "UTC" });
  }
  const total = SAMPLE_LINES.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);

  return (
    <div
      data-testid="receipt-preview"
      aria-label="Receipt preview"
      className="mx-auto w-full max-w-[300px] rounded-md border bg-white p-4 font-mono text-[12px] leading-snug text-neutral-900 shadow-card"
    >
      <div className="flex flex-col items-center gap-1 text-center">
        {logoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoSrc} alt="" className="mb-1 h-12 w-auto object-contain" />
        ) : (
          <BrandMark className="mb-1 size-10 rounded-lg text-sm [&>span]:bottom-1.5 [&>span]:w-4" />
        )}
        <p className="text-sm font-bold break-words" data-testid="receipt-business-name">
          {businessName || "Business name"}
        </p>
        {address && <p className="break-words whitespace-pre-line">{address}</p>}
        {phone && <p>Tel: {phone}</p>}
      </div>
      <div className="my-2 border-t border-dashed border-neutral-400" />
      <p>Receipt R-2026-000123</p>
      <p>{format.dateTime(now)}</p>
      <p>Served by: Ama</p>
      <div className="my-2 border-t border-dashed border-neutral-400" />
      {SAMPLE_LINES.map((l) => (
        <div key={l.name} className="mb-1">
          <p>{l.name}</p>
          <p className="flex justify-between tabular-nums">
            <span>
              {l.qty} × {format.money(l.unitPrice)}
            </span>
            <span>{format.money(l.qty * l.unitPrice)}</span>
          </p>
        </div>
      ))}
      <div className="my-2 border-t border-dashed border-neutral-400" />
      <p className="flex justify-between text-sm font-bold tabular-nums">
        <span>TOTAL</span>
        <span data-testid="receipt-total">{format.money(total)}</span>
      </p>
      <p>Paid: Cash</p>
      {footer && (
        <>
          <div className="my-2 border-t border-dashed border-neutral-400" />
          <p className="text-center break-words whitespace-pre-line">{footer}</p>
        </>
      )}
    </div>
  );
}
