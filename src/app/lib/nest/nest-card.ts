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
import { CoreCard, queryCard, queryCardOr, whenCards } from "@/app/lib/core/app-core";

// 4459g: the card's rules are card 10's part `nestCard` (cards module); this
// file keeps WebCrypto, the account key and the stores.
const ask = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestCard: { q, ...args } });
const jt = (v: unknown): string => JSON.stringify(v ?? null);

/** Resolves once the card's rules stand (the cards module) — for callers that may not import the core. */
export const nestCardReady = (): Promise<void> => whenCards();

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

const CONTACT_NESTS_KEY = localKey("aregoland_contact_nests", {
  travels: "sender",
  how: "Die Nest-Karte reist mit der Geräte-Liste, die ein Kontakt bei jedem Verbinden schickt.",
});
const OWN_NEST_CARD_KEY = localKey("aregoland_own_nest_card", {
  stays: "cache",
  why: "Jedes eigene Gerät signiert die Karte selbst aus dem gekoppelten Nest; sie ist jederzeit neu erzeugbar.",
});

/**
 * One device id in both written forms (`AC-XXXX-…` and bare hex), as the
 * server compares them (the core's). Closed (`false`) while the cards module
 * loads (card 0.134.5, condition 1).
 */
export function sameDeviceId(a: string, b: string): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.Cloud, { nestCarry: { q: "sameDevice", a: jt(a), b: jt(b) } }, false);
}

export function nestCardSignedData(nestId: string, x: string, y: string, at: string): string {
  // `String()` of each part, as the template string read them.
  return ask<string>("cardSigned", { nestId: String(nestId), x: String(x), y: String(y), at: String(at) });
}

export function nestLineSignedData(nestId: string, key: string, at: string): string {
  return ask<string>("lineSigned", { nestId: String(nestId), key: String(key), at: String(at) });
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
  await whenCards();
  const formText = ask<string | null>("cardForm", { contact: contactDeviceId ?? "", key: !!accountKeyJwk, card: jt(card) });
  if (formText === null || !accountKeyJwk) return false;
  const form = JSON.parse(formText) as { gone: boolean; nestId: string; x: string; y: string; signed: string; sig: string; line: { key: string; at: string; sig: string; signed: string } | null };
  if (!(await verifyWith(accountKeyJwk, form.sig, form.signed))) return false;
  if (!form.gone) {
    let derived = "";
    try { derived = await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: form.x, y: form.y }); } catch { derived = ""; }
    if (!sameDeviceId(derived, form.nestId)) return false;
  }
  // The line part counts only when its signature holds for this Nest.
  const line = form.line && (await verifyWith(accountKeyJwk, form.line.sig, form.line.signed)) ? { key: form.line.key, at: form.line.at } : null;
  const all = readAll();
  const plan = ask<string | false>("absorbPlan", { had: jt(all[contactDeviceId]), form: formText, line: jt(line) });
  if (plan === false) return false;
  const next = (JSON.parse(plan) as { next: ContactNest | null }).next;
  if (next === null) delete all[contactDeviceId];
  else all[contactDeviceId] = next;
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

/**
 * My own card, as it goes out with my `device_roster` — null when I have no
 * Nest. Null (no card) while the cards module loads (card 0.134.5,
 * condition 1): a roster from then goes without one, which changes nothing
 * at the contact.
 */
export function getOwnNestCard(): NestCard | null {
  const text = queryCardOr<string | null, null>(CoreCard.Cloud, { nestCard: { q: "ownRead", stored: readLocal(OWN_NEST_CARD_KEY) ?? undefined } }, null);
  return text === null ? null : (JSON.parse(text) as NestCard);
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
  await whenCards();
  const fields = ask<string | null>("ownFields", { nest: jt(nest), at });
  if (fields === null) return null;
  const sig = await signWithAccountKey((JSON.parse(fields) as { signed: string }).signed);
  if (!sig) return null;
  const card = JSON.parse(ask<string>("ownBuild", { nest: jt(nest), at, sig })) as NestCard;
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
  await whenCards();
  const card = getOwnNestCard();
  const plan = JSON.parse(ask<string>("linePlan", { card: jt(card), nestId, key, at })) as { do: "none" | "same" | "sign"; signed?: string };
  if (plan.do === "none") return null;
  if (plan.do === "same") return card;
  if (!getAccountPublicKeyJwk()) return null;
  const sig = await signWithAccountKey(plan.signed as string);
  if (!sig) return null;
  const next = JSON.parse(ask<string>("lineBuild", { card: jt(card), key, at, sig })) as NestCard;
  writeLocal(OWN_NEST_CARD_KEY, JSON.stringify(next));
  return next;
}
