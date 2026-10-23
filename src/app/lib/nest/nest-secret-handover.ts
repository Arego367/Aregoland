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
 * Only a ROTATED secret is handed over. A device that came in by hash recovery
 * without pairing rolls its own secret lazily — handing that one over would
 * lock every other device out of the Nest.
 */

import { loadIdentity, getSigningKey, readOwnClusterDevices, requiresTouchToSign } from "@/app/auth/identity";
import { signData, deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { getAccountSecret, getAccountSecretRotatedAt } from "@/app/auth/account-secret";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { deviceIdSelfCertifies } from "@/app/lib/device-pairing";

/** Envelope form — mirrors `NEST_HANDOVER_VERSION` in `daemon/nest/nest-rotation.js`. */
const HANDOVER_VERSION = 1;
const HANDOVER_TIMEOUT_MS = 15_000;
/** 3005q: clock difference tolerated before a Nest's stamp counts as „from the future". */
const FUTURE_STAMP_SLACK_MS = 60_000;
/** How far ahead a Nest from before 3005q takes a stamp — `FUTURE_SLACK_MS` in `daemon/nest/nest-rotation.js`. */
const NEST_FUTURE_SLACK_MS = 10 * 60_000;
/**
 * 3004x: how long after this device's own rotation it still counts as the
 * remover — the first hand-over right after the removal, a passkey touch
 * included. A retry pressed later may meet another device's genuine rotation.
 */
const REMOVER_WINDOW_MS = 2 * 60_000;
/** A 401 from the same Nest triggers at most one silent hand-over in this window. */
const SILENT_RETRY_MS = 10 * 60_000;

export type NestHandoverResult =
  /** The Nest took the secret. */
  | "handed"
  /** The Nest already holds this (or a newer) secret. */
  | "current"
  /** No rotated secret here — nothing to hand over. */
  | "nothing"
  /** A Nest from before 2949f — it has no door for this. */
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
  return `${nestId}nest-secret-handover${issuer}${rotatedAt}${sealed}`;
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
  const nestAt = typeof nestRotatedAt === "string" ? Date.parse(nestRotatedAt) : NaN;
  const ownAt = Date.parse(ownRotatedAt);
  if (!Number.isFinite(nestAt) || nestAt < ownAt) return ownRotatedAt;
  if (nestAt > now + FUTURE_STAMP_SLACK_MS) return new Date(nestAt + 1).toISOString();
  // 3004x: the remover only right after its rotation. „Schlüssel übergeben"
  // under the pending notice can be pressed minutes later; by then another
  // device may have removed a second device and handed over a genuine newer
  // secret in the band, which this device has not met yet.
  const remover = ownRemoval && now - ownAt <= REMOVER_WINDOW_MS;
  const forgeable = remover && nestAt > ownAt && nestAt <= ownAt + NEST_FUTURE_SLACK_MS;
  return forgeable ? new Date(nestAt + 1).toISOString() : null;
}

/** Hands the current secret to the Nest at `url` (any URL on its origin). */
export async function handOverSecretToNest(url: string, ownRemoval = false): Promise<NestHandoverResult> {
  const identity = loadIdentity();
  const secret = getAccountSecret();
  const rotatedAt = getAccountSecretRotatedAt();
  if (!identity || !secret || !rotatedAt) return "nothing";
  const origin = new URL(url).origin;

  let info: { deviceId?: unknown; publicKeyJwk?: unknown; rotatedAt?: unknown } | null;
  try {
    const res = await fetch(`${origin}/nest/rotate`, { signal: AbortSignal.timeout(HANDOVER_TIMEOUT_MS) });
    if (res.status === 404) return "unsupported";
    if (!res.ok) return "unreachable";
    info = await res.json().catch(() => null);
  } catch {
    return "unreachable";
  }
  const nestId = typeof info?.deviceId === "string" ? info.deviceId : "";
  const nestKey = info?.publicKeyJwk as JsonWebKey | undefined;
  if (!nestId || !nestKey) return "not_own";
  // 3005q: a Nest from before 3005q keeps a hand-over's stamp as sent, and a
  // device about to be removed could post its own secret stamped up to 10 min
  // ahead — then this device's real rotation looked older and was skipped (or
  // got 409), and the Nest kept the removed device's secret. A stamp that lies
  // in the future is no rotation that has happened: hand over stamped just
  // after it. A genuinely newer rotation by another device lies in the past
  // and still counts as „current".
  const stamp = handoverStamp(info?.rotatedAt, rotatedAt, Date.now(), ownRemoval);
  if (stamp === null) return "current";
  try {
    if (!deviceIdSelfCertifies(await deriveDeviceIdFromJwk(nestKey), nestId)) return "not_own";
  } catch {
    return "not_own";
  }
  const cluster = await readOwnClusterDevices();
  if (cluster.self !== "listed") return "unreachable";
  if (!cluster.devices.some((d) => d.deviceId === nestId && d.isStorageDevice)) return "not_own";

  const sealed = await encryptStringForRecipient(nestId, nestKey, JSON.stringify({
    v: HANDOVER_VERSION, nest: nestId, account_secret: secret, rotated_at: stamp,
  }));
  let sig: string;
  try {
    sig = await signData(getSigningKey(identity), handoverSignedData(nestId, identity.deviceId, stamp, sealed));
  } catch {
    return "cancelled";
  }
  try {
    const res = await fetch(`${origin}/nest/rotate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        v: HANDOVER_VERSION,
        issuer: identity.deviceId,
        issuer_jwk: identity.publicKeyJwk,
        rotated_at: stamp,
        sealed,
        sig,
      }),
      signal: AbortSignal.timeout(HANDOVER_TIMEOUT_MS),
    });
    if (res.ok) return "handed";
    if (res.status === 409) return "current";
    if (res.status === 403) return "refused";
    return "unreachable";
  } catch {
    return "unreachable";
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
  if (requiresTouchToSign(loadIdentity())) return false;
  const now = Date.now();
  if (now - (silentTriedAt.get(origin) ?? 0) < SILENT_RETRY_MS) return false;
  silentTriedAt.set(origin, now);
  const r = await handOverSecretToNest(origin);
  // 3712: the signature failed (a Keystore key on a locked phone): the next 401
  // after the unlock may try again at once.
  if (r === "cancelled") silentTriedAt.delete(origin);
  return r === "handed";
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
  if (r === "refused" || r === "nothing") return "settings.nestKeyRefused";
  if (r === "unreachable") return "settings.nestKeyUnreachable";
  if (r === "unsupported") return "settings.nestKeyUnsupported";
  return null;
}
