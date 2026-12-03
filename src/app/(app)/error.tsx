"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HOME_PATH } from "@/lib/routes";

/**
 * UI spec §5 "Errors": a page that failed to load (e.g. the connection dropped)
 * shows a friendly message with "Try again" inside the app shell.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Card className="mx-auto mt-6 max-w-md text-center" data-testid="page-error">
      <CardContent className="flex flex-col items-center gap-3 py-6">
        <div className="flex size-14 items-center justify-center rounded-full bg-danger/10 text-danger">
          <TriangleAlert className="size-7" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">This page didn&apos;t load</h2>
        <p className="text-sm text-muted-foreground">
          Something went wrong — often a dropped connection. Nothing you saved earlier is lost.
        </p>
        <div className="mt-2 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Button onClick={reset}>
            <RotateCcw aria-hidden="true" />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href={HOME_PATH}>Go to dashboard</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
