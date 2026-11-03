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
 * The Nest is NOT a device of the roster: it takes no call and no pair line.
 * It is a mailbox address — the only thing this card is used for is
 * `nest-mail-send.ts`.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { signWithAccountKey, getAccountPublicKeyJwk } from "@/app/lib/account-key";

export interface NestCard {
  v: 1;
  nestId: string;
  jwk?: { kty: "EC"; crv: "P-256"; x: string; y: string };
  at: string;
  sig: string;
}

/** What is kept per contact. */
export interface ContactNest {
  nestId: string;
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string };
  at: string;
}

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
  if (had && had.at >= c.at) return false;
  if (gone) {
    if (!had) return false;
    delete all[contactDeviceId];
  } else {
    all[contactDeviceId] = { nestId: c.nestId, jwk: { kty: "EC", crv: "P-256", x: x as string, y: y as string }, at: c.at };
  }
  writeLocal(CONTACT_NESTS_KEY, JSON.stringify(all));
  return true;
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
