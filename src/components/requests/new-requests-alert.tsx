import { BellRing } from "lucide-react";
import Link from "next/link";

import type { UnseenRequest } from "@/server/queries/requests";

/**
 * Dashboard banner for Owner/Manager: requests nobody has opened yet,
 * "New request from Kojo: Rice cooker ×2 — View". View opens that request on
 * the Requests page, which marks it seen (and so clears it from here).
 */
export function NewRequestsAlert({ rows, total }: { rows: UnseenRequest[]; total: number }) {
  if (total === 0) return null;
  return (
    <section
      aria-label="New requests"
      className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 sm:p-4"
      data-testid="new-requests-alert"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <BellRing className="size-4 text-warning-text" aria-hidden="true" />
        {total === 1 ? "1 new request" : `${total.toLocaleString("en-GB")} new requests`}
      </h3>
      <ul className="flex flex-col gap-1 text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-2" data-testid="new-request">
            <span className="min-w-0 break-words">
              New request from <span className="font-medium">{r.loggedByName}</span>: {r.itemName}
              {r.quantityWanted !== null && ` ×${r.quantityWanted.toLocaleString("en-GB")}`}
            </span>
            <span aria-hidden="true" className="hidden sm:inline">
              —
            </span>
            <Link
              href={`/requests?request=${encodeURIComponent(r.id)}`}
              prefetch={false}
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0"
              aria-label={`View the request for ${r.itemName} from ${r.loggedByName}`}
            >
              View
            </Link>
          </li>
        ))}
      </ul>
      {total > rows.length && (
        <Link
          href="/requests?status=PENDING"
          className="inline-flex min-h-11 items-center self-start text-sm font-medium text-primary hover:underline sm:min-h-0"
        >
          See all {total.toLocaleString("en-GB")} on the Requests page →
        </Link>
      )}
    </section>
  );
}
