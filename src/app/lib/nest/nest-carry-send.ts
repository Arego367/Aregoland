/**
 * The order carries its packet — the sender side of „the Nest sends for its
 * owner" (cover 4332, step 4332d; was 4220cm). The receiving side is
 * `nest-carry-receive.ts`, the Nest that carries it `daemon/nest/nest-carrier.js`.
 *
 * WHEN. A send of a delivery kind finds no ready line to the device it is for
 * (`P2PManager.offerNest`). At that moment this device holds exactly the packet
 * the line would have carried — `{tag, payload}` — and the waiting order for it
 * stands in the travelling pot `delivery_order` (it is parked before the send).
 * This module seals and signs that packet for the target device and hangs it on
 * the order as `carry`. The order travels as before to every own device AND to
 * the own Nest, and the Nest can hand the packet on while all my devices are off.
 *
 *   carry = { v:1, id, from, jwk, sealed, nest? }
 *     from/jwk  this device (its key's fingerprint) — the AUTHOR; the Nest never is
 *     sealed    PWv1 to the target device of {inner, sig, to, at}
 *               sig = my identity key over aregoland/nest-carry/v1|to|from|id|sha256hex(inner)
 *     nest      {id, sealed, proof} — the same packet in the nest_mail form for
 *               the target's own Nest, when the target has a Nest card; 5975:
 *               `hold:1` inside the seal, `proof` = sha256hex(inner), with which
 *               my Nest asks the target's Nest what became of a held mail
 *
 * The id is the same one a direct hand-over to the target's Nest uses
 * (`nest-mail-send.ts`: hash of pair room and packet), so the target's Nest
 * keeps the packet once whether it came from my phone or from my Nest.
 *
 * WHAT IS NOT CARRIED, and why each one is not a rule of the Nest:
 *  - nothing when I have no Nest: without one there is nobody to carry it; my
 *    sister devices deliver by signing again themselves (1817);
 *  - nothing when my identity needs a touch to sign (no silent signature);
 *  - nothing for a further own identity (a house profile): its order does not
 *    travel at all (3301);
 *  - nothing above {@link CARRY_INLINE_MAX_CHARS}: the order lives in local
 *    storage on every device, so a large packet goes as a reference to its
 *    bytes instead — that is part 4 of the plan (step 4332j), not a limit of
 *    what the Nest takes.
 *
 * 4354f — A LARGE ONE CARRIES A BODY. A file, moment or Kreis attachment whose
 * frames do not fit inline is carried as ONE `nest:body` packet (the form a
 * contact's device hands a Nest, 4353d): `{first, chunks, body, rest}` sealed
 * like any other, where `body` is the sealed object on MY Nest (size and hash
 * of its sealed bytes) and `rest = {key, size, sha}` the one object key that
 * opens it and the plain size and hash. The order's clear `body` names the
 * object's Nest address — the Nest streams it over the contact line
 * (`nest-carrier.js`), the recipient opens it (`openCarriedRestBody`).
 */

import { loadIdentity, getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { loadContacts } from "@/app/auth/contacts";
import { encryptForRecipient } from "@/app/lib/cross-owner-crypto";
import { getLearnedIdentityKey } from "@/app/lib/learned-identity-keys";
import { getOwnNestCard, sameDeviceId, doorLineKey, type ContactNest } from "@/app/lib/nest/nest-card";
import { nestCarrySignedData, nestDoorSignedData } from "@/app/lib/nest/nest-carry-receive";
import { nestMailSignedData } from "@/app/lib/nest/nest-mail-send";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

// 4459e (N2): who may carry, the packet id, the inline cap and the order's
// form are the core's (card 10 part `nestCarry`); this file keeps WebCrypto
// (the seals, the signatures) and the stores it reads.
const carry = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestCarry: { q, ...args } });
const jt = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));

/**
 * The largest sealed packet an order carries inline (characters of base64,
 * both seals together). An order is kept in every own device's local storage
 * and travels in the device sync; a packet above this goes as a reference to
 * its bytes (4332j).
 */
export const CARRY_INLINE_MAX_CHARS = 256 * 1024; // the core's (`inlineMax`), held equal by vectors/nest-carry.json

/** What the order carries — the form `nest-carrier.js` reads (`validCarry`). */
export interface OrderCarry {
  v: 1;
  id: string;
  from: string;
  jwk: { kty: string; crv: string; x: string; y: string };
  sealed: string;
  /**
   * `line` (4354g): the contact-line key of the target's Nest from its card —
   * my Nest needs it to open that Nest's line for a body (any size); a small
   * packet goes into its inbox without it.
   */
  nest?: { id: string; sealed: string; proof?: string; line?: string };
  /**
   * 4354f: a large order's body — the object my Nest already holds sealed at
   * rest (`nest-transit.ts`), named by its Nest address, its sealed size and
   * the hash of its sealed bytes: what the Nest knows of it anyway. Its key
   * and plain hash ride only inside `sealed` (the `nest:body` form's `rest`).
   */
  body?: { addr: string; size: number; sha: string };
  /**
   * 4896: the DOOR of a body carry to a device that holds no card of my Nest
   * (a house member who is no contact): my Nest's id, key and contact-line key,
   * sealed to the target device and signed by this device
   * ({@link buildNestDoor}). My Nest hands it on with its knock; the target
   * opens the line under that key only for what the door names.
   */
  door?: string;
}

const enc = new TextEncoder();

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** The id of a packet on a pair room — the same as the direct Nest hand-over's (the core's). */
export async function carryIdOf(roomId: string, inner: string): Promise<string> {
  await whenCards();
  return carry<string>("carryId", { roomId, inner });
}

/** The identity key of a contact's device: the contact itself, else a key learned for it. */
export function deviceKeyOf(deviceId: string): JsonWebKey | null {
  const c = loadContacts().find((x) => sameDeviceId(x.deviceId, deviceId));
  if (c?.publicKeyJwk) return c.publicKeyJwk;
  return getLearnedIdentityKey(deviceId);
}

async function sealTo(deviceId: string, jwk: JsonWebKey, body: Record<string, unknown>): Promise<string> {
  const blob = await encryptForRecipient(deviceId, jwk, enc.encode(JSON.stringify(body)).slice().buffer);
  return b64(new Uint8Array(await blob.arrayBuffer()));
}

/**
 * Seal and sign one packet for `target` (and its Nest, when given). `null`
 * when nothing is carried — the reasons stand at the head of this file.
 */
export async function buildCarry(args: {
  roomId: string;
  target: string;
  tag: string;
  payload: string;
  targetNest?: ContactNest | null;
  /** Test seam: the target's key when it is not a stored contact. */
  targetJwk?: JsonWebKey | null;
  now?: () => number;
  /** 4354f: the body the Nest streams with it ({@link OrderCarry.body}). */
  body?: OrderCarry["body"];
  /** 4896: the door for a target without my Nest's card ({@link buildNestDoor}). */
  door?: string;
}): Promise<OrderCarry | null> {
  await whenCards();
  const identity = loadIdentity();
  if (!identity) return null;
  const me = identity.deviceId;
  // The reasons not to carry (the core): a touch to sign, no target or myself,
  // a line of another identity (its orders stay put), no Nest of mine, no key.
  const targetJwk = args.target ? (args.targetJwk ?? deviceKeyOf(args.target)) : null;
  if (!carry<boolean>("carryMay", {
    me: jt(me), target: jt(args.target), roomId: args.roomId, touch: requiresTouchToSign(identity),
    nestCard: !!getOwnNestCard(), targetKey: !!targetJwk,
  })) return null;
  if (!targetJwk) return null;

  const at = new Date((args.now ?? Date.now)()).toISOString();
  const inner = JSON.stringify({ tag: args.tag, payload: args.payload });
  const innerSha = hex(await sha256(inner));
  const id = await carryIdOf(args.roomId, inner);
  const key = getSigningKey(identity);
  let sealed: string;
  try {
    const sig = await signData(key, nestCarrySignedData(args.target, me, id, innerSha));
    sealed = await sealTo(args.target, targetJwk, { inner, sig, to: args.target, at });
  } catch {
    return null;
  }
  let nest: OrderCarry["nest"];
  const tn = args.targetNest;
  if (tn && carry<boolean>("nestSealFor", { targetNest: jt({ nestId: tn.nestId }), me })) {
    try {
      const sig = await signData(key, nestMailSignedData(tn.nestId, me, id, innerSha));
      // 5975 C4: `hold` inside the seal (the target's Nest answers `held` and keeps
      // it until a device takes it); `proof` lets my Nest ask what became of it.
      nest = { id: tn.nestId, sealed: await sealTo(tn.nestId, tn.jwk, { inner, sig, to: args.target, kind: args.tag, at, hold: 1 }), proof: innerSha, ...(tn.line?.key ? { line: tn.line.key } : {}) };
    } catch {
      nest = undefined; // the target device's own seal still goes
    }
  }
  if (!carry<boolean>("carryFits", { sealed: sealed.length, nest: nest?.sealed.length ?? 0, door: args.door?.length ?? 0 })) return null;
  const { kty, crv, x, y } = identity.publicKeyJwk;
  // The order's carry as it travels (the core): the nest seal's line key and the door only with a body.
  return JSON.parse(carry<string>("carryForm", { carry: jt({ id, from: me, jwk: { kty, crv, x, y }, sealed, nest, body: args.body, door: args.door }) })) as OrderCarry;
}

/**
 * 4896 — the door to my Nest's line for ONE target device that holds no card
 * of it (a house member who is no contact: Nest cards travel only between
 * contacts, with the device roster). It names my Nest (`nest`, `x`, `y`), its
 * contact-line key (`line`) and the house the target and I share (`space`),
 * sealed PWv1 to the target device — the server that passes the knock reads
 * nothing of it, my Nest hands it on blind — and signed by this device
 * (5146j: `line` = the key my Nest keeps for that target, {@link doorLineKey}):
 *
 *   sig = my identity key over
 *         `aregoland/nest-door/v1|<to>|<from>|<nest>|<x>|<y>|<line>|<space>|<at>`
 *
 * The target opens the line only when my device is a member of that house
 * with it (its own roster), and takes over it only the house copy of this
 * order from me (`nest-carry-receive.ts` `openNestDoor`). `null` without my
 * Nest's line key, without a signature, or when it cannot be sealed.
 */
export async function buildNestDoor(args: {
  target: string;
  targetJwk: JsonWebKey;
  space: string;
  now?: () => number;
}): Promise<string | null> {
  await whenCards();
  const identity = loadIdentity();
  const card = getOwnNestCard();
  if (!carry<boolean>("doorMay", { me: jt(identity?.deviceId), touch: !!identity && requiresTouchToSign(identity), card: jt(card), space: jt(args.space) })) return null;
  if (!identity || !card?.line || !card.jwk) return null;
  // 5146j: the key my Nest keeps for this target (one of its own, or its
  // contact's). 5146g: never the shared one — my Nest takes it no more; no key, no door.
  const line = await doorLineKey(args.target);
  if (!line) return null;
  const at = new Date((args.now ?? Date.now)()).toISOString();
  const fields = { nest: card.nestId, x: card.jwk.x, y: card.jwk.y, line, space: args.space, to: args.target, at };
  try {
    const sig = await signData(getSigningKey(identity), nestDoorSignedData({ ...fields, from: identity.deviceId }));
    return await sealTo(args.target, args.targetJwk, { ...fields, sig });
  } catch {
    return null;
  }
}
