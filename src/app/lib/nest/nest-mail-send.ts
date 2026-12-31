/**
 * Handing a packet to the recipient's Nest — the sender side of the Nest
 * mailbox (cover 4220, Stage 1 part 4; the Nest side is `daemon/nest/nest-mail.js`).
 *
 * WHEN. A send of a delivery kind finds no ready line to the device it is for
 * (`P2PManager.offerNest`). If the person behind that device has a Nest
 * ({@link contactNestOf}, signed by their account key), the SAME packet is
 * handed to it:
 *
 *   {type:'nest_mail', v:1, id, from, jwk, sealed}  into `inbox:<Nest>`
 *     sealed = PWv1 to the Nest's key of {inner, sig, to, kind, at}
 *     inner  = JSON {tag, payload} — the packet exactly as the line would carry it
 *     sig    = my identity key over `aregoland/nest-mail/v1|<nest>|<me>|<id>|sha256hex(inner)`
 *
 * The send itself still answers `false` — the line did not take it — so the
 * door parks and wakes exactly as before. What changes is the RECEIPT: the Nest
 * answers in my inbox with `nest_mail_ack`, signed by its key, and that is the
 * normal „delivered" for this packet (Aras 4220ap B): it clears the queue entry
 * of that line the way the device's own receipt would, and says „it goes on
 * from there to their other devices" (`spreads`), since my contact's devices
 * take it from their Nest (4220ba).
 *
 * WHAT IS HANDED. Only a packet the queue clears by a receipt: a text or group
 * text by its message id, every other kind by its door id `_ob`. A packet
 * without either has nothing a receipt could clear and goes nowhere new.
 *
 * OVER THE LINE (4353d). When the card carries a line part (4353b), the mail
 * goes over the direct line to the Nest instead (`nest-contact-line.ts`):
 * head `{type:'nest_mail', v:2, id, from, jwk, inner, sig, to, kind, at}` —
 * the same `inner` and signature, no PWv1 seal (the line seals every frame
 * with the line key). The line's receipt carries the Nest's `nest_mail_ack`,
 * taken exactly like the one in the inbox. A small mail takes the line when it
 * is open already, else the inbox as before; when the line fails, the inbox
 * takes it after all. A mail WITH A BODY (any size — a file, moment or
 * attachment above the inbox's 8 MiB, tag {@link NEST_BODY_TAG}) goes only
 * over the line: its `inner` names the first frame, how the body cuts into
 * the other frames, and the body's size and hash — the signature binds them.
 * No line, no hand-over: it waits for the recipient's own devices as before.
 *
 * NOTHING HERE TRUSTS THE SERVER. The Nest's key is the one on the card; the
 * receipt must be signed by exactly that key for exactly this id. The id is the
 * hash of line and packet: the same packet again is the same mail, and the Nest
 * keeps it once and answers again.
 */

import { loadIdentity, getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { encryptForRecipient } from "@/app/lib/cross-owner-crypto";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { getAttestedContactDevices } from "@/app/lib/contact-device-rosters";
import { contactNests, sameDeviceId, type ContactNest } from "@/app/lib/nest/nest-card";
import type { MuxRoomHandlers } from "@/app/lib/signaling-mux";
import type { LineBody, LineSendResult } from "@/app/lib/nest/nest-contact-line";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { readNestHeld, writeNestHeld, type NestHeldMail } from "@/app/lib/nest/nest-mail-held";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { withdrawKeyOf } from "@/app/lib/nest/nest-mail-withdraw";
import type { HouseChatPacket } from "@/app/lib/house-chat-post";
import type { HousePost } from "@/app/lib/send-withdraw";
import { isTakenBack } from "@/app/lib/taken-back";

// 4459f (N2): the signed strings, which Nest a peer goes to, what a receipt
// clears, who may hand over, the open mails' timing, the mail id, the way
// and the caps are the core's (card 10 part `nestMail`,
// `core/src/cards/cloud/nest_mail.rs`); this file keeps the signaling rooms,
// the contact line, WebCrypto and the stores.
const mail = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestMail: { q, ...args } });
const jt = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));

/** The rules here are card 10's (the cards module): a caller of the sync readers waits for it first. */
export const nestMailReady = (): Promise<void> => whenCards();

/** The Nest's own cap on a sealed mail (`MAIL_MAX_SEALED_CHARS` in nest-mail.js). */
/**
 * The Nest's own cap on a sealed mail (`MAIL_MAX_SEALED_CHARS` in nest-mail.js):
 * 8 MiB of medium, base64 in the frame and base64 again in the seal (16/9),
 * plus room for the rest — under the server's frame cap, which is sized the
 * same way (`WS_FRAME_MAX`, signaling-server/server.js).
 */
export const NEST_MAIL_MAX_SEALED_CHARS = Math.ceil((8 * 1024 * 1024 * 16) / 9) + 128 * 1024;
// The resend hold (60 s) and the forgetting of an open mail (10 min) are the core's (`resendHold`, `pendingSweep`).
/** An inbox room joined only for mail is left after this much quiet. */
const ROOM_IDLE_MS = 30_000;

/**
 * 4353d: the pseudo tag of a mail with a body (the Nest's `NEST_BODY_TAG`).
 * Payload: `{first, chunks, body: {size, sha}}`.
 */
export const NEST_BODY_TAG = "nest:body";
// The largest `inner` a line mail carries in its head (512 Ki, the Nest's `LINE_INNER_MAX_CHARS`) is the core's (`lineFits`).

/** The two tags whose receipt names the message id (`msg_ack`). */

export interface NestMailMux {
  joinRoom(roomId: string, handlers: MuxRoomHandlers): void;
  leaveRoom(roomId: string): void;
  sendToRoom(roomId: string, frame: Record<string, unknown>): boolean;
  isRoomJoined(roomId: string): boolean;
}

export interface NestReceiptSink {
  /** The Nest took it: clear like the device's own receipt, and it spreads from there. */
  nestReceipt(roomId: string, msgIds: string[], packetIds: string[]): void | Promise<void>;
  /** 5975: the Nest deleted it — nobody took it within 7 days: the trying of exactly these ends (0.80, the fifth source of the No). */
  nestUndeliverable(roomId: string, msgIds: string[], packetIds: string[]): void | Promise<void>;
}

/** A device id as the signed strings carry it: bare upper-case hex (both written forms agree). */

export function nestMailSignedData(nestId: string, from: string, id: string, innerSha256Hex: string): string {
  return mail<string>("mailSigned", { nestId, from, id, sha: innerSha256Hex });
}

/**
 * Option C (5975): the Nest keeps a mail and receipts it only when one of its
 * owner's devices took it. Until then it answers `held`; nobody took it
 * within 7 days → `undeliverable` (the mail is deleted). Both signed by the
 * Nest key in the receipt's shape — the core's (`answerSigned`).
 */
export type NestMailAnswer = "ack" | "held" | "undeliverable";

export function nestMailAnswerSignedData(kind: NestMailAnswer, id: string, from: string, nest: string, at: string): string {
  return mail<string>("answerSigned", { kind, id, from, nest, at });
}

/** 5975: which of the Nest's three answers a frame is — its head only; null for none. */
export function nestMailAnswerKind(msg: Record<string, unknown>): NestMailAnswer | null {
  return mail<NestMailAnswer | null>("answerKind", { msg: jt(msg) });
}

/** 5975: the light question for a held mail (id, sender and the packet's hash as proof, no body), sent instead of the whole mail. */
export function nestMailAskFrame(id: string, from: string, proof: string): Record<string, unknown> {
  return JSON.parse(mail<string>("askFrame", { id, from, proof })) as Record<string, unknown>;
}

/**
 * 5975 (option C, part C3): a mail my contact's Nest answered `held` — kept
 * there, not yet taken by one of their devices. Kept on this device until
 * the Nest's late receipt or its `undeliverable` comes, at most
 * {@link HELD_KEEP_MS}. The store is `nest-mail-held.ts` (6290: the chat's
 * „Sent" reads it).
 */
type Held = NestHeldMail;
/** The sender's queue lifetime (7 days trying + 7 lying, 0.80) — a held record older than that has no order left to clear. */
const HELD_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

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
function b64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** What a receipt for this packet clears — or null when nothing would. */
export function receiptIdsOf(tag: string, payload: string): { msgIds: string[]; packetIds: string[] } | null {
  const ids = mail<string | null>("receiptIds", { tag, payload });
  return ids === null ? null : JSON.parse(ids);
}

/** 7197: what a copy of a house post is known by (`send-withdraw.ts`). */
export interface HouseCopy { msgIds: string[]; house: HousePost }

/** 7197: a post of a house chat is taken back like a chat message, when its right ends (`send-withdraw.ts`). */
function housePostOf({ tag, payload, copyOf }: { tag: string; payload: string; copyOf?: HouseCopy }): HouseCopy | null {
  if (copyOf) return copyOf;
  if (tag !== "house_chat") return null;
  const { spaceId, post } = JSON.parse(payload) as Partial<HouseChatPacket>;
  if (!post || !spaceId) return null; // a reader asking for a file
  return { msgIds: [post.id], house: { spaceId, channelId: post.channelId, author: post.authorId } };
}

/**
 * 6259: whether a parked send was handed to the recipient's Nest shows in the
 * delivery probe — the missed messages of 9./10.12 were parked with no trace
 * of it. One line per peer and outcome per {@link HAND_LINE_MS}, content-free.
 */
const HAND_LINE_MS = 10 * 60_000;
const handLines = new Map<string, number>();
function handLine(peerId: string, way: "none" | "line" | "inbox", detail: string): void {
  const key = `${peerId}|${way}|${detail.startsWith("nest=") ? "" : detail}`;
  const t = Date.now();
  if (t - (handLines.get(key) ?? 0) < HAND_LINE_MS) return;
  handLines.set(key, t);
  logDiag("delivery", way === "none" ? "nest hand-over skipped" : "nest hand-over", `device=${shortId(peerId)} way=${way} ${detail}`);
}

/** The Nest of the person behind this pair-room peer — the anchor itself or a proven sibling. */
export function nestForPeer(peerId: string): ContactNest | null {
  if (!peerId) return null;
  const all = contactNests();
  const at = mail<number>("nestForPeer", {
    peer: peerId,
    nests: JSON.stringify(all.map(([anchor]) => ({ anchor, attested: getAttestedContactDevices(anchor).map((d) => d.deviceId) }))),
  });
  return at >= 0 ? all[at][1] : null;
}

interface Pending {
  roomId: string;
  nestId: string;
  msgIds: string[];
  packetIds: string[];
  at: number;
  /** 4353d: its transfer is still on the line — not forgotten, not sent twice. */
  running?: boolean;
}

/**
 * The mail route of one app run. `mux` is the shared signaling line, `sink`
 * the P2P manager.
 */
export function createNestMailRoute(deps: {
  mux: NestMailMux;
  sink: NestReceiptSink;
  now?: () => number;
  /** 4353d: the contact line — injected for the test; the app's by default. */
  line?: {
    isOpen(nest: ContactNest): boolean;
    send(nest: ContactNest, t: { id: string; head: string; body?: LineBody | null }): Promise<LineSendResult>;
  };
}) {
  const now = deps.now ?? (() => Date.now());
  const pending = new Map<string, Pending & { proof?: string }>();
  // 5975: the held mails, read once from this device's store and written on every change.
  const held = new Map<string, Held>();
  // A new app run asks at its first flush (askedAt 0): the late receipt may have come while it was closed.
  for (const h of readNestHeld()) if (h && typeof h.id === "string" && now() - (h.heldAt ?? 0) < HELD_KEEP_MS) held.set(h.id, { ...h, askedAt: 0 });
  const saveHeld = () => { writeNestHeld([...held.values()]); };
  // Read once the cards module is there (`offer` waits for it).
  const askMs = () => mail<{ askMs: number }>("limits").askMs;
  /** Frames waiting for their inbox room to be joined. */
  const waiting = new Map<string, Array<Record<string, unknown>>>();
  const idle = new Map<string, ReturnType<typeof setTimeout>>();
  let ownInbox: string | null = null;
  /** 5975 C6: the scenario's ear on my inbox (`probe`) — every frame there, before the route reads it. */
  const taps = new Set<(msg: Record<string, unknown>) => void>();

  const touch = (room: string) => {
    clearTimeout(idle.get(room));
    idle.set(room, setTimeout(() => {
      idle.delete(room);
      // 5975: a held mail's late receipt comes into my inbox — it stays joined while one waits.
      if (room === ownInbox && (pending.size || held.size || taps.size)) { touch(room); return; }
      deps.mux.leaveRoom(room);
      if (room === ownInbox) ownInbox = null;
    }, ROOM_IDLE_MS));
  };

  const flush = (room: string) => {
    const frames = waiting.get(room);
    if (!frames?.length) return;
    waiting.delete(room);
    for (const f of frames) deps.mux.sendToRoom(room, f);
  };

  const sendInto = (room: string, frame: Record<string, unknown>) => {
    touch(room);
    if (deps.mux.isRoomJoined(room) && deps.mux.sendToRoom(room, frame)) return;
    const list = waiting.get(room) ?? [];
    list.push(frame);
    waiting.set(room, list);
    deps.mux.joinRoom(room, {
      onJoined: () => flush(room),
      onLineOpen: () => flush(room),
      onSignal: () => { /* nothing comes back in someone else's inbox */ },
    });
  };

  const lineOf = async () => {
    if (deps.line) return deps.line;
    const m = await import("@/app/lib/nest/nest-contact-line");
    return { isOpen: m.contactNestLineOpen, send: (n: ContactNest, t: { id: string; head: string; body?: LineBody | null }) => m.sendToContactNest(n, t) };
  };

  /**
   * One of the Nest's three signed answers (5975): `ack` clears the order as
   * the device's own receipt would — also late, from a held record; `held`
   * moves the mail from the open list to the held store (the order keeps its
   * clock, the flush asks instead of sending); `undeliverable` ends the
   * order's trying.
   */
  async function onAck(me: string, msg: Record<string, unknown>): Promise<void> {
    await whenCards();
    const kind = nestMailAnswerKind(msg);
    if (!kind) return;
    const id = msg.id as string;
    // 5136f: the answer's fate in the probe (delivery) — P324 reads „taken".
    const note = (what: string) => logDiag("delivery", `nest answer ${kind} ${what}`, `id=${shortId(String(id))}`);
    const p = pending.get(id) ?? held.get(id);
    if (!p) { note("dropped reason=unknown-mail"); return; }
    if (!mail<boolean>("ackBody", { msg: jt(msg), nestId: p.nestId })) { note("dropped reason=body"); return; }
    const jwk = msg.jwk as JsonWebKey;
    let derived = "";
    try { derived = await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }); } catch { note("dropped reason=key"); return; }
    if (!sameDeviceId(derived, p.nestId)) { note("dropped reason=other-nest"); return; }
    let good = false;
    try {
      const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64ToBytes(msg.sig as string), enc.encode(nestMailAnswerSignedData(kind, id, me, p.nestId, msg.at as string)));
    } catch { good = false; }
    if (!good) { note("dropped reason=signature"); return; }
    if (!(pending.has(id) || held.has(id))) return;
    note("taken");
    if (kind === "held") {
      const open = pending.get(id);
      pending.delete(id);
      if (!held.has(id) && open?.proof) {
        held.set(id, { id, roomId: open.roomId, nestId: open.nestId, msgIds: open.msgIds, packetIds: open.packetIds, proof: open.proof, heldAt: now(), askedAt: now() });
        saveHeld();
      }
      return;
    }
    pending.delete(id);
    if (held.delete(id)) saveHeld();
    void copies().then((c) => c.forgetCopy("nest", `${p.nestId}|${id}`));
    if (kind === "ack") await deps.sink.nestReceipt(p.roomId, p.msgIds, p.packetIds);
    else await deps.sink.nestUndeliverable(p.roomId, p.msgIds, p.packetIds);
  }

  // 7218: the order's side knows which copies of a chat message lie outside (loaded late: it reads the queue).
  const copies = () => import("@/app/lib/send-withdraw");
  /** Noted before the mail leaves, so that a deletion at any moment finds it. */
  const noteHanded = async (nestId: string, id: string, inner: string, peerId: string, { msgIds, house }: { msgIds: string[]; house?: HousePost }) => {
    if (!msgIds.length) return;
    try { (await copies()).noteCopy({ way: "nest", key: `${nestId}|${id}`, secret: await withdrawKeyOf(inner), target: peerId, msgIds, ...(house ? { house } : {}) }); } catch { /* the mail goes all the same */ }
  };

  const listen = (me: string) => {
    const room = `inbox:${me}`;
    if (ownInbox === room && deps.mux.isRoomJoined(room)) { touch(room); return; }
    ownInbox = room;
    deps.mux.joinRoom(room, {
      onSignal: (msg) => {
        for (const tap of taps) { try { tap(msg as Record<string, unknown>); } catch { /* the scenario's own */ } }
        void onAck(me, msg as Record<string, unknown>);
      },
    });
    touch(room);
  };

  return {
    /** For tests and the probe: mails whose receipt is still out. */
    pendingCount: () => pending.size,
    /** 5975: mails a Nest holds for its owner, waiting for the late receipt. */
    heldCount: () => held.size,
    /**
     * 5975 C6 (scenario `connection.nest-mail-held`): one frame into a Nest's
     * inbox, my inbox joined; what comes into my inbox goes to `onAnswer` until
     * the returned stop. The route's own mails are not touched.
     */
    probe(nestId: string, frame: Record<string, unknown>, onAnswer: (msg: Record<string, unknown>) => void): () => void {
      const me = loadIdentity()?.deviceId;
      if (!me) return () => {};
      taps.add(onAnswer);
      listen(me);
      sendInto(`inbox:${nestId}`, frame);
      return () => { taps.delete(onAnswer); };
    },
    /**
     * Hands one packet to the Nest of the person behind `peerId`, when there
     * is one and the packet has a receipt to clear. `true` = handed (the
     * receipt is awaited), never a statement that the packet arrived.
     */
    async offer(args: {
      roomId: string; peerId: string; tag: string; payload: string;
      /** 4220bo: what the receipt clears, when the payload cannot say it (several frames). */
      receipt?: { msgIds: string[]; packetIds: string[] };
      /** 7197: the pieces of a house chat's medium — the payload cannot say whose they are either. */
      copyOf?: HouseCopy;
      /** 4353d: the body of a {@link NEST_BODY_TAG} mail — it goes only over the line. */
      body?: LineBody | null;
    }): Promise<boolean> {
      await whenCards();
      const nest = nestForPeer(args.peerId);
      if (!nest) {
        handLine(args.peerId, "none", "no Nest card of this person");
        // 6595c: no Nest — the sealed send goes to the relay mailbox beside the
        // live path; the queue goes on unchanged (the answer stays „not taken").
        void toRelayMailbox(args);
        return false;
      }
      const idsText = mail<string | null>("offerIds", { receipt: jt(args.receipt), tag: args.tag, payload: args.payload });
      if (idsText === null) return false;
      const ids = JSON.parse(idsText) as { msgIds: string[]; packetIds: string[] };
      if (ids.msgIds.some(isTakenBack)) return false; // 7218: deleted meanwhile
      const identity = loadIdentity();
      if (!identity) return false;
      const me = identity.deviceId;
      // Only a line of my own identity goes to a Nest — a profile in a house signs as itself, and lays it on the relay (7197).
      if (ownIdentityForRoom(args.roomId)?.deviceId !== me) { void toRelayMailbox(args); return false; }
      if (!mail<boolean>("offerMay", { me: jt(me), touch: requiresTouchToSign(identity), nestId: nest.nestId, roomId: args.roomId })) return false;
      const t = now();
      const stale = JSON.parse(mail<string>("pendingSweep", { now: t, pending: JSON.stringify([...pending].map(([id, p]) => ({ id, at: p.at, running: !!p.running }))) })) as string[];
      for (const id of stale) pending.delete(id);

      const inner = JSON.stringify({ tag: args.tag, payload: args.payload });
      const id = mail<string>("mailId", { roomId: args.roomId, inner });
      // 5975: the Nest holds this one — no bytes again; at most every ASK_MS the light
      // question, whose answer (held / ack / undeliverable) comes into my inbox.
      for (const [hid, h] of held) if (t - h.heldAt >= HELD_KEEP_MS) { held.delete(hid); saveHeld(); }
      const kept = held.get(id);
      if (kept) {
        if (t - kept.askedAt >= askMs()) {
          kept.askedAt = t;
          saveHeld();
          listen(me);
          sendInto(`inbox:${kept.nestId}`, nestMailAskFrame(id, me, kept.proof));
        }
        return true;
      }
      const had = pending.get(id);
      if (mail<boolean>("resendHold", { now: t, had: jt(had ? { running: !!had.running, at: had.at } : null) })) return true;

      let sig: string;
      const proof = hex(await sha256(inner));
      try {
        sig = await signData(getSigningKey(identity), nestMailSignedData(nest.nestId, me, id, proof));
      } catch {
        return false;
      }
      await noteHanded(nest.nestId, id, inner, args.peerId, housePostOf(args) ?? ids);
      if (ids.msgIds.some(isTakenBack)) return false;
      const { kty, crv, x, y } = identity.publicKeyJwk;
      const jwk = { kty, crv, x, y };
      const at = new Date(t).toISOString();
      const viaInbox = async (): Promise<boolean> => {
        if (args.body) return false; // a body never goes through the server
        // 5975: `hold: 1` inside the seal — this app takes `held` and the late receipt; a Nest from before ignores it.
        const body = enc.encode(JSON.stringify({ inner, sig, to: args.peerId, kind: args.tag, at, hold: 1 }));
        const blob = await encryptForRecipient(nest.nestId, nest.jwk, body.slice().buffer);
        const sealed = b64(new Uint8Array(await blob.arrayBuffer()));
        if (!mail<boolean>("inboxFits", { sealed: sealed.length })) return false;
        listen(me);
        sendInto(`inbox:${nest.nestId}`, { type: "nest_mail", v: 1, id, from: me, jwk, sealed });
        return true;
      };

      // 4353d: the line — for a body always, for a small mail when it stands already.
      const line = mail<boolean>("lineFits", { hasLine: !!nest.line, innerLen: inner.length }) ? await lineOf() : null;
      const way = mail<string>("way", { line: !!line, open: !!line && !args.body && line.isOpen(nest), body: !!args.body });
      if (line && way === "line") {
        const entry: Pending & { proof: string } = { roomId: args.roomId, nestId: nest.nestId, msgIds: ids.msgIds, packetIds: ids.packetIds, at: t, running: true, proof };
        pending.set(id, entry);
        const head = JSON.stringify({ type: "nest_mail", v: 2, id, from: me, jwk, inner, sig, to: args.peerId, kind: args.tag, at, hold: 1 });
        handLine(args.peerId, "line", `nest=${shortId(nest.nestId)}`);
        void (async () => {
          const r = await line.send(nest, { id, head, body: args.body ?? null }).catch((): LineSendResult => ({ ok: false, why: "error" }));
          entry.running = false;
          entry.at = now();
          if (r.ok && r.extra && typeof r.extra === "object") { await onAck(me, r.extra as Record<string, unknown>); return; }
          // Not taken over the line: a small mail tries the inbox after all; a body waits.
          if (!(await viaInbox())) pending.delete(id);
        })();
        return true;
      }
      if (way === "none") { handLine(args.peerId, "none", "no way to the Nest"); return false; }
      pending.set(id, { roomId: args.roomId, nestId: nest.nestId, msgIds: ids.msgIds, packetIds: ids.packetIds, at: t, proof });
      if (!(await viaInbox())) { pending.delete(id); handLine(args.peerId, "none", "too large for the inbox"); return false; }
      handLine(args.peerId, "inbox", `nest=${shortId(nest.nestId)}`);
      return true;
    },
  };
}

export type NestMailRoute = ReturnType<typeof createNestMailRoute>;

/**
 * 6595c (Aras 6583o): a person without a Nest card — lay the send, sealed to
 * the recipient device, on the relay mailbox (`relay-mailbox.ts`). The same
 * item as a Nest mail, signed with the recipient device in the Nest's place,
 * so the pickup checks it the way it checks a Nest mail. Only what the Nest
 * would have taken: a packet with a receipt to clear, never a body (a file
 * above 8 MiB stays with the sender), and only for an identity that signs
 * without a touch. Never throws; the queue goes on whatever happens.
 */
async function toRelayMailbox(args: { roomId: string; peerId: string; tag: string; payload: string; receipt?: { msgIds: string[]; packetIds: string[] }; copyOf?: HouseCopy; body?: LineBody | null }): Promise<void> {
  try {
    if (args.body) return;
    const idsText = mail<string | null>("offerIds", { receipt: jt(args.receipt), tag: args.tag, payload: args.payload });
    if (idsText === null) return;
    const ids = JSON.parse(idsText) as { msgIds: string[]; packetIds: string[] };
    if (ids.msgIds.some(isTakenBack)) return;
    // 7197: as the identity of this line — in a house most members stand under a profile of their own.
    const identity = ownIdentityForRoom(args.roomId);
    if (!identity) return;
    const me = identity.deviceId;
    if (!mail<boolean>("offerMay", { me: jt(me), touch: requiresTouchToSign(identity), nestId: args.peerId, roomId: args.roomId })) return;
    const { getLearnedIdentityKey } = await import("@/app/lib/learned-identity-keys");
    const peerJwk = getLearnedIdentityKey(args.peerId)
      ?? await (await import("@/app/lib/space-member-bundles")).learnKeyFromRoster(args.peerId);
    if (!peerJwk?.x || !peerJwk?.y) { handLine(args.peerId, "none", "relay mailbox: no key of this device"); return; }
    const inner = JSON.stringify({ tag: args.tag, payload: args.payload });
    const id = mail<string>("mailId", { roomId: args.roomId, inner });
    const sig = await signData(getSigningKey(identity), nestMailSignedData(args.peerId, me, id, hex(await sha256(inner))));
    const { kty, crv, x, y } = identity.publicKeyJwk;
    const { depositRelayMail } = await import("@/app/lib/relay-mailbox");
    await depositRelayMail({
      peerId: args.peerId,
      peerJwk,
      mailId: id,
      receipts: [...ids.msgIds, ...ids.packetIds],
      ...(housePostOf(args) ?? { msgIds: ids.msgIds }),
      secret: await withdrawKeyOf(inner),
      item: { id, from: me, jwk: { kty, crv, x, y }, inner, sig, to: args.peerId, kind: args.tag, at: new Date().toISOString() },
    });
  } catch {
    /* the queue goes on as before */
  }
}
