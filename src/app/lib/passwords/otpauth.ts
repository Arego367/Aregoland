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
 */

import { base32Decode, base32Encode, normalizeBase32 } from "./base32";
import { TOTP_DEFAULTS, type OtpAlgorithm, type OtpDigits, type OtpPeriod } from "./totp";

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

function parseAlgorithm(text: string | null): OtpAlgorithm | null {
  const v = (text ?? "SHA1").toUpperCase().replace("-", "");
  return v === "SHA1" || v === "SHA256" || v === "SHA512" ? v : null;
}

/** Parse one `otpauth://` link. */
export function parseOtpauthUri(text: string): OtpUriResult {
  const raw = text.trim();
  const m = /^otpauth:\/\/([a-z]+)\/([^?]*)(?:\?(.*))?$/i.exec(raw);
  if (!m) return { ok: false, reason: "not_otp" };
  const type = m[1].toLowerCase();
  if (type === "hotp") return { ok: false, reason: "counter_based" };
  if (type !== "totp") return { ok: false, reason: "not_otp" };
  const params = new URLSearchParams(m[3] ?? "");
  const secretText = params.get("secret");
  if (!secretText) return { ok: false, reason: "no_secret" };
  const secret = normalizeBase32(secretText);
  if (!secret || !base32Decode(secret)?.length) return { ok: false, reason: "bad_secret" };
  let label = "";
  try {
    label = decodeURIComponent(m[2]);
  } catch {
    label = m[2];
  }
  // The label is „Issuer:account" or just „account".
  const colon = label.indexOf(":");
  const labelIssuer = colon >= 0 ? label.slice(0, colon).trim() : "";
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  const issuer = (params.get("issuer") ?? labelIssuer).trim();
  const algorithm = parseAlgorithm(params.get("algorithm"));
  const digits = Number(params.get("digits") ?? TOTP_DEFAULTS.digits);
  const period = Number(params.get("period") ?? TOTP_DEFAULTS.period);
  if (!algorithm || (digits !== 6 && digits !== 8) || (period !== 30 && period !== 60)) {
    return { ok: false, reason: "unsupported" };
  }
  return { ok: true, account: { secret, account, issuer, algorithm, digits, period } };
}

/** Build the `otpauth://` link for an account (setup QR of 597h, „In Authenticator-App öffnen"). */
export function buildOtpauthUri(a: OtpAccount): string {
  const label = a.issuer ? `${a.issuer}:${a.account}` : a.account;
  const params = new URLSearchParams({ secret: a.secret });
  if (a.issuer) params.set("issuer", a.issuer);
  if (a.algorithm !== TOTP_DEFAULTS.algorithm) params.set("algorithm", a.algorithm);
  if (a.digits !== TOTP_DEFAULTS.digits) params.set("digits", String(a.digits));
  if (a.period !== TOTP_DEFAULTS.period) params.set("period", String(a.period));
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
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

/** A minimal protobuf reader — varints and length-delimited fields are all the format uses. */
class ProtoReader {
  private pos = 0;
  constructor(private readonly buf: Uint8Array) {}
  get done(): boolean {
    return this.pos >= this.buf.length;
  }
  varint(): number {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 10; i++) {
      if (this.pos >= this.buf.length) throw new Error("truncated");
      const b = this.buf[this.pos++];
      result += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) return result;
      mul *= 128;
    }
    throw new Error("varint too long");
  }
  bytes(): Uint8Array {
    const len = this.varint();
    if (this.pos + len > this.buf.length) throw new Error("truncated");
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  skip(wireType: number): void {
    if (wireType === 0) this.varint();
    else if (wireType === 2) this.bytes();
    else if (wireType === 1) this.pos += 8;
    else if (wireType === 5) this.pos += 4;
    else throw new Error("wire type");
    if (this.pos > this.buf.length) throw new Error("truncated");
  }
}

const UTF8 = new TextDecoder();

interface RawOtpParameters {
  secret: Uint8Array;
  name: string;
  issuer: string;
  algorithm: number;
  digits: number;
  type: number;
}

function readOtpParameters(buf: Uint8Array): RawOtpParameters {
  const r = new ProtoReader(buf);
  const p: RawOtpParameters = { secret: new Uint8Array(), name: "", issuer: "", algorithm: 0, digits: 0, type: 0 };
  while (!r.done) {
    const tag = r.varint();
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (field === 1 && wire === 2) p.secret = r.bytes();
    else if (field === 2 && wire === 2) p.name = UTF8.decode(r.bytes());
    else if (field === 3 && wire === 2) p.issuer = UTF8.decode(r.bytes());
    else if (field === 4 && wire === 0) p.algorithm = r.varint();
    else if (field === 5 && wire === 0) p.digits = r.varint();
    else if (field === 6 && wire === 0) p.type = r.varint();
    else r.skip(wire);
  }
  return p;
}

function base64ToBytes(text: string): Uint8Array | null {
  try {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const MIGRATION_ALGORITHM: Record<number, OtpAlgorithm | undefined> = { 0: "SHA1", 1: "SHA1", 2: "SHA256", 3: "SHA512" };
const MIGRATION_DIGITS: Record<number, OtpDigits | undefined> = { 0: 6, 1: 6, 2: 8 };

/** Parse one `otpauth-migration://offline?data=…` code; `null` if it is none. */
export function parseMigrationUri(text: string): MigrationPart | null {
  const raw = text.trim();
  const m = /^otpauth-migration:\/\/offline\?(.*)$/i.exec(raw);
  if (!m) return null;
  const data = new URLSearchParams(m[1]).get("data");
  if (!data) return null;
  const bytes = base64ToBytes(data);
  if (!bytes) return null;
  const part: MigrationPart = { accounts: [], refused: [], batchId: 0, batchIndex: 0, batchSize: 1 };
  try {
    const r = new ProtoReader(bytes);
    while (!r.done) {
      const tag = r.varint();
      const field = Math.floor(tag / 8);
      const wire = tag & 7;
      if (field === 1 && wire === 2) {
        const p = readOtpParameters(r.bytes());
        const name = p.issuer ? `${p.issuer}: ${p.name}` : p.name;
        const algorithm = MIGRATION_ALGORITHM[p.algorithm];
        const digits = MIGRATION_DIGITS[p.digits];
        if (p.type === 1) part.refused.push({ name, reason: "counter_based" });
        else if (!p.secret.length) part.refused.push({ name, reason: "no_secret" });
        else if (!algorithm || !digits) part.refused.push({ name, reason: "unsupported" });
        else {
          // „Issuer:account" can also sit in the name field alone.
          let account = p.name;
          let issuer = p.issuer;
          const colon = account.indexOf(":");
          if (!issuer && colon >= 0) {
            issuer = account.slice(0, colon).trim();
            account = account.slice(colon + 1).trim();
          } else if (issuer && account.startsWith(`${issuer}:`)) {
            account = account.slice(issuer.length + 1).trim();
          }
          part.accounts.push({ secret: base32Encode(p.secret), account, issuer, algorithm, digits, period: 30 });
        }
      } else if (field === 3 && wire === 0) part.batchSize = r.varint();
      else if (field === 4 && wire === 0) part.batchIndex = r.varint();
      else if (field === 5 && wire === 0) part.batchId = r.varint();
      else r.skip(wire);
    }
  } catch {
    return null;
  }
  if (part.batchSize < 1) part.batchSize = 1;
  return part;
}

/**
 * Collects the parts of one transfer as they are scanned („QR-Code 1 von 2
 * gelesen …"). A part of another batch starts over — Google shows a fresh set
 * every time the transfer is opened.
 */
export class MigrationCollector {
  private batchId: number | null = null;
  private parts = new Map<number, MigrationPart>();
  private size = 1;

  /** Add a scanned part; returns whether it was new. */
  add(part: MigrationPart): boolean {
    if (this.batchId !== part.batchId) {
      this.batchId = part.batchId;
      this.parts.clear();
    }
    this.size = part.batchSize;
    if (this.parts.has(part.batchIndex)) return false;
    this.parts.set(part.batchIndex, part);
    return true;
  }
  get read(): number {
    return this.parts.size;
  }
  get total(): number {
    return this.size;
  }
  get complete(): boolean {
    return this.parts.size >= this.size;
  }
  get accounts(): OtpAccount[] {
    return [...this.parts.keys()].sort((a, b) => a - b).flatMap((i) => this.parts.get(i)!.accounts);
  }
  get refused(): { name: string; reason: OtpRefusal }[] {
    return [...this.parts.values()].flatMap((p) => p.refused);
  }
}
