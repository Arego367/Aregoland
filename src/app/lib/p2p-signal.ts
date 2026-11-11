/**
 * The P2P line's signaling shapes (N2 step "P2P and calls", second part):
 * what the pair room's frames, the introduction, a call signal and the house
 * call's SDP/ICE look like, built and read. Two platforms must agree on these
 * byte for byte, so they are pure functions here, apart from the line and
 * the call machines that use them (`p2p-manager.ts`, `space-call-manager.ts`).
 *
 * WHERE IT RUNS: in the shared core (`core/src/formats/p2p_signal.rs`,
 * WebAssembly, start module — the first P2P line opens and the first call
 * signal arrives before the cards module stands; card 0.134.6). This file
 * is the adapter: frames cross as their JSON text. The rules were the web
 * app's own, lifted out of the managers; `p2p-signal.json` holds what they
 * answered before the core took them over, and the core gives the same.
 */

import { coreNow } from './core';
import type { P2pPeerKey } from './p2p-crypto';

/** `JSON.stringify` of a value the mux handed over; `null` for what it cannot write. */
function text(v: unknown): string {
  return JSON.stringify(v) ?? 'null';
}

// ── The pair room's frames ──────────────────────────────────────────────────

/**
 * `offer` or `answer` of a 1:1 line: the SDP and this side's ephemeral `ek`;
 * `signalCapable` = this side can speak the proven session (379e: its store
 * is there, not „a session stands"). Throws on an `ek` that is no P-256
 * public key.
 */
export function sdpFrame(type: 'offer' | 'answer', sdp: string, ek: JsonWebKey, signalCapable: boolean): Record<string, unknown> {
  return JSON.parse(coreNow().p2pSdpFrame(type, sdp, text(ek), signalCapable));
}

/** One ICE candidate of this side (its `toJSON()`). */
export function iceFrame(candidate: RTCIceCandidateInit): Record<string, unknown> {
  return JSON.parse(coreNow().p2pIceFrame(text(candidate)));
}

/** 680: „your side is dead, offer again". */
export function reofferFrame(): Record<string, unknown> {
  return JSON.parse(coreNow().p2pReofferFrame());
}

/** 538/448bs: a sealed frame the server passes on blind — the introduction or a call signal. */
export function relayFrame(type: 'id_relay' | 'call_relay', payload: string): Record<string, unknown> {
  return JSON.parse(coreNow().p2pRelayFrame(type, payload));
}

/** An offer or answer as the line reads it: its `ek` already read. */
export type SdpSignal = { type: 'offer' | 'answer'; sdp: string; ek: P2pPeerKey; signalCapable: boolean };

/** A pair-room frame as the line reads it. */
export type RoomSignal =
  | SdpSignal
  | { type: 'reoffer' }
  | { type: 'ice'; candidate: RTCIceCandidateInit }
  | { type: 'id_relay' | 'call_relay'; payload: string }
  /** A frame of a known type that cannot be taken; `reason` names why. */
  | { type: 'refused'; reason: string }
  /** Not a signaling frame of the line (another type, or none). */
  | { type: 'other' };

/**
 * A frame the signaling mux handed to the line, read: an offer or answer
 * needs a string SDP and an `ek` that is a P-256 public key (read here, so
 * no line is built on one the key layer would refuse), ICE a candidate
 * object, a relay a string payload.
 */
export function readRoomSignal(msg: unknown): RoomSignal {
  const r = JSON.parse(coreNow().p2pReadRoomSignal(text(msg)));
  if (r.type === 'offer' || r.type === 'answer') {
    // Read by the same rule the core just applied — it cannot refuse here.
    return { ...r, ek: coreNow().P2pPeerKey.fromJwk(text((msg as { ek: unknown }).ek)) };
  }
  return r;
}

// ── The introduction `{t:"id"}` ─────────────────────────────────────────────

/** What goes into this side's introduction beside the identity payload. */
export interface IdPayloadParts {
  /** This side can speak the proven session (its store is there; 379e). */
  signalCapable: boolean;
  /** The introduction travels sealed by the proven session (3207). */
  overSignal: boolean;
  /** A further identity (3301 H4b): its name is its outward nickname. */
  own: boolean;
  /** 2943 (K MED 2): the peer may see the name (asked only over the proven session, not own). */
  nameVisible: boolean;
  /** 379e: this side's signed live bundle as JSON, or null. */
  bundle: string | null;
  /** 381: the stored MLS key package pool (its text), or null. */
  mlsPool: string | null;
  /** The single key package from before the pool, or null. */
  mlsLegacy: string | null;
}

/**
 * `sendIdHandshake`'s introduction: the identity payload with the
 * capabilities, the bundle, the name rule and the key packages. Over the
 * ECDH layer alone it carries no name and says nothing about one (3207); a
 * peer that may not see the name gets none and is told so (2943 K MED 2); a
 * further identity keeps its nickname (3301 H4b). Throws when the identity
 * payload is no JSON object or the bundle no JSON (nothing goes out then).
 */
export function idPayload(identityPayload: string, parts: IdPayloadParts): string {
  return coreNow().p2pIdPayload(identityPayload, parts.signalCapable, parts.overSignal, parts.own, parts.nameVisible, parts.bundle, parts.mlsPool, parts.mlsLegacy);
}

/** What a peer's introduction says it understands, and the key packages it brings. */
export interface IdCaps {
  deliveryCapable: boolean;
  haveCapable: boolean;
  groupAckCapable: boolean;
  groupAreaAckCapable: boolean;
  groupTimelineAckCapable: boolean;
  planAckCapable: boolean;
  spreadAckCapable: boolean;
  attachmentAckCapable: boolean;
  momentSmallCapable: boolean;
  mealSuggestionCapable: boolean;
  /** 4348d: it acknowledges the area switch (`group_areas`, `_ob` → `pkt_ack`). */
  groupAreaSwitchAckCapable: boolean;
  /** 4349: it acknowledges a correction, a deleted message and a deleted chat (`_ob` → `pkt_ack`). */
  chatSignalAckCapable: boolean;
  /** 4349b: it acknowledges a history restore ask and a completed restored history (`_ob` → `pkt_ack`). */
  restoreAckCapable: boolean;
  /** 4349c: it acknowledges the shared appointments back (`calendar_resync_offer`, `_ob` → `pkt_ack`). */
  calendarResyncAckCapable: boolean;
  /** 4350a: it acknowledges a Haus booking and absence (`booking_relay`/`absence_relay`, `_ob` → `pkt_ack`). */
  houseRelayAckCapable: boolean;
  /** 4350b: it acknowledges a Haus room task (`room_task_*`, `_ob` → `pkt_ack`). */
  roomTaskAckCapable: boolean;
  /** 4350c: it acknowledges the household's shopping list (`shopping_list_post`, `_ob` → `pkt_ack`). */
  shoppingAckCapable: boolean;
  /** 4350d: it acknowledges a child's pocket money (`pocket_money_*`, `_ob` → `pkt_ack`). */
  pocketMoneyAckCapable: boolean;
  /** 4350e: it acknowledges a child's family round (`family_round`, `_ob` → `pkt_ack`). */
  familyRoundAckCapable: boolean;
  /** Card 0.70: the compact frame's version it reads — a whole number, else 0. */
  compactWire: number;
  /** 2943 (K MED 2): it withholds its name from this side. */
  nameWithheld: boolean;
  /** 379e/381: its public MLS key packages (the pool, else the single one). */
  keyPackages: unknown[];
}

/**
 * A peer's introduction (its opened text) read for what it claims: a
 * capability only where it says `true`. Throws on no JSON object.
 */
export function readIdCaps(introduction: string): IdCaps {
  return JSON.parse(coreNow().p2pReadIdCaps(introduction));
}

// ── A call signal (1:1 calls, over the proven session) ─────────────────────

/**
 * A call signal as it goes into the sealed frame: its known members in a
 * fixed order. Throws on a signal that is none (no `_t: "call"`, no action).
 */
export function callSignalText(signal: object): string {
  return coreNow().p2pCallSignalText(text(signal));
}

/**
 * An opened call frame's text read as a call signal; `null` when it is none.
 * A member of the wrong type counts as absent; an unknown action passes
 * (older versions ignore it).
 */
export function readCallSignal(opened: string): Record<string, unknown> | null {
  const r = coreNow().p2pReadCallSignal(opened);
  return r === undefined ? null : JSON.parse(r);
}

// ── The house call's SDP/ICE (448bs) ────────────────────────────────────────

/** SDP or ICE sealed under the sender's call key (`call:<spaceId>`, 6.24). */
export interface SealedHouseSignal { v: 1; iv: string; ct: string }

/** Seals an SDP or a candidate's JSON with this side's call key: AES-256-GCM, a fresh IV. */
export async function sealHouseSignal(keyBytes: Uint8Array, plaintext: string): Promise<SealedHouseSignal> {
  return JSON.parse(coreNow().houseSignalSeal(keyBytes, plaintext));
}

/**
 * Opens a sealed SDP/ICE with the sender's call key; throws where it does
 * not open. Read as the web read it: forgiving `atob`, `TextDecoder` (U+FFFD,
 * one leading byte order mark dropped), the version not looked at.
 */
export async function openHouseSignal(keyBytes: Uint8Array, sealed: unknown): Promise<string> {
  return coreNow().houseSignalOpen(keyBytes, text(sealed));
}

/** `space_call_sdp` to one member, sealed — there is no plain one (3887). */
export function houseSdpFrame(spaceId: string | null, targetId: string, sdpType: 'offer' | 'answer', sealed: SealedHouseSignal): Record<string, unknown> {
  return JSON.parse(coreNow().houseSdpFrame(spaceId, targetId, sdpType, text(sealed)));
}

/** `space_call_ice` to one member, sealed — there is no plain one (3887). */
export function houseIceFrame(spaceId: string | null, targetId: string, sealed: SealedHouseSignal): Record<string, unknown> {
  return JSON.parse(coreNow().houseIceFrame(spaceId, targetId, text(sealed)));
}

/** A member's SDP or ICE as the house call reads it. */
export type HouseSignal =
  | { type: 'sdp'; fromId: string; sdpType: 'offer' | 'answer'; sealed: unknown }
  | { type: 'ice'; fromId: string; sealed: unknown }
  | { type: 'refused'; reason: string };

/**
 * `space_call_sdp` / `space_call_ice` read. A sealed body is any object (it
 * is opened with the sender's key). A plain SDP or candidate is refused
 * (3887): one the server slipped in would take an E2EE call's setup out of
 * its seal.
 */
export function readHouseSignal(msg: unknown): HouseSignal {
  return JSON.parse(coreNow().houseReadSignal(text(msg)));
}
