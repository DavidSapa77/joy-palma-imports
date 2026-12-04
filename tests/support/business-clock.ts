/**
 * Midnight-safe tests. Much of the app works in "business days" (today's
 * sales, "My sales today", this week / month, date filters, back-dating),
 * computed from the real clock in the business time zone — on the server,
 * in the database and in the browser alike. A test that records something
 * "today" and checks it a moment (or 15 minutes) later fails if a business
 * midnight falls in between.
 *
 * The clock itself can't be frozen across the Next.js server, PostgreSQL
 * (`now()` defaults) and the browser. Instead, tests that depend on the
 * current date run in a business time zone where it is currently around
 * midday: every business-day boundary is then about 11–12 hours away, much
 * longer than any test run. The zone is chosen when the run starts, from
 * real IANA zones (the app only accepts those), checked with the live
 * offset, so daylight saving can't fool it.
 *
 * UTC midnight doesn't matter to the app (it never uses UTC dates), and with
 * this zone it isn't a business midnight either.
 */

/** One zone per whole-hour offset from UTC−11 to UTC+14 (most without daylight saving). */
const CANDIDATES = [
  "Pacific/Pago_Pago", // −11
  "Pacific/Honolulu", // −10
  "Pacific/Gambier", // −9
  "Pacific/Pitcairn", // −8
  "America/Phoenix", // −7
  "America/Regina", // −6
  "America/Bogota", // −5
  "America/La_Paz", // −4
  "America/Sao_Paulo", // −3
  "America/Noronha", // −2
  "Atlantic/Cape_Verde", // −1
  "Africa/Accra", // 0 (the real business zone)
  "Africa/Lagos", // +1
  "Africa/Johannesburg", // +2
  "Africa/Nairobi", // +3
  "Asia/Dubai", // +4
  "Asia/Tashkent", // +5
  "Asia/Dhaka", // +6
  "Asia/Bangkok", // +7
  "Asia/Singapore", // +8
  "Asia/Tokyo", // +9
  "Australia/Brisbane", // +10
  "Pacific/Guadalcanal", // +11
  "Asia/Kamchatka", // +12
  "Pacific/Tongatapu", // +13
  "Pacific/Kiritimati", // +14
] as const;

const MINUTES_PER_DAY = 24 * 60;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Minutes since local midnight in `timeZone` at `at`. */
export function minutesIntoDay(timeZone: string, at: Date): number {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return get("hour") * 60 + get("minute");
}

/** Minutes from `at` to the nearest midnight (before or after) in `timeZone`. */
export function minutesFromMidnight(timeZone: string, at: Date): number {
  const m = minutesIntoDay(timeZone, at);
  return Math.min(m, MINUTES_PER_DAY - m);
}

/** The candidate zone furthest from midnight at `now` (always at least 11 hours). */
export function midDayTimeZone(now: Date = new Date()): string {
  let best: string = CANDIDATES[0];
  for (const tz of CANDIDATES) {
    if (minutesFromMidnight(tz, now) > minutesFromMidnight(best, now)) best = tz;
  }
  return best;
}

/**
 * A zone whose clock differs from `timeZone` by about 6–12 hours right now
 * (for checks that the browser's zone isn't used for business dates).
 */
export function distantTimeZone(timeZone: string, now: Date = new Date()): string {
  const local = minutesIntoDay(timeZone, now);
  const gap = (tz: string) => {
    const d = Math.abs(minutesIntoDay(tz, now) - local);
    return Math.min(d, MINUTES_PER_DAY - d);
  };
  return CANDIDATES.reduce((best, tz) => (gap(tz) > gap(best) ? tz : best), CANDIDATES[0]);
}
