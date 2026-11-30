import { z } from "zod";

/** New passwords (set-password screen, later: user admin). */
export const NEW_PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128; // bcrypt only uses the first 72 bytes; this caps abuse

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const setPasswordSchema = z
  .object({
    newPassword: z
      .string()
      .min(NEW_PASSWORD_MIN_LENGTH, `Use at least ${NEW_PASSWORD_MIN_LENGTH} characters`)
      .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords don't match",
  });

export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

/**
 * Post-login redirect target: a path on this site ("/sales?x=1").
 *
 * - Relative paths are what middleware sends (lib/auth.config.ts), so the
 *   browser stays on whatever host it used — localhost on the computer,
 *   http://192.168.x.y:3000 from a phone on the same Wi-Fi.
 * - An absolute URL is accepted only when it has the same origin as the
 *   current request (`origin`, from the request's own Host header), and is
 *   reduced to its path. Any other origin, or no known origin, → fallback.
 * - "//evil.example", "/\\evil", line breaks, /login and /api/auth → fallback.
 */
export function safeCallbackUrl(value: unknown, fallback = "/", origin?: string | null): string {
  let path = Array.isArray(value) ? value[0] : value;
  if (typeof path !== "string" || path === "") return fallback;

  if (/^[a-z][a-z\d+.-]*:/i.test(path)) {
    let url: URL;
    try {
      url = new URL(path);
    } catch {
      return fallback;
    }
    if (!origin || url.origin !== origin) return fallback;
    path = url.pathname + url.search + url.hash;
  }

  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return fallback;
  if (/[\r\n]/.test(path)) return fallback;
  if (path === "/login" || path.startsWith("/login?") || path.startsWith("/api/auth")) {
    return fallback;
  }
  return path;
}

/**
 * The origin the browser used for this request ("http://192.168.100.7:3000"),
 * from the Host header (Auth.js `trustHost`). Null when there is no Host.
 */
export function requestOrigin(headers: Headers): string | null {
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!host || /[\s/\\@]/.test(host)) return null;
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http";
  if (proto !== "http" && proto !== "https") return null;
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}
