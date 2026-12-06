/**
 * Shows a stored Ghana number in readable groups:
 * "0241234567" → "024 123 4567", "+233241234567" → "+233 24 123 4567".
 * Anything else is shown as stored.
 */
export function formatPhone(phone: string): string {
  const local = /^0(\d{2})(\d{3})(\d{4})$/.exec(phone);
  if (local) return `0${local[1]} ${local[2]} ${local[3]}`;
  const intl = /^\+233(\d{2})(\d{3})(\d{4})$/.exec(phone);
  if (intl) return `+233 ${intl[1]} ${intl[2]} ${intl[3]}`;
  return phone;
}
