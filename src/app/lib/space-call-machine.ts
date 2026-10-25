/**
 * The house call's state machine (N2 step "P2P and calls", fifth part; card
 * 0.134.6): what `SpaceCallManager` decides, apart from what it does. Sans-IO
 * like the 1:1 call's machine (`call-machine.ts`): fed events — what the
 * person did, a server frame, the line opening, closing or timing out, a
 * deadline that ran out, a step of the manager's own work that finished
 * (keys out, offers made, the SFU connected or not, a move done) — it answers
 * with commands. It never touches a socket, a peer connection, LiveKit, a
 * worker or a stream; `space-call-manager.ts` does, in the order the commands
 * say.
 *
 *   idle → joining → active → leaving → idle
 *   media: mesh ↔ sfu (a pure function of the server's roster, 529), the SFU
 *   lost mid-call (3278), its move to the house's next server (3510ex)
 *
 * The view-model shape: `read()` is everything the call's screens and the
 * manager's guards ask, `act(event)` the one way in.
 *
 * WHERE IT RUNS: in the shared core (`core/src/calls/house.rs`, WebAssembly,
 * start module — a house call can ring at start; card 0.134.6). This file is
 * the adapter: events, commands and the view cross as JSON text. The machine
 * was the web app's own, lifted out of `space-call-manager.ts`;
 * `space-call-machine.json` holds what it answered before the core took it
 * over, and the core gives the same.
 */

import { coreNow } from './core';

export type SpaceCallState = 'idle' | 'joining' | 'active' | 'leaving';
export type SpaceCallMode = 'mesh' | 'sfu';
export type CallMediaType = 'audio' | 'video';

/** Default threshold above which (with an SFU node) the call goes over the SFU. */
export const DEFAULT_SFU_THRESHOLD = 6;
/** 3278: how many the mesh carries — the server's cap without an SFU. */
export const MESH_PARTICIPANT_CAP = 8;
/** Backoff of the signaling reconnect in a running call; the last value repeats. */
export const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000];

/** 1197: a call error is a code plus its data; the screen builds the sentence. */
export interface SpaceCallError {
  code: string;
  expiresAt?: string;
  reason?: string;
  cap?: number;
}

/** 2956: the answer to a guest admission. */
export type AdmissionResult =
  | { admitted: string[] }
  | { refused: 'calls_disabled' | 'not_possible' };

export type SpaceCallEvent =
  /** The person joins a house call. */
  | { e: 'join'; spaceId: string; deviceId: string; mediaType: CallMediaType; e2ee: boolean }
  /** The join threw (not cancelled while the media was asked). */
  | { e: 'joinFailed' }
  /** A line did not open in time; `joinPending`: the first join still waits on it. */
  | { e: 'lineTimeout'; secondLine: boolean; joinPending: boolean }
  /** The line closed. */
  | { e: 'lineClosed'; joinPending: boolean }
  /** The server refused the line's sign-in. */
  | { e: 'authError' }
  /** The reconnect deadline ran out. */
  | { e: 'reconnectTimer' }
  /** A server frame of the call (the sign-in frames excluded). */
  | { e: 'frame'; frame: unknown }
  /** A roster frame's keys are out (distributed or rotated); its frame again. */
  | { e: 'rosterKeysOut'; frame: unknown }
  /** A roster frame's offers are made; its frame again. */
  | { e: 'rosterDone'; frame: unknown }
  /** The switch to the SFU: connected — may it take over? */
  | { e: 'sfuConnected' }
  /** The switch to the SFU threw. */
  | { e: 'sfuFailed' }
  /** The switch to the SFU is over (ok or not). */
  | { e: 'sfuSwitchEnd' }
  /** The switch back to the mesh: the keys are out. */
  | { e: 'meshKeysOut' }
  /** The switch back to the mesh is over: `ok` when the offers were made (a throw ends it too). */
  | { e: 'meshDone'; ok: boolean }
  /** This call's SFU connection is gone (LiveKit lost, the manager checked it is the current one). */
  | { e: 'sfuLost' }
  /** The move to the call's next server: done (`ok`), else whether the lost connection is still the current one. */
  | { e: 'moveResult'; ok: boolean; same: boolean }
  /** The person leaves. */
  | { e: 'leave' }
  | { e: 'destroy' };

export type SpaceCallCommand =
  | { c: 'state'; state: SpaceCallState }
  /** A second join while a call runs. */
  | { c: 'joinIgnored' }
  /** Take the media, open the line. */
  | { c: 'prepareJoin' }
  | { c: 'error'; error: SpaceCallError }
  /** Let the join's promise fail. */
  | { c: 'rejectJoin'; why: 'timeout' | 'closed' | 'auth' }
  /** Open a line: the first join's second try, or a reconnect (drop the old line first). */
  | { c: 'openLine'; second: boolean; reconnect: boolean }
  | { c: 'reconnecting'; on: boolean }
  | { c: 'arm'; timer: 'reconnect'; ms: number }
  | { c: 'clear'; timer: 'reconnect' }
  | { c: 'moderators'; ids: string[] }
  | { c: 'guests'; ids: string[] }
  /** 556: fetch the questions' state anew. */
  | { c: 'questionsSync' }
  /** A roster frame's keys: distribute ours to `distribute`, or rotate and distribute to `rotate`; then `rosterKeysOut`. */
  | { c: 'rosterKeys'; frame: unknown; distribute: string[] | null; rotate: string[] | null }
  /** A peer left: close its connection, drop its streams and early candidates. */
  | { c: 'peerGone'; id: string }
  /** Offer to these peers (those without a connection), one after another. */
  | { c: 'meshOffers'; ids: string[] }
  | { c: 'refreshSfuKeys' }
  | { c: 'refreshMeshKeys' }
  /**
   * Tell the screens who is in the call: `roster` = the others by the
   * server's roster (SFU, or stranded without media), null = the mesh peers.
   */
  | { c: 'participants'; roster: string[] | null }
  /** Mesh → SFU: token, LiveKit, connect; then `sfuConnected`/`sfuFailed`, and `sfuSwitchEnd`. */
  | { c: 'switchToSfu' }
  /** The SFU connection takes over: keys, tracks, the mesh goes. */
  | { c: 'sfuTakeover' }
  /** The call ended while connecting: drop the fresh SFU connection. */
  | { c: 'sfuAbandon' }
  /** SFU → mesh: drop the SFU connection (and its screen streams when it was the SFU). */
  | { c: 'leaveSfu'; wasSfu: boolean }
  /** The switch back to the mesh: distribute our key to these (null: none), then `meshKeysOut`. */
  | { c: 'meshKeys'; distribute: string[] | null }
  | { c: 'stranded'; on: boolean }
  /** 3510ex: move to the call's next server; then `moveResult`. */
  | { c: 'moveSfu' }
  /** A frame the manager handles itself: SDP, ICE, the questions. */
  | { c: 'sdp'; frame: unknown }
  | { c: 'ice'; frame: unknown }
  | { c: 'questions'; frame: unknown }
  | { c: 'kicked' }
  | { c: 'muted'; track: unknown }
  | { c: 'admission'; requestId: string; result: AdmissionResult }
  | { c: 'sfuToken'; requestId: string; url?: string; token?: string; error?: string }
  | { c: 'sendLeave'; spaceId: string | null }
  /**
   * The call is over: screen share (stopped as `mode` carried it), mesh,
   * LiveKit, token waiters, questions, keys, media, line, admissions.
   */
  | { c: 'teardown'; mode: SpaceCallMode };

/** What the call's screens and the manager's guards read. */
export interface SpaceCallView {
  state: SpaceCallState;
  mode: SpaceCallMode;
  spaceId: string | null;
  myDeviceId: string | null;
  mediaType: CallMediaType;
  e2ee: boolean;
  /** Everyone in the call, this device included, in the order the server named them. */
  participantIds: string[];
  moderatorIds: string[];
  moderatorId: string | null;
  isModerator: boolean;
  guestIds: string[];
  sfuAvailable: boolean;
  sfuThreshold: number | null;
  sfuUrl: string | null;
  sfuLost: boolean;
  meshOwed: boolean;
  sfuStranded: boolean;
  transitioning: boolean;
  moving: boolean;
  reconnecting: boolean;
  reconnectAttempt: number;
  shuttingDown: boolean;
}

export class SpaceCallMachine {
  private core = new (coreNow().P2pHouseCallMachine)();

  read(): SpaceCallView {
    return JSON.parse(this.core.read());
  }

  act(ev: SpaceCallEvent): SpaceCallCommand[] {
    return JSON.parse(this.core.act(JSON.stringify(ev)));
  }
}
