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

/**
 * THE ONE SHAPE A BUNDLE TRAVELS IN, wherever it travels (1291, step F).
 *
 * The two halves belong together and are useless apart: the bundle carries the
 * libsignal material, `publicKeyJwk` is the account key it is signed with — and
 * since the device id is the fingerprint of exactly that key, the pair anchors
 * itself. That is why both ride together on the meta line, in the join request
 * and in the join answer, and why {@link learnPeerBundleOffer} is the single
 * place that decides whether one is genuine (**A22**).
 */
export interface PeerBundleOffer {
  /** Hashes to the sender's device id — this is what makes the bundle self-certifying. */
  publicKeyJwk: JsonWebKey;
  bundle: LocalSignalBundle;
}

/** True when an arbitrary value is shaped like an offer (says nothing about genuineness). */
export function isPeerBundleOffer(value: unknown): value is PeerBundleOffer {
  const o = value as PeerBundleOffer | null;
  return !!o
    && typeof o === "object"
    && !!o.publicKeyJwk && typeof o.publicKeyJwk === "object"
    && !!o.bundle && typeof o.bundle === "object";
}

/**
 * This device's own offer, or `null` when there is nothing to offer. `null` is
 * the normal case on a fingerprint account whose bundle signature needs a user
 * gesture (`initializeKeyManager` returns `bundle: null` there) — then the
 * caller stays silent and the next app start has one.
 *
 * Synchronous and libsignal-free by design: the caller reads the local mirror
 * (454k), so neither opening a house nor asking to join pulls a crypto chunk.
 */
export function ownBundleOffer(
  identity: { deviceId: string; publicKeyJwk: JsonWebKey } | null | undefined,
  bundle: LocalSignalBundle | null | undefined,
): PeerBundleOffer | null {
  if (!identity?.deviceId || !identity.publicKeyJwk) return null;
  if (!bundle || bundle.v !== 1) return null;
  // A bundle that does not belong to this device would be rejected by every
  // receiver anyway (the device id is derived from the key) — catching it here
  // keeps a stale mirror from looking like a network problem.
  if (bundle.deviceId !== identity.deviceId) return null;
  return { publicKeyJwk: identity.publicKeyJwk, bundle };
}

/** What {@link learnPeerBundleOffer} found. */
export interface PeerBundleLearned {
  /** `false` = nothing was accepted and nothing stored. */
  ok: boolean;
  /**
   * `true` only when this device did not have exactly this bundle before —
   * the one thing worth acting on (a re-probe, a roster write).
   */
  learned: boolean;
}

const NOT_LEARNED: PeerBundleLearned = { ok: false, learned: false };

/**
 * THE ONE GATE. Verifies an offer against an expected device id and stores it.
 *
 * `expectedDeviceId` must come from the CALLER'S OWN record — the roster entry,
 * the join-request row, the pending request this device wrote when it asked. It
 * must never be read out of the offer beside it: a bundle that brings its own
 * expectation proves nothing (**S17**). The verification derives the device id
 * from `publicKeyJwk` and compares, then checks the bundle's account signature
 * against exactly that key, so whoever carries the offer can substitute nothing
 * — the server included.
 *
 * Loads the signal module lazily, like `space-sync-crypto`: the check needs
 * `canonicalBundleString`, and pulling that chunk for every house that is opened
 * would pay for a case that mostly does not occur (**P10**).
 */
export async function learnPeerBundleOffer(
  expectedDeviceId: string,
  offer: unknown,
): Promise<PeerBundleLearned> {
  if (!expectedDeviceId || !isPeerBundleOffer(offer)) return NOT_LEARNED;
  try {
    const store = await import("@/app/lib/signal/peer-bundle-store");
    const { canonicalBundleString } = await import("@/app/lib/signal/key-manager");
    const known = await store.getLearnedBundle(expectedDeviceId);
    const verified = await store.verifyAndStoreLearnedBundle(
      expectedDeviceId, offer.publicKeyJwk, offer.bundle,
    );
    if (!verified) return NOT_LEARNED;
    // Compared over the SIGNED form, not over the whole record: it is exactly
    // the part the account signature covers, so two offers that compare equal
    // here cannot build different sessions.
    const isNew = !known
      || canonicalBundleString(known) !== canonicalBundleString(verified)
      || known.accountSig !== verified.accountSig
      // 3534e: a bundle that gained (or changed) its Olm part is news too —
      // it moves the line to Olm, it must not read as „nothing new".
      || known.olm?.sig !== verified.olm?.sig;
    return { ok: true, learned: isNew };
  } catch (err) {
    console.warn("[space-bundle] incoming bundle not usable", err);
    return NOT_LEARNED;
  }
}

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
  if (!spaceId) return null;
  const offer = ownBundleOffer(identity, bundle);
  if (!offer || !identity) return null;
  return {
    type: SPACE_BUNDLE_FRAME,
    spaceId,
    responderId: identity.deviceId,
    ...offer,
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
  // 2945: only a device of THIS house, by our own roster. The server keeps the
  // meta room to members, but that is its fence, not ours (**S17**): without
  // this line every announcer on the line — a guest the server still lets in,
  // a stale socket — would get our bundle back and a session into this device.
  // A joiner we do not list yet is not lost: its bundle also rides in the
  // founder's roster (`computeBestMemberBundles`), and it announces again on
  // its next opening. Loaded lazily — `spaces-domain` imports this module.
  try {
    const domain = await import("@/app/lib/spaces-domain");
    const house = domain.loadSpaces().find((s) => s.id === expectedSpaceId);
    if (!house || !domain.isSpaceMemberDevice(house.members, data.responderId)) return NOTHING;
  } catch {
    return NOTHING;
  }
  // The expected id is the name the SERVER checked against the proven session
  // (1273), never something out of the bundle — the gate below does the rest.
  const res = await learnPeerBundleOffer(data.responderId, {
    publicKeyJwk: data.publicKeyJwk, bundle: data.bundle,
  });
  if (!res.ok) return NOTHING;
  return { peerId: data.responderId, learned: res.learned, wantsReply: data.reply !== true };
}
