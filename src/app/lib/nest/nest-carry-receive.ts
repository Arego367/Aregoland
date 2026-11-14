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
import { sameDeviceId } from "@/app/lib/nest/nest-card";
import { getNestMailSink, getNestBodySink } from "@/app/lib/nest/nest-mail-sink";
import { NEST_MAIL_MAX_SEALED_CHARS, NEST_BODY_TAG } from "@/app/lib/nest/nest-mail-send";
import { logDiag } from "@/app/lib/diagnostics";

/** 4895: the tag of a carried house leave (`space-leave-sync.ts` LEAVE_CARRY_TAG — not imported: that module pulls the house). */
const LEAVE_CARRY_TAG = "space_leave";

const idHex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/;
const enc = new TextEncoder();

/** What the sending device signs: binds the packet to its recipient, its sender and its id. */
export function nestCarrySignedData(to: string, from: string, id: string, innerSha256Hex: string): string {
  return `aregoland/nest-carry/v1|${idHex(to)}|${idHex(from)}|${id}|${innerSha256Hex}`;
}

/** What the recipient signs in its receipt. */
export function nestCarryAckSignedData(id: string, from: string, to: string, at: string): string {
  return `aregoland/nest-carry-ack/v1|${id}|${idHex(from)}|${idHex(to)}|${at}`;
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

export type NestCarryOutcome = "filed" | "not-filed" | "refused";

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
  } = {},
): Promise<NestCarryOutcome> {
  if (msg?.type !== "nest_carry" || msg.v !== 1) return "refused";
  const { id, from, jwk, sealed, carrier } = msg as { id?: unknown; from?: unknown; jwk?: JsonWebKey; sealed?: unknown; carrier?: unknown };
  if (typeof id !== "string" || !ID_RE.test(id)) return "refused";
  if (typeof from !== "string" || !DEVICE_RE.test(from)) return "refused";
  if (typeof carrier !== "string" || !DEVICE_RE.test(carrier)) return "refused";
  if (deps.viaNest !== undefined && !sameDeviceId(deps.viaNest, carrier)) return "refused";
  if (typeof sealed !== "string" || !sealed || sealed.length > NEST_MAIL_MAX_SEALED_CHARS) return "refused";
  if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") return "refused";
  const page = loadIdentity();
  const me = deps.identity ?? page;
  if (!me || sameDeviceId(from, me.deviceId)) return "refused";
  const further = !page || !sameDeviceId(me.deviceId, page.deviceId);
  try {
    if (!sameDeviceId(await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }), from)) return "refused";
  } catch {
    return "refused";
  }
  const opening = getOpeningKey(me);
  if (!opening) return "refused";
  let opened: { inner?: unknown; sig?: unknown; to?: unknown; at?: unknown };
  try {
    const plain = await decryptFromSender(opening, me.deviceId, new Blob([b64ToBytes(sealed)]));
    opened = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return "refused";
  }
  const { inner, sig, to } = opened;
  if (typeof inner !== "string" || typeof sig !== "string" || typeof to !== "string" || !sameDeviceId(to, me.deviceId)) return "refused";
  if (!(await verify(jwk, sig, nestCarrySignedData(to, from, id, await sha256hex(inner))))) {
    logDiag("sync", "nest carry dropped", "signature");
    return "refused";
  }
  let packet: { tag?: unknown; payload?: unknown };
  try { packet = JSON.parse(inner); } catch { return "refused"; }
  if (typeof packet.tag !== "string" || typeof packet.payload !== "string") return "refused";
  let filed = false;
  if (packet.tag === LEAVE_CARRY_TAG) {
    // 4895: a member's leave, carried by the member's Nest. No pair room and no
    // contact: the carry's author — proven above by its key and signature —
    // stands where the `/space-sync` envelope's sender stood, and the applier
    // holds it against the roster row of the leaving member.
    if (deps.body) return "refused";
    let leaveMsg: unknown;
    try { leaveMsg = JSON.parse(packet.payload); } catch { return "refused"; }
    const leaves = await import("@/app/lib/space-leave-sync");
    if (!leaves.isSpaceLeaveMessage(leaveMsg)) return "refused";
    try {
      filed = (await leaves.applyIncomingSpaceLeave(leaveMsg, leaveMsg.space_id, from)) !== "ignored";
    } catch { filed = false; }
  } else if (further) {
    // A further identity has no pair rooms of its own here (3301).
    return "refused";
  } else if (packet.tag === NEST_BODY_TAG || deps.body) {
    // 4353f: a body only with a body packet, and exactly the body its signed form names.
    if (packet.tag !== NEST_BODY_TAG || !deps.body) return "refused";
    let form: Parameters<NonNullable<ReturnType<typeof getNestBodySink>>>[1] & { body?: { size?: unknown; sha?: unknown }; rest?: unknown };
    try { form = JSON.parse(packet.payload); } catch { return "refused"; }
    if (!form?.first || !form?.chunks || form.body?.size !== deps.body.blob.size || form.body?.sha !== deps.body.sha) return "refused";
    // 4354f: my contact's Nest brings what it holds sealed — opened with the one
    // object key the signed form names, checked against its plain hash.
    const { openCarriedRestBody } = await import("@/app/lib/nest/nest-rest-crypto");
    const plain = await openCarriedRestBody(form.rest, deps.body.blob);
    if (!plain) { logDiag("sync", "nest carry dropped", "body"); return "refused"; }
    const bodySink = getNestBodySink();
    if (!bodySink) return "not-filed";
    try { filed = await bodySink(deriveRoomId(me.deviceId, from), form, plain); } catch { filed = false; }
  } else {
    const sink = getNestMailSink();
    if (!sink) return "not-filed";
    try { filed = await sink(deriveRoomId(me.deviceId, from), packet.tag, packet.payload); } catch { filed = false; }
  }
  if (!filed) return "not-filed";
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
  logDiag("sync", "nest carry taken", `from=${idHex(from).slice(0, 6)}`);
  return "filed";
}
