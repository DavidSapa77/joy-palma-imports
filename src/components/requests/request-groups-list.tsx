import { ChevronDown, Search, X } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyAction, Pager } from "@/components/ui/responsive-list";
import { cn } from "@/lib/utils";
import type { Formatters } from "@/lib/formatters";
import {
  expectedDateText,
  groupStatusSummary,
  OPEN_REQUEST_STATUSES,
  REQUEST_STATUS_FILTER_LABELS,
  REQUEST_STATUS_FILTERS,
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_VARIANT,
  type RequestGroup,
  type RequestRowForGrouping,
} from "@/lib/request-rules";
import {
  hasRequestFilters,
  requestListQuery,
  type RequestListParams,
} from "@/lib/validators/request";
import type { RequestGroupsPage } from "@/server/queries/requests";

import { RequestReplyButton, type RegisterProductProps } from "./request-reply-dialog";

/**
 * Requests list (UI spec §4.12): one card per item, most requested first —
 * times requested, total quantity wanted, first and last request, whether it
 * is in the catalogue (with current stock) and the status. "Show requests"
 * expands the individual requests with their replies. Owner/Manager reply to
 * each request, or to all open requests of an item at once.
 */

const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-8 sm:text-sm";

const isOpen = (r: RequestRowForGrouping) =>
  (OPEN_REQUEST_STATUSES as readonly string[]).includes(r.status);

function Replies({ request, format }: { request: RequestRowForGrouping; format: Formatters }) {
  if (!request.replies?.length) return null;
  return (
    <ol
      className="mt-1 flex flex-col gap-1 border-l-2 pl-3"
      aria-label="Replies"
      data-testid="request-replies"
    >
      {request.replies.map((reply, i) => (
        <li key={i} className="text-sm" data-testid="request-reply">
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {REQUEST_STATUS_LABELS[reply.status]}
            </span>
            <span className="tabular-nums">{format.dateTime(reply.createdAt)}</span>
            <span>· {reply.automatic ? "automatic message" : reply.byName}</span>
          </p>
          <p className="break-words">
            {reply.message}
            {reply.expectedDate && (
              <span className="text-muted-foreground">
                {" "}
                · expected {expectedDateText(reply.expectedDate)}
              </span>
            )}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Catalogue({ group }: { group: RequestGroup }) {
  if (!group.product) return <Badge variant="outline">Not in catalogue</Badge>;
  const { product } = group;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge variant="secondary">In catalogue</Badge>
      {product.isArchived ? (
        <Badge variant="outline">Archived</Badge>
      ) : (
        <Badge
          variant={product.quantityInStock > 0 ? "success" : "danger"}
          className="tabular-nums"
        >
          {product.quantityInStock > 0
            ? `${product.quantityInStock.toLocaleString("en-GB")} in stock`
            : "Out of stock"}
        </Badge>
      )}
    </span>
  );
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

export function RequestGroupsList({
  params,
  result,
  format,
  canManage,
  byName,
  register = null,
}: {
  params: RequestListParams;
  result: RequestGroupsPage;
  format: Formatters;
  canManage: boolean;
  /** Name of the person in the ?by= filter, if any. */
  byName?: string | null;
  /** "Register product" from a request (Owner/Manager with product.edit). */
  register?: RegisterProductProps | null;
}) {
  const filtered = hasRequestFilters(params);
  const empty = filtered ? "No requests match these filters." : "No customer requests yet.";

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent>
          <form
            method="get"
            action="/requests"
            aria-label="Filter requests"
            className="grid gap-3 sm:grid-cols-2 sm:items-end lg:grid-cols-[10rem_10rem_1fr_1fr_auto]"
          >
            {params.item && <input type="hidden" name="item" value={params.item} />}
            {params.by && <input type="hidden" name="by" value={params.by} />}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-from">From</Label>
              <Input id="filter-from" name="from" type="date" defaultValue={params.from} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-to">To</Label>
              <Input id="filter-to" name="to" type="date" defaultValue={params.to} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-status">Status</Label>
              <select
                id="filter-status"
                name="status"
                defaultValue={params.status}
                className={selectClass}
              >
                <option value="">Any</option>
                {REQUEST_STATUS_FILTERS.map((s) => (
                  <option key={s} value={s}>
                    {REQUEST_STATUS_FILTER_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-catalogue">Catalogue</Label>
              <select
                id="filter-catalogue"
                name="catalogue"
                defaultValue={params.catalogue}
                className={selectClass}
              >
                <option value="">All items</option>
                <option value="in">In catalogue</option>
                <option value="out">Not in catalogue</option>
              </select>
            </div>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
              <Button type="submit" className="flex-1 sm:flex-none">
                <Search aria-hidden="true" />
                Filter
              </Button>
              {filtered && (
                <Button asChild variant="outline" className="flex-1 sm:flex-none">
                  <Link href="/requests">
                    <X aria-hidden="true" />
                    Clear
                  </Link>
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {params.item && (
        <p className="text-sm" data-testid="request-item-filter">
          Showing one item only ·{" "}
          <Link
            href={`/requests${requestListQuery({ ...params, item: "", page: 1 })}`}
            className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0"
          >
            Show all items
          </Link>
        </p>
      )}
      {params.request && (
        <p className="text-sm" data-testid="request-one-filter">
          Showing one request and others for the same item ·{" "}
          <Link
            href="/requests"
            className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0"
          >
            Show all requests
          </Link>
        </p>
      )}
      {params.by && (
        <p className="text-sm" data-testid="request-by-filter">
          Requests logged by <span className="font-medium">{byName ?? "this person"}</span> ·{" "}
          <Link
            href={`/requests${requestListQuery({ ...params, by: "", page: 1 })}`}
            className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0"
          >
            Show everyone&apos;s
          </Link>
        </p>
      )}
      <p className="text-sm text-muted-foreground" data-testid="request-count">
        {result.total === 0
          ? empty
          : `${result.total.toLocaleString("en-GB")} item${result.total === 1 ? "" : "s"} from ${result.requestCount.toLocaleString("en-GB")} request${result.requestCount === 1 ? "" : "s"}, most requested first`}
      </p>

      {result.total === 0 && (
        <div
          className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center"
          data-testid="request-empty"
        >
          <p className="text-sm text-muted-foreground">
            {filtered
              ? empty
              : "When a customer asks for something you don't have, tap “Log request” — the most requested items show here."}
          </p>
          {filtered && (
            <EmptyAction href="/requests" variant="outline">
              Clear filters
            </EmptyAction>
          )}
        </div>
      )}

      {result.total > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Requested items">
          {result.groups.map((group) => (
            <li key={group.key}>
              <Card className="gap-3 px-4 py-4 sm:px-6" data-testid="request-group">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 text-base font-semibold break-words">
                    {group.product ? (
                      <Link
                        href={`/products/${group.product.id}?tab=requests`}
                        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline sm:min-h-0"
                      >
                        {group.itemName}
                      </Link>
                    ) : (
                      group.itemName
                    )}
                  </h3>
                  <Catalogue group={group} />
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-5">
                  <Stat label="Times requested" value={String(group.times)} testId="group-times" />
                  <Stat
                    label="Qty wanted"
                    value={group.quantityWanted > 0 ? String(group.quantityWanted) : "—"}
                    testId="group-quantity"
                  />
                  <Stat label="First requested" value={format.date(group.firstAt)} />
                  <Stat label="Last requested" value={format.date(group.lastAt)} />
                  <Stat
                    label="Status"
                    value={groupStatusSummary(group.statusCounts)}
                    testId="group-status"
                  />
                </dl>
                {canManage && group.requests.filter(isOpen).length > 1 && (
                  <div>
                    <RequestReplyButton
                      requestIds={group.requests.filter(isOpen).map((r) => r.id)}
                      itemName={group.itemName}
                      product={group.product}
                      register={register}
                      label={`Reply to all open requests for ${group.itemName}`}
                      text={`Reply to all ${group.requests.filter(isOpen).length} open`}
                    />
                  </div>
                )}
                <details
                  className="group/details rounded-md border"
                  open={Boolean(params.request) || undefined}
                >
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium sm:min-h-9 [&::-webkit-details-marker]:hidden">
                    Show {group.times} request{group.times === 1 ? "" : "s"}
                    <ChevronDown
                      className="size-4 transition-transform group-open/details:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <ul className="divide-y border-t text-sm">
                    {group.requests.map((r) => (
                      <li
                        key={r.id}
                        id={`request-${r.id}`}
                        className={cn(
                          "flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start sm:justify-between",
                          params.request === r.id && "bg-primary/5",
                        )}
                        data-testid="request-row"
                        data-current={params.request === r.id || undefined}
                      >
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums">{format.dateTime(r.requestedAt)}</span>
                            <Badge variant={REQUEST_STATUS_VARIANT[r.status]}>
                              {REQUEST_STATUS_LABELS[r.status]}
                            </Badge>
                            {canManage && !r.seenAt && <Badge variant="danger">New</Badge>}
                          </p>
                          <p className="text-muted-foreground">
                            {r.quantityWanted !== null
                              ? `Wants ${r.quantityWanted}`
                              : "No quantity"}{" "}
                            · logged by {r.loggedByName}
                            {r.itemName !== group.itemName && ` · asked for “${r.itemName}”`}
                          </p>
                          {r.note && <p className="break-words">{r.note}</p>}
                          <Replies request={r} format={format} />
                        </div>
                        {canManage && (
                          <RequestReplyButton
                            requestIds={[r.id]}
                            itemName={group.itemName}
                            product={group.product}
                            register={register}
                            label={`Reply to the request for ${group.itemName} from ${r.loggedByName}`}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Pager
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => `/requests${requestListQuery({ ...params, page })}`}
        label="Request pages"
      />
    </div>
  );
}
