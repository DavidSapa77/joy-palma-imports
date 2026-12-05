import { formatDate, formatDateTime, formatTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

/**
 * Display formatters bound to the business time zone (money is always ₵,
 * lib/money.ts), so screens never pass them around by hand. Server code gets them
 * from getFormatters() (server/queries/settings.ts); client components from
 * useFormatters() (components/settings/settings-provider.tsx).
 */
export type FormatSettings = { timeZone: string };

export type Formatters = {
  money: (pesewas: number) => string;
  date: (instant: Date) => string;
  time: (instant: Date) => string;
  dateTime: (instant: Date) => string;
};

export function makeFormatters({ timeZone }: FormatSettings): Formatters {
  return {
    money: (pesewas) => formatMoney(pesewas),
    date: (instant) => formatDate(instant, timeZone),
    time: (instant) => formatTime(instant, timeZone),
    dateTime: (instant) => formatDateTime(instant, timeZone),
  };
}
