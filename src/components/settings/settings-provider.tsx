"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { makeFormatters, type Formatters } from "@/lib/formatters";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/validators/settings";

/**
 * Business settings for client components (currency symbol, time zone,
 * business name…), passed down once from the app layout, which reads them
 * with the cached getSettings().
 */
const SettingsContext = createContext<AppSettings>(DEFAULT_SETTINGS);

export function SettingsProvider({
  settings,
  children,
}: {
  settings: AppSettings;
  children: ReactNode;
}) {
  return <SettingsContext.Provider value={settings}>{children}</SettingsContext.Provider>;
}

export function useSettings(): AppSettings {
  return useContext(SettingsContext);
}

/** Money and date formatters for the business currency symbol and time zone. */
export function useFormatters(): Formatters {
  const { currencySymbol, timeZone } = useSettings();
  return useMemo(() => makeFormatters({ currencySymbol, timeZone }), [currencySymbol, timeZone]);
}
