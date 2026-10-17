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
 */

import { listZipEntries, looksLikeZip, readZipEntry } from "@/app/lib/zip-reader";
import { encodeBarcode } from "@/app/lib/barcode-encode";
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
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);

interface PassField {
  key: string;
  label?: string;
  value?: string;
}

function fieldsOf(style: Json | null): PassField[] {
  if (!style) return [];
  const out: PassField[] = [];
  for (const group of ["primaryFields", "secondaryFields", "auxiliaryFields", "headerFields"]) {
    const list = style[group];
    if (!Array.isArray(list)) continue;
    for (const f of list) {
      const o = obj(f);
      const key = o && str(o.key);
      if (o && key) out.push({ key: key.toLowerCase(), label: str(o.label), value: str(o.value) });
    }
  }
  return out;
}

/** The first code we can show, or why not. */
function pickCode(pass: Json): VaultCode | PkpassRefusal {
  const list: unknown[] = Array.isArray(pass.barcodes) ? pass.barcodes : pass.barcode ? [pass.barcode] : [];
  let any = false;
  for (const b of list) {
    const o = obj(b);
    const message = o && typeof o.message === "string" ? o.message : undefined;
    if (!o || !message) continue;
    any = true;
    if (o.format === "PKBarcodeFormatQR") return { value: message, format: "qr" };
    if (o.format === "PKBarcodeFormatCode128" && encodeBarcode(message, "code128")) return { value: message, format: "code128" };
  }
  return any ? "code_not_shown" : "no_code";
}

/** A W3C date-time with offset → local day and time on this device (`null` when unreadable). */
function localDayTime(v: unknown): { date: string; time: string } | null {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return { date: localToday(d), time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

function seatText(semantics: Json | null, fields: PassField[]): string | undefined {
  const seats = semantics && Array.isArray(semantics.seats) ? semantics.seats.map(obj).filter(Boolean) as Json[] : [];
  const first = seats[0];
  if (first) {
    const parts = [str(first.seatSection), str(first.seatRow), str(first.seatNumber)].filter(Boolean);
    const described = str(first.seatDescription);
    if (parts.length) return parts.join(" · ");
    if (described) return described;
  }
  const wanted = ["section", "block", "row", "reihe", "seat", "platz"];
  const parts = fields
    .filter((f) => f.value && wanted.some((w) => f.key.includes(w)))
    .map((f) => (f.label ? `${f.label} ${f.value}` : f.value as string));
  return parts.length ? parts.join(" · ") : undefined;
}

function placeText(semantics: Json | null, fields: PassField[]): string | undefined {
  const venue = semantics && str(semantics.venueName);
  if (venue) return venue;
  return fields.find((f) => f.value && /venue|location|ort|place|stadium|arena/.test(f.key))?.value;
}

/** One `pass.json` read into what the forms need. */
export function readPassJson(pass: Json): PkpassResult {
  const code = pickCode(pass);
  if (typeof code === "string") return { ok: false, reason: code };
  const semantics = obj(pass.semantics);
  const style = obj(pass.eventTicket) ?? obj(pass.storeCard) ?? obj(pass.boardingPass) ?? obj(pass.coupon) ?? obj(pass.generic);
  const fields = fieldsOf(style);
  const when = localDayTime(semantics?.eventStartDate) ?? localDayTime(pass.relevantDate);
  const description = str(pass.description);
  const org = str(pass.organizationName) ?? str(pass.logoText);

  if (obj(pass.storeCard) || (!obj(pass.eventTicket) && !when)) {
    return { ok: true, kind: "card", card: { name: org ?? description ?? "", code } };
  }
  const name = str(semantics?.eventName) ?? fields.find((f) => f.value && !/date|time|datum|uhrzeit/.test(f.key))?.value ?? description ?? org;
  const seat = seatText(semantics, fields);
  return {
    ok: true,
    kind: "ticket",
    ticket: {
      name,
      date: when?.date,
      time: when?.time,
      place: placeText(semantics, fields),
      seats: [seat ? { code, seat } : { code }],
    },
  };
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
  // One refused pass refuses the bundle: nothing half saved.
  const refused = results.find((r) => !r.ok);
  if (refused) return refused;
  const ok = results as Extract<PkpassResult, { ok: true }>[];
  if (ok.length === 1) return ok[0];
  const tickets = ok.filter((r): r is Extract<PkpassResult, { kind: "ticket" }> => r.kind === "ticket");
  const first = tickets[0]?.ticket;
  const same = !!first && tickets.length === ok.length && tickets.every((r) => r.ticket.name === first.name && r.ticket.date === first.date);
  if (!same) return { ok: false, reason: "mixed_bundle" };
  return { ok: true, kind: "ticket", ticket: { ...first, seats: tickets.flatMap((r) => r.ticket.seats) } };
}
