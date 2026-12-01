"use client";

import type { RequestStatus } from "@prisma/client";
import { Check, LoaderCircle, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { REQUEST_STATUS_LABELS } from "@/lib/request-rules";
import { setRequestStatusAction } from "@/server/actions/requests";

/**
 * Fulfilled / Dismissed / Reopen for one request or a whole group
 * (request.manage — the page only renders this for Owner and Manager; the
 * server checks again). `statuses` are the current statuses of `requestIds`.
 */
export function RequestStatusButtons({
  requestIds,
  statuses,
  label,
  size = "sm",
}: {
  requestIds: string[];
  statuses: RequestStatus[];
  /** What the buttons act on, for screen readers: "Rice cooker" or "this request". */
  label: string;
  size?: "sm" | "default";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const anyOpen = statuses.includes("OPEN");
  const anyClosed = statuses.some((s) => s !== "OPEN");

  function set(status: RequestStatus) {
    startTransition(async () => {
      const result = await setRequestStatusAction({ requestIds, status });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        result.changed === 0
          ? "Nothing to change"
          : `${result.changed} request${result.changed === 1 ? "" : "s"} marked ${REQUEST_STATUS_LABELS[status].toLowerCase()}`,
      );
      router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
      {anyOpen && (
        <>
          <Button
            type="button"
            size={size}
            variant="outline"
            disabled={pending}
            onClick={() => set("FULFILLED")}
            aria-label={`Mark ${label} fulfilled`}
          >
            <Check aria-hidden="true" />
            Fulfilled
          </Button>
          <Button
            type="button"
            size={size}
            variant="outline"
            disabled={pending}
            onClick={() => set("DISMISSED")}
            aria-label={`Dismiss ${label}`}
          >
            <X aria-hidden="true" />
            Dismiss
          </Button>
        </>
      )}
      {anyClosed && (
        <Button
          type="button"
          size={size}
          variant="ghost"
          disabled={pending}
          onClick={() => set("OPEN")}
          aria-label={`Reopen ${label}`}
        >
          <RotateCcw aria-hidden="true" />
          Reopen
        </Button>
      )}
    </div>
  );
}
