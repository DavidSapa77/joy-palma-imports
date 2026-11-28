"use client";

import { useEffect, useState } from "react";

import { Toaster } from "@/components/ui/sonner";

/** UI spec §5: toasts bottom-right on desktop, at the top on phones (clear of the bottom nav), 4 s. */
export function AppToaster() {
  const [phone, setPhone] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return <Toaster position={phone ? "top-center" : "bottom-right"} duration={4000} />;
}
