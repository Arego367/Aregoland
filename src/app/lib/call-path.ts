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
 * Pure helpers here; `call-manager.ts` builds the connection with them, and
 * (5286) `space-call-manager.ts` each line of a group call: a person who joins
 * a running group call hears the others at once over the relay, and each of
 * his lines finds its direct way on its own. The lines already running are
 * not touched.
 */

export type CallIcePolicy = 'relay' | 'all';

/** How the call's connection starts: its candidate policy and why (for the call trail). */
export interface CallStart {
  policy: CallIcePolicy;
  why: string;
}

/** Do these ICE servers carry a relay (TURN with credentials)? */
export function hasRelay(servers: RTCIceServer[]): boolean {
  return servers.some((s) => !!s.username && !!s.credential);
}

/**
 * The start policy: over the relay whenever there is one, unless the chat
 * line to that device already runs direct. Without relay credentials (the
 * fetch failed) all candidate types — a relay-only connection without a relay
 * would have no candidate at all.
 */
export function callStart(servers: RTCIceServer[], chatLineDirect: boolean): CallStart {
  if (!hasRelay(servers)) return { policy: 'all', why: 'ohne Relay (keine TURN-Zugangsdaten)' };
  if (chatLineDirect) return { policy: 'all', why: 'direkt (Chat-Leitung läuft direkt)' };
  return { policy: 'relay', why: 'über den Relay, Direktweg folgt im Gespräch' };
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
  let pair: Record<string, unknown> | undefined;
  // The transport names the selected pair (Chrome, Safari); Firefox marks it `selected`.
  for (const r of stats.values()) {
    if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') {
      pair = stats.get(r.selectedCandidatePairId);
      if (pair) break;
    }
  }
  if (!pair) {
    for (const r of stats.values()) {
      if (r.type !== 'candidate-pair' || r.state !== 'succeeded') continue;
      if (r.selected === true) { pair = r; break; }
      if (r.nominated === true && !pair) pair = r;
    }
  }
  if (!pair) return null;
  const local = stats.get(String(pair.localCandidateId));
  const remote = stats.get(String(pair.remoteCandidateId));
  if (!local || !remote) return null;
  return {
    local: String(local.candidateType ?? '?'),
    remote: String(remote.candidateType ?? '?'),
    protocol: String(local.protocol ?? '?'),
    rtt: typeof pair.currentRoundTripTime === 'number' ? pair.currentRoundTripTime : null,
  };
}

/** Does the media run through the relay (either end on a relay candidate)? */
export function routeIsRelayed(route: MediaRoute): boolean {
  return route.local === 'relay' || route.remote === 'relay';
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
