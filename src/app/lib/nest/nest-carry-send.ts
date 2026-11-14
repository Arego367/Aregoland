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
 *     nest      {id, sealed} — the same packet in the nest_mail form for the
 *               target's own Nest, when the target has a Nest card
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
import { getOwnNestCard, sameDeviceId, type ContactNest } from "@/app/lib/nest/nest-card";
import { nestCarrySignedData, nestDoorSignedData } from "@/app/lib/nest/nest-carry-receive";
import { nestMailSignedData } from "@/app/lib/nest/nest-mail-send";

/**
 * The largest sealed packet an order carries inline (characters of base64,
 * both seals together). An order is kept in every own device's local storage
 * and travels in the device sync; a packet above this goes as a reference to
 * its bytes (4332j).
 */
export const CARRY_INLINE_MAX_CHARS = 256 * 1024;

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
  nest?: { id: string; sealed: string; line?: string };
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
function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The id of a packet on a pair room — the same as the direct Nest hand-over's. */
export async function carryIdOf(roomId: string, inner: string): Promise<string> {
  return b64url(await sha256(`${roomId}|${inner}`)).slice(0, 32);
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
  const identity = loadIdentity();
  if (!identity || requiresTouchToSign(identity)) return null;
  const me = identity.deviceId;
  if (!me || !args.target || sameDeviceId(args.target, me)) return null;
  // Only a line of my own identity: a further identity signs as itself and its orders stay put.
  if (!args.roomId.split(":").includes(me)) return null;
  if (!getOwnNestCard()) return null;
  const targetJwk = args.targetJwk ?? deviceKeyOf(args.target);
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
  if (tn && !sameDeviceId(tn.nestId, me)) {
    try {
      const sig = await signData(key, nestMailSignedData(tn.nestId, me, id, innerSha));
      nest = {
        id: tn.nestId, sealed: await sealTo(tn.nestId, tn.jwk, { inner, sig, to: args.target, kind: args.tag, at }),
        ...(args.body && tn.line?.key ? { line: tn.line.key } : {}),
      };
    } catch {
      nest = undefined; // the target device's own seal still goes
    }
  }
  if (sealed.length + (nest?.sealed.length ?? 0) + (args.door?.length ?? 0) > CARRY_INLINE_MAX_CHARS) return null;
  const { kty, crv, x, y } = identity.publicKeyJwk;
  return {
    v: 1, id, from: me, jwk: { kty: kty ?? "EC", crv: crv ?? "P-256", x: x!, y: y! }, sealed,
    ...(nest ? { nest } : {}), ...(args.body ? { body: args.body } : {}), ...(args.body && args.door ? { door: args.door } : {}),
  };
}

/**
 * 4896 — the door to my Nest's line for ONE target device that holds no card
 * of it (a house member who is no contact: Nest cards travel only between
 * contacts, with the device roster). It names my Nest (`nest`, `x`, `y`), its
 * contact-line key (`line`) and the house the target and I share (`space`),
 * sealed PWv1 to the target device — the server that passes the knock reads
 * nothing of it, my Nest hands it on blind — and signed by this device:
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
  const identity = loadIdentity();
  if (!identity?.deviceId || requiresTouchToSign(identity)) return null;
  const card = getOwnNestCard();
  if (!card?.nestId || !card.jwk?.x || !card.jwk?.y || !card.line?.key || !args.space) return null;
  const at = new Date((args.now ?? Date.now)()).toISOString();
  const fields = { nest: card.nestId, x: card.jwk.x, y: card.jwk.y, line: card.line.key, space: args.space, to: args.target, at };
  try {
    const sig = await signData(getSigningKey(identity), nestDoorSignedData({ ...fields, from: identity.deviceId }));
    return await sealTo(args.target, args.targetJwk, { ...fields, sig });
  } catch {
    return null;
  }
}
