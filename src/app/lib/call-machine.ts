/**
 * The 1:1 call's state machine (N2 step "P2P and calls", fourth part; card
 * 0.134.6): what `CallManager` decides, apart from what it does. Sans-IO like
 * the transport (card 0.134.2): it is fed events — what the person did, what
 * the peer's call signal says, what the media connection reports, a deadline
 * that ran out, a step of the manager's own setup that finished — and the
 * time, and answers with commands. It never touches a peer connection, a
 * stream, a timer or the send queue; `call-manager.ts` does, in the order
 * the commands say.
 *
 *   caller:  idle → ringing → connecting → active → ended → idle
 *   callee:  idle → incoming → connecting → active → ended → idle
 *
 * The view-model shape: `read()` is everything the call's screens and the
 * manager's guards ask, `act(event)` the one way in.
 *
 * WHERE IT RUNS: in the shared core (`core/src/calls/one_to_one.rs`,
 * WebAssembly, start module — a call can ring at start; card 0.134.6). This
 * file is the adapter: events, commands and the view cross as JSON text. The
 * machine was the web app's own, lifted out of `call-manager.ts`;
 * `call-machine.json` holds what it answered before the core took it over,
 * and the core gives the same.
 */

import { coreNow } from './core';

export type CallState = 'idle' | 'ringing' | 'incoming' | 'connecting' | 'active' | 'ended';
export type CallType = 'audio' | 'video';
/** The machine's deadlines; the manager arms and clears them as told. */
export type CallTimer = 'ring' | 'connect' | 'reconnect' | 'resend' | 'ringConfirm';

export const RING_TIMEOUT_MS = 30_000;
/* 666 — the caller's cap on waiting for a callee that accepted but is still
   coming is the core's (5984k: `ringAcceptMaxMs` in `call-care.ts`). */
/** 454d — from the answer to a real 'connected'. */
export const CONNECT_TIMEOUT_MS = 30_000;
/** 454d — a dropped media path may come back within this. */
export const RECONNECT_GRACE_MS = 15_000;
/** 538af/739ad — the offer resend: dense first, then the calm beat. */
export const OFFER_RESEND_FAST_MS = 700;
export const OFFER_RESEND_FAST_COUNT = 8;
export const OFFER_RESEND_INTERVAL_MS = 2_000;
/** 4880 — the callee's answer resend until the media line stands. */
export const ANSWER_RESEND_MS = 3_000;
/** call-ring-confirm: an older callee never says it rings; the gate opens by itself. */
export const RING_CONFIRM_FALLBACK_MS = 4_000;

/** A call signal as the machine reads it (`CallSignal` of `p2p-manager.ts`). */
export interface CallSignalIn {
  action: string;
  callType?: CallType;
  sdp?: string;
  restart?: boolean;
}

/** A call signal the machine sends; the manager adds the envelope (`_t`, nonce). */
export interface CallSignalOut {
  action: 'hangup' | 'ringing' | 'accepted' | 'answer' | 'offer';
  callType: CallType;
  sdp?: string;
  /** 2958: an ICE-restart offer, never a new call. */
  restart?: true;
  reason?: 'rejected';
}

export type CallEvent =
  /** The person (or the orchestrator) starts a call. */
  | { e: 'start'; callType: CallType }
  /** The caller's media and ICE servers are there: its peer connection is built now (if the token still holds). */
  | { e: 'outgoingPc'; gen: number }
  /** The caller's offer is made and set (its setup token). */
  | { e: 'offerMade'; gen: number; sdp: string }
  /** A setup step threw (not cancelled). */
  | { e: 'setupFailed'; gen: number; phase: 'start' | 'accept' }
  /** The peer's call signal. */
  | { e: 'signal'; signal: CallSignalIn }
  /** The callee's ICE servers came: may its peer connection be built now? */
  | { e: 'incomingPc'; token: number }
  /** Building the callee's peer connection threw. */
  | { e: 'incomingFailed' }
  /** The callee's setup run is over (ok or not). */
  | { e: 'incomingDone'; token: number }
  /** A renegotiation offer is set as the remote description. */
  | { e: 'renegotiated'; sdp: string | null }
  /** The answer to that renegotiation offer is made and set. */
  | { e: 'renegotiationAnswer'; sdp: string }
  /** Caller: the ICE-restart offer is made and set. */
  | { e: 'restartOfferMade'; sdp: string }
  /** The person accepts. */
  | { e: 'accept' }
  /** The callee's answer is made and set. */
  | { e: 'answerMade'; gen: number; sdp: string }
  /**
   * The caller set the callee's answer (its setup token); `connected`: the
   * media line already stands. 3851j: a call torn down meanwhile is not
   * brought back to 'connecting'.
   */
  | { e: 'answerApplied'; gen: number; connected: boolean }
  | { e: 'reject' }
  | { e: 'hangup' }
  /** connectionState 'connected' or iceConnectionState 'connected'/'completed'. */
  | { e: 'mediaConnected' }
  | { e: 'mediaFailed' }
  | { e: 'mediaDisconnected'; now: number }
  /** A deadline ran out; `connected`: the media line stands right now. */
  | { e: 'timer'; timer: CallTimer; connected?: boolean }
  /** 666 — the callee says over the server: accepted, my line comes. */
  | { e: 'acceptPending'; now: number }
  | { e: 'destroy' };

export type CallCommand =
  /** The state changed: tell the screens (and redraw the streams). */
  | { c: 'state'; state: CallState; callType: CallType }
  /** Queue a call signal (sent in order once the sealed line takes it). */
  | { c: 'enqueue'; signal: CallSignalOut }
  /** Send a call signal now, past the queue. */
  | { c: 'send'; signal: CallSignalOut }
  | { c: 'arm'; timer: CallTimer; ms: number }
  | { c: 'clear'; timer: CallTimer }
  /** Caller: does it ring over there (the connecting screen or „Es klingelt …"). */
  | { c: 'peerRinging'; ringing: boolean; reason: 'peer' | 'fallback' | null }
  /** A second start while a call runs: release the stream handed in. */
  | { c: 'startIgnored' }
  /** Caller: take the microphone/camera, build the connection, make the offer. */
  | { c: 'prepareOutgoing'; gen: number }
  /** Caller: hold the offer and queue it (its nonce stays for every resend). */
  | { c: 'sendOffer'; sdp: string }
  /** Caller: queue the held offer and the ringing-phase candidates again. */
  | { c: 'resendOffer' }
  /** Callee: hold the answer and queue it (its nonce stays for every resend, 4880). */
  | { c: 'sendAnswer'; sdp: string }
  /** Callee: queue the held answer and its own candidates again (4880). */
  | { c: 'resendAnswer' }
  /** Caller: queue its own candidates again once it holds the answer (4963). */
  | { c: 'resendIce' }
  /** Glare lost: drop our own attempt quietly (media, connection, queue). */
  | { c: 'yieldGlare' }
  /** Callee: a new setup run begins — its ready promise first (an accept may wait on it). */
  | { c: 'pcReady'; token: number }
  /** Callee: fetch the ICE servers for this offer and build the connection. */
  | { c: 'prepareIncoming'; token: number; sdp: string }
  /** Callee: build the connection now and set the offer. */
  | { c: 'buildIncoming' }
  /** Callee: a waiting accept may go on. */
  | { c: 'releasePcReady' }
  /** Answer a renegotiation offer (an ICE restart of the peer). */
  | { c: 'renegotiate'; sdp: string }
  /** Set the peer's answer: the first (`initial`) or a renegotiation's. */
  | { c: 'applyAnswer'; sdp: string; initial: boolean }
  /** Hand a remote candidate to the connection (held until the remote description stands). */
  | { c: 'addIce' }
  /** Callee: take the microphone/camera and make the answer. */
  | { c: 'prepareAnswer'; gen: number }
  | { c: 'streams' }
  | { c: 'error'; phase: 'start' | 'accept' }
  /** Caller: the callee pressed Accept. */
  | { c: 'remoteAccepted' }
  /** The media line stands: report its path once. */
  | { c: 'reportMediaPath' }
  /** A failed line's candidate pairs into the diagnostics. */
  | { c: 'logPairs' }
  /** A failed line: its pairs, then hang up if it is still this call's line. */
  | { c: 'failHangup' }
  /** Caller: an ICE restart offer. */
  | { c: 'iceRestart' }
  /** 666: the accept-pending cap is reached; nothing extends any more. */
  | { c: 'acceptPendingCapped' }
  /** The call is over: release media, connection, queue, audio route. */
  | { c: 'teardown' };

/** What the call's screens and the manager's guards read. */
export interface CallView {
  state: CallState;
  callType: CallType;
  isCaller: boolean;
  /** A peer connection stands for this call. */
  pc: boolean;
  /** Caller: the callee's device rings (or the fallback passed). */
  peerRinging: boolean;
  /** Caller: the callee pressed Accept. */
  remoteAccepted: boolean;
  /** 2958kl — when the last call's media had dropped (null: it ran to the end). */
  lastMediaLostAt: number | null;
  /** 2943 — the setup token; a run holding an older one is stale. */
  gen: number;
  /** Callee: the current setup run's token while a pcReady stands, else null. */
  incoming: number | null;
}

export class CallMachine {
  private core = new (coreNow().P2pCallMachine)();

  /** Arego ids for glare: the lower one stays the caller. */
  setDeviceIds(local: string, peer: string): void {
    this.core.setDeviceIds(local, peer);
  }

  read(): CallView {
    return JSON.parse(this.core.read());
  }

  act(ev: CallEvent): CallCommand[] {
    return JSON.parse(this.core.act(JSON.stringify(ev)));
  }
}
