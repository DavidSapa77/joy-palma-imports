import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Formatters } from "@/lib/formatters";
import type { MyRequestRow } from "@/server/queries/requests";

/** "My requests today": what this user logged today, so they can see it was recorded. */
export function MyRequestsToday({ rows, format }: { rows: MyRequestRow[]; format: Formatters }) {
  return (
    <Card data-testid="my-requests-today">
      <CardHeader>
        <CardTitle className="text-base">My requests today</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing logged yet today. When a customer asks for something you don&apos;t have, log it
            here.
          </p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {rows.map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between gap-3 py-2"
                data-testid="my-request"
              >
                <div className="min-w-0">
                  <p className="font-medium break-words">{r.itemName}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {format.time(r.requestedAt)}
                    {r.quantityWanted !== null && ` · wants ${r.quantityWanted}`}
                  </p>
                </div>
                <Badge variant={r.inCatalogue ? "secondary" : "outline"}>
                  {r.inCatalogue ? "In catalogue" : "Not stocked"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
