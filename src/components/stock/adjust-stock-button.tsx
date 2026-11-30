"use client";

import { SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AdjustStockDialog } from "@/components/stock/adjust-stock-dialog";
import { Button } from "@/components/ui/button";
import type { StockInProductOption } from "@/server/queries/stock-in";

/** "Adjust stock" on the adjustments page: the dialog with a product picker. */
export function AdjustStockButton({
  products,
  initialOpen = false,
  initialProductId,
}: {
  products: StockInProductOption[];
  /** Open straight away (from /stock/adjustments/new). */
  initialOpen?: boolean;
  initialProductId?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <SlidersHorizontal aria-hidden="true" />
        Adjust stock
      </Button>
      <AdjustStockDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          // Drop ?adjust=… so a reload doesn't reopen the dialog.
          if (!o && initialOpen) router.replace("/stock/adjustments", { scroll: false });
        }}
        products={products}
        initialProductId={initialProductId}
      />
    </>
  );
}
