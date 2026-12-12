/**
 * A packet a contact's NEST brings for that contact — „the Nest sends for its
 * owner" (cover 4220, step 4220ch A, part 1: the receiving side).
 *
 * WHAT ARRIVES. When all devices of a contact are off, their Nest delivers
 * what waits in their outbox (`delivery_order`, 4220cn). It is never the
 * author: what it brings was sealed and signed by the contact's OWN device
 * when that device queued it (4220cm):
 *
 *   {type:'nest_carry', v:1, id, from, jwk, sealed, carrier}   into `inbox:<me>`
 *     sealed  = PWv1 to THIS device's key of {inner, sig, to, at}
 *     inner   = JSON {tag, payload} — the packet exactly as the line carries it
 *     sig     = the contact device's identity key over
 *               `aregoland/nest-carry/v1|<to>|<from>|<id>|sha256hex(inner)`
 *     carrier = the contact's Nest — where the receipt goes
 *
 * WHAT IS CHECKED HERE, NOT BELIEVED. `from` is the fingerprint of `jwk`; the
 * seal opens with this device's own key and names this device; the signature
 * holds. The packet then runs through the P2P manager exactly like a frame of
 * the pair line to `from` (`ingestFromNest`): the same blocked/unknown checks,
 * the same handlers, de-duplication by message id. Device ids in signed
 * strings are bare upper-case hex (both written forms agree).
 *
 * THE RECEIPT. Only for what its handler FILED: `nest_carry_ack`, signed by
 * this device, into `inbox:<carrier>` (live, nothing stored). The Nest then
 * takes the order out of the contact's outbox, which is the normal
 * „delivered" on every one of their devices (Aras B: no new sign).
 *
 * OVER THE LINE (4353f). The same frame may come over the direct line from the
 * contact's Nest (`nest-contact-line.ts`): then `viaNest` is that Nest and must
 * be the frame's `carrier`, the receipt rides back on the line instead of the
 * inbox, and a carried `nest:body` packet brings its body (any size) — the
 * frames are cut from it as from a mail body (4353e), after its size and hash
 * are held against the form the contact's device sealed and signed.
 */

import { loadIdentity, getSigningKey, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { deriveRoomId } from "@/app/auth/share";
import { decryptFromSender } from "@/app/lib/cross-owner-crypto";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { getNestMailSink, getNestBodySink } from "@/app/lib/nest/nest-mail-sink";
import { NEST_MAIL_MAX_SEALED_CHARS } from "@/app/lib/nest/nest-mail-send";
import { logDiag } from "@/app/lib/diagnostics";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

// 4459e (N2): the checks, the signed strings and the packet's way are the
// core's (card 10 part `nestCarry`, `core/src/cards/cloud/nest_carry.rs`);
// this file keeps WebCrypto (the seal, the signature and its check, a key's
// fingerprint), the opening key, the receipt's sending and the sinks.
const carry = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestCarry: { q, ...args } });
const jt = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));
const passes = (answer: unknown): boolean => answer === true;

/** 4896: the tag of a carried house file copy (`cross-owner-delivery.ts` COPY_CARRY_TAG — not imported, the same reason). */
export const COPY_CARRY_TAG = "space_file_copy";

const enc = new TextEncoder();
/** A device id for a diagnostics line: its first six characters of bare hex. */
const shortId = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase().slice(0, 6);

/**
 * 6314: every carry this device does not file says why on its Diagnose page
 * (probe „sync"), content-free — a reason word and the author's short id.
 * Without it a carry the Nest keeps trying (no receipt) left nothing to read.
 */
function notTaken(outcome: "refused" | "not-filed", why: string, from?: unknown): "refused" | "not-filed" {
  const who = typeof from === "string" && from ? ` from=${shortId(from)}` : "";
  logDiag("sync", outcome === "refused" ? "nest carry dropped" : "nest carry not filed", `${why}${who}`);
  return outcome;
}

/** What the sending device signs: binds the packet to its recipient, its sender and its id. */
export function nestCarrySignedData(to: string, from: string, id: string, innerSha256Hex: string): string {
  return carry<string>("carrySigned", { to, from, id, sha: innerSha256Hex });
}

/** What the recipient signs in its receipt. */
export function nestCarryAckSignedData(id: string, from: string, to: string, at: string): string {
  return carry<string>("ackSigned", { id, from, to, at });
}

/**
 * 4896: what the sending device signs in a door ({@link openNestDoor},
 * `nest-carry-send.ts` buildNestDoor).
 */
export function nestDoorSignedData(d: { to: string; from: string; nest: string; x: string; y: string; line: string; space: string; at: string }): string {
  return carry<string>("doorSigned", { door: JSON.stringify(d) });
}

/** 4896: what a door opens — a Nest's line for the house copies of one member of a house I am in. */
export interface NestDoor {
  nestId: string;
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string };
  line: { key: string; at: string };
  /** The device that signed the door — the only author its line may bring a copy of. */
  author: string;
  space: string;
}

/**
 * 4896 — a knock's door: a Nest whose card I do not hold, opened for me by a
 * device of a house I am in (`nest-carry-send.ts` buildNestDoor). Held here,
 * not believed: the door opens with this device's own key and names it; it
 * names exactly the knocking Nest and its key; the author's key is its id's
 * and signed it; and the author is a member of that house in MY roster, not
 * removed, with me in it. `null` otherwise.
 */
export async function openNestDoor(
  door: unknown,
  knock: { from: string; jwk: { x?: string; y?: string } },
  me: UserIdentity,
): Promise<NestDoor | null> {
  await whenCards();
  if (!passes(carry("doorFrame", { door: jt(door), me: me.deviceId }))) return null;
  const d = door as { from: string; jwk: { x: string; y: string }; sealed: string };
  const jwk = d.jwk;
  try {
    if (!carry<boolean>("sameDevice", { a: jt(await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y })), b: jt(d.from) })) return null;
  } catch {
    return null;
  }
  const opening = getOpeningKey(me);
  if (!opening) return null;
  let f: { nest?: unknown; x?: unknown; y?: unknown; line?: unknown; space?: unknown; to?: unknown; at?: unknown; sig?: unknown };
  try {
    f = JSON.parse(new TextDecoder().decode(await decryptFromSender(opening, me.deviceId, new Blob([b64ToBytes(d.sealed)]))));
  } catch {
    return null;
  }
  if (!passes(carry("doorOpened", { opened: jt(f), knock: jt({ from: knock.from, jwk: { x: knock.jwk.x, y: knock.jwk.y } }), me: me.deviceId }))) return null;
  const g = f as { nest: string; x: string; y: string; line: string; space: string; to: string; at: string; sig: string };
  if (!(await verify({ x: jwk.x, y: jwk.y }, g.sig, nestDoorSignedData({ to: g.to, from: d.from, nest: g.nest, x: g.x, y: g.y, line: g.line, space: g.space, at: g.at })))) return null;
  const gate = await import("@/app/lib/space-member-gate");
  if (!gate.isSpaceMemberDevice(g.space, me.deviceId) || !gate.isSpaceMemberDevice(g.space, d.from) || gate.isRemovedFromSpace(g.space, d.from)) return null;
  return { nestId: g.nest, jwk: { kty: "EC", crv: "P-256", x: g.x, y: g.y }, line: { key: g.line, at: g.at }, author: d.from, space: g.space };
}

async function sha256hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

function b64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function verify(jwk: JsonWebKey, sig: string, data: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64ToBytes(sig), enc.encode(data));
  } catch {
    return false;
  }
}

/** 4896: `no_cloud` — a house copy for a member without an own cloud (the order ends at the Nest, as the live offer's answer ends it). */
export type NestCarryOutcome = "filed" | "not-filed" | "refused" | "no_cloud";

/**
 * One `nest_carry` frame from this device's inbox. `send` delivers the receipt
 * (default: the inbox relay). Answers what came of it — for the probe and the
 * smoke; the caller does not need to act on it.
 */
export async function handleNestCarry(
  msg: Record<string, unknown>,
  deps: {
    send?: (carrier: string, frame: Record<string, unknown>) => void;
    /** 4353f: the Nest whose line brought it — it must be the frame's carrier. */
    viaNest?: string;
    /** 4353f: the body that came with it over the line (its hash checked by the line). */
    body?: { blob: Blob; sha: string } | null;
    /**
     * 4895: the own identity whose inbox it came into — a further identity (a
     * Haus profile) takes only a carried house leave; default the page's.
     */
    identity?: UserIdentity | null;
    /**
     * 4896: the line came through a door, not a card — it may bring only the
     * house copy of a door's author ({@link openNestDoor}).
     */
    door?: { authors: string[] } | null;
  } = {},
): Promise<NestCarryOutcome> {
  await whenCards();
  if (!passes(carry("frame", { msg: jt(msg), viaNest: jt(deps.viaNest), sealedMax: NEST_MAIL_MAX_SEALED_CHARS }))) return notTaken("refused", "frame", msg.from);
  const { id, from, jwk, sealed, carrier } = msg as { id: string; from: string; jwk: JsonWebKey; sealed: string; carrier: string };
  const page = loadIdentity();
  const me = deps.identity ?? page;
  if (!me) return notTaken("refused", "no-identity", from);
  if (carry<boolean>("sameDevice", { a: jt(from), b: jt(me.deviceId) })) return notTaken("refused", "own", from);
  const further = !page || !carry<boolean>("sameDevice", { a: jt(me.deviceId), b: jt(page.deviceId) });
  try {
    if (!carry<boolean>("sameDevice", { a: jt(await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x as string, y: jwk.y as string })), b: jt(from) })) return notTaken("refused", "author-key", from);
  } catch {
    return notTaken("refused", "author-key", from);
  }
  const opening = getOpeningKey(me);
  if (!opening) return notTaken("refused", "no-opening-key", from);
  let opened: { inner?: unknown; sig?: unknown; to?: unknown; at?: unknown };
  try {
    const plain = await decryptFromSender(opening, me.deviceId, new Blob([b64ToBytes(sealed)]));
    opened = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    // Sealed to a key this device does not open with (another device, or a key it holds no more).
    return notTaken("refused", "seal", from);
  }
  if (!passes(carry("opened", { opened: jt(opened), me: me.deviceId }))) return notTaken("refused", "not-for-me", from);
  const { inner, sig, to } = opened as { inner: string; sig: string; to: string };
  if (!(await verify(jwk, sig, nestCarrySignedData(to, from, id, await sha256hex(inner))))) {
    return notTaken("refused", "signature", from);
  }
  let packet: { tag?: unknown; payload?: unknown };
  try { packet = JSON.parse(inner); } catch { return notTaken("refused", "packet", from); }
  const way = carry<string>("route", {
    packet: jt(packet), from, further, hasBody: !!deps.body,
    ...(deps.door ? { door: jt(deps.door.authors) } : {}),
  });
  if (way === "refused") return notTaken("refused", "route", from);
  const pk = packet as { tag: string; payload: string };
  let filed = false;
  if (way === "leave") {
    // 4895: a member's leave, carried by the member's Nest. No pair room and no
    // contact: the carry's author — proven above by its key and signature —
    // stands where the `/space-sync` envelope's sender stood, and the applier
    // holds it against the roster row of the leaving member.
    let leaveMsg: unknown;
    try { leaveMsg = JSON.parse(pk.payload); } catch { return notTaken("refused", "leave-form", from); }
    const leaves = await import("@/app/lib/space-leave-sync");
    if (!leaves.isSpaceLeaveMessage(leaveMsg)) return notTaken("refused", "leave-form", from);
    try {
      filed = (await leaves.applyIncomingSpaceLeave(leaveMsg, leaveMsg.space_id, from)) !== "ignored";
    } catch { filed = false; }
  } else if (way === "copy") {
    // (A further identity has no pair rooms of its own here, 3301 — the core's way refuses it.)
    // 4896: a house file for my own cloud, carried by the sender's Nest. Its
    // body is the copy sealed to me (PWCv1), on the Nest sealed at rest once
    // more; the offer rides in the signed form. The cross-owner receive holds
    // the house, the size, the quota and my cloud as for a live offer, and
    // keeps it once by its delivery id.
    const body = deps.body!;
    let form: { offer?: unknown; body?: { size?: unknown; sha?: unknown }; rest?: unknown };
    try { form = JSON.parse(pk.payload); } catch { return notTaken("refused", "copy-form", from); }
    if (!passes(carry("copyForm", { form: jt(form), size: jt(body.blob.size), sha: jt(body.sha) }))) return notTaken("refused", "copy-form", from);
    const { openCarriedRestBody } = await import("@/app/lib/nest/nest-rest-crypto");
    const copy = await openCarriedRestBody(form.rest, body.blob);
    if (!copy) return notTaken("refused", "body", from);
    const xo = await import("@/app/lib/cross-owner-delivery");
    const got = await xo.takeCarriedCrossOwnerCopy(form.offer, from, copy).catch(() => "not-filed" as const);
    if (got === "no_cloud") { logDiag("sync", "nest carry not filed", "no_cloud"); return "no_cloud"; }
    if (got !== "filed") return notTaken(got, "copy", from);
    filed = true;
  } else if (way === "body") {
    // 4353f: a body only with a body packet, and exactly the body its signed form names.
    const body = deps.body!;
    let form: Parameters<NonNullable<ReturnType<typeof getNestBodySink>>>[1] & { body?: { size?: unknown; sha?: unknown }; rest?: unknown };
    try { form = JSON.parse(pk.payload); } catch { return notTaken("refused", "body-form", from); }
    if (!passes(carry("bodyForm", { form: jt(form), size: jt(body.blob.size), sha: jt(body.sha) }))) return notTaken("refused", "body-form", from);
    // 4354f: my contact's Nest brings what it holds sealed — opened with the one
    // object key the signed form names, checked against its plain hash.
    const { openCarriedRestBody } = await import("@/app/lib/nest/nest-rest-crypto");
    const plain = await openCarriedRestBody(form.rest, body.blob);
    if (!plain) return notTaken("refused", "body", from);
    const bodySink = getNestBodySink();
    if (!bodySink) return notTaken("not-filed", "no-line", from);
    try { filed = await bodySink(deriveRoomId(me.deviceId, from), form, plain); } catch { filed = false; }
  } else {
    const sink = getNestMailSink();
    if (!sink) return notTaken("not-filed", "no-line", from);
    try { filed = await sink(deriveRoomId(me.deviceId, from), pk.tag, pk.payload); } catch { filed = false; }
  }
  if (!filed) return notTaken("not-filed", way, from);
  // The receipt — only an identity that signs without a touch can give it;
  // otherwise the order stays and the line's own receipt clears it later.
  if (!requiresTouchToSign(me)) {
    try {
      const at = new Date().toISOString();
      const ackSig = await signData(getSigningKey(me), nestCarryAckSignedData(id, from, me.deviceId, at));
      const { kty, crv, x, y } = me.publicKeyJwk;
      const ack = { type: "nest_carry_ack", v: 1, id, from: me.deviceId, to: from, at, jwk: { kty, crv, x, y }, sig: ackSig };
      (deps.send ?? ((c, f) => relayToInbox(c, f, undefined, { once: true })))(carrier, ack);
    } catch { /* the line's own receipt clears it later */ }
  }
  logDiag("sync", "nest carry taken", `from=${shortId(from)}`);
  return "filed";
}
