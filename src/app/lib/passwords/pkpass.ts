/**
 * A wallet file (`.pkpass`, and a bundle of them `.pkpasses`) into the vault
 * (597bg, `Tickets-Karten-597.html`: „Aus einer Wallet-Datei — alles wird
 * gleich ausgefüllt").
 *
 * A `.pkpass` is a zip with `pass.json`. What we take from it:
 *   - the code: `barcodes[]` (or the old single `barcode`), the first one we
 *     can show — QR, or Code 128 that our encoder can draw. A pass that has
 *     only PDF417 or Aztec is refused as a whole, plainly: nothing half saved.
 *   - `eventTicket` → a ticket: what (the first primary field, else the
 *     description), day and time (`semantics.eventStartDate`, else
 *     `relevantDate`), place (`semantics.venueName`, else a field named like a
 *     venue), seat (`semantics.seats`, else seat/row/section fields).
 *   - `storeCard` → a customer card: name (organisation or description) and
 *     the code.
 *   - other kinds (boarding pass, coupon, generic) → a ticket when they carry
 *     a date, else a card — the person checks the form before saving.
 * The pass's signature is not checked: we only keep what the person already
 * holds, and nothing in it is trusted beyond being shown.
 *
 * A `.pkpasses` bundle with several event tickets for the same thing and day
 * becomes one ticket with one code per seat.
 *
 * Since 3828d these rules run in the core's cards module
 * (`core/src/cards/passwords/pkpass.rs`, card 0.134.5). What stays here is the
 * platform's: the zip container (`zip-reader.ts` with the platform's inflater,
 * shared with the data export), its caps, and the day and time a pass's date
 * text is on this device (`new Date(…)` in the device's zone) — the core names
 * the date texts, this file turns each into the local day and hands it in.
 */

import { listZipEntries, looksLikeZip, readZipEntry } from "@/app/lib/zip-reader";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { localToday, type TicketSeat, type VaultCode, type VaultTicketInput } from "./cards";

/** A wallet file bigger than this is not a pass (passes are a few hundred KB with their images). */
export const MAX_PKPASS_BYTES = 10 * 1024 * 1024;
const MAX_PASS_JSON_BYTES = 512 * 1024;
const MAX_PASSES_IN_BUNDLE = 20;

export type PkpassRefusal =
  /** Not a zip / no `pass.json` / unreadable. */
  | "not_a_pass"
  /** The pass has no code at all. */
  | "no_code"
  /** Only PDF417 or Aztec — we cannot draw them. */
  | "code_not_shown"
  /** A bundle with passes for different things — one entry cannot hold them. */
  | "mixed_bundle";

export type PkpassResult =
  | { ok: true; kind: "ticket"; ticket: Partial<VaultTicketInput> & { seats: TicketSeat[] } }
  | { ok: true; kind: "card"; card: { name: string; code: VaultCode } }
  | { ok: false; reason: PkpassRefusal };

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Passwords, { pkpass: q });

/** A W3C date-time with offset → local day and time on this device (`null` when unreadable). */
function localDayTime(s: string): { date: string; time: string } | null {
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return { date: localToday(d), time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

/** One `pass.json` read into what the forms need. */
export function readPassJson(pass: Json): PkpassResult {
  const text = JSON.stringify(pass);
  const when: Record<string, { date: string; time: string } | null> = {};
  for (const s of ask<string[]>({ q: "dates", pass: text })) when[s] = localDayTime(s);
  return JSON.parse(ask<string>({ q: "read", pass: text, when: JSON.stringify(when) })) as PkpassResult;
}

async function passJsonFrom(bytes: Uint8Array): Promise<Json | null> {
  if (!looksLikeZip(bytes)) return null;
  try {
    const entry = listZipEntries(bytes).find((e) => e.name === "pass.json");
    if (!entry) return null;
    const text = new TextDecoder().decode(await readZipEntry(bytes, entry, MAX_PASS_JSON_BYTES));
    // Some issuers write a BOM; JSON.parse does not take it.
    return obj(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch {
    return null;
  }
}

/** A `.pkpass` or `.pkpasses` file → what the card or ticket form is filled with. */
export async function readWalletFile(bytes: Uint8Array): Promise<PkpassResult> {
  if (bytes.byteLength > MAX_PKPASS_BYTES || !looksLikeZip(bytes)) return { ok: false, reason: "not_a_pass" };
  const single = await passJsonFrom(bytes);
  if (single) return readPassJson(single);

  // A bundle: inner `.pkpass` files.
  let inner: ReturnType<typeof listZipEntries> = [];
  try {
    inner = listZipEntries(bytes).filter((e) => e.name.toLowerCase().endsWith(".pkpass"));
  } catch {
    return { ok: false, reason: "not_a_pass" };
  }
  if (!inner.length || inner.length > MAX_PASSES_IN_BUNDLE) return { ok: false, reason: "not_a_pass" };
  const results: PkpassResult[] = [];
  for (const e of inner) {
    try {
      const pass = await passJsonFrom(await readZipEntry(bytes, e, MAX_PKPASS_BYTES));
      results.push(pass ? readPassJson(pass) : { ok: false, reason: "not_a_pass" });
    } catch {
      results.push({ ok: false, reason: "not_a_pass" });
    }
  }
  // One refused pass refuses the bundle (nothing half saved); one event's seats become one ticket.
  return JSON.parse(ask<string>({ q: "bundle", results: results.map((r) => JSON.stringify(r)) })) as PkpassResult;
}
