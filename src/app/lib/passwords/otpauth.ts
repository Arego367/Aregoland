/**
 * What the 2FA scanner reads (`Tresor-597.html` „5 2FA hinzufügen"): one
 * scanner, two kinds of QR code.
 *
 * * `otpauth://totp/<label>?secret=…` — one account, the form every service
 *   shows when 2FA is switched on (Key Uri Format).
 * * `otpauth-migration://offline?data=…` — Google Authenticator's „Konten
 *   übertragen": a protobuf with many accounts, possibly split over several
 *   QR codes (`batchIndex` of `batchSize`).
 *
 * Both are parsed here without third-party code. Only time-based codes are
 * taken: a counter-based (HOTP) account needs its counter kept in step with
 * the service on every device, which a synced vault cannot promise — so it is
 * reported as refused, not imported half.
 *
 * Since 3828c the readers, the link builder and the collector's rules run in
 * the core's cards module (`core/src/cards/passwords/otpauth.rs`, card
 * 0.134.5); the scanner lives in the vault's screen, which waits for it.
 */

import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import type { OtpAlgorithm, OtpDigits, OtpPeriod } from "./totp";

/** One account as read off a QR code or typed in. `secret` is canonical base32. */
export interface OtpAccount {
  secret: string;
  /** Account name at the service (often an e-mail address). */
  account: string;
  /** The service's name, if the code carried one. */
  issuer: string;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: OtpPeriod;
}

/** Why a code or an account in it was not taken. */
export type OtpRefusal = "not_otp" | "no_secret" | "bad_secret" | "counter_based" | "unsupported";

export type OtpUriResult = { ok: true; account: OtpAccount } | { ok: false; reason: OtpRefusal };

/** A TypeError the reader throws stays a TypeError for the caller. */
function ask<T>(q: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Passwords, { otpauth: q });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

// Values cross as JSON text both ways: a label may hold a lone surrogate.
const t = (v: unknown): string | undefined => JSON.stringify(v);

/** Parse one `otpauth://` link. */
export function parseOtpauthUri(text: string): OtpUriResult {
  return JSON.parse(ask<string>({ q: "parse", text: t(text) })) as OtpUriResult;
}

/** Build the `otpauth://` link for an account (setup QR of 597h, „In Authenticator-App öffnen"). */
export function buildOtpauthUri(a: OtpAccount): string {
  const done = ask<{ uri: string } | { threw: "URIError" }>({ q: "build", account: t(a) });
  if ("threw" in done) throw new URIError("URI malformed");
  return done.uri;
}

// ── Google Authenticator transfer (otpauth-migration) ───────────────────────

/** One QR code of a transfer: its accounts and where it stands in the batch. */
export interface MigrationPart {
  accounts: OtpAccount[];
  /** Accounts in this code that were not taken, with the reason. */
  refused: { name: string; reason: OtpRefusal }[];
  batchId: number;
  batchIndex: number;
  batchSize: number;
}

/** Parse one `otpauth-migration://offline?data=…` code; `null` if it is none. */
export function parseMigrationUri(text: string): MigrationPart | null {
  const part = ask<string | null>({ q: "migration", text: t(text) });
  return part === null ? null : (JSON.parse(part) as MigrationPart);
}

interface Collected {
  read: number;
  total: number;
  complete: boolean;
  accounts: string;
  refused: string;
}

/**
 * Collects the parts of one transfer as they are scanned („QR-Code 1 von 2
 * gelesen …"). A part of another batch starts over — Google shows a fresh set
 * every time the transfer is opened. The rules are the core's; this holds the
 * state between two scans.
 */
export class MigrationCollector {
  private state: string | undefined;

  /** Add a scanned part; returns whether it was new. */
  add(part: MigrationPart): boolean {
    const done = ask<{ added: boolean; state: string }>({ q: "collect", state: this.state, part: t(part) });
    this.state = done.state;
    return done.added;
  }
  private collected(): Collected {
    return ask<Collected>({ q: "collected", state: this.state });
  }
  get read(): number {
    return this.collected().read;
  }
  get total(): number {
    return this.collected().total;
  }
  get complete(): boolean {
    return this.collected().complete;
  }
  get accounts(): OtpAccount[] {
    return JSON.parse(this.collected().accounts) as OtpAccount[];
  }
  get refused(): { name: string; reason: OtpRefusal }[] {
    return JSON.parse(this.collected().refused) as { name: string; reason: OtpRefusal }[];
  }
}
