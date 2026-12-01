import { BrandMark } from "@/components/brand-mark";
import type { Formatters } from "@/lib/formatters";
import { PAYMENT_METHOD_LABELS } from "@/lib/sale-rules";
import { cn } from "@/lib/utils";
import type { AppSettings } from "@/lib/validators/settings";
import type { SaleDetail } from "@/server/queries/sales";

export type ReceiptPaper = "80mm" | "a4";

/**
 * The receipt (UI spec §4.6): logo, business name, address, phone; receipt
 * number, date, served by; items (qty × price = total); subtotal, discount,
 * total; payment method; customer; footer message from Settings. The same
 * markup is shown on screen and printed (print rules in globals.css and the
 * sale page). Voided sales carry a red VOID stamp and the reason.
 * Never shows cost or profit.
 */
export function SaleReceipt({
  sale,
  settings,
  format,
  paper,
}: {
  sale: SaleDetail;
  settings: Pick<AppSettings, "businessName" | "logoUrl" | "address" | "phone" | "receiptFooter">;
  format: Formatters;
  paper: ReceiptPaper;
}) {
  const voided = sale.void !== null;
  return (
    <article
      data-testid="receipt"
      data-paper={paper}
      aria-label={`Receipt ${sale.receiptNumber}`}
      className={cn(
        "receipt relative mx-auto w-full overflow-hidden rounded-md border bg-white p-4 font-mono leading-snug text-neutral-900 shadow-card",
        "print:rounded-none print:border-0 print:p-0 print:shadow-none",
        paper === "a4" ? "max-w-[480px] text-[13px]" : "max-w-[320px] text-[12px]",
      )}
    >
      {voided && (
        <p
          data-testid="void-stamp"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 -rotate-12 rounded-md border-4 border-danger px-4 py-1 text-5xl font-black tracking-widest text-danger opacity-80 select-none"
        >
          VOID
        </p>
      )}

      <header className="flex flex-col items-center gap-1 text-center">
        {settings.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={settings.logoUrl} alt="" className="mb-1 h-12 w-auto object-contain" />
        ) : (
          <BrandMark className="mb-1 size-10 rounded-lg text-sm [&>span]:bottom-1.5 [&>span]:w-4" />
        )}
        <p className="text-sm font-bold break-words">{settings.businessName}</p>
        {settings.address && <p className="break-words whitespace-pre-line">{settings.address}</p>}
        {settings.phone && <p>Tel: {settings.phone}</p>}
      </header>

      <Rule />
      <p className="font-bold tabular-nums" data-testid="receipt-number">
        Receipt {sale.receiptNumber}
      </p>
      <p className="tabular-nums">{format.dateTime(sale.soldAt)}</p>
      <p>Served by: {sale.soldByName}</p>
      {sale.void && (
        <div className="mt-1 text-danger" data-testid="receipt-void">
          <p className="font-bold">*** VOID — NOT A VALID RECEIPT ***</p>
          <p className="tabular-nums">
            Voided {format.dateTime(sale.void.at)} by {sale.void.byName}
          </p>
          <p className="break-words">Reason: {sale.void.reason}</p>
        </div>
      )}

      <Rule />
      <ul aria-label="Items">
        {sale.lines.map((line) => (
          <li key={line.id} className="mb-1" data-testid="receipt-line">
            <p className="break-words">{line.productName}</p>
            <p className="flex justify-between gap-2 tabular-nums">
              <span>
                {line.quantity.toLocaleString("en-GB")} × {format.money(line.unitPrice)}
              </span>
              <span>{format.money(line.lineTotal)}</span>
            </p>
          </li>
        ))}
      </ul>

      <Rule />
      <dl className="flex flex-col gap-0.5 tabular-nums">
        <Row label="Subtotal" value={format.money(sale.subtotal)} testId="receipt-subtotal" />
        {sale.discount > 0 && (
          <Row
            label="Discount"
            value={`-${format.money(sale.discount)}`}
            testId="receipt-discount"
          />
        )}
        <Row
          label="TOTAL"
          value={format.money(sale.total)}
          testId="receipt-total"
          className="text-sm font-bold"
        />
        <Row
          label="Paid"
          value={PAYMENT_METHOD_LABELS[sale.paymentMethod]}
          testId="receipt-payment"
        />
      </dl>

      {(sale.customerName || sale.customerPhone) && (
        <>
          <Rule />
          <p className="break-words" data-testid="receipt-customer">
            Customer: {[sale.customerName, sale.customerPhone].filter(Boolean).join(" · ")}
          </p>
        </>
      )}

      {settings.receiptFooter && (
        <>
          <Rule />
          <p className="text-center break-words whitespace-pre-line">{settings.receiptFooter}</p>
        </>
      )}
    </article>
  );
}

function Rule() {
  return <div className="my-2 border-t border-dashed border-neutral-400" />;
}

function Row({
  label,
  value,
  testId,
  className,
}: {
  label: string;
  value: string;
  testId: string;
  className?: string;
}) {
  return (
    <div className={cn("flex justify-between gap-2", className)}>
      <dt>{label}</dt>
      <dd data-testid={testId}>{value}</dd>
    </div>
  );
}
