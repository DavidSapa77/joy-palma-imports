"use client";

import { Archive, ArchiveRestore, Ellipsis, LoaderCircle, Pencil, Plus, Tags } from "lucide-react";
import { useState, useTransition } from "react";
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
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  archiveCategoryAction,
  createCategoryAction,
  renameCategoryAction,
  restoreCategoryAction,
} from "@/server/actions/categories";
import type { CategoryRow } from "@/server/queries/categories";

type FormState = { mode: "create" } | { mode: "rename"; category: CategoryRow };

const productsLabel = (n: number) => `${n} product${n === 1 ? "" : "s"}`;

/** Admin → Categories (Owner): list with product counts, create, rename, archive / restore. */
export function CategoriesManager({ categories }: { categories: CategoryRow[] }) {
  const [form, setForm] = useState<FormState | null>(null);
  const [archiving, setArchiving] = useState<CategoryRow | null>(null);
  const [, startRestore] = useTransition();

  function restore(category: CategoryRow) {
    startRestore(async () => {
      const result = await restoreCategoryAction({ categoryId: category.id });
      if (result.ok) toast.success(`"${category.name}" restored`);
      else toast.error(result.error);
    });
  }

  const activeCount = categories.filter((c) => c.isActive).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {activeCount} active · {categories.length - activeCount} archived
        </p>
        <Button onClick={() => setForm({ mode: "create" })}>
          <Plus aria-hidden="true" />
          Add category
        </Button>
      </div>

      {categories.length === 0 ? (
        <Card className="items-center gap-2 py-10 text-center">
          <Tags className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-medium">No categories yet</p>
          <p className="text-sm text-muted-foreground">
            Add categories like &ldquo;Kitchen&rdquo; or &ldquo;Electronics&rdquo; to group
            products.
          </p>
        </Card>
      ) : (
        <Card className="gap-0 py-0">
          <ul className="divide-y">
            {categories.map((category) => (
              <li
                key={category.id}
                data-testid="category-row"
                data-name={category.name}
                className="flex items-center gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      category.isActive
                        ? "truncate font-medium"
                        : "truncate font-medium text-muted-foreground"
                    }
                  >
                    {category.name}
                  </p>
                  <p className="text-xs text-muted-foreground" data-testid="category-count">
                    {productsLabel(category.productCount)}
                    {category.archivedProductCount > 0 &&
                      ` · ${category.archivedProductCount} archived`}
                  </p>
                </div>
                {!category.isActive && <Badge variant="secondary">Archived</Badge>}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${category.name}`}>
                      <Ellipsis aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onSelect={() => setForm({ mode: "rename", category })}>
                      <Pencil aria-hidden="true" />
                      Rename
                    </DropdownMenuItem>
                    {category.isActive ? (
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => setArchiving(category)}
                      >
                        <Archive aria-hidden="true" />
                        Archive
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => restore(category)}>
                        <ArchiveRestore aria-hidden="true" />
                        Restore
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Dialog open={form !== null} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent className="sm:max-w-sm">
          {form && (
            <CategoryForm
              key={form.mode === "rename" ? form.category.id : "create"}
              state={form}
              onDone={() => setForm(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <ArchiveDialog category={archiving} onClose={() => setArchiving(null)} />
    </div>
  );
}

function CategoryForm({ state, onDone }: { state: FormState; onDone: () => void }) {
  const renaming = state.mode === "rename" ? state.category : null;
  const [name, setName] = useState(renaming?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = renaming
        ? await renameCategoryAction({ categoryId: renaming.id, name })
        : await createCategoryAction({ name });
      if (!result.ok) {
        setError(result.fieldErrors?.name ?? result.error);
        return;
      }
      toast.success(renaming ? "Category renamed" : "Category added");
      onDone();
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{renaming ? "Rename category" : "Add category"}</DialogTitle>
        <DialogDescription>
          {renaming
            ? "Products in this category keep it under the new name."
            : "Names must be unique (capital letters don't count)."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="category-name">Name</Label>
        <Input
          id="category-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          autoComplete="off"
          aria-invalid={!!error}
          aria-describedby={error ? "category-name-error" : undefined}
        />
        {error && (
          <p id="category-name-error" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          {renaming ? "Save" : "Add category"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ArchiveDialog({
  category,
  onClose,
}: {
  category: CategoryRow | null;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function close() {
    setError(null);
    onClose();
  }

  function archive() {
    if (!category) return;
    startTransition(async () => {
      const result = await archiveCategoryAction({ categoryId: category.id });
      if (!result.ok) return setError(result.error);
      toast.success(`"${category.name}" archived`);
      close();
    });
  }

  const inUse = (category?.productCount ?? 0) + (category?.archivedProductCount ?? 0);

  return (
    <AlertDialog open={category !== null} onOpenChange={(open) => !open && !pending && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive category?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{category?.name}&rdquo; won&apos;t be offered for new products.{" "}
            {inUse > 0
              ? `The ${productsLabel(inUse)} already in it keep this category.`
              : "No products use it."}{" "}
            You can restore it later.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <FormAlert>{error}</FormAlert>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={archive} disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            Archive
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
