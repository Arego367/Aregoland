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
import { logDiag } from "@/app/lib/diagnostics";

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
  if (text === null) return null;
  // 5146: the contacts' line parts kept beside the card never go out with it.
  const card = JSON.parse(text) as NestCard & { lines?: unknown };
  delete card.lines;
  return card;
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
  writeLocal(OWN_NEST_CARD_KEY, JSON.stringify(withKeptLines(card)));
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
  writeLocal(OWN_NEST_CARD_KEY, JSON.stringify(withKeptLines(next)));
  return next;
}

// ── 5146: one line key per contact ──────────────────────────────────────────
//
// 5293: my Nest keeps the device ids in memory only, never on its disk; the
// mail answer names its `lineBoot`, and when that changed (my Nest started
// anew) this round hands them again — the doors' devices with them.
//
// My Nest no longer hands one line key to all my contacts (finding 8 of 5120,
// Aras Q985): each contact gets a key of its own, so a removed contact loses
// its line and contacts cannot read each other's line traffic. My device names
// a contact by a REF — HMAC(the Nest's shared key, the contact's anchor id),
// only my devices hold that key, so the server that passes a knock cannot tie
// a ref to a person — and asks my Nest for the refs' keys (sealed,
// `POST /nest/line/keys`, with the device ids of each contact so my Nest knows
// under which key to knock when it brings one of them something). The card a
// contact gets with my device list carries only THAT contact's key, signed as
// every line part (`nestLineSignedData`, the card's form is unchanged).

/** One contact's line part on my card, and the ref my Nest keeps its key under. */
export interface OwnLinePart extends NestLinePart { ref: string }

interface OwnLines {
  nestId: string;
  /** Per contact anchor (bare upper-case hex). */
  parts: Record<string, OwnLinePart>;
  /** What was asked last and when — the round asks again only when it changed, or after LINE_KEYS_AGAIN_MS. */
  asked?: { sum: string; at: number; boot?: string };
  /** 5146g: my Nest took `end` — it opens no line under the shared key any more, so the shared part stays home. */
  ended?: boolean;
  /** 5146j: door keys per target device (bare hex) — for house members who hold no card of mine. */
  doors?: Record<string, { ref: string; key: string; at: number }>;
  /** 6116bp: 2 = the refs are v2 (my ref key, {@link lineRefKeyOf}); absent = v1 (the shared key). */
  refs?: 2;
}

// Kept beside my card in its own store (`lines`, never on the card that goes
// out: `getOwnNestCard` leaves it off). A card signed anew for the same Nest
// keeps it (5146f: the parts are also the list of what to drop when a contact
// goes); for another Nest, or none, it goes.

/** The keys are asked again at least this often (a Nest that lost its register gives new ones). */
export const LINE_KEYS_AGAIN_MS = 6 * 60 * 60_000;
const LINE_REFS_PER_CALL = 500;
const anchorHex = (id: string): string => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();

function readOwnLines(): OwnLines | null {
  try {
    const raw = (JSON.parse(readLocal(OWN_NEST_CARD_KEY) ?? "null") as { lines?: OwnLines } | null)?.lines;
    return raw && typeof raw.nestId === "string" && raw.parts && typeof raw.parts === "object" ? raw : null;
  } catch {
    return null;
  }
}

/** `card` with the kept `lines` when they are of the same Nest. */
function withKeptLines(card: NestCard): NestCard & { lines?: OwnLines } {
  const lines = readOwnLines();
  return lines && card.nestId && sameDeviceId(lines.nestId, card.nestId) ? { ...card, lines } : card;
}

/** Writes `lines` beside the stored card — nothing without a stored card. */
function writeOwnLines(lines: OwnLines): void {
  let stored: Record<string, unknown> | null = null;
  try { stored = JSON.parse(readLocal(OWN_NEST_CARD_KEY) ?? "null") as Record<string, unknown> | null; } catch { stored = null; }
  if (!stored || typeof stored !== "object") return;
  writeLocal(OWN_NEST_CARD_KEY, JSON.stringify({ ...stored, lines }));
}

/** The ref of a contact (its anchor id) under my Nest's shared key. */
export async function lineRefOf(sharedKey: string, anchor: string, kind: "contact" | "door" = "contact"): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(sharedKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`aregoland/nest-line-ref/v1|${kind}|${anchorHex(anchor)}`)));
  let s = "";
  for (const b of mac) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 22);
}

/**
 * 6116bp: the REF KEY of my Nest place — v2 refs are HMAC(ref key, anchor),
 * not HMAC(shared key, anchor): the shared key lies on the Nest's disk, so
 * whoever holds the disk could test an anchor id it can name; the ref key
 * comes from the place's rest secret R, which only my devices hold (like
 * {@link lineVaultKey}). Every own device derives the same refs.
 */
export async function lineRefKey(rest: { rest: Uint8Array }): Promise<Uint8Array> {
  const ikm = await crypto.subtle.importKey("raw", rest.rest as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("aregoland/nest-line-ref/v2") },
    ikm, 256,
  ));
}

/** 6116bp: the ref key of my Nest place `nestId`, or null while its rest keys cannot be had. */
export async function lineRefKeyOf(nestId: string): Promise<Uint8Array | null> {
  const { getNestByteTransport } = await import("@/app/lib/nest/nest-byte-transport");
  const found = await getNestByteTransport().restKeysOfNest(nestId).catch(() => null);
  return found ? lineRefKey(found.keys) : null;
}

/** 6116bp: the v2 ref of a contact (its anchor id) or a door target under my place's ref key. */
export async function lineRefOfV2(refKey: Uint8Array, anchor: string, kind: "contact" | "door" = "contact"): Promise<string> {
  const key = await crypto.subtle.importKey("raw", refKey as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`aregoland/nest-line-ref/v2|${kind}|${anchorHex(anchor)}`)));
  let s = "";
  for (const b of mac) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 22);
}

/**
 * 6191: the vault key of a child's place (5673, `nest-contact-line.js`): its
 * contact register opens only with this key, handed (`vault`) with each
 * `POST /nest/line/keys|drop`, kept by the Nest in memory only. It comes from
 * the place's rest keys (`nest-rest-secret.ts`): every own device finds R, the
 * Nest never holds it, and an account-secret rotation leaves R — and so this
 * key — unchanged, so no re-key is needed.
 */
export async function lineVaultKey(rest: { rest: Uint8Array }): Promise<string> {
  const ikm = await crypto.subtle.importKey("raw", rest.rest as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("aregoland/nest-line-vault/v1") },
    ikm, 256,
  ));
  let s = "";
  for (const b of bits) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 6191: the vault key of my Nest place `nestId`, or null while its rest keys cannot be had. */
export async function lineVaultOf(nestId: string): Promise<string | null> {
  const { getNestByteTransport } = await import("@/app/lib/nest/nest-byte-transport");
  const found = await getNestByteTransport().restKeysOfNest(nestId).catch(() => null);
  return found ? lineVaultKey(found.keys) : null;
}

/** 6191: does this answer ask for the vault key (a child's place, locked)? Reads a clone. */
export async function asksLineVault(res: Response): Promise<boolean> {
  if (res.status !== 409) return false;
  const b = await res.clone().json().catch(() => null) as { error?: unknown } | null;
  return b?.error === "vault_required";
}

/** The line part my card carries for this contact anchor — or null. */
export function ownLinePartFor(anchor: string): OwnLinePart | null {
  const own = readOwnLines();
  const card = getOwnNestCard();
  if (!own || !card?.nestId || !sameDeviceId(own.nestId, card.nestId)) return null;
  return own.parts[anchorHex(anchor)] ?? null;
}

/**
 * My card as it goes to ONE contact (`anchor` = the contact's anchor id): with
 * that contact's own line part when my Nest gave it one. 5146g: once my Nest
 * took `end`, never with the shared part (no recipient, or none of its own
 * yet: the card goes without a line part); a Nest from before 5146, which
 * knows only the shared key, still gets it on the card.
 */
export function nestCardFor(anchor: string | null): NestCard | null {
  const card = getOwnNestCard();
  if (!card || !card.nestId) return card;
  const part = anchor ? ownLinePartFor(anchor) : null;
  if (part) return { ...card, line: { key: part.key, at: part.at, sig: part.sig } };
  const own = readOwnLines();
  if (!own?.ended || !sameDeviceId(own.nestId, card.nestId)) return card;
  const bare: NestCard = { ...card };
  delete bare.line;
  return bare;
}

/**
 * The mail round's step (`nest-mail-take.ts`): asks my Nest (`base`, sealed
 * with `material`) for the keys of `contacts` — `{anchor: deviceIds}` — and
 * signs a line part for each key it did not sign yet. `shared` = my Nest's
 * shared key from the same round. `houseDevices` = every device of every
 * member of the houses I am in (5217: a door for any other device is dropped).
 * `lineBoot` = my Nest's device memory (5293): when it is not the one asked
 * under last, the ids are handed again whatever the sum.
 * Answers how many parts were signed, or -1 when nothing was asked.
 */
export async function keepContactLines(
  base: string,
  material: { key: Uint8Array; authToken: string },
  nestId: string,
  shared: string,
  contacts: Record<string, string[]>,
  now: number = Date.now(),
  houseDevices: readonly string[] | null = null,
  lineBoot: string | null = null,
  refsV2 = false,
): Promise<number> {
  await whenCards();
  if (!getAccountPublicKeyJwk() || !ask<boolean>("lineKey", { key: shared })) return -1;
  const had = readOwnLines();
  const own: OwnLines = had && sameDeviceId(had.nestId, nestId) ? had : { nestId, parts: {} };
  const anchors = Object.keys(contacts).map(anchorHex).filter((a) => a.length >= 8).sort();
  // 6116bp: a Nest that takes v2 refs gets them under my place's ref key;
  // without its rest keys this round waits (no v1 ref goes to such a Nest).
  const refKey = refsV2 ? await lineRefKeyOf(nestId) : null;
  if (refsV2 && !refKey) { logDiag("sync", "nest line refs", "state=no_rest_keys"); return -1; }
  const refFor = (a: string, kind: "contact" | "door" = "contact"): Promise<string> => (refKey ? lineRefOfV2(refKey, a, kind) : lineRefOf(shared, a, kind));
  const refOf = new Map<string, string>();
  for (const a of anchors) refOf.set(a, await refFor(a));
  // 6116bp: a door kept under its v1 ref moves to its v2 ref (key and all).
  if (refKey && own.refs !== 2 && own.doors) {
    const doors: NonNullable<OwnLines["doors"]> = {};
    for (const [hex, d] of Object.entries(own.doors)) doors[hex] = { ...d, ref: await refFor(hex, "door") };
    own.doors = doors;
  }
  // 6116bp: what moves at my Nest — {v2 ref: v1 ref} of every part and door kept under another ref.
  const moves: Record<string, string> = {};
  if (refKey && own.refs !== 2) {
    for (const [a, p] of Object.entries(own.parts)) { const r = refOf.get(a); if (r && p.ref !== r) moves[r] = p.ref; }
    for (const [hex, d] of Object.entries(had?.doors ?? {})) { const r = own.doors?.[hex]?.ref; if (r && d.ref !== r && sameDeviceId(had!.nestId, nestId)) moves[r] = d.ref; }
  }
  const devices: Record<string, string[]> = {};
  for (const [anchor, ids] of Object.entries(contacts)) {
    const ref = refOf.get(anchorHex(anchor));
    if (ref) devices[ref] = [...new Set([anchor, ...ids].map(anchorHex))].sort();
  }
  const sum = JSON.stringify([nestId, refKey ? 2 : 1, anchors.map((a) => [refOf.get(a), devices[refOf.get(a) as string]])]);
  // 5217: a door of 4896 for a device that is no member device of any house I
  // am in any more (it left, was removed, or I left) goes at my Nest — else
  // that device could still knock my Nest and lay mail in its mailbox.
  const inHouse = houseDevices ? new Set(houseDevices.map(anchorHex)) : null;
  const doorsGone = inHouse ? Object.entries(own.doors ?? {}).filter(([hex]) => !inHouse.has(hex)) : [];
  const boot = typeof lineBoot === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(lineBoot) ? lineBoot : undefined;
  const sameBoot = !boot || own.asked?.boot === boot;
  if (!doorsGone.length && !Object.keys(moves).length && sameBoot && own.asked && own.asked.sum === sum && now - own.asked.at < LINE_KEYS_AGAIN_MS) return -1;
  const { nestFetch } = await import("@/app/lib/nest/nest-auth");
  // 6116ba: the byte key's seal goes on in `nestFetch` (plain inside v2); only `keys` answers sealed.
  const send = async (path: string, payload: unknown): Promise<Response> => nestFetch(`${base}${path}`, {
    method: "POST", headers: { "Content-Type": "application/octet-stream" },
    body: new TextEncoder().encode(JSON.stringify(payload)) as BodyInit,
  }, material.authToken, { piece: { key: material.key, answer: path === "/nest/line/keys" } });
  // 6191: a child's place answers 409 `vault_required` until a device handed
  // its vault key (after each start of the Nest) — then once more with it.
  let vault: string | null = null;
  const post = async (path: string, payload: Record<string, unknown>): Promise<Response> => {
    if (vault) return send(path, { ...payload, vault });
    const res = await send(path, payload);
    if (!(await asksLineVault(res))) return res;
    vault = await lineVaultOf(nestId);
    if (!vault) { logDiag("sync", "nest line vault", "state=no_rest_keys"); return res; }
    return send(path, { ...payload, vault });
  };
  // 5146f: a contact no longer in the list (removed, or blocked — CEO 5146c Q2 A)
  // loses its key at my Nest first; its line closes there at once. Given again
  // later, the ref gets a fresh key. Until my Nest took the drop, the part stays
  // here and the next round tries again.
  const gone = Object.entries(own.parts).filter(([a]) => !refOf.has(a));
  // A gone door's ref at my Nest is the one it was kept under there.
  const keptRef = (hex: string, d: { ref: string }): string => (moves[d.ref] ?? (had?.doors?.[hex]?.ref ?? d.ref));
  for (let i = 0; i < gone.length; i += LINE_REFS_PER_CALL) {
    const batch = gone.slice(i, i + LINE_REFS_PER_CALL);
    const res = await post("/nest/line/drop", { refs: batch.map(([, p]) => p.ref) });
    if (!res.ok) return -1;
    for (const [a] of batch) delete own.parts[a];
    writeOwnLines(own);
  }
  for (let i = 0; i < doorsGone.length; i += LINE_REFS_PER_CALL) {
    const batch = doorsGone.slice(i, i + LINE_REFS_PER_CALL);
    const res = await post("/nest/line/drop", { refs: batch.map(([hex, d]) => keptRef(hex, d)) });
    if (!res.ok) return -1;
    const doors = { ...(own.doors ?? {}) };
    for (const [hex] of batch) delete doors[hex];
    own.doors = doors;
    writeOwnLines(own);
  }
  const keys: Record<string, string> = {};
  // 5293: the doors' refs ride along with their one device each — my Nest knows them from memory only.
  const doorOf = new Map(Object.entries(own.doors ?? {}).map(([hex, d]) => [d.ref, hex]));
  for (const [ref, hex] of doorOf) if (!devices[ref]) devices[ref] = [hex];
  const refs = [...new Set([...refOf.values(), ...doorOf.keys()])];
  // 5146g: every call says `end` — from now on my Nest opens no line under the
  // shared key (CEO 5146c Q1 A); one call even without any contact.
  for (let i = 0; i === 0 || i < refs.length; i += LINE_REFS_PER_CALL) {
    const batch = refs.slice(i, i + LINE_REFS_PER_CALL);
    const batchMoves = Object.fromEntries(batch.filter((r) => moves[r]).map((r) => [r, moves[r]]));
    const res = await post("/nest/line/keys", {
      refs: batch, devices: Object.fromEntries(batch.map((r) => [r, devices[r] ?? []])), end: true,
      ...(refKey ? { v: 2, ...(Object.keys(batchMoves).length ? { moves: batchMoves } : {}) } : {}),
    });
    // A Nest from before 5146 knows no such door: the shared key stays on the card, asked again in LINE_KEYS_AGAIN_MS.
    if (res.status === 404) { writeOwnLines({ ...own, asked: { sum, at: now, boot } }); return -1; }
    if (!res.ok) return -1;
    const plain = new Uint8Array(await res.arrayBuffer());
    try { Object.assign(keys, (JSON.parse(new TextDecoder().decode(plain)) as { keys?: Record<string, string> }).keys ?? {}); } catch { return -1; }
  }
  let signed = 0;
  const parts: Record<string, OwnLinePart> = {};
  const at = new Date(now).toISOString();
  for (const a of anchors) {
    const ref = refOf.get(a) as string;
    const key = keys[ref];
    if (!key || !ask<boolean>("lineKey", { key })) continue;
    const old = own.parts[a];
    // 6116bp: a part that only moved to its v2 ref keeps key, time and signature.
    if (old && old.key === key) { parts[a] = old.ref === ref ? old : { ...old, ref }; continue; }
    const sig = await signWithAccountKey(nestLineSignedData(nestId, key, at));
    if (!sig) continue;
    parts[a] = { key, at, sig, ref };
    signed++;
  }
  const doors = { ...(own.doors ?? {}) };
  for (const [ref, hex] of doorOf) {
    const key = keys[ref];
    const d = doors[hex];
    if (d && key && key !== d.key && ask<boolean>("lineKey", { key })) doors[hex] = { ref, key, at: now };
  }
  writeOwnLines({ ...own, nestId, parts, asked: { sum, at: now, boot }, ended: true, ...(Object.keys(doors).length ? { doors } : {}), ...(refKey ? { refs: 2 as const } : {}) });
  return signed;
}

/**
 * 5146j: the line key a DOOR of 4896 hands one target device (a house member
 * who holds no card of mine) — my Nest knocks it under exactly this key. A
 * target that is a contact's device gets that contact's own key; any other its
 * own door ref, b64url(HMAC(shared key, `aregoland/nest-line-ref/v1|door|<target hex>`))[0..22],
 * asked from my Nest now (`nestLineKey`) and kept beside my card; asked again
 * after LINE_KEYS_AGAIN_MS. null when none can be had.
 */
export async function doorLineKey(target: string, now: number = Date.now()): Promise<string | null> {
  await whenCards();
  const stored = getOwnNestCard();
  const shared = stored?.line?.key;
  if (!stored?.nestId || !shared) return null;
  const { rosterAnchorOf } = await import("@/app/lib/device-roster-share");
  const anchor = rosterAnchorOf(target);
  if (anchor) return ownLinePartFor(anchor)?.key ?? null;
  const hex = anchorHex(target);
  const had = readOwnLines();
  const own: OwnLines = had && sameDeviceId(had.nestId, stored.nestId) ? had : { nestId: stored.nestId, parts: {} };
  const kept = own.doors?.[hex];
  if (kept && now - kept.at < LINE_KEYS_AGAIN_MS) return kept.key;
  // 6116bp: once my Nest took v2 refs, a new door gets its v2 ref too (the next mail round marks it there).
  const refKey = own.refs === 2 ? await lineRefKeyOf(stored.nestId) : null;
  if (own.refs === 2 && !refKey) return kept?.key ?? null;
  const ref = refKey ? await lineRefOfV2(refKey, target, "door") : await lineRefOf(shared, target, "door");
  const { getNestByteTransport } = await import("@/app/lib/nest/nest-byte-transport");
  const key = await getNestByteTransport().nestLineKey(stored.nestId, ref, [hex]);
  if (!key || !ask<boolean>("lineKey", { key })) return kept?.key ?? null;
  writeOwnLines({ ...own, doors: { ...(own.doors ?? {}), [hex]: { ref, key, at: now } } });
  return key;
}
