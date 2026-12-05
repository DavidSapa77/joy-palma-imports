"use client";

import { MessageSquareReply } from "lucide-react";
import { useEffect, useRef } from "react";

import { useFormatters } from "@/components/settings/settings-provider";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  expectedDateText,
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_VARIANT,
} from "@/lib/request-rules";
import { cn } from "@/lib/utils";
import { markRepliesReadAction } from "@/server/actions/requests";
import type { MyReplyRow } from "@/server/queries/requests";

/**
 * "Replies to your requests" (dashboard; New Sale for Sales Staff): the
 * latest status and message for each of the user's own requests that got a
 * reply. New replies are highlighted; once shown they count as read, so the
 * highlight is gone next time.
 */
export function MyReplies({ rows }: { rows: MyReplyRow[] }) {
  const format = useFormatters();
  const unreadIds = rows.filter((r) => r.unread).map((r) => r.id);
  const key = unreadIds.join(",");
  const sent = useRef("");
  useEffect(() => {
    if (!key || sent.current === key) return;
    sent.current = key;
    void markRepliesReadAction({ requestIds: key.split(",") });
  }, [key]);

  if (rows.length === 0) return null;
  return (
    <Card data-testid="my-replies" className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquareReply className="size-4" aria-hidden="true" />
          Replies to your requests
          {unreadIds.length > 0 && (
            <Badge variant="danger" data-testid="my-replies-unread">
              {unreadIds.length} new
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {rows.map((r) => (
            <li
              key={r.id}
              className={cn(
                "flex flex-col gap-1 rounded-md border px-3 py-2",
                r.unread && "border-primary bg-primary/5",
              )}
              data-testid="my-reply"
              data-unread={r.unread || undefined}
            >
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-words">
                  {r.itemName}
                  {r.quantityWanted !== null && ` ×${r.quantityWanted.toLocaleString("en-GB")}`}
                </span>
                <Badge variant={REQUEST_STATUS_VARIANT[r.status]} data-testid="my-reply-status">
                  {REQUEST_STATUS_LABELS[r.status]}
                </Badge>
                {r.unread && <span className="text-xs font-semibold text-primary">New</span>}
              </p>
              <p className="break-words" data-testid="my-reply-message">
                {r.reply.message}
                {r.expectedDate && r.status === "COMING_SOON" && (
                  <span className="text-muted-foreground">
                    {" "}
                    · expected {expectedDateText(r.expectedDate)}
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {r.reply.automatic ? "Automatic message" : r.reply.byName} ·{" "}
                {format.dateTime(r.reply.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
