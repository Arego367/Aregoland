/**
 * 5285 (Aras 5284) — the media path of the 1:1 call. Every call starts at
 * once over our relay server (TURN): the connection is built with relay
 * candidates only, so the first working pair is the relay one and nobody
 * waits while ICE probes direct pairs that may never work. Once the secured
 * line stands, the caller looks for the direct way in the running call (one
 * ICE restart with all candidate types); the media keeps flowing over the
 * relay until the direct pair is writable and then takes it over, without a
 * break. A chat line that already runs direct to that device lets the call
 * start direct right away.
 *
 * The relay only passes the encrypted media on (DTLS-SRTP end to end) and
 * keeps nothing (card 4, privacy S2P2).
 *
 * 5462: the rules (the start policy, the relay, the chosen pair, the
 * switch read) are the core's — card App part `callpath`
 * (`core/src/cards/app/call_path.rs`); this file asks it and keeps the
 * connection's statistics and the device store.
 *
 * Helpers here; `call-manager.ts` builds the connection with them, and
 * (5286) `space-call-manager.ts` each line of a group call: a person who joins
 * a running group call hears the others at once over the relay, and each of
 * his lines finds its direct way on its own. The lines already running are
 * not touched.
 *
 * 5287 (Aras 5284 Q1107): a switch in the People settings („Anrufe über den
 * Server starten", on by default) turns the relay start off on this device.
 * Off, every call and every group line starts with all candidate types, as
 * before 5285 — the relay stays a fallback ICE may pick, but nobody starts on
 * it, so the setup may take longer again.
 */

import { CoreCard, queryCard } from '@/app/lib/core/app-core';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';

/** 5462: ask card App part `callpath` (`call_path.rs`). */
function pathAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callpath: { q, a: JSON.stringify(a) } });
}

/**
 * 5287: the switch stays on this device — whether the relay start helps
 * depends on this device's network (a phone on mobile data, a PC behind a
 * company firewall), not on the person.
 */
const RELAY_START_KEY = localKey('aregoland_call_relay_start', {
  stays: 'device',
  why: 'Anruf-Startweg dieses Geräts: ob der Start über den Relay hilft, hängt am Netz dieses Geräts.',
});

/** 5287: do calls start over the relay on this device? Never set → yes. */
export function loadRelayStart(): boolean {
  return pathAsk<boolean>('relayStartOn', { raw: readLocal(RELAY_START_KEY) });
}

/** 5287: store the switch; false when the storage refused the write. */
export function setRelayStart(on: boolean): boolean {
  return writeLocal(RELAY_START_KEY, on ? 'on' : 'off');
}

export type CallIcePolicy = 'relay' | 'all';

/** How the call's connection starts: its candidate policy and why (for the call trail). */
export interface CallStart {
  policy: CallIcePolicy;
  why: string;
}

/** Do these ICE servers carry a relay (TURN with credentials)? */
export function hasRelay(servers: RTCIceServer[]): boolean {
  return pathAsk<boolean>('hasRelay', { servers });
}

/**
 * The start policy: over the relay whenever there is one, unless the chat
 * line to that device already runs direct. Without relay credentials (the
 * fetch failed) all candidate types — a relay-only connection without a relay
 * would have no candidate at all. With the relay start switched off
 * (`relayStart` false, 5287) all candidate types from the start as well.
 */
export function callStart(servers: RTCIceServer[], chatLineDirect: boolean, relayStart = true): CallStart {
  return pathAsk<CallStart>('start', { servers, chatLineDirect, relayStart });
}

/** The candidate types of the pair the media runs on now (never an address). */
export interface MediaRoute {
  local: string;
  remote: string;
  protocol: string;
  rtt: number | null;
}

/** The selected candidate pair from a stats report; null when none is selected yet. */
export function selectedRoute(stats: Map<string, Record<string, unknown>>): MediaRoute | null {
  // The transport names the selected pair (Chrome, Safari); Firefox marks it `selected`.
  // Only the members the core reads go over, in the report's order.
  const rows = [...stats].map(([id, r]) => [id, Object.fromEntries(STATS_READ.filter((k) => k in r).map((k) => [k, r[k]]))]);
  const r = pathAsk<MediaRoute | null>('route', { stats: rows });
  return r && { local: r.local, remote: r.remote, protocol: r.protocol, rtt: r.rtt };
}

/** The stats members the chosen-pair rule reads (`call_path.rs`). */
const STATS_READ = ['type', 'selectedCandidatePairId', 'state', 'selected', 'nominated', 'localCandidateId', 'remoteCandidateId', 'candidateType', 'protocol', 'currentRoundTripTime'] as const;

/** Does the media run through the relay (either end on a relay candidate)? */
export function routeIsRelayed(route: MediaRoute): boolean {
  return pathAsk<boolean>('relayed', { route });
}

/** One trail line for a route (candidate types only). */
export function routeText(route: MediaRoute | null): string {
  if (!route) return 'kein gewähltes Paar';
  const how = routeIsRelayed(route) ? 'Relay' : 'direkt';
  return `${how}: lokal=${route.local}/${route.protocol} fern=${route.remote} rtt=${route.rtt ?? '?'}s`;
}

/** The connection's stats by id, or null (an engine without getStats, a closed line). */
export async function readStats(pc: RTCPeerConnection): Promise<Map<string, Record<string, unknown>> | null> {
  if (typeof pc.getStats !== 'function') return null;
  try {
    const out = new Map<string, Record<string, unknown>>();
    (await pc.getStats()).forEach((r: Record<string, unknown>) => out.set(String(r.id), r));
    return out;
  } catch { return null; }
}
