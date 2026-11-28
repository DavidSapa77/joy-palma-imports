/**
 * CSV writer (RFC 4180) for exports. Every value is quoted when it needs to
 * be, lines end in CRLF, and the file starts with a UTF-8 byte-order mark so
 * Excel shows "₵" and accented names correctly.
 *
 * Text that a spreadsheet would run as a formula (starting with = + - @, tab
 * or carriage return) is prefixed with an apostrophe, so a product named
 * "=HYPERLINK(…)" can't execute anything when the file is opened (OWASP
 * "CSV injection"). Numbers are passed as numbers and never prefixed.
 */

export type CsvValue = string | number | boolean | null | undefined;

const UTF8_BOM = "﻿";
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new RangeError(`Not a finite number: ${value}`);
    return String(value);
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A complete CSV file: BOM, header row, then one row per entry. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}
