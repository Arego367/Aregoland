/**
 * The line between my device and a CONTACT's Nest — the app's half (cover
 * 4353 part 2, plan 4332 part 5; the Nest's half and the full wire are in
 * `daemon/nest/nest-contact-line.js`, and `tests/nest-contact-line.smoke.mjs`
 * runs this half against that one).
 *
 * WHO. A contact's Nest is reached as one of their devices would be: the
 * contact's card (`nest-card.ts`) carries the Nest's id, key and, since 4353b,
 * its contact-line key. From that key both sides derive the pair room
 * (`ncl:` + hash, the same form as every mesh room — so the app's own
 * {@link DeviceSyncMesh} meets the Nest's werift mesh), the knock proof and the
 * piece seal. Without the card there is no room to name and no knock to prove.
 *
 * HOW IT OPENS. I knock in the Nest's inbox (`nest_line_knock`, HMAC with the
 * line key, signed by my identity key) and join the room; the Nest joins after
 * a good knock, and the smaller id makes the offer. The other way (my contact's
 * Nest brings me something, part 6): the Nest knocks in MY inbox, and
 * {@link answerNestLineKnock} opens the room only for a Nest whose card I hold
 * and only under exactly that card's key.
 *
 * WHAT GOES. Transfers — a head and a body of any size, in sealed pieces with
 * resume and a receiver-signed receipt ({@link createLineTransfers}). Pieces go
 * only over a direct channel (or TURN, which the ICE list of the mesh carries,
 * `turn-credentials.ts` — the relay of cover 4333): never over the server's
 * relay path.
 */

import { loadIdentity, getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { DeviceSyncMesh } from "@/app/lib/device-sync-mesh";
import { getSignalingMux } from "@/app/lib/signaling-mux";
import { contactNests, nestCardReady, sameDeviceId, type ContactNest } from "@/app/lib/nest/nest-card";
import { logDiag } from "@/app/lib/diagnostics";

export const LINE_ROOM_PREFIX = "ncl:";
export const PIECE_BYTES = 192 * 1024;
export const WINDOW = 8;
export const ACK_EVERY = 4;
export const HEAD_MAX_CHARS = 1024 * 1024;
export const KNOCK_SKEW_MS = 10 * 60_000;
export const REPLY_TIMEOUT_MS = 20_000;
export const IDLE_TIMEOUT_MS = 30_000;
export const DONE_TIMEOUT_MS = 5 * 60_000;
export const OPEN_WAIT_MS = 45_000;
/** A line without traffic for this long is let go (its room left). */
export const LINE_IDLE_MS = 10 * 60_000;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/;
const KID_RE = /^[A-Za-z0-9_-]{22}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

const enc = new TextEncoder();
const dec = new TextDecoder();
const idHex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function sha256hexOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
export const sha256hexText = (text: string) => sha256hexOf(enc.encode(text));

async function hkdfBits(lineKey: string, info: string): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey("raw", enc.encode(lineKey), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode(`aregoland-nest-contact-line/v1|${info}`) }, base, 256,
  ));
}

export interface LineDerived { channelId: string; sealKey: CryptoKey; knockKey: CryptoKey }

export async function deriveLine(lineKey: string): Promise<LineDerived> {
  const channelId = b64url(await hkdfBits(lineKey, "channel")).slice(0, 32);
  const sealKey = await crypto.subtle.importKey("raw", await hkdfBits(lineKey, "seal"), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  const knockKey = await crypto.subtle.importKey("raw", await hkdfBits(lineKey, "knock"), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return { channelId, sealKey, knockKey };
}

/**
 * 5146: the id a v2 knock names for the key it is made under — the Nest keeps
 * one key per contact and finds it by this id (`daemon/nest/nest-contact-line.js` `lineKid`).
 */
export async function lineKid(lineKey: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`aregoland/nest-line-kid/v1|${lineKey}`)))).slice(0, 22);
}

export function knockSignedData(to: string, from: string, at: string, kid: string | null = null): string {
  if (kid) return `aregoland/nest-line-knock/v2|${idHex(to)}|${idHex(from)}|${kid}|${at}`;
  return `aregoland/nest-line-knock/v1|${idHex(to)}|${idHex(from)}|${at}`;
}
export function frameAad(sender: string, receiver: string): string {
  return `aregoland/nest-line-frame/v1|${idHex(sender)}|${idHex(receiver)}`;
}
export function receiptSignedData(r: { id: string; sha: string; size: number; headSha: string; sender: string; receiver: string; at: string }): string {
  return `aregoland/nest-line-receipt/v1|${r.id}|${r.sha}|${r.size}|${r.headSha}|${idHex(r.sender)}|${idHex(r.receiver)}|${r.at}`;
}

async function verifyEc(jwk: JsonWebKey, sig: string, data: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64(sig), enc.encode(data));
  } catch {
    return false;
  }
}

/** Signs as this device — null when its key needs a touch (no silent line then). */
async function signAsMe(data: string): Promise<string | null> {
  const identity = loadIdentity();
  if (!identity || requiresTouchToSign(identity)) return null;
  try { return await signData(getSigningKey(identity), data); } catch { return null; }
}

export interface NestLineKnock {
  type: "nest_line_knock"; v: 1 | 2; from: string; to: string;
  /** 5146: v2 only — the id of the line key the knock is made under ({@link lineKid}). */
  kid?: string;
  jwk: { kty: string; crv: string; x: string; y: string }; at: string; proof: string; sig: string;
  /**
   * 4896: a door, when the knocking Nest's card is not mine to hold — sealed to
   * me and signed by its author's device (`nest-carry-receive.ts` openNestDoor).
   */
  door?: { from: string; jwk: { kty?: string; crv?: string; x: string; y: string }; sealed: string };
}

/**
 * My knock for `to` (a contact's Nest). Null when this device cannot sign
 * silently. 5146: with `kid` (the card's key's id) a v2 knock — what a Nest
 * keeping one key per contact takes.
 */
export async function buildKnock(to: string, knockKey: CryptoKey, now = Date.now(), kid: string | null = null): Promise<NestLineKnock | null> {
  const identity = loadIdentity();
  if (!identity?.deviceId) return null;
  const at = new Date(now).toISOString();
  const data = knockSignedData(to, identity.deviceId, at, kid);
  const proof = b64(new Uint8Array(await crypto.subtle.sign("HMAC", knockKey, enc.encode(data))));
  const sig = await signAsMe(`${data}|${proof}`);
  if (!sig) return null;
  const { kty, crv, x, y } = identity.publicKeyJwk as { kty: string; crv: string; x: string; y: string };
  return kid
    ? { type: "nest_line_knock", v: 2, from: identity.deviceId, to, kid, jwk: { kty, crv, x, y }, at, proof, sig }
    : { type: "nest_line_knock", v: 1, from: identity.deviceId, to, jwk: { kty, crv, x, y }, at, proof, sig };
}

/**
 * A knock that came into MY inbox: it must be from a Nest whose card I hold,
 * proven with that card's line key and signed by that card's Nest key.
 */
export async function checkNestKnock(
  msg: unknown, ownId: string, now = Date.now(),
): Promise<{ ok: true; nest: ContactNest; door?: { author: string; space: string } } | { ok: false; why: string }> {
  await nestCardReady(); // 4459g: the device id compare is the core's
  const m = msg as Partial<NestLineKnock> | null;
  if (!m || m.type !== "nest_line_knock" || (m.v !== 1 && m.v !== 2)) return { ok: false, why: "form" };
  if (m.v === 2 && (typeof m.kid !== "string" || !KID_RE.test(m.kid))) return { ok: false, why: "form" };
  if (typeof m.from !== "string" || !DEVICE_RE.test(m.from) || typeof m.to !== "string" || !sameDeviceId(m.to, ownId)) return { ok: false, why: "to" };
  if (typeof m.at !== "string" || !Number.isFinite(Date.parse(m.at)) || Math.abs(now - Date.parse(m.at)) > KNOCK_SKEW_MS) return { ok: false, why: "time" };
  if (typeof m.proof !== "string" || typeof m.sig !== "string" || !m.jwk) return { ok: false, why: "form" };
  let nest: ContactNest | undefined = contactNests().map(([, n]) => n).find((n) => sameDeviceId(n.nestId, m.from as string) && n.line);
  // 4896: no card of this Nest here — a door from a house member may open its line, for that member's house copy only.
  let door: { author: string; space: string } | undefined;
  if (!nest?.line && m.door) {
    const me = loadIdentity();
    const { openNestDoor } = await import("@/app/lib/nest/nest-carry-receive");
    const opened = me && sameDeviceId(me.deviceId, ownId) ? await openNestDoor(m.door, { from: m.from, jwk: m.jwk }, me).catch(() => null) : null;
    if (!opened) return { ok: false, why: "door" };
    nest = { nestId: opened.nestId, jwk: opened.jwk, at: opened.line.at, line: opened.line };
    door = { author: opened.author, space: opened.space };
  }
  if (!nest?.line) return { ok: false, why: "no-card" };
  if (m.jwk.x !== nest.jwk.x || m.jwk.y !== nest.jwk.y) return { ok: false, why: "jwk" };
  // 5146: a v2 knock names the id of exactly the key of the card I hold.
  if (m.v === 2 && m.kid !== (await lineKid(nest.line.key))) return { ok: false, why: "kid" };
  const data = knockSignedData(m.to, m.from, m.at, m.v === 2 ? m.kid as string : null);
  const { knockKey } = await derivedFor(nest.line.key);
  let proven = false;
  try { proven = await crypto.subtle.verify("HMAC", knockKey, unb64(m.proof), enc.encode(data)); } catch { proven = false; }
  if (!proven) return { ok: false, why: "proof" };
  try {
    if (!sameDeviceId(await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: nest.jwk.x, y: nest.jwk.y }), nest.nestId)) return { ok: false, why: "jwk" };
  } catch {
    return { ok: false, why: "jwk" };
  }
  if (!(await verifyEc(nest.jwk, m.sig, `${data}|${m.proof}`))) return { ok: false, why: "signature" };
  return door ? { ok: true, nest, door } : { ok: true, nest };
}

export async function sealFrame(sealKey: CryptoKey, sender: string, receiver: string, obj: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(frameAad(sender, receiver)) }, sealKey, enc.encode(JSON.stringify(obj)),
  ));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return b64(out);
}

export async function openFrame(sealKey: CryptoKey, sender: string, receiver: string, raw: string): Promise<Record<string, unknown> | null> {
  try {
    const bytes = unb64(raw);
    if (bytes.length < 29) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: enc.encode(frameAad(sender, receiver)) }, sealKey, bytes.subarray(12),
    );
    const obj = JSON.parse(dec.decode(plain));
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** A body to send: its size and hash up front, read piece by piece. */
export interface LineBody {
  size: number;
  sha: string;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A Blob as a body (read by `slice`, never whole). */
export function blobBody(blob: Blob, sha: string): LineBody {
  return {
    size: blob.size,
    sha,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
  };
}

/** Where received bodies grow. `open` answers the bytes held already (resume). */
export interface LineBodies {
  open(peerId: string, id: string, meta: { size: number; sha: string; headSha: string }): number | Promise<number>;
  append(peerId: string, id: string, bytes: Uint8Array): void | Promise<void>;
  finish(peerId: string, id: string): Promise<{ sha: string; blob: Blob }>;
  drop(peerId: string, id: string): void;
}

/**
 * Received bodies in this run's memory, as Blob parts (no single big buffer).
 * Resume holds while the app runs.
 */
export function createMemoryBodies(): LineBodies {
  const held = new Map<string, { meta: { size: number; sha: string; headSha: string }; parts: Blob[]; got: number }>();
  const k = (p: string, id: string) => `${idHex(p)}|${id}`;
  return {
    open(peerId, id, meta) {
      const had = held.get(k(peerId, id));
      if (had && had.meta.size === meta.size && had.meta.sha === meta.sha && had.meta.headSha === meta.headSha) return had.got;
      held.set(k(peerId, id), { meta, parts: [], got: 0 });
      return 0;
    },
    append(peerId, id, bytes) {
      const h = held.get(k(peerId, id));
      if (!h) return;
      h.parts.push(new Blob([bytes.slice().buffer]));
      h.got += bytes.length;
    },
    async finish(peerId, id) {
      const h = held.get(k(peerId, id));
      const blob = new Blob(h?.parts ?? []);
      const { sha256HexOfBlob } = await import("@/app/lib/sha256-stream");
      return { sha: await sha256HexOfBlob(blob), blob };
    },
    drop(peerId, id) { held.delete(k(peerId, id)); },
  };
}

export type LineVerdict = { ok: true; extra?: unknown } | { ok: false; why: string };
export type LineSendResult = { ok: true; receipt: { at: string; sig: string }; extra: unknown } | { ok: false; why: string };
export interface LineIncoming { peerId: string; id: string; head: string; body: { blob: Blob }; size: number; sha: string }

/** The transfer engine — the same protocol as the Nest's `createLineTransfers`. */
export function createLineTransfers(deps: {
  me: string;
  sealKey: CryptoKey;
  sendRaw: (peerId: string, raw: string) => boolean | Promise<boolean>;
  peerJwk: (peerId: string) => JsonWebKey | null | Promise<JsonWebKey | null>;
  bodies: LineBodies;
  onTransfer: (t: LineIncoming) => Promise<LineVerdict>;
  mayTake?: (peerId: string, size: number) => boolean | Promise<boolean>;
  sign?: (data: string) => Promise<string | null>;
  /** The key the receipts are signed with (named in them, 4353f) — this device's by default. */
  ownJwk?: () => JsonWebKey | null;
  now?: () => number;
  replyMs?: number; idleMs?: number; doneMs?: number;
}) {
  const now = deps.now ?? (() => Date.now());
  const sign = deps.sign ?? signAsMe;
  const replyMs = deps.replyMs ?? REPLY_TIMEOUT_MS;
  const idleMs = deps.idleMs ?? IDLE_TIMEOUT_MS;
  const doneMs = deps.doneMs ?? DONE_TIMEOUT_MS;
  interface In { id: string; size: number; sha: string; head: string; headSha: string; got: number; pieces: number; chain: Promise<void> }
  const incoming = new Map<string, In>();
  const doneCache = new Map<string, { sha: string; frame: Record<string, unknown> }>();
  const outgoing = new Map<string, (m: Record<string, unknown>) => void>();
  const out = async (peerId: string, obj: Record<string, unknown>) => deps.sendRaw(peerId, await sealFrame(deps.sealKey, deps.me, peerId, obj));

  const finishIncoming = async (peerId: string, key: string, st: In) => {
    const { sha, blob } = await deps.bodies.finish(peerId, st.id);
    if (sha !== st.sha) {
      deps.bodies.drop(peerId, st.id);
      incoming.delete(key);
      await out(peerId, { t: "refuse", id: st.id, why: "hash" });
      return;
    }
    let verdict: LineVerdict;
    try { verdict = await deps.onTransfer({ peerId, id: st.id, head: st.head, body: { blob }, size: st.size, sha }); } catch { verdict = { ok: false, why: "handler" }; }
    deps.bodies.drop(peerId, st.id);
    incoming.delete(key);
    if (!verdict.ok) { await out(peerId, { t: "refuse", id: st.id, why: String(verdict.why).slice(0, 40) }); return; }
    const at = new Date(now()).toISOString();
    const sig = await sign(receiptSignedData({ id: st.id, sha, size: st.size, headSha: st.headSha, sender: peerId, receiver: deps.me, at }));
    if (!sig) { await out(peerId, { t: "refuse", id: st.id, why: "sign" }); return; }
    const own = (deps.ownJwk ?? (() => loadIdentity()?.publicKeyJwk ?? null))();
    const jwk = own ? { kty: own.kty, crv: own.crv, x: own.x, y: own.y } : undefined;
    const frame: Record<string, unknown> = { t: "done", id: st.id, receipt: { at, sig, ...(jwk ? { jwk } : {}) }, ...(verdict.extra ? { extra: verdict.extra } : {}) };
    doneCache.set(key, { sha, frame });
    if (doneCache.size > 500) doneCache.delete(doneCache.keys().next().value as string);
    await out(peerId, frame);
  };

  const onOffer = async (peerId: string, m: Record<string, unknown>) => {
    const id = String(m.id);
    const key = `${peerId}|${id}`;
    const size = m.size as number;
    if (!ID_RE.test(id) || !Number.isSafeInteger(size) || size < 0 || !SHA_RE.test(String(m.sha))
      || typeof m.head !== "string" || m.head.length > HEAD_MAX_CHARS) {
      await out(peerId, { t: "refuse", id: id.slice(0, 80), why: "form" });
      return;
    }
    const sha = String(m.sha);
    const cached = doneCache.get(key);
    if (cached && cached.sha === sha) { await out(peerId, cached.frame); return; }
    const headSha = await sha256hexText(m.head);
    // The same transfer offered again (the sender broke off and came back):
    // let the pieces still on their way settle, then go on from there.
    const running = incoming.get(key);
    if (running) {
      await running.chain.catch(() => {});
      if (incoming.get(key) === running && running.sha === sha && running.size === size && running.headSha === headSha) {
        await out(peerId, { t: "need", id, from: running.got });
        return;
      }
      incoming.delete(key);
    }
    if (deps.mayTake && !(await deps.mayTake(peerId, size))) { await out(peerId, { t: "refuse", id, why: "full" }); return; }
    const have = await deps.bodies.open(peerId, id, { size, sha, headSha });
    const st: In = { id, size, sha, head: m.head, headSha, got: have, pieces: 0, chain: Promise.resolve() };
    incoming.set(key, st);
    if (have === size) { st.chain = st.chain.then(() => finishIncoming(peerId, key, st)); return; }
    await out(peerId, { t: "need", id, from: have });
  };

  const onPiece = (peerId: string, m: Record<string, unknown>) => {
    const key = `${peerId}|${String(m.id)}`;
    const st = incoming.get(key);
    if (!st || typeof m.d !== "string") return;
    const d = m.d;
    st.chain = st.chain.then(async () => {
      if (incoming.get(key) !== st) return;
      if (m.at !== st.got) { await out(peerId, { t: "need", id: st.id, from: st.got }); return; }
      const bytes = unb64(d);
      if (!bytes.length || bytes.length > PIECE_BYTES || st.got + bytes.length > st.size) {
        deps.bodies.drop(peerId, st.id);
        incoming.delete(key);
        await out(peerId, { t: "refuse", id: st.id, why: "size" });
        return;
      }
      await deps.bodies.append(peerId, st.id, bytes);
      st.got += bytes.length;
      st.pieces++;
      if (st.got === st.size) { await out(peerId, { t: "ack", id: st.id, upto: st.got }); await finishIncoming(peerId, key, st); return; }
      if (st.pieces % ACK_EVERY === 0) await out(peerId, { t: "ack", id: st.id, upto: st.got });
    }).catch(() => { /* the sender resumes */ });
  };

  const takeOne = async (raw: string, peerId: string): Promise<boolean> => {
    const m = await openFrame(deps.sealKey, peerId, deps.me, raw);
    if (!m || typeof m.t !== "string" || typeof m.id !== "string") return false;
    if (m.t === "offer") { void onOffer(peerId, m).catch(() => { /* the sender asks again */ }); return true; }
    if (m.t === "piece") { onPiece(peerId, m); return true; }
    outgoing.get(`${peerId}|${m.id}`)?.(m);
    return true;
  };
  // Frames of one peer are opened in the order they came (decryption is async).
  const order = new Map<string, Promise<boolean>>();

  return {
    take(raw: string, peerId: string): Promise<boolean> {
      const run = (order.get(peerId) ?? Promise.resolve(true)).then(() => takeOne(raw, peerId)).catch(() => false);
      order.set(peerId, run);
      return run;
    },
    /** One transfer to `peerId`. The receipt must be signed by `peerJwk(peerId)`. */
    async send(peerId: string, t: { id: string; head: string; body?: LineBody | null }): Promise<LineSendResult> {
      const key = `${peerId}|${t.id}`;
      if (outgoing.has(key)) return { ok: false, why: "busy" };
      const headSha = await sha256hexText(t.head);
      const size = t.body?.size ?? 0;
      const sha = t.body?.sha ?? await sha256hexText("");
      const box: Record<string, unknown>[] = [];
      let wake: (() => void) | null = null;
      outgoing.set(key, (m) => { box.push(m); wake?.(); });
      const next = (ms: number) => new Promise<Record<string, unknown> | null>((resolve) => {
        if (box.length) { resolve(box.shift() ?? null); return; }
        const timer = setTimeout(() => { wake = null; resolve(null); }, ms);
        wake = () => { clearTimeout(timer); wake = null; resolve(box.shift() ?? null); };
      });
      try {
        if (!(await out(peerId, { t: "offer", id: t.id, size, sha, head: t.head }))) return { ok: false, why: "no-line" };
        let m = await next(replyMs);
        let acked = 0;
        let offset = 0;
        // Pieces only after THIS offer's answer: a late ack of an earlier try says nothing yet.
        let started = false;
        for (;;) {
          if (!m) return { ok: false, why: "timeout" };
          if (m.t === "refuse") return { ok: false, why: String(m.why ?? "refused") };
          if (m.t === "done") {
            const jwk = await deps.peerJwk(peerId);
            const r = m.receipt as { at?: unknown; sig?: unknown } | undefined;
            if (!jwk || !r || typeof r.at !== "string" || typeof r.sig !== "string"
              || !(await verifyEc(jwk, r.sig, receiptSignedData({ id: t.id, sha, size, headSha, sender: deps.me, receiver: peerId, at: r.at })))) {
              return { ok: false, why: "receipt" };
            }
            return { ok: true, receipt: { at: r.at, sig: r.sig }, extra: m.extra ?? null };
          }
          if (m.t === "need" && Number.isSafeInteger(m.from) && (m.from as number) >= 0 && (m.from as number) <= size) { offset = m.from as number; acked = offset; started = true; }
          if (m.t === "ack" && started && Number.isSafeInteger(m.upto) && (m.upto as number) > acked) acked = m.upto as number;
          while (started && offset < size && offset - acked < WINDOW * PIECE_BYTES && t.body) {
            const len = Math.min(PIECE_BYTES, size - offset);
            const bytes = await t.body.read(offset, len);
            if (!bytes || bytes.length !== len) return { ok: false, why: "read" };
            if (!(await out(peerId, { t: "piece", id: t.id, at: offset, d: b64(bytes) }))) return { ok: false, why: "no-line" };
            offset += len;
          }
          m = await next(offset >= size && acked >= size ? doneMs : idleMs);
        }
      } finally {
        outgoing.delete(key);
      }
    },
    incomingCount: () => incoming.size,
  };
}

export type LineTransfers = ReturnType<typeof createLineTransfers>;

// ── The lines of this app run ───────────────────────────────────────────────

const derivedCache = new Map<string, Promise<LineDerived>>();
function derivedFor(lineKey: string): Promise<LineDerived> {
  let d = derivedCache.get(lineKey);
  if (!d) { d = deriveLine(lineKey); derivedCache.set(lineKey, d); }
  return d;
}

interface OpenLine {
  nest: ContactNest;
  /**
   * 4896: opened through doors, not a card — the authors whose house copy it
   * may bring; `null` when a card of the Nest opened it (no such bound).
   */
  doors: Set<string> | null;
  mesh: DeviceSyncMesh;
  engine: LineTransfers;
  at: number;
  idle: ReturnType<typeof setTimeout> | null;
  waiters: Array<() => void>;
}

const lines = new Map<string, OpenLine>(); // `${nestId}|${lineKey}`

/**
 * 4353f: what a contact's Nest hands me over the line — a `nest_carry` frame
 * (sealed and signed by the contact's own device, never by its Nest), with a
 * body of any size when it carries a `nest:body` packet. It runs through
 * `handleNestCarry` exactly as from the inbox; its signed `nest_carry_ack`
 * rides back as the line receipt's `extra` (the Nest's carrier takes it as
 * from the inbox). Anything else is refused.
 */
export async function takeFromNestLine(t: LineIncoming & { nestId: string; door?: { authors: string[] } | null }): Promise<LineVerdict> {
  let frame: Record<string, unknown> | null = null;
  try { frame = JSON.parse(t.head) as Record<string, unknown>; } catch { frame = null; }
  if (!frame || frame.type !== "nest_carry") return { ok: false, why: "unknown" };
  const { handleNestCarry } = await import("@/app/lib/nest/nest-carry-receive");
  let ack: Record<string, unknown> | null = null;
  const outcome = await handleNestCarry(frame, {
    viaNest: t.nestId,
    body: t.size > 0 ? { blob: t.body.blob, sha: t.sha } : null,
    door: t.door ?? null,
    send: (_carrier, f) => { ack = f; },
  });
  if (outcome !== "filed") return { ok: false, why: outcome };
  // Filed, but this device could not sign without a touch: the order stays, the line's own receipt clears it later.
  if (!ack) return { ok: false, why: "no-receipt" };
  return { ok: true, extra: ack };
}

let incomingHandler: ((t: LineIncoming & { nestId: string; door?: { authors: string[] } | null }) => Promise<LineVerdict>) = takeFromNestLine;

/** For the test: another handler of what a Nest hands over the line. */
export function setNestLineHandler(fn: typeof incomingHandler | null): void {
  incomingHandler = fn ?? takeFromNestLine;
}

function armIdle(l: OpenLine, key: string): void {
  l.at = Date.now();
  if (l.idle) clearTimeout(l.idle);
  l.idle = setTimeout(() => {
    if (l.engine.incomingCount() > 0) { armIdle(l, key); return; }
    l.mesh.stop();
    lines.delete(key);
  }, LINE_IDLE_MS);
}

async function lineFor(nest: ContactNest, door?: { author: string }): Promise<OpenLine | null> {
  await nestCardReady(); // 4459g: the frames' sender check is the core's
  const me = loadIdentity()?.deviceId;
  if (!me || !nest.line) return null;
  const key = `${nest.nestId}|${nest.line.key}`;
  const mark = (l: OpenLine): OpenLine => {
    if (!door) l.doors = null;
    else if (l.doors) l.doors.add(door.author);
    return l;
  };
  const had = lines.get(key);
  if (had) { armIdle(had, key); return mark(had); }
  const d = await derivedFor(nest.line.key);
  const again = lines.get(key);
  if (again) return mark(again);
  let l: OpenLine | null = null;
  const mesh = new DeviceSyncMesh({
    onFrame: (raw, from) => { if (l && sameDeviceId(from, nest.nestId)) { armIdle(l, key); void l.engine.take(raw, from); } },
    onPeerReachable: () => { for (const w of l?.waiters.splice(0) ?? []) w(); },
  }, LINE_ROOM_PREFIX);
  const engine = createLineTransfers({
    me,
    sealKey: d.sealKey,
    // Pieces only over a direct channel (or TURN) — never the server's relay path.
    sendRaw: async (peerId, raw) => mesh.hasDirectChannel(peerId) && await mesh.sendToPaced(peerId, raw),
    peerJwk: () => nest.jwk,
    bodies: createMemoryBodies(),
    onTransfer: async (t) => incomingHandler({ ...t, nestId: nest.nestId, door: l?.doors ? { authors: [...l.doors] } : null }),
  });
  l = { nest, doors: door ? new Set([door.author]) : null, mesh, engine, at: Date.now(), idle: null, waiters: [] };
  lines.set(key, l);
  mesh.start(d.channelId, me);
  await mesh.setPeers([nest.nestId]);
  armIdle(l, key);
  return l;
}

/** 4353d: does a direct channel to this contact's Nest stand right now? */
export function contactNestLineOpen(nest: ContactNest): boolean {
  if (!nest.line) return false;
  const l = lines.get(`${nest.nestId}|${nest.line.key}`);
  return !!l && l.mesh.hasDirectChannel(nest.nestId);
}

/** Sends one frame into `inbox:<target>` over the shared line (joined only for it). */
function knockInto(target: string, frame: Record<string, unknown>): void {
  const mux = getSignalingMux();
  const room = `inbox:${target}`;
  const send = () => {
    mux.sendToRoom(room, frame);
    setTimeout(() => { if (room !== `inbox:${loadIdentity()?.deviceId ?? ""}`) mux.leaveRoom(room); }, 5_000);
  };
  if (mux.isRoomJoined(room)) { send(); return; }
  mux.joinRoom(room, { onJoined: send, onSignal: () => { /* nothing comes back in someone else's inbox */ } });
}

/** Waits until the channel to the Nest is direct, or `ms` passed. */
async function waitOpen(l: OpenLine, ms: number): Promise<boolean> {
  if (l.mesh.hasDirectChannel(l.nest.nestId)) return true;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    l.waiters.push(() => { clearTimeout(timer); resolve(); });
  });
  return l.mesh.hasDirectChannel(l.nest.nestId);
}

/**
 * Opens (or reuses) the line to a contact's Nest and sends one transfer over
 * it. `{ ok: false, why: 'no-card' }` when the card carries no line part —
 * the caller keeps its other ways (the inbox mail, 4220az).
 */
export async function sendToContactNest(
  nest: ContactNest,
  t: { id: string; head: string; body?: LineBody | null },
  opts: { openWaitMs?: number } = {},
): Promise<LineSendResult> {
  if (!nest.line) return { ok: false, why: "no-card" };
  const l = await lineFor(nest);
  if (!l) return { ok: false, why: "no-identity" };
  if (!l.mesh.hasDirectChannel(nest.nestId)) {
    // 5146: v2 — the Nest finds my key (one per contact) by its id.
    const knock = await buildKnock(nest.nestId, (await derivedFor(nest.line.key)).knockKey, Date.now(), await lineKid(nest.line.key));
    if (!knock) return { ok: false, why: "no-sign" };
    knockInto(nest.nestId, knock as unknown as Record<string, unknown>);
    if (!(await waitOpen(l, opts.openWaitMs ?? OPEN_WAIT_MS))) {
      logDiag("sync", "nest line not open", `nest=${idHex(nest.nestId).slice(0, 8)}`);
      return { ok: false, why: "no-line" };
    }
  }
  return l.engine.send(nest.nestId, t);
}

/**
 * A `nest_line_knock` in my inbox: a contact's Nest wants to bring me
 * something. Opens the room only for a Nest whose card I hold (4353f decides
 * what it may bring). `true` when the knock held.
 */
export async function answerNestLineKnock(msg: unknown): Promise<boolean> {
  const me = loadIdentity()?.deviceId;
  if (!me) return false;
  const r = await checkNestKnock(msg, me);
  if (!r.ok) { logDiag("sync", "nest line knock dropped", r.why); return false; }
  return !!(await lineFor(r.nest, r.door));
}

/**
 * 6267: a guest's claim of a place on a contact's Nest over that Nest's line —
 * the way for a Nest whose address this device cannot reach (a hosted Nest,
 * a home Nest seen from another network). The owner's card (which travels to
 * me as their contact) names the Nest and its line key; the claim goes as one
 * transfer, head `{ k: 'place-claim', v: 1, id, tag, b }` (b = the body
 * sealed with the claim's key), and the Nest runs the same claim as at its
 * address (`daemon/nest/byte-server.js` `claimOverLine`, Nest 1.95+). Its
 * answer rides back as the receipt's `extra` `{ k, status, b }` (b = the
 * answer, sealed with the claim's key). Null when there is no way over the
 * line (no card with a line for that Nest, the line did not open, or a Nest
 * before 1.95 took the transfer for a mail and refused it).
 */
export async function claimOverContactLine(
  nestDeviceId: string,
  tag: string,
  sealed: Uint8Array,
  opts: { openWaitMs?: number; why?: (why: string) => void } = {},
): Promise<{ status: number; body: Uint8Array } | null> {
  await nestCardReady();
  const nest = contactNests().map(([, n]) => n).find((n) => !!n.line && sameDeviceId(n.nestId, nestDeviceId));
  if (!nest) { logDiag("sync", "nest claim no line", "no card with a line for that Nest"); opts.why?.("no-card"); return null; }
  // A fresh id each try: the Nest answers a known id with its first receipt again.
  const id = `pc-${b64url(crypto.getRandomValues(new Uint8Array(12)))}`;
  const head = JSON.stringify({ k: "place-claim", v: 1, id, tag, b: b64(sealed) });
  const r = await sendToContactNest(nest, { id, head }, opts);
  // 6267f: the reason goes to the caller too (the scenario counts it).
  if (!r.ok) { logDiag("sync", "nest claim line refused", r.why); opts.why?.(r.why); return null; }
  const extra = r.extra as { k?: unknown; status?: unknown; b?: unknown } | null;
  if (!extra || extra.k !== "place-claim" || !Number.isSafeInteger(extra.status) || typeof extra.b !== "string") {
    logDiag("sync", "nest claim line answer", "no claim answer");
    opts.why?.("no-claim-answer");
    return null;
  }
  logDiag("sync", "nest claim over line", `status=${extra.status as number}`);
  return { status: extra.status as number, body: extra.b ? unb64(extra.b) : new Uint8Array(0) };
}
