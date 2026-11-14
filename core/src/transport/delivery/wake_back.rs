//! The wake-back (2943l, 4454aw; card 0's part `delivery`, card 0 0.134.8).
//! TS counterpart: `src/app/lib/delivery-wake.ts`.
//!
//! A device woken for a delivery that it cannot take yet (its line to the
//! sender is down) wakes the SENDER back — „ich bin wach" — so the sender's
//! queue sends again. This is the machine that decides it, sans IO:
//!
//! * one entry per peer: a peer already waiting gets no second one, and a
//!   peer woken in the last [`DELIVERY_WAKE_THROTTLE_MS`] none at all;
//! * a send gives the answer [`WAKE_BACK_ANSWER_GRACE_MS`] before the entry is
//!   due again; an answer that arrived (2xx) ends it, one worth retrying
//!   („gedrosselt", „Netzfehler", 429, 5xx) is tried again after
//!   [`WAKE_BACK_PEER_RETRY_MS`], any other ends it;
//! * one send at a time across all peers, at least [`WAKE_BACK_RETRY_SPACING_MS`]
//!   apart, through ONE drain timer the platform arms where the core says;
//! * given up after [`MAX_WAKE_BACK_ATTEMPTS`] tries or [`WAKE_BACK_DEADLINE_MS`]
//!   after the first; dropped when the line already stands;
//! * the wake-up nonces answered once (the newest 64, pruned to 32).
//!
//! Members keep JavaScript's Map order: an entry the drain takes moves to the
//! end, so the next due entry of another peer comes first. What stays the
//! platform's: the identity, the „line already stands" check, the wake-up
//! call itself, the timers and the diagnostic lines.

/// The block per peer. Wider than the wake-up's own 20 s: a wake-back thaws
/// the other side for 45 s — a second one in that time brings nothing and only
/// burns the server's budget (5 wake-ups a minute) the real wake-ups need.
pub const DELIVERY_WAKE_THROTTLE_MS: f64 = 60_000.0;
/// How long a LIVE wake-up gets for the line to come up by itself before the
/// wake-back: the sender just sent and is mostly still awake. Measured on the
/// chat channel from two device logs: „connecting → channel open" 0.2 s in the
/// middle, 1.8 s at the slowest of 36; „line open → channel open" 0.6–0.8 s in
/// the middle, 18 of 20 under 5 s — about three times the normal case.
pub const LIVE_WAKE_GRACE_MS: f64 = 5_000.0;
/// The same for a REPLAYED wake-up — short: it is older, the sender most likely
/// asleep; it still catches the line that stands at once after the start.
pub const REPLAYED_WAKE_GRACE_MS: f64 = 800.0;
/// A REFUSED wake-back counts as not having happened and is repeated (1897,
/// P16). It falls under the same server limit as every wake-up: 5 per minute
/// and sender. Measured (1890d): 40 senders to wake back gave 5 accepted, 35
/// refused with 429 — and those were swallowed. The server's own pace is one
/// per 12 s; at 12.5 s exactly 4 earlier calls sit in its window, so the
/// fifth slot is always free.
pub const WAKE_BACK_RETRY_SPACING_MS: f64 = 12_500.0;
/// Per peer not faster than the wake-up's own block one layer down
/// (`MESSAGE_WAKEUP_THROTTLE_MS`, 20 s per target): after a 429 that one keeps
/// its slot, so a faster retry would only come back „gedrosselt" and spend a try.
pub const WAKE_BACK_PEER_RETRY_MS: f64 = 20_500.0;
/// Where the trying ends — without anything disappearing (P16): the message
/// lies with the SENDER and goes when his app wakes; only the nudging ends.
/// 40 peers at 12.5 s are one round in 8.5 minutes, and nearly every call goes
/// through on its first or second try; still refused after six tries over a
/// quarter of an hour is not the minute window.
pub const MAX_WAKE_BACK_ATTEMPTS: u32 = 6;
pub const WAKE_BACK_DEADLINE_MS: f64 = 15.0 * 60_000.0;
/// How long a try may stay unanswered before the queue goes on without it
/// (1897e): an accepted, never answered call froze its peer in the queue for
/// the app's life. The call's own deadline (`WAKEUP_FETCH_TIMEOUT_MS`, 15 s)
/// ends the call; this span lets the QUEUE end it even if the call does not.
pub const WAKE_BACK_ANSWER_GRACE_MS: f64 = 30_000.0;
const NONCES_KEPT: usize = 64;
const NONCES_PRUNED_TO: usize = 32;

#[derive(Debug, Clone)]
struct Entry {
    id: u64,
    peer: String,
    room: String,
    attempts: u32,
    answered: u32,
    first_at: f64,
    earliest_at: f64,
}

/// Where the platform puts its one drain timer: clear the old, set at `at` (in `ms`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Arm {
    pub at: f64,
    pub ms: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Request {
    /// Nothing to do (no peer, blocked, waiting already, woken just now).
    None,
    /// Send entry `id` now.
    Now(u64),
    /// Send entry `id` after `ms`.
    Later(u64, f64),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Send {
    /// Not this entry any more.
    None,
    Reached { room: String },
    Drop { room: String, why: &'static str, attempts: u32 },
    /// Wake the peer: try `attempt`; `unanswered` names the try that got no answer.
    Send { room: String, attempt: u32, unanswered: Option<u32> },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Result_ {
    None,
    Arrived,
    Drop { room: String, attempts: u32 },
    Retry { room: String, attempts: u32 },
}

#[derive(Debug)]
pub struct WakeBack {
    pending: Vec<Entry>,
    last_by_peer: Vec<(String, f64)>,
    nonces: Vec<String>,
    timer: bool,
    drain_at: f64,
    last_sent_at: f64,
    spacing: f64,
    per_peer: f64,
    throttle: f64,
    grace: f64,
    next_id: u64,
}

impl Default for WakeBack {
    fn default() -> WakeBack {
        WakeBack {
            pending: vec![],
            last_by_peer: vec![],
            nonces: vec![],
            timer: false,
            drain_at: 0.0,
            last_sent_at: 0.0,
            spacing: WAKE_BACK_RETRY_SPACING_MS,
            per_peer: WAKE_BACK_PEER_RETRY_MS,
            throttle: DELIVERY_WAKE_THROTTLE_MS,
            grace: WAKE_BACK_ANSWER_GRACE_MS,
            next_id: 1,
        }
    }
}

/// `getPeerIdFromRoomId(room, me)`: the part of a pair room that is not me.
pub fn peer_of(room: &str, me: &str) -> Option<String> {
    if me.is_empty() || !room.contains(':') {
        return None;
    }
    room.split(':').find(|p| *p != me).map(str::to_string)
}

/// `shouldWakeBack`: every wake-up but the delivery's own, a revoke, a sync and a „seen".
pub fn should_wake_back(kind: Option<&str>) -> bool {
    !matches!(kind, Some("deliver" | "revoke" | "sync" | "seen"))
}

pub fn grace_ms(replayed: bool) -> f64 {
    if replayed { REPLAYED_WAKE_GRACE_MS } else { LIVE_WAKE_GRACE_MS }
}

/// ECMA-262 `Number(text)` for the results the wake-up call gives.
fn number(t: &str) -> f64 {
    let t = t.trim();
    if t.is_empty() {
        return 0.0;
    }
    if !t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-')) {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

fn arrived(result: &str) -> bool {
    let s = number(result);
    s.is_finite() && (200.0..300.0).contains(&s)
}

fn worth_retrying(result: &str) -> bool {
    if result == "gedrosselt" || result == "Netzfehler" {
        return true;
    }
    let s = number(result);
    s.is_finite() && (s == 429.0 || s >= 500.0)
}

impl WakeBack {
    fn index(&self, peer: &str) -> Option<usize> {
        self.pending.iter().position(|e| e.peer == peer)
    }

    fn current(&self, peer: &str, id: u64) -> Option<usize> {
        self.index(peer).filter(|&i| self.pending[i].id == id)
    }

    fn forget_last(&mut self, peer: &str) {
        self.last_by_peer.retain(|(p, _)| p != peer);
    }

    fn set_last(&mut self, peer: &str, at: f64) {
        match self.last_by_peer.iter_mut().find(|(p, _)| p == peer) {
            Some(slot) => slot.1 = at,
            None => self.last_by_peer.push((peer.to_string(), at)),
        }
    }

    fn exhausted(e: &Entry, now: f64) -> bool {
        e.attempts >= MAX_WAKE_BACK_ATTEMPTS || now - e.first_at >= WAKE_BACK_DEADLINE_MS
    }

    /// `scheduleWakeBackDrain`: where the drain timer goes, if it moves.
    pub fn arm(&mut self, now: f64) -> Option<Arm> {
        let earliest = self.pending.iter().map(|e| e.earliest_at).fold(f64::INFINITY, f64::min);
        if !earliest.is_finite() {
            return None;
        }
        let at = earliest.max(self.last_sent_at + self.spacing);
        if self.timer && at >= self.drain_at {
            return None;
        }
        self.drain_at = at;
        self.timer = true;
        Some(Arm { at, ms: (at - now).max(0.0) })
    }

    /// `requestDeliveryFrom` for the peer of a pair room (`blocked`: the contact card's answer).
    pub fn request(&mut self, peer: &str, room: &str, blocked: bool, now: f64, delay: f64) -> Request {
        if blocked || self.index(peer).is_some() {
            return Request::None;
        }
        let last = self.last_by_peer.iter().find(|(p, _)| p == peer).map_or(0.0, |(_, t)| *t);
        if now - last < self.throttle {
            return Request::None;
        }
        self.set_last(peer, now);
        let id = self.next_id;
        self.next_id += 1;
        self.pending.push(Entry { id, peer: peer.to_string(), room: room.to_string(), attempts: 0, answered: 0, first_at: now, earliest_at: now + delay + self.grace });
        if delay > 0.0 { Request::Later(id, delay) } else { Request::Now(id) }
    }

    /// `sendWakeBack`: `me` — this device has an identity; `reached` — the line already stands.
    pub fn send(&mut self, peer: &str, id: u64, now: f64, me: bool, reached: bool) -> Send {
        let Some(i) = self.current(peer, id) else { return Send::None };
        self.pending[i].earliest_at = now + self.grace;
        if !me {
            return self.drop_at(i, "keine Kennung");
        }
        if reached {
            let e = self.pending.remove(i);
            self.forget_last(peer);
            return Send::Reached { room: e.room };
        }
        let e = &self.pending[i];
        if e.attempts > 0 && Self::exhausted(e, now) {
            let why = if e.attempts > e.answered { "ohne Antwort" } else { "Frist" };
            return self.drop_at(i, why);
        }
        let e = &mut self.pending[i];
        let unanswered = (e.attempts > e.answered).then_some(e.attempts);
        if unanswered.is_some() {
            e.answered = e.attempts;
        }
        e.attempts += 1;
        if e.attempts == 1 {
            e.first_at = now;
        }
        self.last_sent_at = now;
        Send::Send { room: e.room.clone(), attempt: e.attempts, unanswered }
    }

    fn drop_at(&mut self, i: usize, why: &'static str) -> Send {
        let e = self.pending.remove(i);
        self.forget_last(&e.peer);
        Send::Drop { room: e.room, why, attempts: e.attempts }
    }

    /// `noteWakeBackResult`: the wake-up call's answer to try `attempt` of entry `id`.
    pub fn result(&mut self, peer: &str, id: u64, attempt: u32, result: &str, now: f64) -> Result_ {
        let Some(i) = self.current(peer, id) else { return Result_::None };
        if attempt != self.pending[i].attempts {
            return Result_::None;
        }
        self.pending[i].answered = attempt;
        if arrived(result) {
            self.pending.remove(i);
            self.set_last(peer, now);
            return Result_::Arrived;
        }
        if !worth_retrying(result) || Self::exhausted(&self.pending[i], now) {
            let e = self.pending.remove(i);
            self.forget_last(peer);
            return Result_::Drop { room: e.room, attempts: e.attempts };
        }
        let e = &mut self.pending[i];
        e.earliest_at = now + self.per_peer;
        Result_::Retry { room: e.room.clone(), attempts: e.attempts }
    }

    /// `drainWakeBacks`: the timer fired; the first due entry (moved to the end) to send.
    pub fn drain(&mut self, now: f64) -> Option<(String, u64)> {
        self.timer = false;
        let i = self.pending.iter().position(|e| e.earliest_at <= now)?;
        let e = self.pending.remove(i);
        let out = (e.peer.clone(), e.id);
        self.pending.push(e);
        Some(out)
    }

    pub fn pace(&mut self, spacing: f64, per_peer: f64, block: Option<f64>, grace: Option<f64>) {
        self.spacing = spacing;
        self.per_peer = per_peer;
        if let Some(b) = block {
            self.throttle = b;
        }
        if let Some(g) = grace {
            self.grace = g;
        }
    }

    pub fn reset(&mut self) {
        *self = WakeBack::default();
    }

    pub fn nonce_handled(&self, nonce: &str) -> bool {
        self.nonces.iter().any(|n| n == nonce)
    }

    pub fn nonce_done(&mut self, nonce: &str) {
        if !self.nonce_handled(nonce) {
            self.nonces.push(nonce.to_string());
        }
        if self.nonces.len() > NONCES_KEPT {
            let drop = self.nonces.len() - NONCES_PRUNED_TO;
            self.nonces.drain(..drop);
        }
    }

    pub fn waiting(&self) -> usize {
        self.pending.len()
    }
}
