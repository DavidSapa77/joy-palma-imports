import { Lock } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A value the user can see but not change, as plain text — never an input
 * box: no cursor, no focus ring, skipped by Tab. "Current quantity: 0 pieces".
 */
export function ReadOnlyValue({
  label,
  value,
  hint,
  locked = false,
  testId,
  className,
}: {
  label: string;
  value: ReactNode;
  /** A short line under the value, e.g. who may change it. */
  hint?: string;
  /** Show a small lock: someone else may change it, not this user. */
  locked?: boolean;
  testId?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)} data-testid={testId}>
      <p className="text-sm">
        <span className="text-muted-foreground">{label}:</span>{" "}
        <span className="font-medium tabular-nums" data-testid={testId && `${testId}-value`}>
          {value}
        </span>
        {locked && (
          <Lock
            className="ml-1.5 inline size-3.5 align-[-2px] text-muted-foreground"
            aria-hidden="true"
          />
        )}
      </p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
