"use client";

import { Printer } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";

/**
 * "Print" on the receipt page (UI spec §4.6): window.print() with the print
 * stylesheet. Opened with ?print=1 (the New Sale "Print receipt" button), it
 * opens the print dialog once by itself and drops the flag from the URL, so a
 * reload doesn't print again.
 */
export function PrintReceiptButton() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const printed = useRef(false);
  const autoPrint = params.get("print") === "1";

  useEffect(() => {
    if (!autoPrint || printed.current) return;
    printed.current = true;
    const next = new URLSearchParams(params);
    next.delete("print");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    window.print();
  }, [autoPrint, params, pathname, router]);

  return (
    <Button onClick={() => window.print()}>
      <Printer aria-hidden="true" />
      Print
    </Button>
  );
}
