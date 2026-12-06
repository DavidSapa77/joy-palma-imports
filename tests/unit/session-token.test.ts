import { decode, encode } from "next-auth/jwt";
import { describe, expect, it } from "vitest";

/**
 * Task 10.2: the session cookie is an encrypted, authenticated JWT (JWE,
 * dir + A256CBC-HS512). Changing any part of it — or forging one without the
 * secret — never yields a session, so permissions in it can't be tampered with.
 */

const secret = "test-secret-not-used-anywhere-else-0123456789abcdef";
const salt = "authjs.session-token";
const flip = (t: string, i: number) => t.slice(0, i) + (t[i] === "A" ? "B" : "A") + t.slice(i + 1);

describe("session token", () => {
  it("round-trips with the secret", async () => {
    const token = await encode({
      token: { sub: "u1", role: "SALES", permissions: ["sale.create"] },
      secret,
      salt,
    });
    expect(await decode({ token, secret, salt })).toMatchObject({
      role: "SALES",
      permissions: ["sale.create"],
    });
  });

  it("rejects any changed character: header, ciphertext or tag", async () => {
    const token = await encode({
      token: { sub: "u1", role: "SALES", permissions: ["sale.create"] },
      secret,
      salt,
    });
    const [header, , iv, ciphertext] = token.split(".");
    const positions = [
      5,
      header!.length - 3,
      header!.length + 2 + Math.floor(iv!.length / 2),
      header!.length + 3 + iv!.length + Math.floor(ciphertext!.length / 2),
      // Not the very last character: its lowest bits are base64 padding, so
      // changing "A" to "B" there can leave the tag's bytes the same.
      token.length - 2,
    ];
    for (const i of positions) {
      await expect(
        decode({ token: flip(token, i), secret, salt }),
        `position ${i}`,
      ).rejects.toThrow();
    }
  });

  it("a token made with another secret (a forgery) is rejected", async () => {
    const forged = await encode({
      token: { sub: "u1", role: "OWNER", permissions: ["user.manage", "settings.manage"] },
      secret: "attacker-guess-0123456789abcdef0123456789",
      salt,
    });
    await expect(decode({ token: forged, secret, salt })).rejects.toThrow();
  });
});
