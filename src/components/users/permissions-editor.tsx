"use client";

import { LoaderCircle, RotateCcw, Save, UserCog } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PERMISSION_AREAS, type PermissionArea } from "@/lib/permission-catalog";
import type { Permission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import {
  giveManagerPermissionsAction,
  resetPermissionsAction,
  savePermissionsAction,
} from "@/server/actions/users";

/** One permission as the page shows it (labels from lib/permission-catalog.ts). */
export type PermissionRowView = {
  permission: Permission;
  area: PermissionArea;
  label: string;
  description: string;
  roleDefault: boolean;
  enabled: boolean;
  access: "role default" | "extra" | "removed";
  /** datetime-local value of when an extra ends, or "". */
  until: string;
  /** "5 Dec 2026, 18:00" or null. */
  untilText: string | null;
  grantable: boolean;
};

type Draft = { enabled: boolean; until: string };

/**
 * Admin → Users → user → Permissions (UI spec §4.14): switches grouped by area,
 * starting from the role's defaults; changed ones are marked "Extra" or
 * "Removed". Extras may end at a date and time (business time zone).
 */
export function PermissionsEditor({
  userId,
  userName,
  roleLabel,
  managerGap,
  rows,
  defaultUntil,
  minUntil,
}: {
  userId: string;
  userName: string;
  roleLabel: string;
  /** Something a Manager can do that this user can't (offer the shortcut). */
  managerGap: boolean;
  rows: PermissionRowView[];
  defaultUntil: string;
  minUntil: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const initial = useMemo(
    () => new Map(rows.map((r) => [r.permission, { enabled: r.enabled, until: r.until }])),
    [rows],
  );
  const [drafts, setDrafts] = useState<Map<Permission, Draft>>(() => new Map(initial));
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [shortcutUntil, setShortcutUntil] = useState(defaultUntil);
  const [confirmReset, setConfirmReset] = useState(false);
  /** Saved extras whose end time the Owner chose to change (others just show "until …"). */
  const [editingUntil, setEditingUntil] = useState<Set<Permission>>(() => new Set());

  const draftOf = (p: Permission) => drafts.get(p) ?? initial.get(p)!;
  const changes = rows.flatMap((r) => {
    const d = draftOf(r.permission);
    const before = initial.get(r.permission)!;
    const extra = d.enabled && !r.roleDefault;
    const changed = d.enabled !== before.enabled || (extra && d.until !== before.until);
    return changed
      ? [{ permission: r.permission, enabled: d.enabled, until: extra ? d.until : "" }]
      : [];
  });
  const hasOverrides = rows.some((r) => r.access !== "role default");

  function setDraft(p: Permission, next: Partial<Draft>) {
    setDrafts((m) => new Map(m).set(p, { ...draftOf(p), ...next }));
    setErrors((e) => ({ ...e, [p]: undefined }));
  }

  function run(
    work: () => Promise<
      { ok: true } | { ok: false; error: string; fieldErrors?: Partial<Record<string, string>> }
    >,
    done: string,
  ) {
    setError(null);
    startTransition(async () => {
      const result = await work();
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        setError(result.error);
        toast.error(result.error);
        return;
      }
      setErrors({});
      setConfirmReset(false);
      toast.success(done);
      router.refresh();
    });
  }

  // Keep the drafts in step with the server after a save (router.refresh() gives new rows).
  const [seenRows, setSeenRows] = useState(rows);
  if (seenRows !== rows) {
    setSeenRows(rows);
    setDrafts(new Map(initial));
    setEditingUntil(new Set());
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <FormAlert>{error}</FormAlert>}

      {managerGap && (
        <Card data-testid="manager-shortcut">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCog className="size-5" aria-hidden="true" />
              Covering for the manager?
            </CardTitle>
            <CardDescription>
              Give {userName} everything a Manager can do, until the time you choose. It ends by
              itself.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  () => giveManagerPermissionsAction({ userId, until: shortcutUntil }),
                  `${userName} has Manager permissions until the time you chose`,
                );
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="manager-until">Until</Label>
                <Input
                  id="manager-until"
                  type="datetime-local"
                  value={shortcutUntil}
                  min={minUntil}
                  onChange={(e) => setShortcutUntil(e.target.value)}
                  aria-invalid={!!errors.until}
                  required
                />
              </div>
              <Button type="submit" disabled={pending}>
                {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                Give Manager permissions
              </Button>
            </form>
            {errors.until && <p className="mt-1.5 text-sm text-danger">{errors.until}</p>}
          </CardContent>
        </Card>
      )}

      <form
        className="flex flex-col gap-4"
        aria-label={`Permissions of ${userName}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (changes.length === 0) return;
          run(
            () => savePermissionsAction({ userId, changes }),
            `Permissions saved for ${userName}`,
          );
        }}
      >
        {PERMISSION_AREAS.map((area) => {
          const group = rows.filter((r) => r.area === area);
          return (
            <Card key={area} className="gap-0 py-0" data-testid={`area-${area}`}>
              <CardHeader className="border-b py-3">
                <CardTitle className="text-base">{area}</CardTitle>
              </CardHeader>
              <ul className="divide-y">
                {group.map((r) => {
                  const d = draftOf(r.permission);
                  const extra = d.enabled && !r.roleDefault;
                  const removed = !d.enabled && r.roleDefault;
                  const id = `perm-${r.permission.replaceAll(".", "-")}`;
                  const fieldError = errors[r.permission];
                  // The end-time field: for a new extra, or when asked to change a saved one.
                  const showUntil =
                    extra &&
                    (r.access !== "extra" || editingUntil.has(r.permission) || !!fieldError);
                  return (
                    <li
                      key={r.permission}
                      className="flex flex-col gap-2 px-4 py-2 sm:px-6"
                      data-testid="permission-row"
                      data-permission={r.permission}
                      data-state={extra ? "extra" : removed ? "removed" : "default"}
                    >
                      <div className="flex items-center gap-3">
                        <label
                          htmlFor={id}
                          className={cn(
                            "flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col justify-center py-1",
                            !r.grantable && "cursor-not-allowed",
                          )}
                        >
                          <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                            {r.label}
                            {extra && <Badge variant="gold">Extra</Badge>}
                            {removed && <Badge variant="warning">Removed</Badge>}
                            {extra && r.access === "extra" && !showUntil && (
                              <span className="text-xs font-normal text-muted-foreground">
                                {r.untilText ? `until ${r.untilText}` : "until changed"}
                              </span>
                            )}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {r.description}{" "}
                            <span className="whitespace-nowrap">
                              ({roleLabel}: {r.roleDefault ? "on" : "off"})
                            </span>
                          </span>
                        </label>
                        <Switch
                          id={id}
                          checked={d.enabled}
                          disabled={pending || (!r.grantable && !r.roleDefault)}
                          onCheckedChange={(on) => setDraft(r.permission, { enabled: on })}
                          aria-describedby={fieldError ? `${id}-error` : undefined}
                        />
                      </div>
                      {extra && r.access === "extra" && !showUntil && (
                        <div>
                          <Button
                            type="button"
                            variant="link"
                            className="h-11 px-0 text-xs sm:h-6"
                            onClick={() => setEditingUntil((s) => new Set(s).add(r.permission))}
                          >
                            Change end time
                          </Button>
                        </div>
                      )}
                      {showUntil && (
                        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3 sm:pl-0">
                          <Label htmlFor={`${id}-until`} className="text-xs font-normal">
                            Until (optional)
                          </Label>
                          <Input
                            id={`${id}-until`}
                            type="datetime-local"
                            className="sm:w-56"
                            value={d.until}
                            min={minUntil}
                            onChange={(e) => setDraft(r.permission, { until: e.target.value })}
                            aria-invalid={!!fieldError}
                          />
                        </div>
                      )}
                      {fieldError && (
                        <p id={`${id}-error`} className="text-sm text-danger">
                          {fieldError}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}

        {/* Stays above the bottom nav only while there is something to save. */}
        <div
          className={cn(
            "z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-3 shadow-card backdrop-blur",
            changes.length > 0 && "sticky bottom-20 lg:bottom-4",
          )}
        >
          <p
            className="w-full text-sm text-muted-foreground sm:w-auto sm:flex-1"
            data-testid="permission-changes"
          >
            {changes.length === 0
              ? "No unsaved changes"
              : `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}`}
          </p>
          {hasOverrides && (
            <Button
              type="button"
              variant="outline"
              className="flex-1 sm:flex-none"
              disabled={pending}
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw aria-hidden="true" />
              Reset to role defaults
            </Button>
          )}
          <Button
            type="submit"
            className="flex-1 sm:flex-none"
            disabled={pending || changes.length === 0}
          >
            {pending ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : (
              <Save aria-hidden="true" />
            )}
            Save changes
          </Button>
        </div>
      </form>

      <AlertDialog open={confirmReset} onOpenChange={(o) => !pending && setConfirmReset(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Reset {userName} to {roleLabel} defaults?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Every extra and removed permission ends now; {userName} gets exactly what a{" "}
              {roleLabel} can do. This applies within a minute, without signing out.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button
              onClick={() =>
                run(
                  () => resetPermissionsAction({ userId }),
                  `${userName} is back to ${roleLabel} defaults`,
                )
              }
              disabled={pending}
            >
              {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              Reset
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
