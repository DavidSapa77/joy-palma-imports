"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type ProductTab = { value: string; label: string; content: ReactNode };

/**
 * Tabs on the product page. The panels are rendered on the server; this only
 * switches between them and keeps the chosen tab in the URL (?tab=…), so a
 * reload or the movements pager returns to the same tab. The tab list
 * scrolls sideways on narrow phones.
 */
export function ProductTabs({ tabs, initial }: { tabs: ProductTab[]; initial: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [value, setValue] = useState(
    tabs.some((t) => t.value === initial) ? initial : (tabs[0]?.value ?? ""),
  );

  function change(next: string) {
    setValue(next);
    const query = next === tabs[0]?.value ? "" : `?tab=${encodeURIComponent(next)}`;
    router.replace(`${pathname}${query}`, { scroll: false });
  }

  return (
    <Tabs value={value} onValueChange={change} className="min-w-0 gap-3">
      <div
        className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
        data-testid="product-tabs-scroller"
      >
        <TabsList className="w-max">
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="px-3">
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {tabs.map((t) => (
        <TabsContent key={t.value} value={t.value} className="min-w-0">
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
