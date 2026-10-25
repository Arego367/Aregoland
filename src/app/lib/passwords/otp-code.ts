/**
 * The running 2FA code of a vault entry (card 13 13.3, card 0 0.1.99), from
 * the core's cards module (3642z, `core/src/cards/passwords/otp.rs`): HOTP
 * (RFC 4226) / TOTP (RFC 6238) over the stored base32 key, and the seconds
 * until it changes.
 *
 * `totp.ts` and `base32.ts` stay as the pure TypeScript copy the browser
 * extension runs (it must not load the core, cover 3724); the vectors
 * (`passwords.json` → `otp`, written from that copy) hold the core to it.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import type { OtpAccount } from "./otpauth";

/** The code valid at `atMs` and its seconds left; `null` when the key is no base32 or empty. */
export function otpCode(
  account: Pick<OtpAccount, "secret" | "algorithm" | "digits" | "period">,
  atMs: number,
): { code: string; left: number } | null {
  return queryCard<{ code: string; left: number } | null>(CoreCard.Passwords, {
    otp: {
      q: "code",
      // As text: a stored key may hold a lone surrogate.
      secret: JSON.stringify(account.secret),
      at: atMs,
      algorithm: account.algorithm,
      digits: account.digits,
      period: account.period,
    },
  });
}
