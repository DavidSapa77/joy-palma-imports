"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";

/** "Print" on report pages: the browser's print dialog with the report print stylesheet. */
export function PrintButton() {
  return (
    <Button variant="outline" onClick={() => window.print()}>
      <Printer aria-hidden="true" />
      Print
    </Button>
  );
}
