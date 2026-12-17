/**
 * 6116co: the door side of the envelope v2 for a scenario's stand-in Nest —
 * what daemon/nest/byte-server.js `sealedDoor` does, in the page: a key pair
 * of its own, the request opened with it, the answer sealed under the
 * request's answer key. Test mode only; the app itself only seals
 * (`nest-seal2.ts`).
 */
import { cardsWasm } from "@/app/lib/core/app-core";
import { seal2Keys, type Seal2Key } from "@/app/lib/nest/nest-seal2";

const MAGIC = [0x4e, 0x53, 0x76, 0x32]; // "NSv2"
const EPK = 65;
const IV = 12;

export type StandInNest = { key: Seal2Key; priv: CryptoKey };

/** A fresh stand-in identity; `deviceId` is only a label here. */
export async function standInNest(deviceId: string): Promise<StandInNest> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { key: { deviceId, x: String(jwk.x), y: String(jwk.y), plain: 1 }, priv: pair.privateKey };
}

export type OpenedRequest = { head: Record<string, unknown>; body: Uint8Array; answerKey: CryptoKey };

/** Opens one v2 request sealed to this stand-in → head, body and the answer key, or `null`. */
export async function openStandInRequest(nest: StandInNest, sealed: Uint8Array): Promise<OpenedRequest | null> {
  if (sealed.length < MAGIC.length + EPK + IV + 16 || MAGIC.some((b, i) => sealed[i] !== b)) return null;
  try {
    const epk = await crypto.subtle.importKey("raw", sealed.slice(MAGIC.length, MAGIC.length + EPK), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: epk }, nest.priv, 256);
    const keys = await seal2Keys(shared, nest.key.deviceId);
    const at0 = MAGIC.length + EPK;
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.slice(at0, at0 + IV) }, keys.req, sealed.slice(at0 + IV)));
    const at = (await cardsWasm()).nest_envelope_body_at(plain.subarray(0, 4), plain.length);
    if (at < 0) return null;
    const head = JSON.parse(new TextDecoder().decode(plain.subarray(4, at))) as unknown;
    if (!head || typeof head !== "object" || Array.isArray(head)) return null;
    return { head: head as Record<string, unknown>, body: plain.slice(at), answerKey: keys.ans };
  } catch {
    return null;
  }
}

/** The sealed answer (`iv ‖ gcm` of front ‖ body, head `v: 2`), as the Nest sends it. */
export async function sealStandInAnswer(answerKey: CryptoKey, head: { id: unknown; status: number; headers?: Record<string, string> }, body: Uint8Array): Promise<Uint8Array> {
  const front = (await cardsWasm()).nest_envelope_front(JSON.stringify({ v: 2, ...head, headers: head.headers ?? {} }));
  const plain = new Uint8Array(front.length + body.length);
  plain.set(front, 0);
  plain.set(body, front.length);
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, answerKey, plain));
  const out = new Uint8Array(IV + ct.length);
  out.set(iv, 0);
  out.set(ct, IV);
  return out;
}
