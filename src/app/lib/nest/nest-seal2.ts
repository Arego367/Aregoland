/**
 * 6116aj (card 10 10.93): the sealed envelope v2 on the device's side.
 *
 * v1 seals with `sealedKey(token)` — a key the Nest could also make from what
 * lies on its disk. v2 seals each request to the Nest's own identity key
 * (P-256) with a fresh key of this device, so only that Nest opens it, and only
 * this request's sender opens the answer:
 *
 *   envelope  "NSv2" ‖ epk (65, uncompressed P-256) ‖ iv (12) ‖ AES-256-GCM
 *             over len(4, BE) ‖ head (UTF-8 JSON) ‖ body
 *   keys      z = ECDH(epk, Nest identity); HKDF-SHA-256(z, salt empty,
 *             info "aregoland/nest-sealed/v2|<nestDeviceId>|req" or "…|ans")
 *   answer    iv (12) ‖ AES-256-GCM under `ans`, head { v: 2, id, status, headers }
 *
 * The Nest's key comes from its open health (`seal2: { deviceId, x, y }`) and
 * is taken only when the device id certifies it AND this account lists that id
 * as its own storage device — the same check as the rotation hand-over
 * (`nest-secret-handover.ts`).
 *
 * 6116ap: a guest's place on someone else's Nest has its OWN identity, linked
 * as a storage device under the guest's account (place-claim.js). The open
 * health there names the owner's Nest (not ours — it fails the check); then
 * the place itself is asked for its open health by its device id
 * (`/nest/health?place=<id>`, 6116cv — before Nest 1.96 inside the v1
 * envelope), and its `seal2` passes the same check. The guest seals to the
 * place's key; the Nest's door finds the place whose key opens it.
 */
import { cardsWasm } from "@/app/lib/core/app-core";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { deviceIdSelfCertifies } from "@/app/lib/learned-identity-keys";
import { readOwnClusterDevices } from "@/app/auth/identity";

/**
 * 6116ba: `plain: 1` — the Nest (1.81+) takes request bodies and gives answer
 * bodies plain inside a v2 envelope (the envelope alone hides them); without
 * it the bodies keep their own seal with the account's byte key.
 */
export type Seal2Key = { deviceId: string; x: string; y: string; plain?: 1 };

const SEAL2_KEY = localKey("aregoland_nest_seal2", {
  stays: "device",
  why: "Der öffentliche Schlüssel jedes eigenen Nests, an den dieses Gerät seine Anfragen versiegelt — geprüft gegen die Geräte-ID des Nests und die eigene Geräteliste.",
});

const MAGIC = new Uint8Array([0x4e, 0x53, 0x76, 0x32]); // "NSv2"
const ASK_EVERY_MS = 10 * 60 * 1000;
const asked = new Map<string, number>();
/**
 * 6116co: an address whose health named a self-certified key that is only
 * not on this account's device list yet (a Nest paired a moment ago, before
 * the server's list shows it) is asked again after 30 s, not 10 minutes —
 * without the envelope v1 nothing else reaches it meanwhile. At most 10 such
 * quick asks in a row (a stranger's Nest never gets listed); then 10 minutes.
 */
const ASK_SOON_MS = 30 * 1000;
const ASK_SOON_MAX = 10;
const notListedYet = new Map<string, number>();
/**
 * 6116er: nobody answered the ask — the line was not open yet (a Nest just
 * paired: asked 1.3 s before its line stood), the address was out of reach, or
 * this device was offline. That says nothing about the Nest's key, so it is no
 * reason to wait ten minutes: until then every request to that Nest failed.
 */
const ASK_UNANSWERED_MS = { line: 5 * 1000, address: 30 * 1000 } as const;
const unanswered = new Set<string>();

function stored(): Record<string, Seal2Key> {
  try {
    const v = JSON.parse(readLocal(SEAL2_KEY) || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, Seal2Key> : {};
  } catch {
    return {};
  }
}

function keep(origin: string, k: Seal2Key | null): void {
  const all = stored();
  if (k) all[origin] = k; else delete all[origin];
  writeLocal(SEAL2_KEY, JSON.stringify(all));
}

/** The checked v2 key of this own Nest's address, or `null` (v1 then). */
export function seal2For(origin: string): Seal2Key | null {
  const k = stored()[origin];
  return k && typeof k.deviceId === "string" && typeof k.x === "string" && typeof k.y === "string" ? k : null;
}

/** Forget it — the Nest at this address did not open a v2 envelope (a new install). */
export function forgetSeal2(origin: string): void {
  keep(origin, null);
  asked.set(origin, Date.now());
}

/**
 * 6116co: a scenario's stand-in Nest at a `.invalid` address (it never
 * resolves, so nothing real is reached) keeps its key here without the two
 * checks — a stand-in is neither self-certified nor in the own device list.
 * Any other address is refused. `forgetSeal2` takes it back.
 */
export function keepSeal2StandIn(origin: string, k: Seal2Key): boolean {
  try { if (!new URL(origin).hostname.endsWith(".invalid")) return false; } catch { return false; }
  keep(origin, k);
  return true;
}

/** Takes `seal2` from a health answer when it passes both checks. */
export async function noteSeal2(origin: string, body: unknown): Promise<Seal2Key | null> {
  const s = (body as { seal2?: unknown } | null)?.seal2 as Partial<Seal2Key> | undefined;
  if (!s || typeof s.deviceId !== "string" || typeof s.x !== "string" || typeof s.y !== "string") return null;
  const k: Seal2Key = { deviceId: s.deviceId, x: s.x, y: s.y, ...(s.plain === 1 ? { plain: 1 as const } : {}) };
  try {
    const derived = await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: k.x, y: k.y });
    if (!deviceIdSelfCertifies(derived, k.deviceId)) return null;
    const cluster = await readOwnClusterDevices();
    if (!cluster.devices.some((d) => d.deviceId === k.deviceId && d.isStorageDevice)) { notListedYet.set(origin, (notListedYet.get(origin) ?? 0) + 1); return null; }
  } catch {
    return null;
  }
  notListedYet.delete(origin);
  keep(origin, k);
  return k;
}

/**
 * The v2 key of this address; while none is known, `health` (the open health
 * call, made by `nest-auth.ts`) is asked at most every 10 minutes — after an
 * ask nobody answered again after 5 s (line) or 30 s (address, 6116er). When it
 * names a key that is not ours (6116ap: a guest's place), `placeHealth` (the
 * open health of the place with that device id, 6116cv) is asked for each
 * other storage device of this account until one passes. A Nest from before
 * (no `seal2`) or a foreign one: `null`. `way` (6587): "line" when `health`
 * goes over the Nest's line — its own wait, apart from the address's.
 */
export async function askSeal2(origin: string, health: () => Promise<unknown>, placeHealth?: (deviceId: string) => Promise<unknown>, way: "address" | "line" = "address"): Promise<Seal2Key | null> {
  const known = seal2For(origin);
  // 6116ba: a key kept before the Nest said `plain: 1` is asked again (at most
  // every 10 minutes) — an updated Nest then says so; until then it stands.
  if (known && known.plain === 1) return known;
  // 6587: the line (`GET /nest/rotate` over `nr`) waits apart from the address
  // health — a failed address ask must not hold back the line right after it.
  const slot = way === "line" ? `${origin} line` : origin;
  const last = asked.get(slot) ?? 0;
  const soon = (notListedYet.get(origin) ?? 0) > 0 && (notListedYet.get(origin) ?? 0) <= ASK_SOON_MAX;
  const wait = unanswered.has(slot) ? ASK_UNANSWERED_MS[way] : soon ? ASK_SOON_MS : ASK_EVERY_MS;
  if (Date.now() - last < wait) return known;
  asked.set(slot, Date.now());
  unanswered.delete(slot);
  try {
    // 6116as: no extra call while this account has no Nest of its own at all —
    // a stranger's address (or a stand-in) is never asked for a key.
    // 6803: no answer (a start asks before its session token is there) says
    // nothing about this account's Nests — asked again soon, not in 10 minutes.
    const cluster = await readOwnClusterDevices();
    if (cluster.self === "unanswered") { unanswered.add(slot); return known; }
    const storage = cluster.devices.filter((d) => d.isStorageDevice);
    if (!storage.length) return known;
    const open = await health();
    if (open == null) { unanswered.add(slot); return known; }
    const k = await noteSeal2(origin, open);
    const openId = (open as { seal2?: { deviceId?: unknown } } | null)?.seal2?.deviceId;
    if (k || !placeHealth || !openId) return k ?? known;
    for (const d of storage) {
      if (d.deviceId === openId) continue;
      const placed = await noteSeal2(origin, await placeHealth(d.deviceId).catch(() => null));
      if (placed) return placed;
    }
    return known;
  } catch {
    unanswered.add(slot);
    return known;
  }
}

/** The request and answer keys of one v2 envelope (both sides derive the same; a stand-in door uses it too). */
export async function seal2Keys(shared: ArrayBuffer, nestDeviceId: string): Promise<{ req: CryptoKey; ans: CryptoKey }> {
  const ikm = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const k = (what: string) => crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode(`aregoland/nest-sealed/v2|${nestDeviceId}|${what}`) },
    ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  return { req: await k("req"), ans: await k("ans") };
}

/** Seals one request to the Nest → the envelope and the key its answer opens with. */
export async function sealV2(nest: Seal2Key, head: Record<string, unknown>, body: Uint8Array): Promise<{ sealed: Uint8Array; answerKey: CryptoKey }> {
  const nestKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: nest.x, y: nest.y, ext: true }, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: nestKey }, eph.privateKey, 256);
  const keys = await seal2Keys(shared, nest.deviceId);
  const epk = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const front = (await cardsWasm()).nest_envelope_front(JSON.stringify(head));
  const plain = new Uint8Array(front.length + body.length);
  plain.set(front, 0);
  plain.set(body, front.length);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, keys.req, plain));
  const sealed = new Uint8Array(MAGIC.length + epk.length + iv.length + ct.length);
  sealed.set(MAGIC, 0);
  sealed.set(epk, MAGIC.length);
  sealed.set(iv, MAGIC.length + epk.length);
  sealed.set(ct, MAGIC.length + epk.length + iv.length);
  return { sealed, answerKey: keys.ans };
}

/** Opens the Nest's answer to a v2 request → head (`v: 2`) and body, or `null`. */
export async function openV2Answer(answerKey: CryptoKey, sealed: Uint8Array): Promise<{ head: Record<string, unknown>; body: Uint8Array } | null> {
  if (sealed.length < 12 + 16 + 4) return null;
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.slice(0, 12) }, answerKey, sealed.slice(12)));
  } catch {
    return null;
  }
  const at = (await cardsWasm()).nest_envelope_body_at(plain.subarray(0, 4), plain.length);
  if (at < 0) return null;
  let head: unknown;
  try { head = JSON.parse(new TextDecoder().decode(plain.subarray(4, at))); } catch { return null; }
  if (!head || typeof head !== "object" || Array.isArray(head) || (head as { v?: unknown }).v !== 2) return null;
  return { head: head as Record<string, unknown>, body: plain.subarray(at) };
}
