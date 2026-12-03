"use client";

import { WifiOff } from "lucide-react";
import { useSyncExternalStore } from "react";

export const OFFLINE_MESSAGE = "You're offline — changes can't be saved right now.";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * UI spec §5: a banner while the browser has no connection. No offline queue
 * in v1 — forms keep what was typed, saving just fails until the connection is
 * back. The server render assumes online, so hydration never mismatches.
 */
export function OfflineBanner() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <div
      role="status"
      data-testid="offline-banner"
      className="sticky top-14 z-20 flex items-center gap-2 border-b border-warning/40 bg-warning/15 px-4 py-2 text-sm font-medium text-foreground lg:top-16 lg:px-6 print:hidden"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      {OFFLINE_MESSAGE}
    </div>
  );
}
