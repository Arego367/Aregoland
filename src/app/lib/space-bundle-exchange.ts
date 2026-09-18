/**
 * 1291 — HOW TWO HOUSE MEMBERS GET A LIBSIGNAL SESSION IN THE FIRST PLACE.
 *
 * THE FINDING. Everything a house sends from one device to another travels
 * through `sendSpaceSync` → `encryptSpaceSync` → `establishSession`, and that
 * chain needs a pre-key bundle of the other side. A bundle was learned at
 * exactly two places: the P2P id handshake over an open DataChannel
 * (`p2p-manager`) and contact pairing (`contact-pairing`). Joining a house
 * taught none. Two people who are only fellow house members — never contacts,
 * never connected 1:1 — therefore had no session and no way to get one:
 * `encryptSpaceSync` returned `null` and `sendSpaceSync` answered `no_session`
 * BEFORE any `fetch`, so not a single `POST /space-sync` ever left the founder.
 * One cause, three symptoms: role change, removal notice and house death all
 * came into being correctly signed at the sender and could never be posted.
 *
 * THE WAY OUT — the bundle travels through the house meta line. Every member
 * that opens a house joins `space-meta:<spaceId>` anyway; the version probe
 * already rides there. A member announces its own signed bundle on arrival, and
 * whoever is already sitting in the room answers with theirs. From then on both
 * sides can seal to each other — for good, because the learned bundle lives in
 * the peer bundle store across restarts.
 *
 * WHY THE WAY IS SECURITY-INDIFFERENT (and why this is not a server key
 * store). A bundle proves itself: `verifyPeerBundle` derives the device id from
 * the accompanying public key and compares it with the expected one, then
 * checks the bundle's account signature against exactly that key. Whoever
 * carries it can substitute nothing — the server included. What 379e abolished
 * was a server STOCK, which is a directory: a place one can ask who exists,
 * since when, and with which devices (**S2**). A bundle that rides past changes
 * hands without anybody holding it, and the relay learns nothing it did not
 * already route.
 *
 * THE ANNOUNCEMENT NAMES ITS OWN SENDER, and that is on purpose: since 1273 the
 * server lets a `space-meta:` frame carrying `responderId` through only if the
 * name belongs to the proven session. That is a second fence, not the fence —
 * the self-certifying check above holds on its own, and `acceptSpaceBundleFrame`
 * runs it whatever the server did (**S17**).
 *
 * THE SAME TRUST FORM AS THE P2P HANDSHAKE, deliberately (**A13**): identical
 * call, identical store, identical verification. Only the pipe differs.
 *
 * WHAT THIS DOES NOT REACH — named instead of concealed (**P14**):
 *  - A DEAD house never enters the meta room (`connectSpaceMeta` returns on
 *    `isSpaceDead`), so the death outbox of 1213 cannot learn a bundle here.
 *  - A member the server no longer counts as one is kept out of the house room
 *    (1535), so a removal notice reaches only somebody whose bundle was learned
 *    while they were still in.
 */

import type { LocalSignalBundle } from "@/app/lib/signal/key-manager";

/** Frame type on the `space-meta:<spaceId>` line. */
export const SPACE_BUNDLE_FRAME = "space-bundle";

/**
 * „Here is my pre-key bundle."
 *
 * `responderId` carries the sender's own name — the field name is not free
 * choice: the server's 1273 check looks at `requesterId`/`responderId` and
 * nothing else, so a differently named field would travel unchecked.
 */
export interface SpaceBundleFrame {
  type: typeof SPACE_BUNDLE_FRAME;
  spaceId: string;
  /** The sender's device id (server-checked against the proven session). */
  responderId: string;
  /** Hashes to `responderId` — this is what makes the bundle self-certifying. */
  publicKeyJwk: JsonWebKey;
  bundle: LocalSignalBundle;
  /**
   * `true` = this is the answer to somebody else's announcement. An answer is
   * never answered again — otherwise two members would bounce bundles at each
   * other for as long as both keep the house open.
   */
  reply?: boolean;
}

/** True when a meta-line frame is a bundle announcement. */
export function isSpaceBundleFrame(data: unknown): data is SpaceBundleFrame {
  const f = data as SpaceBundleFrame | null;
  return !!f
    && typeof f === "object"
    && f.type === SPACE_BUNDLE_FRAME
    && typeof f.spaceId === "string" && !!f.spaceId
    && typeof f.responderId === "string" && !!f.responderId
    && !!f.publicKeyJwk && typeof f.publicKeyJwk === "object"
    && !!f.bundle && typeof f.bundle === "object";
}

/**
 * Builds the frame for this device, or `null` when there is nothing to
 * announce. `null` is the normal case on a fingerprint account whose bundle
 * signature needs a user gesture (`initializeKeyManager` returns `bundle: null`
 * there) — then this line stays silent and the next app start tries again.
 *
 * Deliberately synchronous and libsignal-free: it reads the local mirror
 * (454k), so opening a house pulls no crypto chunk.
 */
export function buildSpaceBundleFrame(
  spaceId: string,
  identity: { deviceId: string; publicKeyJwk: JsonWebKey } | null | undefined,
  bundle: LocalSignalBundle | null,
  reply = false,
): SpaceBundleFrame | null {
  if (!spaceId || !identity?.deviceId || !identity.publicKeyJwk) return null;
  if (!bundle || bundle.v !== 1) return null;
  // A bundle that does not belong to this device would be rejected by every
  // receiver anyway (the device id is derived from the key) — catching it here
  // keeps a stale mirror from looking like a network problem.
  if (bundle.deviceId !== identity.deviceId) return null;
  return {
    type: SPACE_BUNDLE_FRAME,
    spaceId,
    responderId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    bundle,
    ...(reply ? { reply: true } : {}),
  };
}

/** What the caller has to do after an incoming announcement. */
export interface SpaceBundleAccepted {
  /** The verified sender, or `null` when nothing was accepted. */
  peerId: string | null;
  /**
   * `true` only when this device did not have exactly this bundle before. It is
   * what makes a re-probe worth sending — an already known bundle changes
   * nothing, and a probe per frame would be a storm.
   */
  learned: boolean;
  /** `true` when the sender is waiting for our bundle (announcement, no answer). */
  wantsReply: boolean;
}

const NOTHING: SpaceBundleAccepted = { peerId: null, learned: false, wantsReply: false };

/**
 * Verifies an incoming announcement and stores it. Everything that decides
 * belongs to the frame itself, never to the line it came in on.
 *
 * Loads the signal module lazily, like `space-sync-crypto` — the check needs
 * `canonicalBundleString`, and pulling that chunk on every house that is opened
 * would pay for a case that mostly does not occur (**P10**).
 */
export async function acceptSpaceBundleFrame(
  data: unknown,
  expectedSpaceId: string,
  myDeviceId: string,
): Promise<SpaceBundleAccepted> {
  if (!isSpaceBundleFrame(data)) return NOTHING;
  if (!expectedSpaceId || data.spaceId !== expectedSpaceId) return NOTHING;
  // Our own frame echoed back: nothing to learn, and answering it would make
  // this device talk to itself.
  if (!myDeviceId || data.responderId === myDeviceId) return NOTHING;
  try {
    const store = await import("@/app/lib/signal/peer-bundle-store");
    const { canonicalBundleString } = await import("@/app/lib/signal/key-manager");
    const known = await store.getLearnedBundle(data.responderId);
    const verified = await store.verifyAndStoreLearnedBundle(
      data.responderId, data.publicKeyJwk, data.bundle,
    );
    if (!verified) return NOTHING;
    // Compared over the SIGNED form, not over the whole record: it is exactly
    // the part the account signature covers, so two frames that compare equal
    // here cannot build different sessions.
    const isNew = !known
      || canonicalBundleString(known) !== canonicalBundleString(verified)
      || known.accountSig !== verified.accountSig;
    return { peerId: data.responderId, learned: isNew, wantsReply: data.reply !== true };
  } catch (err) {
    console.warn("[space-bundle] incoming bundle not usable", err);
    return NOTHING;
  }
}
