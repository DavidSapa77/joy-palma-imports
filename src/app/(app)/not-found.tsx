import { SearchX } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HOME_PATH } from "@/lib/routes";

/** A record that doesn't exist (e.g. an old link to a product or sale), inside the app shell. */
export default function AppNotFound() {
  return (
    <Card className="mx-auto mt-6 max-w-md text-center" data-testid="not-found">
      <CardContent className="flex flex-col items-center gap-3 py-6">
        <div className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <SearchX className="size-7" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">Not found</h2>
        <p className="text-sm text-muted-foreground">
          This page or record doesn&apos;t exist. The link may be old or mistyped.
        </p>
        <Button asChild className="mt-2">
          <Link href={HOME_PATH}>Go to dashboard</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
