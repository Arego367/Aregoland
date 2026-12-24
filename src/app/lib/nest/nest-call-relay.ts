/**
 * 5586 (Part 3 of 5349, Aras) — the own Nest as the call relay.
 *
 * A call's relay has two sources now: the own Nest's TURN (Nest 1.67,
 * `GET /nest/turn-credentials`, `fetchNestTurn`, card 10.74) and our servers'
 * (`turn-credentials.ts`, TURN_HOSTS). Ahead of any call — at start, when the
 * Nest list changes, on `online` and at half the credentials' life — this
 * device asks its own Nest for credentials and probes them: a connection
 * with relay candidates only gathers against the Nest's TURN for at most
 * NEST_PROBE_MS (a try that hears nothing at all gets one more at once,
 * 6149). A relay candidate = green: calls start over the Nest's
 * relay ONLY. No Nest, an old Nest, a Nest whose relay is off or closed, a
 * Nest at home behind NAT, a probe without a relay candidate = red: calls
 * start over our relay as before, nobody sees an error.
 *
 * Each side uses its own relay: this choice changes only this device's
 * candidates; the partner keeps whatever its own device chose.
 *
 * The fallback in the call (`call-manager.ts`, `space-call-manager.ts`): a
 * line started on the Nest's relay that does not stand within
 * NEST_CONNECT_MS of its first connectivity check takes our servers in as
 * well and restarts ICE once; the Nest is probed again at once.
 *
 * What leaves the device: the sealed credential request to the own Nest
 * (owner door), the probe's TURN allocation on the own Nest (no partner, no
 * media), then in a call the encrypted media through the Nest's relay
 * (DTLS-SRTP end to end; the Nest keeps nothing, privacy S2P2).
 */

import { buildIceServers } from '@/app/lib/turn-credentials';
import { iceErrorText, tallyIceError } from '@/app/lib/call-diagnostics';
import {
  getNestByteTransport,
  NEST_ENDPOINTS_CHANGED_EVENT,
  NEST_ENDPOINTS_SYNCED_EVENT,
  nestUrlBlockedByPage,
  type NestTurnAnswer,
} from '@/app/lib/nest/nest-byte-transport';

/** How long the probe waits for a relay candidate from the Nest's TURN. */
export const NEST_PROBE_MS = 3_000;

/**
 * How long a line started on the Nest's relay may take, from its first
 * connectivity check, before our servers are added (fallback in the call).
 * Relay-only checks over a working TURN stand in well under a second.
 */
export const NEST_CONNECT_MS = 4_000;

/** Fresh credentials this long before they run out. */
const NEST_REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** Probe again this often when the Nest gave none or the probe was red. */
const NEST_RETRY_MS = 15 * 60 * 1000;
/** Never probe faster than this (a tiny ttl must not loop). */
const NEST_MIN_REFRESH_MS = 60_000;

interface NestRelay {
  servers: RTCIceServer[];
  expiresAt: number;
}

let _relay: NestRelay | null = null;
/** Why calls do not start over the Nest (for the call trail), or the Nest's state. */
let _why = 'noch nicht geprüft';
let _running: Promise<void> | null = null;
let _timer: ReturnType<typeof setTimeout> | null = null;
let _on = false;

/** The Nest relay for a call now, or null (red, none, or run out). */
function relayNow(now: number): NestRelay | null {
  return _relay && _relay.expiresAt - NEST_REFRESH_MARGIN_MS > now ? _relay : null;
}

function scheduleIn(ms: number): void {
  if (_timer) clearTimeout(_timer);
  _timer = null;
  if (!_on) return;
  _timer = setTimeout(() => { _timer = null; void refreshNestRelay(); }, Math.max(NEST_MIN_REFRESH_MS, ms));
}

/** One line for the trail: why the Nest gives no credentials. */
function noText(a: NestTurnAnswer): string {
  if (a.kind === 'no') return `Nest gibt keine (${a.reason})`;
  if (a.kind === 'unreachable') return 'Nest nicht erreichbar';
  return 'Nest gibt Zugang';
}

/** What one relay-only probe saw (6134: a red probe says why). */
export interface RelayProbe {
  ok: boolean;
  /** relay = a relay candidate came; ended = gathering ended without one; timeout; error. */
  how: 'relay' | 'ended' | 'timeout' | 'error' | 'no-webrtc';
  /** Milliseconds from the start until the answer. */
  ms: number;
  /** Candidate types seen before the answer (relay-only: normally none but relay). */
  seen: string[];
  /** The error text, for `error`. */
  detail?: string;
  /** 6149: what the first try saw when this answer is the second try after a timeout. */
  first?: string;
}

/** One line for a trail or a scenario error. */
export function relayProbeText(p: RelayProbe): string {
  const line = `${p.how} after ${p.ms} ms, candidates: ${p.seen.length ? p.seen.join(',') : 'none'}${p.detail ? `, ${p.detail}` : ''}`;
  return p.first ? `${line}; first try: ${p.first}` : line;
}

/**
 * One gathering against the given TURN (relay-only unless said otherwise): ok
 * when a relay candidate comes within `ms`. Every path closes the probe
 * connection.
 */
async function probeRelayOnce(server: RTCIceServer, ms = NEST_PROBE_MS, policy: RTCIceTransportPolicy = 'relay'): Promise<RelayProbe> {
  const t0 = Date.now();
  const seen: string[] = [];
  // 6493: the gatherer's own errors name a red probe's cause (701 = TURN name
  // not resolved — kind's starved emulator, „candidates: none" twice).
  const errors = { errors: {} as Record<string, number>, errorText: '', errorFamilies: {} as Record<string, number> };
  const out = (how: RelayProbe['how'], detail?: string): RelayProbe => {
    const why = [detail, iceErrorText(errors).replace(/^, /, '')].filter(Boolean).join(', ');
    return { ok: how === 'relay', how, ms: Date.now() - t0, seen: [...seen], ...(why ? { detail: why } : {}) };
  };
  if (typeof RTCPeerConnection === 'undefined') return out('no-webrtc');
  let pc: RTCPeerConnection;
  try {
    pc = new RTCPeerConnection({ iceServers: [server], iceTransportPolicy: policy });
  } catch (e) { return out('error', e instanceof Error ? e.message : String(e)); }
  try {
    const found = new Promise<RelayProbe>((resolve) => {
      const t = setTimeout(() => resolve(out('timeout')), ms);
      pc.onicecandidateerror = (e) => tallyIceError(errors, e as RTCPeerConnectionIceErrorEvent);
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          const typ = / typ (\w+)/.exec(e.candidate.candidate)?.[1] ?? '?';
          seen.push(typ);
          if (typ === 'relay') { clearTimeout(t); resolve(out('relay')); }
        } else { clearTimeout(t); resolve(out('ended')); }
      };
    });
    pc.createDataChannel('nest-relay-probe');
    await pc.setLocalDescription(await pc.createOffer());
    return await found;
  } catch (e) {
    return out('error', e instanceof Error ? e.message : String(e));
  } finally {
    pc.onicecandidate = null;
    pc.onicecandidateerror = null;
    try { pc.close(); } catch { /* closed already */ }
  }
}

/**
 * The probe as the app and the scenario calls.nest-relay use it (6149). A
 * try that heard nothing at all (timeout: not one candidate, not the end of
 * gathering) is one lost TURN
 * allocation on the line, not a red relay — it gets one more try at once.
 * A relay that answered without a relay candidate (`ended`) or an error is
 * red on the first try.
 */
export async function probeRelayDetail(server: RTCIceServer, ms = NEST_PROBE_MS): Promise<RelayProbe> {
  const first = await probeRelayOnce(server, ms);
  if (first.how !== 'timeout') return first;
  const second = await probeRelayOnce(server, ms);
  return { ...second, first: relayProbeText(first) };
}

/** How long `relaySilenceText` listens. */
const SILENCE_LISTEN_MS = 12_000;

/**
 * 6914: why both tries of `probeRelayDetail` heard nothing — for the test
 * devices only, no call and no Nest check waits on it. A TURN that stays silent
 * gives no error in that time (measured in Chromium), so it would read like a
 * hanging name lookup; the same TURN is asked twice side by side: by its name
 * and by its address. Only the address answers = the name lookup hangs; neither =
 * the line or the relay; both, late = it was a short gap. Every way is open,
 * so a host candidate says the browser has its network list at all.
 */
export async function relaySilenceText(server: RTCIceServer, address: string): Promise<string> {
  const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
    // By address only UDP and TCP: a TLS certificate names the host.
    .filter((u) => u.startsWith('turn:'))
    .map((u) => u.replace(/^turn:[^:?]+/, `turn:${address}`));
  const [byName, byAddress] = await Promise.all([
    probeRelayOnce(server, SILENCE_LISTEN_MS, 'all'),
    probeRelayOnce({ ...server, urls }, SILENCE_LISTEN_MS, 'all'),
  ]);
  return `by name ${relayProbeText(byName)}; by address ${address} ${relayProbeText(byAddress)}`;
}

/** One try as a yes/no (a TURN nobody answers stays red after `ms`). */
export async function probeRelay(server: RTCIceServer, ms = NEST_PROBE_MS): Promise<boolean> {
  return (await probeRelayOnce(server, ms)).ok;
}

/** Ask the own Nests in order and probe the first that gives credentials. */
async function runRefresh(): Promise<void> {
  const transport = getNestByteTransport();
  const own = transport.getEndpoints().filter((e) => !e.guest && !nestUrlBlockedByPage(e.url));
  if (!own.length) {
    _relay = null;
    _why = 'kein eigenes Nest';
    return; // the Nest list event brings the next try
  }
  let why = noText({ kind: 'unreachable' });
  for (const e of own) {
    const a = await transport.fetchNestTurn(e.url);
    if (a.kind !== 'ok') { why = noText(a); continue; }
    const server: RTCIceServer = { urls: a.urls, username: a.username, credential: a.credential };
    const probe = await probeRelayDetail(server);
    if (!probe.ok) {
      why = `Nest-Relay-Probe rot (${relayProbeText(probe)})`;
      continue;
    }
    const servers: RTCIceServer[] = [];
    if (a.stunUrls.length) servers.push({ urls: a.stunUrls });
    servers.push(server);
    const ttlMs = a.ttl * 1000;
    _relay = { servers, expiresAt: Date.now() + ttlMs };
    _why = 'Nest-Relay';
    scheduleIn(Math.floor(ttlMs / 2));
    return;
  }
  _relay = null;
  _why = why;
  scheduleIn(NEST_RETRY_MS);
}

/** Ask and probe now (one run at a time; a call never waits on it). */
export function refreshNestRelay(): Promise<void> {
  if (!_running) {
    _running = runRefresh().catch(() => { _relay = null; _why = 'Nest-Prüfung fehlgeschlagen'; scheduleIn(NEST_RETRY_MS); })
      .finally(() => { _running = null; });
  }
  return _running;
}

/**
 * Switch the probing on — from the app start (BackgroundPiece), after the
 * Nest transport. Idempotent; without `window` a no-op.
 */
export function initNestCallRelay(): void {
  if (_on || typeof window === 'undefined') return;
  _on = true;
  const again = () => { void refreshNestRelay(); };
  window.addEventListener('online', again);
  window.addEventListener(NEST_ENDPOINTS_CHANGED_EVENT, again);
  window.addEventListener(NEST_ENDPOINTS_SYNCED_EVENT, again);
  again();
}

/** For the test devices (scenario calls.nest-relay): green now, and why not. */
export function nestRelayState(): { green: boolean; why: string } {
  return { green: !!relayNow(Date.now()), why: _why };
}

/** A call's ICE servers and where its relay is. */
export interface CallIce {
  servers: RTCIceServer[];
  /** true = the Nest's relay only (the in-call fallback applies). */
  nest: boolean;
  /** For the call trail. */
  why: string;
}

/**
 * The ICE servers a call line starts with: the Nest's relay only when its
 * last probe was green and its credentials still hold, else ours as before
 * (`buildIceServers`). Never waits on the Nest.
 */
export async function callIceServers(): Promise<CallIce> {
  const relay = relayNow(Date.now());
  if (relay) return { servers: relay.servers, nest: true, why: 'Nest-Relay' };
  return { servers: await buildIceServers(), nest: false, why: _why };
}

/**
 * A line on the Nest's relay did not stand in time: its servers plus ours
 * (for the line's ICE restart). The Nest is probed again at once, so the
 * next call starts over ours when the Nest's relay is gone.
 */
export async function nestFallbackServers(nestServers: RTCIceServer[]): Promise<RTCIceServer[]> {
  void refreshNestRelay();
  return [...nestServers, ...(await buildIceServers())];
}
