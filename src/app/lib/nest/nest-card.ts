/**
 * The Nest card — which Nest takes deliveries for an account (cover 4220,
 * Stage 1 part 4; `Doku/Nest Entwurf 4220.md`, section 'Stage 1' item 2).
 *
 * A contact's devices may hand a packet to my Nest while none of my devices is
 * online (the Nest mailbox, `daemon/nest/nest-mail.js`). For that they must know
 * WHICH device is my Nest, and nobody else may name one for me. The card says
 * it, signed with my ACCOUNT key:
 *
 *   {v:1, nestId, jwk:{kty,crv,x,y}, at, sig}
 *   sig = account key over `aregoland/nest-card/v1|<nestId>|<x>|<y>|<at>`
 *   removed: nestId '' and no jwk (the same signed form with empty fields)
 *
 * It travels with my `device_roster` (field `nest`, older devices skip it) and
 * is taken only under the account key the roster check trusts for that contact
 * — the key pinned to the contact, or the guardian chain (`device-roster-share.ts`).
 * `nestId` must be the fingerprint of `jwk` (self-certifying, as every device
 * entry). Newest `at` wins.
 *
 * The Nest is NOT a device of the roster: it takes no call. It is a mailbox
 * address (`nest-mail-send.ts`) — and, with `line`, the door of a direct line.
 *
 * THE LINE PART (cover 4353, plan 4332 part 5). The Nest keeps a contact-line
 * key (`daemon/nest/nest-contact-line.js`) and names it only to my own devices
 * (sealed answer of GET /nest/mail). My device puts it on the card:
 *
 *   line = {key, at, sig}
 *   sig  = account key over `aregoland/nest-line/v1|<nestId>|<key>|<at>`
 *
 * A separate signature, so the v1 card stays byte for byte what older
 * devices check (they skip `line`). A contact holding the line part can open a
 * direct line to my Nest — the pair room, the knock and the piece seal are
 * derived from `key` (4353c). Newest `at` wins, and a line part counts only
 * for the Nest of the card it rides on.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { signWithAccountKey, getAccountPublicKeyJwk } from "@/app/lib/account-key";

/** 4353b: the line part of a card — the Nest's contact-line key, signed by the account key. */
export interface NestLinePart {
  key: string;
  at: string;
  sig: string;
}

export interface NestCard {
  v: 1;
  nestId: string;
  jwk?: { kty: "EC"; crv: "P-256"; x: string; y: string };
  at: string;
  sig: string;
  line?: NestLinePart;
}

/** What is kept per contact. */
export interface ContactNest {
  nestId: string;
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string };
  at: string;
  /** 4353b: the contact-line key of this Nest, when the card carried a good line part. */
  line?: { key: string; at: string };
}

/** 32 bytes in b64url without padding (`LINE_KEY_RE` in nest-contact-line.js). */
export const NEST_LINE_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

const CONTACT_NESTS_KEY = localKey("aregoland_contact_nests", {
  travels: "sender",
  how: "Die Nest-Karte reist mit der Geräte-Liste, die ein Kontakt bei jedem Verbinden schickt.",
});
const OWN_NEST_CARD_KEY = localKey("aregoland_own_nest_card", {
  stays: "cache",
  why: "Jedes eigene Gerät signiert die Karte selbst aus dem gekoppelten Nest; sie ist jederzeit neu erzeugbar.",
});

/** One device id in both written forms (`AC-XXXX-…` and bare hex), as the server compares them. */
export function sameDeviceId(a: string, b: string): boolean {
  const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
  return !!a && !!b && hex(a) === hex(b);
}

export function nestCardSignedData(nestId: string, x: string, y: string, at: string): string {
  return `aregoland/nest-card/v1|${nestId}|${x}|${y}|${at}`;
}

export function nestLineSignedData(nestId: string, key: string, at: string): string {
  return `aregoland/nest-line/v1|${nestId}|${key}|${at}`;
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function verifyWith(jwk: JsonWebKey, sigB64: string, data: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      "jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
    );
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64ToBytes(sigB64), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}

function readAll(): Record<string, ContactNest> {
  try {
    const raw = JSON.parse(readLocal(CONTACT_NESTS_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, ContactNest> : {};
  } catch {
    return {};
  }
}

/**
 * A card that came with a contact's `device_roster`. `accountKeyJwk` is the key
 * the roster check trusts for this contact — `null` when it trusts none, and
 * then nothing is taken. `true` when the stored state changed.
 */
export async function absorbContactNestCard(
  contactDeviceId: string,
  card: unknown,
  accountKeyJwk: JsonWebKey | null | undefined,
): Promise<boolean> {
  if (!contactDeviceId || !accountKeyJwk || !card || typeof card !== "object") return false;
  const c = card as Partial<NestCard>;
  if (c.v !== 1 || typeof c.at !== "string" || !c.at || typeof c.sig !== "string" || typeof c.nestId !== "string") return false;
  const gone = c.nestId === "";
  const x = gone ? "" : c.jwk?.x;
  const y = gone ? "" : c.jwk?.y;
  if (!gone && (c.jwk?.kty !== "EC" || c.jwk?.crv !== "P-256" || typeof x !== "string" || typeof y !== "string" || !x || !y)) return false;
  if (!(await verifyWith(accountKeyJwk, c.sig, nestCardSignedData(c.nestId, x ?? "", y ?? "", c.at)))) return false;
  if (!gone) {
    let derived = "";
    try { derived = await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x, y }); } catch { derived = ""; }
    if (!sameDeviceId(derived, c.nestId)) return false;
  }
  const all = readAll();
  const had = all[contactDeviceId];
  if (gone) {
    if (!had || had.at >= c.at) return false;
    delete all[contactDeviceId];
    writeLocal(CONTACT_NESTS_KEY, JSON.stringify(all));
    return true;
  }
  // The card itself: newest `at` wins. The same card again may still bring a
  // newer line part (my contact's device learned the key after the card).
  const sameCard = !!had && had.at === c.at && had.nestId === c.nestId;
  if (had && had.at >= c.at && !sameCard) return false;
  const next: ContactNest = sameCard
    ? { ...had }
    : { nestId: c.nestId, jwk: { kty: "EC", crv: "P-256", x: x as string, y: y as string }, at: c.at };
  const line = await goodLinePart(c.line, c.nestId, accountKeyJwk);
  let changed = !sameCard;
  if (line && (!next.line || next.line.at < line.at)) {
    next.line = line;
    changed = true;
  }
  if (!changed) return false;
  all[contactDeviceId] = next;
  writeLocal(CONTACT_NESTS_KEY, JSON.stringify(all));
  return true;
}

/** 4353b: a line part that holds for this Nest under this account key — or null. */
async function goodLinePart(
  part: unknown,
  nestId: string,
  accountKeyJwk: JsonWebKey,
): Promise<{ key: string; at: string } | null> {
  if (!part || typeof part !== "object") return null;
  const p = part as Partial<NestLinePart>;
  if (typeof p.key !== "string" || !NEST_LINE_KEY_RE.test(p.key) || typeof p.at !== "string" || !p.at || typeof p.sig !== "string") return null;
  if (!(await verifyWith(accountKeyJwk, p.sig, nestLineSignedData(nestId, p.key, p.at)))) return null;
  return { key: p.key, at: p.at };
}

/** The Nest of the contact known under this device id — or null. */
export function contactNestOf(contactDeviceId: string): ContactNest | null {
  return readAll()[contactDeviceId] ?? null;
}

/** All contacts with a Nest (the sender looks a pair-room peer up among them). */
export function contactNests(): Array<[string, ContactNest]> {
  return Object.entries(readAll());
}

/** My own card, as it goes out with my `device_roster` — null when I have no Nest. */
export function getOwnNestCard(): NestCard | null {
  try {
    const c = JSON.parse(readLocal(OWN_NEST_CARD_KEY) ?? "null") as NestCard | null;
    return c && c.v === 1 && typeof c.sig === "string" ? c : null;
  } catch {
    return null;
  }
}

/**
 * Signs and keeps my own card — `nest` null writes the removal. Called where a
 * Nest is paired or removed (the hand-over, 4220ba). `null` when there is no
 * account key to sign with.
 */
export async function signOwnNestCard(
  nest: { nestId: string; jwk: JsonWebKey } | null,
  at: string = new Date().toISOString(),
): Promise<NestCard | null> {
  if (!getAccountPublicKeyJwk()) return null;
  const nestId = nest?.nestId ?? "";
  const x = nest ? String(nest.jwk.x ?? "") : "";
  const y = nest ? String(nest.jwk.y ?? "") : "";
  if (nest && (!x || !y)) return null;
  const sig = await signWithAccountKey(nestCardSignedData(nestId, x, y, at));
  if (!sig) return null;
  const card: NestCard = nest
    ? { v: 1, nestId, jwk: { kty: "EC", crv: "P-256", x, y }, at, sig }
    : { v: 1, nestId: "", at, sig };
  writeLocal(OWN_NEST_CARD_KEY, JSON.stringify(card));
  return card;
}

/**
 * 4353b: puts my Nest's contact-line key on my card, signed by my account key.
 * Only for the Nest the card names; nothing when the card already carries
 * this key. Answers the card as it now goes out — or null.
 */
export async function signOwnNestLine(
  nestId: string,
  key: string,
  at: string = new Date().toISOString(),
): Promise<NestCard | null> {
  const card = getOwnNestCard();
  if (!card?.nestId || !sameDeviceId(card.nestId, nestId) || !NEST_LINE_KEY_RE.test(key)) return null;
  if (card.line?.key === key) return card;
  if (!getAccountPublicKeyJwk()) return null;
  const sig = await signWithAccountKey(nestLineSignedData(card.nestId, key, at));
  if (!sig) return null;
  const next: NestCard = { ...card, line: { key, at, sig } };
  writeLocal(OWN_NEST_CARD_KEY, JSON.stringify(next));
  return next;
}
