//! The 1:1 call's state machine (N2 step "P2P and calls", fourth part; card
//! 0.134.6; TS `src/app/lib/call-machine.ts`, driven by
//! `src/app/lib/call-manager.ts`). Sans-IO like the transport (card 0.134.2):
//! fed events — what the person did, the peer's call signal, the media
//! connection's reports, a deadline that ran out, a step of the platform's
//! own setup that finished — and the time, it answers with commands. It never
//! touches a peer connection, a stream, a timer or a send queue; the platform
//! does, in the order the commands say. Vectors: `call-machine.json`.
//!
//! ```text
//! caller:  idle → ringing → connecting → active → ended → idle
//! callee:  idle → incoming → connecting → active → ended → idle
//! ```
//!
//! The view-model shape: [`CallMachine::read`] is everything the call's
//! screens and the platform's guards ask, [`CallMachine::act`] the one way in.

use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv};

pub const RING_TIMEOUT_MS: i64 = 30_000;
/// 666 — the caller's cap on waiting for a callee that accepted but is still coming.
pub const RING_ACCEPT_MAX_TOTAL_MS: i64 = 120_000;
/// 454d — from the answer to a real 'connected'.
pub const CONNECT_TIMEOUT_MS: i64 = 30_000;
/// 454d — a dropped media path may come back within this.
pub const RECONNECT_GRACE_MS: i64 = 15_000;
/// 538af/739ad — the offer resend: dense first, then the calm beat.
pub const OFFER_RESEND_FAST_MS: i64 = 700;
pub const OFFER_RESEND_FAST_COUNT: u32 = 8;
pub const OFFER_RESEND_INTERVAL_MS: i64 = 2_000;
/// 4880 — the callee's answer resend until the media line stands: an answer
/// lost on the way (a sealed frame the caller could not open, 13.11.2026) was
/// never sent again, and the caller's offer doubles are dropped as doubles.
/// 4909: until the secured line stands, not the ICE path alone (14.11.2026).
pub const ANSWER_RESEND_MS: i64 = 3_000;
/// 4963 — the caller's own candidates again once it holds the answer, until
/// the secured line stands: they went while it rang and the offer resend
/// stops when the callee rings (16.11.2026: safari-mac → kind twice, the
/// callee had the offer and answered but none of the caller's candidates —
/// „fern keine" — and nothing ever carried them again).
pub const CALLER_ICE_RESEND_MS: i64 = 3_000;
/// An older callee never says it rings; the gate opens by itself.
pub const RING_CONFIRM_FALLBACK_MS: i64 = 4_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallState {
    Idle,
    Ringing,
    Incoming,
    Connecting,
    Active,
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallType {
    Audio,
    Video,
}

/// The machine's deadlines; the platform arms and clears them as told.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallTimer {
    Ring,
    Connect,
    Reconnect,
    Resend,
    RingConfirm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Start,
    Accept,
}

/// A call signal as the machine reads it (`CallSignal` as `p2p-signal.ts` read it).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SignalIn {
    pub action: String,
    pub call_type: Option<CallType>,
    pub sdp: Option<String>,
    pub restart: Option<bool>,
}

/// A call signal the machine sends; the platform adds the envelope (`_t`, nonce).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignalOut {
    pub action: &'static str,
    pub call_type: Option<CallType>,
    pub sdp: Option<String>,
    /// 2958: an ICE-restart offer, never a new call.
    pub restart: Option<bool>,
    pub reason: Option<&'static str>,
}

impl SignalOut {
    fn new(action: &'static str, call_type: Option<CallType>) -> SignalOut {
        SignalOut { action, call_type, sdp: None, restart: None, reason: None }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// The person (or the orchestrator) starts a call.
    Start { call_type: CallType },
    /// The caller's media and ICE servers are there: its connection is built now.
    OutgoingPc { gen: u64 },
    /// The caller's offer is made and set.
    OfferMade { gen: u64, sdp: String },
    /// A setup step threw (not cancelled).
    SetupFailed { gen: u64, phase: Phase },
    /// The peer's call signal.
    Signal { signal: SignalIn },
    /// The callee's ICE servers came: may its connection be built now?
    IncomingPc { token: u64 },
    /// Building the callee's connection threw.
    IncomingFailed,
    /// The callee's setup run is over.
    IncomingDone { token: u64 },
    /// A renegotiation offer is set as the remote description.
    Renegotiated { sdp: Option<String> },
    /// The answer to that renegotiation offer is made and set.
    RenegotiationAnswer { sdp: String },
    /// Caller: the ICE-restart offer is made and set.
    RestartOfferMade { sdp: String },
    /// The person accepts.
    Accept,
    /// The callee's answer is made and set.
    AnswerMade { gen: u64, sdp: String },
    /// The caller set the callee's answer (its setup token); `connected`: the
    /// media line already stands. 3851j: a call torn down meanwhile is not
    /// brought back to 'connecting'.
    AnswerApplied { gen: u64, connected: bool },
    Reject,
    Hangup,
    MediaConnected,
    MediaFailed,
    MediaDisconnected { now: i64 },
    /// A deadline ran out; `connected`: the media line stands right now.
    Timer {
        timer: CallTimer,
        connected: Option<bool>,
    },
    /// 666 — the callee says over the server: accepted, my line comes.
    AcceptPending { now: i64 },
    Destroy,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    /// The state changed: tell the screens.
    State {
        state: CallState,
        call_type: Option<CallType>,
    },
    /// Queue a call signal (sent in order once the sealed line takes it).
    Enqueue { signal: SignalOut },
    /// Send a call signal now, past the queue.
    Send { signal: SignalOut },
    Arm { timer: CallTimer, ms: i64 },
    Clear { timer: CallTimer },
    /// Caller: does it ring over there.
    PeerRinging { ringing: bool, reason: Option<&'static str> },
    /// A second start while a call runs.
    StartIgnored,
    /// Caller: take the microphone/camera, build the connection, make the offer.
    PrepareOutgoing { gen: u64 },
    /// Caller: hold the offer and queue it.
    SendOffer { sdp: String },
    /// Caller: queue the held offer and the ringing-phase candidates again.
    ResendOffer,
    /// Callee: hold the answer and queue it.
    SendAnswer { sdp: String },
    /// Callee: queue the held answer and its own candidates again.
    ResendAnswer,
    /// Caller: queue its own candidates again (4963).
    ResendIce,
    /// Glare lost: drop our own attempt quietly.
    YieldGlare,
    /// Callee: a new setup run begins — its ready promise first.
    PcReady { token: u64 },
    /// Callee: fetch the ICE servers for this offer and build the connection.
    PrepareIncoming {
        token: u64,
        sdp: Option<String>,
    },
    /// Callee: build the connection now and set the offer.
    BuildIncoming,
    /// Callee: a waiting accept may go on.
    ReleasePcReady,
    /// Answer a renegotiation offer.
    Renegotiate {
        sdp: Option<String>,
    },
    /// Set the peer's answer: the first (`initial`) or a renegotiation's.
    ApplyAnswer {
        sdp: Option<String>,
        initial: bool,
    },
    /// Hand a remote candidate to the connection.
    AddIce,
    /// Callee: take the microphone/camera and make the answer.
    PrepareAnswer { gen: u64 },
    Streams,
    Error { phase: Phase },
    /// Caller: the callee pressed Accept.
    RemoteAccepted,
    /// The media line stands: report its path once.
    ReportMediaPath,
    /// A failed line's candidate pairs into the diagnostics.
    LogPairs,
    /// A failed line: its pairs, then hang up if it is still this call's line.
    FailHangup,
    /// Caller: an ICE restart offer.
    IceRestart,
    /// 666: the accept-pending cap is reached.
    AcceptPendingCapped,
    /// The call is over: release media, connection, queue, audio route.
    Teardown,
}

/// What the call's screens and the platform's guards read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallView {
    pub state: CallState,
    pub call_type: Option<CallType>,
    pub is_caller: bool,
    /// A peer connection stands for this call.
    pub pc: bool,
    /// Caller: the callee's device rings (or the fallback passed).
    pub peer_ringing: bool,
    /// Caller: the callee pressed Accept.
    pub remote_accepted: bool,
    /// 2958kl — when the last call's media had dropped (None: it ran to the end).
    pub last_media_lost_at: Option<i64>,
    /// 2943 — the setup token; a run holding an older one is stale.
    pub gen: u64,
    /// Callee: the current setup run's token while its ready promise stands.
    pub incoming: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct CallMachine {
    state: CallState,
    call_type: Option<CallType>,
    is_caller: bool,
    pc: bool,
    gen: u64,
    incoming: Option<u64>,
    incoming_seq: u64,
    has_offer: bool,
    has_answer: bool,
    offer_arrived: bool,
    remote_offer_sdp: Option<String>,
    remote_accepted: bool,
    remote_accepted_at: Option<i64>,
    ring_confirmed: bool,
    media_lost_at: Option<i64>,
    last_media_lost_at: Option<i64>,
    resend_tick: u32,
    armed: [bool; 5],
    local: Option<String>,
    peer: Option<String>,
}

impl Default for CallMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl CallMachine {
    pub fn new() -> CallMachine {
        CallMachine {
            state: CallState::Idle,
            call_type: Some(CallType::Audio),
            is_caller: false,
            pc: false,
            gen: 0,
            incoming: None,
            incoming_seq: 0,
            has_offer: false,
            has_answer: false,
            offer_arrived: false,
            remote_offer_sdp: None,
            remote_accepted: false,
            remote_accepted_at: None,
            ring_confirmed: false,
            media_lost_at: None,
            last_media_lost_at: None,
            resend_tick: 0,
            armed: [false; 5],
            local: None,
            peer: None,
        }
    }

    /// Arego ids for glare: the lower one stays the caller.
    pub fn set_device_ids(&mut self, local: &str, peer: &str) {
        self.local = Some(local.into());
        self.peer = Some(peer.into());
    }

    pub fn read(&self) -> CallView {
        CallView {
            state: self.state,
            call_type: self.call_type,
            is_caller: self.is_caller,
            pc: self.pc,
            peer_ringing: self.ring_confirmed,
            remote_accepted: self.remote_accepted,
            last_media_lost_at: self.last_media_lost_at,
            gen: self.gen,
            incoming: self.incoming,
        }
    }

    pub fn act(&mut self, ev: Event) -> Vec<Command> {
        let mut out = Vec::new();
        match ev {
            Event::Start { call_type } => self.start(call_type, &mut out),
            Event::OutgoingPc { gen } => {
                if gen == self.gen && self.state == CallState::Ringing {
                    self.pc = true;
                }
            }
            Event::OfferMade { gen, sdp } => self.offer_made(gen, sdp, &mut out),
            Event::SetupFailed { gen, phase } => {
                if gen == self.gen {
                    out.push(Command::Error { phase });
                    self.cleanup(&mut out);
                }
            }
            Event::Signal { signal } => self.signal(signal, &mut out),
            Event::IncomingPc { token } => {
                if self.state == CallState::Incoming && self.incoming == Some(token) {
                    self.pc = true;
                    out.push(Command::BuildIncoming);
                }
            }
            Event::IncomingFailed => self.cleanup(&mut out),
            Event::IncomingDone { token } => {
                if self.incoming == Some(token) {
                    out.push(Command::ReleasePcReady);
                }
            }
            Event::Renegotiated { sdp } => self.remote_offer_sdp = sdp,
            Event::RenegotiationAnswer { sdp } => {
                out.push(Command::Enqueue { signal: SignalOut { sdp: Some(sdp), ..SignalOut::new("answer", self.call_type) } });
            }
            Event::RestartOfferMade { sdp } => {
                out.push(Command::Enqueue { signal: SignalOut { sdp: Some(sdp), restart: Some(true), ..SignalOut::new("offer", self.call_type) } });
            }
            Event::Accept => self.accept(&mut out),
            Event::AnswerMade { gen, sdp } => {
                if gen == self.gen && self.state == CallState::Connecting {
                    out.push(Command::SendAnswer { sdp });
                    self.has_answer = true;
                    self.arm(CallTimer::Resend, ANSWER_RESEND_MS, &mut out);
                    self.arm(CallTimer::Connect, CONNECT_TIMEOUT_MS, &mut out);
                    out.push(Command::Streams);
                }
            }
            Event::AnswerApplied { gen, connected } => {
                // Only the caller's own ringing call takes its first answer.
                if gen != self.gen || self.state != CallState::Ringing {
                    return out;
                }
                self.set_state(CallState::Connecting, &mut out);
                self.arm(CallTimer::Connect, CONNECT_TIMEOUT_MS, &mut out);
                // 3425bh: the media line came up during the two awaits.
                if connected {
                    self.media_connected(&mut out);
                } else {
                    // 4963: our candidates may not have reached the callee.
                    self.arm(CallTimer::Resend, CALLER_ICE_RESEND_MS, &mut out);
                }
            }
            Event::Reject => {
                if self.state == CallState::Incoming {
                    // 3483: the decline says so — the caller shows „Anruf abgelehnt“.
                    out.push(Command::Send { signal: SignalOut { reason: Some("rejected"), ..SignalOut::new("hangup", self.call_type) } });
                    self.cleanup(&mut out);
                }
            }
            Event::Hangup => self.hangup(&mut out),
            Event::MediaConnected => self.media_connected(&mut out),
            Event::MediaFailed => {
                if self.state == CallState::Connecting {
                    // 3766h: during setup 'failed' is not final — the watchdog decides.
                    out.push(Command::LogPairs);
                    if !self.is_armed(CallTimer::Connect) {
                        self.arm(CallTimer::Connect, CONNECT_TIMEOUT_MS, &mut out);
                    }
                } else {
                    // 454d/2958: final — end it on both sides.
                    out.push(Command::FailHangup);
                }
            }
            Event::MediaDisconnected { now } => self.begin_reconnect(now, &mut out),
            Event::Timer { timer, connected } => self.timer(timer, connected.unwrap_or(false), &mut out),
            Event::AcceptPending { now } => self.accept_pending(now, &mut out),
            Event::Destroy => self.cleanup(&mut out),
        }
        out
    }

    // ── The caller ──────────────────────────────────────────────────────────

    fn start(&mut self, call_type: CallType, out: &mut Vec<Command>) {
        if self.state != CallState::Idle {
            out.push(Command::StartIgnored);
            return;
        }
        self.call_type = Some(call_type);
        self.is_caller = true; // 454d — only the caller restarts ICE
        self.set_state(CallState::Ringing, out);
        out.push(Command::PrepareOutgoing { gen: self.gen });
    }

    fn offer_made(&mut self, gen: u64, sdp: String, out: &mut Vec<Command>) {
        if gen != self.gen || self.state != CallState::Ringing {
            return;
        }
        self.has_offer = true;
        self.offer_arrived = false;
        out.push(Command::SendOffer { sdp });
        self.start_offer_resend(out);
        // Wait for the callee's 'ringing' before the screen says „Es klingelt …".
        if !self.ring_confirmed && !self.is_armed(CallTimer::RingConfirm) {
            self.arm(CallTimer::RingConfirm, RING_CONFIRM_FALLBACK_MS, out);
        }
        self.arm(CallTimer::Ring, RING_TIMEOUT_MS, out);
        out.push(Command::Streams);
    }

    fn start_offer_resend(&mut self, out: &mut Vec<Command>) {
        self.clear(CallTimer::Resend, out);
        self.resend_tick = 0;
        self.arm(CallTimer::Resend, self.resend_delay(), out);
    }

    fn resend_delay(&self) -> i64 {
        if self.resend_tick < OFFER_RESEND_FAST_COUNT {
            OFFER_RESEND_FAST_MS
        } else {
            OFFER_RESEND_INTERVAL_MS
        }
    }

    fn resend_offer_now(&self, out: &mut Vec<Command>) {
        if self.state == CallState::Ringing && self.has_offer {
            out.push(Command::ResendOffer);
        }
    }

    fn confirm_ringing(&mut self, out: &mut Vec<Command>) {
        self.clear(CallTimer::RingConfirm, out);
        if self.ring_confirmed {
            return;
        }
        self.ring_confirmed = true;
        out.push(Command::PeerRinging { ringing: true, reason: Some("peer") });
    }

    fn on_remote_accept(&mut self, out: &mut Vec<Command>) {
        self.confirm_ringing(out);
        self.offer_arrived = true;
        self.clear(CallTimer::Resend, out);
        if self.remote_accepted {
            return;
        }
        self.remote_accepted = true;
        self.arm(CallTimer::Ring, RING_TIMEOUT_MS, out);
        out.push(Command::RemoteAccepted);
    }

    fn accept_pending(&mut self, now: i64, out: &mut Vec<Command>) {
        if self.state != CallState::Ringing || self.remote_accepted {
            return;
        }
        self.confirm_ringing(out);
        let first = *self.remote_accepted_at.get_or_insert(now);
        if now - first > RING_ACCEPT_MAX_TOTAL_MS {
            out.push(Command::AcceptPendingCapped);
            return;
        }
        self.arm(CallTimer::Ring, RING_TIMEOUT_MS, out);
        // 739ad: the callee is awake — the offer again at once.
        self.resend_offer_now(out);
    }

    // ── The peer's signals ──────────────────────────────────────────────────

    fn signal(&mut self, s: SignalIn, out: &mut Vec<Command>) {
        match s.action.as_str() {
            "offer" => self.offer(s, out),
            "answer" => self.answer(s, out),
            "ice" => out.push(Command::AddIce),
            // 750: a stray hangup without a call ends nothing.
            "hangup" if self.state != CallState::Idle => self.cleanup(out),
            "ringing" if self.state == CallState::Ringing && self.is_caller => {
                self.confirm_ringing(out);
                self.offer_arrived = true;
                // 3426p: it rings over there — stop re-sending.
                self.clear(CallTimer::Resend, out);
            }
            "accepted" if self.state == CallState::Ringing && self.is_caller => self.on_remote_accept(out),
            _ => {}
        }
    }

    fn offer(&mut self, s: SignalIn, out: &mut Vec<Command>) {
        // 750: a double of the offer already taken — dropped, never answered as busy.
        if self.remote_offer_sdp.is_some() && s.sdp == self.remote_offer_sdp {
            return;
        }
        // 454d: a renegotiation of the running call.
        if self.pc && matches!(self.state, CallState::Active | CallState::Connecting) {
            out.push(Command::Renegotiate { sdp: s.sdp });
            return;
        }
        // 2958: an ICE-restart offer without a running call is no new call.
        if s.restart == Some(true) {
            out.push(Command::Send { signal: SignalOut::new("hangup", s.call_type) });
            return;
        }
        if self.state == CallState::Ringing && self.local.is_some() && self.peer.is_some() {
            // Glare: the lower id stays the caller (compared as JavaScript compares strings).
            if utf16_less(self.local.as_deref().unwrap_or(""), self.peer.as_deref().unwrap_or("")) {
                return;
            }
            self.clear(CallTimer::Ring, out);
            self.clear(CallTimer::Resend, out);
            self.reset_ring_confirm(out);
            self.gen += 1; // 2943 — our own setup may still be awaiting
            self.pc = false;
            out.push(Command::YieldGlare);
            self.state = CallState::Idle; // quietly, no 'ended' flicker
        } else if self.state != CallState::Idle {
            // Busy.
            out.push(Command::Send { signal: SignalOut::new("hangup", s.call_type) });
            return;
        }
        self.remote_offer_sdp = s.sdp.clone();
        self.call_type = s.call_type;
        self.is_caller = false;
        self.incoming_seq += 1;
        self.incoming = Some(self.incoming_seq);
        out.push(Command::PcReady { token: self.incoming_seq });
        self.set_state(CallState::Incoming, out);
        out.push(Command::Enqueue { signal: SignalOut::new("ringing", self.call_type) });
        // The ring deadline at once — the TURN fetch has none of its own.
        self.arm(CallTimer::Ring, RING_TIMEOUT_MS, out);
        out.push(Command::PrepareIncoming { token: self.incoming_seq, sdp: s.sdp });
    }

    fn answer(&mut self, s: SignalIn, out: &mut Vec<Command>) {
        if !self.pc {
            return;
        }
        match self.state {
            CallState::Ringing => {
                self.clear(CallTimer::Ring, out);
                self.clear(CallTimer::Resend, out);
                out.push(Command::ApplyAnswer { sdp: s.sdp, initial: true });
            }
            // 454d: the answer to our own ICE restart.
            CallState::Connecting | CallState::Active => out.push(Command::ApplyAnswer { sdp: s.sdp, initial: false }),
            _ => {}
        }
    }

    // ── The callee ──────────────────────────────────────────────────────────

    fn accept(&mut self, out: &mut Vec<Command>) {
        if self.state != CallState::Incoming || !self.pc {
            return;
        }
        self.clear(CallTimer::Ring, out);
        self.set_state(CallState::Connecting, out);
        // 3426aa: tell the caller now, not with the answer.
        out.push(Command::Enqueue { signal: SignalOut::new("accepted", self.call_type) });
        out.push(Command::PrepareAnswer { gen: self.gen });
    }

    // ── The media line ──────────────────────────────────────────────────────

    fn media_connected(&mut self, out: &mut Vec<Command>) {
        self.media_lost_at = None;
        self.clear(CallTimer::Connect, out);
        self.clear(CallTimer::Reconnect, out);
        // 4909: the callee's answer resend is NOT stopped here — this event
        // also comes from the ICE path alone ('connected' on iceConnectionState),
        // which stands on the callee before the caller holds the answer (the
        // caller's ICE agent answers checks without it). Only the secured line
        // (connectionState 'connected': DTLS needs the answer's fingerprint
        // over there) proves the answer arrived — the resend tick reads that.
        if self.state == CallState::Connecting {
            self.set_state(CallState::Active, out);
            out.push(Command::ReportMediaPath);
        }
    }

    fn begin_reconnect(&mut self, now: i64, out: &mut Vec<Command>) {
        if matches!(self.state, CallState::Idle | CallState::Ended) || self.is_armed(CallTimer::Reconnect) {
            return;
        }
        self.media_lost_at = Some(now);
        self.arm(CallTimer::Reconnect, RECONNECT_GRACE_MS, out);
        if self.is_caller {
            out.push(Command::IceRestart);
        }
    }

    fn timer(&mut self, timer: CallTimer, connected: bool, out: &mut Vec<Command>) {
        if !self.is_armed(timer) {
            return;
        }
        self.armed[timer as usize] = false;
        match timer {
            CallTimer::Ring => {
                if matches!(self.state, CallState::Ringing | CallState::Incoming) {
                    out.push(Command::Send { signal: SignalOut::new("hangup", self.call_type) });
                    self.cleanup(out);
                }
            }
            CallTimer::Connect => {
                if self.state == CallState::Connecting {
                    self.hangup(out);
                }
            }
            CallTimer::Reconnect => {
                // Came back after all, or nothing left to end.
                if !matches!(self.state, CallState::Idle | CallState::Ended) && !connected {
                    self.hangup(out);
                }
            }
            CallTimer::Resend if !self.is_caller => {
                // 4880: still setting up — the answer may not have reached the caller.
                // 4909: also once the ICE path stands (Active) — until the secured line does.
                if matches!(self.state, CallState::Connecting | CallState::Active) && self.has_answer && !connected {
                    out.push(Command::ResendAnswer);
                    self.arm(CallTimer::Resend, ANSWER_RESEND_MS, out);
                }
            }
            CallTimer::Resend if matches!(self.state, CallState::Connecting | CallState::Active) => {
                // 4963: the caller holds the answer — its candidates again until the secured line stands.
                if !connected {
                    out.push(Command::ResendIce);
                    self.arm(CallTimer::Resend, CALLER_ICE_RESEND_MS, out);
                }
            }
            CallTimer::Resend => {
                if self.state == CallState::Ringing && self.has_offer && !self.offer_arrived {
                    self.resend_tick += 1;
                    self.resend_offer_now(out);
                    self.arm(CallTimer::Resend, self.resend_delay(), out);
                }
            }
            CallTimer::RingConfirm => {
                if !self.ring_confirmed {
                    self.ring_confirmed = true;
                    out.push(Command::PeerRinging { ringing: true, reason: Some("fallback") });
                }
            }
        }
    }

    // ── The end ─────────────────────────────────────────────────────────────

    fn hangup(&mut self, out: &mut Vec<Command>) {
        if matches!(self.state, CallState::Idle | CallState::Ended) {
            return;
        }
        out.push(Command::Send { signal: SignalOut::new("hangup", self.call_type) });
        self.cleanup(out);
    }

    fn reset_ring_confirm(&mut self, out: &mut Vec<Command>) {
        self.clear(CallTimer::RingConfirm, out);
        if !self.ring_confirmed {
            return;
        }
        self.ring_confirmed = false;
        out.push(Command::PeerRinging { ringing: false, reason: None });
    }

    fn cleanup(&mut self, out: &mut Vec<Command>) {
        self.gen += 1; // 2943 — every pending setup run is stale from here
        self.clear(CallTimer::Ring, out);
        self.clear(CallTimer::Connect, out);
        self.clear(CallTimer::Reconnect, out);
        self.last_media_lost_at = self.media_lost_at.take();
        self.clear(CallTimer::Resend, out);
        if self.incoming.is_some() {
            out.push(Command::ReleasePcReady);
        }
        self.incoming = None;
        self.has_offer = false;
        self.has_answer = false;
        self.remote_offer_sdp = None;
        self.is_caller = false;
        self.remote_accepted_at = None;
        self.remote_accepted = false;
        self.reset_ring_confirm(out);
        self.pc = false;
        out.push(Command::Teardown);
        // 3536d: a machine without a call has nothing to end.
        if self.state == CallState::Idle {
            return;
        }
        self.set_state(CallState::Ended, out);
        self.set_state(CallState::Idle, out);
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    fn set_state(&mut self, s: CallState, out: &mut Vec<Command>) {
        if self.state == s {
            return;
        }
        self.state = s;
        out.push(Command::State { state: s, call_type: self.call_type });
    }

    fn is_armed(&self, timer: CallTimer) -> bool {
        self.armed[timer as usize]
    }

    fn arm(&mut self, timer: CallTimer, ms: i64, out: &mut Vec<Command>) {
        self.armed[timer as usize] = true;
        out.push(Command::Arm { timer, ms });
    }

    fn clear(&mut self, timer: CallTimer, out: &mut Vec<Command>) {
        if !self.is_armed(timer) {
            return;
        }
        self.armed[timer as usize] = false;
        out.push(Command::Clear { timer });
    }
}

// ── The JSON face ────────────────────────────────────────────────────────────
//
// Events, commands and the view in the shapes of `call-machine.ts`, written
// and read with the core's own JSON (`Jv`) — no derived serde code in the
// start module (card 0.134.5).

impl CallState {
    pub fn name(self) -> &'static str {
        match self {
            CallState::Idle => "idle",
            CallState::Ringing => "ringing",
            CallState::Incoming => "incoming",
            CallState::Connecting => "connecting",
            CallState::Active => "active",
            CallState::Ended => "ended",
        }
    }
}

impl CallType {
    pub fn name(self) -> &'static str {
        match self {
            CallType::Audio => "audio",
            CallType::Video => "video",
        }
    }

    fn from_name(s: &str) -> Option<CallType> {
        match s {
            "audio" => Some(CallType::Audio),
            "video" => Some(CallType::Video),
            _ => None,
        }
    }
}

impl CallTimer {
    pub fn name(self) -> &'static str {
        match self {
            CallTimer::Ring => "ring",
            CallTimer::Connect => "connect",
            CallTimer::Reconnect => "reconnect",
            CallTimer::Resend => "resend",
            CallTimer::RingConfirm => "ringConfirm",
        }
    }

    fn from_name(s: &str) -> Option<CallTimer> {
        [CallTimer::Ring, CallTimer::Connect, CallTimer::Reconnect, CallTimer::Resend, CallTimer::RingConfirm].into_iter().find(|t| t.name() == s)
    }
}

impl Phase {
    pub fn name(self) -> &'static str {
        match self {
            Phase::Start => "start",
            Phase::Accept => "accept",
        }
    }
}

type Fields<'a> = &'a JsObject<Jv>;

fn field<'a>(o: Fields<'a>, k: &str) -> Result<&'a Jv, String> {
    o.get(k).ok_or_else(|| format!("missing {k}"))
}

fn text(o: Fields, k: &str) -> Result<String, String> {
    match field(o, k)? {
        Jv::Str(u) => Ok(lossy(u)),
        _ => Err(format!("{k} is no string")),
    }
}

/// A string, or nothing where it is absent or null.
fn opt_text(o: Fields, k: &str) -> Result<Option<String>, String> {
    match o.get(k) {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Str(u)) => Ok(Some(lossy(u))),
        _ => Err(format!("{k} is no string")),
    }
}

fn whole(o: Fields, k: &str) -> Result<f64, String> {
    match field(o, k)? {
        Jv::Num(n) if n.is_finite() && n.fract() == 0.0 => Ok(*n),
        _ => Err(format!("{k} is no whole number")),
    }
}

fn count(o: Fields, k: &str) -> Result<u64, String> {
    let n = whole(o, k)?;
    if n < 0.0 {
        return Err(format!("{k} is negative"));
    }
    Ok(n as u64)
}

fn flag(o: Fields, k: &str) -> Result<bool, String> {
    match field(o, k)? {
        Jv::Bool(b) => Ok(*b),
        _ => Err(format!("{k} is no boolean")),
    }
}

fn opt_flag(o: Fields, k: &str) -> Result<Option<bool>, String> {
    match o.get(k) {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Bool(b)) => Ok(Some(*b)),
        _ => Err(format!("{k} is no boolean")),
    }
}

fn opt_call_type(o: Fields, k: &str) -> Result<Option<CallType>, String> {
    match opt_text(o, k)? {
        None => Ok(None),
        Some(t) => CallType::from_name(&t).map(Some).ok_or_else(|| format!("{k} {t}")),
    }
}

fn obj(v: &Jv) -> Result<Fields<'_>, String> {
    match v {
        Jv::Obj(o) => Ok(o),
        _ => Err("not an object".into()),
    }
}

impl Event {
    /// An event from its JSON text (`CallEvent` of `call-machine.ts`). An
    /// event of no known shape is refused, never guessed at.
    pub fn from_json(text_in: &str) -> Result<Event, String> {
        let v = Jv::parse(text_in).ok_or("event is no JSON")?;
        let o = obj(&v)?;
        Ok(match text(o, "e")?.as_str() {
            "start" => Event::Start { call_type: opt_call_type(o, "callType")?.ok_or("missing callType")? },
            "outgoingPc" => Event::OutgoingPc { gen: count(o, "gen")? },
            "offerMade" => Event::OfferMade { gen: count(o, "gen")?, sdp: text(o, "sdp")? },
            "setupFailed" => Event::SetupFailed {
                gen: count(o, "gen")?,
                phase: match text(o, "phase")?.as_str() {
                    "start" => Phase::Start,
                    "accept" => Phase::Accept,
                    p => return Err(format!("phase {p}")),
                },
            },
            "signal" => {
                let s = obj(field(o, "signal")?)?;
                Event::Signal {
                    signal: SignalIn {
                        action: text(s, "action")?,
                        call_type: opt_call_type(s, "callType")?,
                        sdp: opt_text(s, "sdp")?,
                        restart: opt_flag(s, "restart")?,
                    },
                }
            }
            "incomingPc" => Event::IncomingPc { token: count(o, "token")? },
            "incomingFailed" => Event::IncomingFailed,
            "incomingDone" => Event::IncomingDone { token: count(o, "token")? },
            "renegotiated" => Event::Renegotiated { sdp: opt_text(o, "sdp")? },
            "renegotiationAnswer" => Event::RenegotiationAnswer { sdp: text(o, "sdp")? },
            "restartOfferMade" => Event::RestartOfferMade { sdp: text(o, "sdp")? },
            "accept" => Event::Accept,
            "answerMade" => Event::AnswerMade { gen: count(o, "gen")?, sdp: text(o, "sdp")? },
            "answerApplied" => Event::AnswerApplied { gen: count(o, "gen")?, connected: flag(o, "connected")? },
            "reject" => Event::Reject,
            "hangup" => Event::Hangup,
            "mediaConnected" => Event::MediaConnected,
            "mediaFailed" => Event::MediaFailed,
            "mediaDisconnected" => Event::MediaDisconnected { now: whole(o, "now")? as i64 },
            "timer" => {
                let t = text(o, "timer")?;
                Event::Timer { timer: CallTimer::from_name(&t).ok_or(format!("timer {t}"))?, connected: opt_flag(o, "connected")? }
            }
            "acceptPending" => Event::AcceptPending { now: whole(o, "now")? as i64 },
            "destroy" => Event::Destroy,
            e => return Err(format!("event {e}")),
        })
    }
}

fn num(n: impl Into<f64>) -> Jv {
    Jv::Num(n.into())
}

fn opt_str(o: &mut JsObject<Jv>, k: &str, v: Option<&str>) {
    if let Some(v) = v {
        o.set(k, Jv::s(v));
    }
}

impl SignalOut {
    fn jv(&self) -> Jv {
        let mut o = Jv::obj();
        o.set("action", Jv::s(self.action));
        opt_str(&mut o, "callType", self.call_type.map(CallType::name));
        opt_str(&mut o, "sdp", self.sdp.as_deref());
        if let Some(r) = self.restart {
            o.set("restart", Jv::Bool(r));
        }
        opt_str(&mut o, "reason", self.reason);
        Jv::Obj(o)
    }
}

impl Command {
    pub fn name(&self) -> &'static str {
        match self {
            Command::State { .. } => "state",
            Command::Enqueue { .. } => "enqueue",
            Command::Send { .. } => "send",
            Command::Arm { .. } => "arm",
            Command::Clear { .. } => "clear",
            Command::PeerRinging { .. } => "peerRinging",
            Command::StartIgnored => "startIgnored",
            Command::PrepareOutgoing { .. } => "prepareOutgoing",
            Command::SendOffer { .. } => "sendOffer",
            Command::ResendOffer => "resendOffer",
            Command::SendAnswer { .. } => "sendAnswer",
            Command::ResendAnswer => "resendAnswer",
            Command::ResendIce => "resendIce",
            Command::YieldGlare => "yieldGlare",
            Command::PcReady { .. } => "pcReady",
            Command::PrepareIncoming { .. } => "prepareIncoming",
            Command::BuildIncoming => "buildIncoming",
            Command::ReleasePcReady => "releasePcReady",
            Command::Renegotiate { .. } => "renegotiate",
            Command::ApplyAnswer { .. } => "applyAnswer",
            Command::AddIce => "addIce",
            Command::PrepareAnswer { .. } => "prepareAnswer",
            Command::Streams => "streams",
            Command::Error { .. } => "error",
            Command::RemoteAccepted => "remoteAccepted",
            Command::ReportMediaPath => "reportMediaPath",
            Command::LogPairs => "logPairs",
            Command::FailHangup => "failHangup",
            Command::IceRestart => "iceRestart",
            Command::AcceptPendingCapped => "acceptPendingCapped",
            Command::Teardown => "teardown",
        }
    }

    pub fn jv(&self) -> Jv {
        let mut o = Jv::obj();
        o.set("c", Jv::s(self.name()));
        match self {
            Command::State { state, call_type } => {
                o.set("state", Jv::s(state.name()));
                opt_str(&mut o, "callType", call_type.map(CallType::name));
            }
            Command::Enqueue { signal } | Command::Send { signal } => o.set("signal", signal.jv()),
            Command::Arm { timer, ms } => {
                o.set("timer", Jv::s(timer.name()));
                o.set("ms", num(*ms as f64));
            }
            Command::Clear { timer } => o.set("timer", Jv::s(timer.name())),
            Command::PeerRinging { ringing, reason } => {
                o.set("ringing", Jv::Bool(*ringing));
                o.set("reason", reason.map_or(Jv::Null, Jv::s));
            }
            Command::PrepareOutgoing { gen } | Command::PrepareAnswer { gen } => o.set("gen", num(*gen as f64)),
            Command::SendOffer { sdp } | Command::SendAnswer { sdp } => o.set("sdp", Jv::s(sdp)),
            Command::PcReady { token } => o.set("token", num(*token as f64)),
            Command::PrepareIncoming { token, sdp } => {
                o.set("token", num(*token as f64));
                opt_str(&mut o, "sdp", sdp.as_deref());
            }
            Command::Renegotiate { sdp } => opt_str(&mut o, "sdp", sdp.as_deref()),
            Command::ApplyAnswer { sdp, initial } => {
                opt_str(&mut o, "sdp", sdp.as_deref());
                o.set("initial", Jv::Bool(*initial));
            }
            Command::Error { phase } => o.set("phase", Jv::s(phase.name())),
            _ => {}
        }
        Jv::Obj(o)
    }
}

/// The commands as JSON text, in their order.
pub fn commands_json(cmds: &[Command]) -> String {
    Jv::Arr(cmds.iter().map(Command::jv).collect()).text()
}

impl CallView {
    pub fn json(&self) -> String {
        let mut o = Jv::obj();
        o.set("state", Jv::s(self.state.name()));
        opt_str(&mut o, "callType", self.call_type.map(CallType::name));
        o.set("isCaller", Jv::Bool(self.is_caller));
        o.set("pc", Jv::Bool(self.pc));
        o.set("peerRinging", Jv::Bool(self.peer_ringing));
        o.set("remoteAccepted", Jv::Bool(self.remote_accepted));
        o.set("lastMediaLostAt", self.last_media_lost_at.map_or(Jv::Null, |t| num(t as f64)));
        o.set("gen", num(self.gen as f64));
        o.set("incoming", self.incoming.map_or(Jv::Null, |t| num(t as f64)));
        Jv::Obj(o).text()
    }
}

/// `a < b` for two strings as JavaScript compares them (UTF-16 code units).
fn utf16_less(a: &str, b: &str) -> bool {
    a.encode_utf16().lt(b.encode_utf16())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_timers_index_their_flags() {
        let timers = [CallTimer::Ring, CallTimer::Connect, CallTimer::Reconnect, CallTimer::Resend, CallTimer::RingConfirm];
        for (i, t) in timers.iter().enumerate() {
            assert_eq!(*t as usize, i);
        }
    }
}
