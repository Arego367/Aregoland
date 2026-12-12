/**
 * Hands the rotated account secret to the own Nest (2949f).
 *
 * The Nest learns the account secret once, in the pairing anchor, and derives
 * its bearer + byte key from it. A rotation after removing a device (685,
 * `account-secret-rotation.ts`) runs over the device mesh — the Nest is not on
 * it. Until now every request to the Nest then got 401 (the refresh of the
 * account recovery after a removal, card 10.22, could not work), while the
 * REMOVED device kept a working bearer and could read and delete everything on
 * the Nest.
 *
 * The hand-over: `GET /nest/rotate` gives the Nest's identity key and the stand
 * it holds; the new secret goes back sealed against that key (PWCv1 — only the
 * Nest opens it) and signed with THIS device's key. The Nest takes it only if
 * the server's registry still lists this device next to it — the removed device
 * is unlinked before the rotation starts, so its own "rotation" is refused there
 * (`daemon/nest/nest-rotation.js`).
 *
 * Before sealing, the app checks the key it was given: it must self-certify the
 * device id, and that id must be a storage device in this account's own device
 * list. A foreign host at the Nest address (an `http://` address in the home
 * network) gets nothing.
 *
 * 6266a: both calls go by the Nest's address, its address on the internet or
 * its line (`nestRotateFetch`, the frame `nr` of Nest 1.94+) — a Nest reached
 * only over its line got the new secret never before.
 *
 * Only a ROTATED secret is handed over. A device that came in by hash recovery
 * without pairing rolls its own secret lazily — handing that one over would
 * lock every other device out of the Nest.
 */

import { loadIdentity, getSigningKey, readOwnClusterDevices, requiresTouchToSign, getEudiHash } from "@/app/auth/identity";
import { signData, deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { getAccountSecret, getAccountSecretRotatedAt } from "@/app/auth/account-secret";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { nestMaterialWire } from "@/app/lib/nest/nest-byte-crypto";
import { nestRotateFetch, nestVerifier, type NestRotateWay } from "@/app/lib/nest/nest-auth";
import { deviceIdSelfCertifies } from "@/app/lib/device-pairing";
import { cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { logDiag } from "@/app/lib/diagnostics";

// 3835l: the stamp, the signed string and the refusal line are the core's
// (`core/src/cards/cloud/nest_pieces.rs`); the network and the keys stay here.
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestPieces: q });

/**
 * Envelope form — mirrors `NEST_HANDOVER_VERSION` in `daemon/nest/nest-rotation.js`.
 * 4307g: v2 carries the Nest's byte key + token, never the account secret;
 * only a Nest that says `mat: 1` at `GET /nest/rotate` reads it.
 *
 * 5123: v1 (`{ account_secret }`) is gone. `GET /nest/rotate` is unauthenticated
 * and answered by whoever runs the Nest machine: a host that dropped `mat` got
 * the ACCOUNT SECRET sealed to its own key. A Nest without `mat: 1` now gets
 * nothing (`unsupported`, „Nest too old") — it updates itself or is re-paired.
 */
// 5200w: the hand-over's form (v 2), its wait (15 s) and the quiet window
// (10 min) are the core's (`flow("limits")`).
const flow = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestHandover: { q, ...args } });
const flowJson = <T>(q: string, args: Record<string, unknown> = {}): T => JSON.parse(flow<string>(q, args)) as T;
const fj = (v: unknown): string => JSON.stringify(v === undefined ? null : v);
type Verdict = { result: NestHandoverResult; why?: string };
const limits = () => flowJson<{ version: number; timeoutMs: number; silentMs: number }>("limits");
/** A 401 from the same Nest triggers at most one silent hand-over in this window. */
// SILENT_RETRY_MS (10 min): the core's `silentDue`.

export type NestHandoverResult =
  /** The Nest took the secret. */
  | "handed"
  /** The Nest already holds this (or a newer) secret. */
  | "current"
  /** No rotated secret here — nothing to hand over. */
  | "nothing"
  /** A Nest from before 2949f — it has no door for this — or (5123) one that does not say `mat: 1`. */
  | "unsupported"
  /** The address does not answer as one of this account's storage devices. */
  | "not_own"
  /** The Nest refused (it does not see this device in the account). */
  | "refused"
  /** Nest or registry not reachable — try again later. */
  | "unreachable"
  /** 2949al: the fingerprint / passkey prompt was cancelled — nothing happened. */
  | "cancelled";

/** The signed string — `handoverSignedData` in `daemon/nest/nest-rotation.js`. */
function handoverSignedData(nestId: string, issuer: string, rotatedAt: string, sealed: string): string {
  return rules<string>({ q: "signedData", nestId, issuer, rotatedAt, sealed });
}

/**
 * 3005q: the stamp to hand over with, or null when the Nest already holds this
 * or a newer rotation. A Nest stamp from the future (beyond the clock slack) is
 * no rotation that has happened — the hand-over goes out stamped 1 ms after it.
 *
 * 3004t: once real time has passed a forged future stamp, it looks like a
 * genuine newer rotation. A forged one lies at most the Nest's slack after the
 * remover's rotation (the removed device posted before it was removed, and the
 * rotation follows the removal). Only the REMOVER may hand over past such a
 * stamp (`ownRemoval`): its secret was made after the removal, so nothing in
 * that band can be newer. Any other device may be lagging — rotations reach
 * the others only at their next direct meeting, which can take days — and
 * would push an older secret back over a genuine one (two removals within
 * 10 min re-admitted the first-removed device's successor).
 */
export function handoverStamp(nestRotatedAt: unknown, ownRotatedAt: string, now: number, ownRemoval = false): string | null {
  // 3004x: the remover only right after its rotation (2 minutes); a Nest stamp
  // more than a minute ahead is answered 1 ms after it; the band of a forged
  // stamp is the old Nest's 10 minutes (the core holds the numbers).
  return rules<string | null>({ q: "handoverStamp", nestRotatedAt, own: ownRotatedAt, now, ownRemoval });
}

/**
 * 4343c: per Nest origin, the reason behind the last `current` / `not_own` /
 * `unreachable` answer — for the diagnostics line of the quiet hand-over.
 */
const lastWhy = new Map<string, string>();

/** Hands the current secret to the Nest at `url` (any URL on its origin). */
export async function handOverSecretToNest(url: string, ownRemoval = false): Promise<NestHandoverResult> {
  if (!cardsReady()) await whenCards();
  const identity = loadIdentity();
  const secret = getAccountSecret();
  const rotatedAt = getAccountSecretRotatedAt();
  if (!identity || !secret || !rotatedAt) return "nothing";
  const origin = new URL(url).origin;
  lastWhy.delete(origin);
  const because = (why: string) => { lastWhy.set(origin, why); };

  let info: { deviceId?: unknown; publicKeyJwk?: unknown; rotatedAt?: unknown; mat?: unknown; vfy?: unknown } | null;
  // 4465c: #198 showed `unreachable` twenty times while the Nest answered the
  // same device's other calls — five different stops gave the same word. Each
  // now says which call stopped and how (`get=`/`post=` with the status, `net`
  // when nothing came back, the Nest's error word on a refused POST).
  // 5200w: every verdict of the chain and its `why` is the core's (`nestHandover`).
  const verdict = (v: Verdict): NestHandoverResult => { if (v.why) because(v.why); return v.result; };
  const L = limits();
  // 6266a: by the address, the internet address or the line — the POST goes
  // the same way the GET found the Nest.
  let way: NestRotateWay;
  try {
    const { res, way: w } = await nestRotateFetch(origin, "GET", null, L.timeoutMs);
    way = w;
    if (way !== "address") logDiag("sync", "nest handover way", `way=${way}`);
    const got = flowJson<Verdict | null>("handoverGet", { status: res.status, ok: res.ok });
    if (got) return verdict(got);
    info = await res.json().catch(() => null);
  } catch {
    return verdict(flowJson<Verdict>("handoverNet", { stage: "get" }));
  }
  // 5123: no v1 fallback — the account secret never leaves for an answer the
  // Nest host can shape (`mat: 1`).
  const infoVerdict = flowJson<Verdict | null>("handoverInfo", { info: fj(info) });
  if (infoVerdict) return verdict(infoVerdict);
  const nestId = info!.deviceId as string;
  const nestKey = info!.publicKeyJwk as JsonWebKey;
  // 3005q: a Nest from before 3005q keeps a hand-over's stamp as sent, and a
  // device about to be removed could post its own secret stamped up to 10 min
  // ahead — then this device's real rotation looked older and was skipped (or
  // got 409), and the Nest kept the removed device's secret. A stamp that lies
  // in the future is no rotation that has happened: hand over stamped just
  // after it. A genuinely newer rotation by another device lies in the past
  // and still counts as „current".
  const stamp = handoverStamp(info?.rotatedAt, rotatedAt, Date.now(), ownRemoval);
  if (stamp === null) {
    because(flow<string>("handoverCurrentWhy", { rotatedAt: fj(info?.rotatedAt), own: rotatedAt }));
    return "current";
  }
  try {
    if (!deviceIdSelfCertifies(await deriveDeviceIdFromJwk(nestKey), nestId)) { because("key_not_self_certifying"); return "not_own"; }
  } catch {
    because("key_not_self_certifying");
    return "not_own";
  }
  const cluster = await readOwnClusterDevices();
  const clusterVerdict = flowJson<Verdict | null>("handoverCluster", {
    self: String(cluster.self),
    listed: cluster.devices.some((d) => d.deviceId === nestId),
    storage: cluster.devices.some((d) => d.deviceId === nestId && d.isStorageDevice),
  });
  if (clusterVerdict) return verdict(clusterVerdict);

  const eudiHash = getEudiHash();
  if (!eudiHash) return "nothing";
  const version = L.version;
  // 6116bn: a Nest that says `vfy: 1` (1.86+) gets the hand-over v3 — only
  // the new verifier; its disk then keeps no byte key and no token.
  const wire = await nestMaterialWire(eudiHash, secret);
  const verifier = info?.vfy === 1 ? await nestVerifier(wire.nest_auth) : null;
  const sealed = await encryptStringForRecipient(nestId, nestKey, JSON.stringify(
    verifier
      ? { v: 3, nest: nestId, verifier, rotated_at: stamp }
      : { v: version, nest: nestId, ...wire, rotated_at: stamp },
  ));
  let sig: string;
  try {
    sig = await signData(getSigningKey(identity), handoverSignedData(nestId, identity.deviceId, stamp, sealed));
  } catch {
    return "cancelled";
  }
  try {
    const { res } = await nestRotateFetch(origin, "POST", JSON.stringify({
      v: version,
      issuer: identity.deviceId,
      issuer_jwk: identity.publicKeyJwk,
      rotated_at: stamp,
      sealed,
      sig,
    }), L.timeoutMs, way);
    const error = res.ok || res.status === 409 ? null : await res.json().then((b: { error?: unknown } | null) => b?.error ?? null, () => null);
    return verdict(flowJson<Verdict>("handoverPost", { ok: res.ok, status: res.status, error: fj(error) }));
  } catch {
    return verdict(flowJson<Verdict>("handoverNet", { stage: "post" }));
  }
}

/**
 * Hands the secret to every given Nest address — right after this device rotated
 * (the human just removed a device and is in front of the screen, so a passkey
 * touch is expected here). Only this path is the remover's (`ownRemoval`,
 * {@link handoverStamp}).
 */
export async function handOverSecretToNests(urls: string[]): Promise<NestHandoverResult[]> {
  return Promise.all(urls.map((u) => handOverSecretToNest(u, true).catch((): NestHandoverResult => "unreachable")));
}

const silentTriedAt = new Map<string, number>();

/**
 * The quiet way for `nestFetch`: the Nest answered 401 — perhaps it still holds
 * the secret from before a rotation that reached this device by the mesh. Only
 * for keys that sign without a touch (a passkey prompt out of nowhere would be a
 * question nobody asked), at most once per Nest per {@link SILENT_RETRY_MS}.
 * `true` = handed over, the request may go again.
 */
export async function handOverAfterUnauthorized(origin: string): Promise<boolean> {
  if (!cardsReady()) await whenCards(); // 5200w: the quiet window and the line are the core's
  const now = Date.now();
  const triedAt = silentTriedAt.get(origin);
  if (!flow<boolean>("silentDue", { triedAt: fj(triedAt ?? null), now })) {
    // 5102f: #268 (18.11.) had four refused Nest calls in 4 s and not one
    // hand-over line — this early return said nothing. Now it says so (one
    // wording, so repeats fold into one line with its count).
    logDiag("sync", "nest handover after 401", flow<string>("silentLine", { result: "skipped", why: fj(null) }));
    return false;
  }
  silentTriedAt.set(origin, now);
  // 4386: #180/#187/#196 showed hundreds of refused Nest calls and not one
  // hand-over line — a key that needs a touch never tries quietly, and said so
  // nowhere. Now it says so, at most once per Nest per SILENT_RETRY_MS: the
  // hand-over waits for „Schlüssel übergeben" on the Nest page.
  if (requiresTouchToSign(loadIdentity())) {
    logDiag("sync", "nest handover after 401", flow<string>("silentLine", { result: "needs_touch", why: fj(null) }));
    return false;
  }
  const r = await handOverSecretToNest(origin);
  // 4306c: #168 showed two refused Nest calls a minute for two days and not
  // one word on why the quiet hand-over did not heal them. `nothing`/`current`
  // = this device holds the older secret (the newer one is on another device);
  // `refused`/`not_own` = the Nest does not take this device at all.
  // 4343c: and why (4465c: also for `unreachable` and `refused`) — #173 showed the `GET /nest/rotate` every 10 min, never a POST.
  const why = lastWhy.get(origin);
  logDiag("sync", "nest handover after 401", flow<string>("silentLine", { result: r, why: fj(why ?? null) }));
  // 3712: the signature failed (a Keystore key on a locked phone): the next 401
  // after the unlock may try again at once.
  if (flow<boolean>("silentForget", { result: r })) silentTriedAt.delete(origin);
  return flow<boolean>("handed", { result: r });
}

/**
 * 2949al: the refusal line under „Schlüssel übergeben" (0.1.56), as a language
 * key — the Nest card and the device page say the same. A cancelled
 * fingerprint says nothing; `not_own` replaces the card text instead;
 * handed/current need no words (the state changes).
 */
export function handoverRefusalKey(r: NestHandoverResult): string | null {
  // `nothing`: this device holds no rotated secret — the newer one lives on
  // another of the person's devices, and that is where to hand it over from.
  return rules<string | null>({ q: "refusalKey", result: r });
}
