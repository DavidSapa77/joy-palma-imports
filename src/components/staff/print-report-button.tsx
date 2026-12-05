"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";

/** "Print report" on a person's Staff page: the browser's print dialog with the print stylesheet. */
export function PrintReportButton() {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => window.print()}
      className="min-h-11 sm:min-h-0"
    >
      <Printer aria-hidden="true" />
      Print report
    </Button>
  );
}
