//! The line to a house's own node (4478cz; card 6 6.73 „The app's house
//! line", web `src/app/lib/house-line.ts`, node `daemon/house-line-server.js`)
//! as a sans-IO [`LineMachine`]: login, ping, redial, refusals. Which houses
//! dial which address, and what travels, stands in [`crate::ffi_house_node`].
//!
//! ```text
//! Open ─► Opened ─► auth_challenge_request ◄─ auth_challenge N
//!        ─► {"type":"auth",<proof bound to N, purpose auth>}
//!        ◄─ auth_ok {space_id} | auth_error {not_member [house_known] | banned | …, [house]}
//!        ─► {"type":"ping"} on the session's beat  ◄─ any frame (10 s, else a new line)
//! ```
//!
//! * `auth_ok` must name this house; another house's node is asked again
//!   after half an hour only, and the node list is asked for the house's own.
//! * A refusal names its house too (5530ld, `house`, [`refusing_house`]): another
//!   one's says nothing about this house and counts like a foreign `auth_ok`.
//!   A node from before names none.
//! * `not_member` and `banned` wait 2, 4, 8 … s up to half an hour, and dial
//!   at once when the house changed ([`HouseMachine::again`]).
//! * The one frame taken before the login is a notice (5530v): what it says is
//!   proven in its envelope.
//! * What went wrong since the line last stood is told to the node at the next
//!   opening (`line_trouble`, 5528c); nothing is counted without a network.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use serde_json::{json, Value};

use super::api::iso_from_ms;
use super::line::{frames, jitter, Entropy, SharedProver, SystemEntropy, NONCE_MAX_LEN, RECONNECT_DELAYS_MS};
use super::{LineCommand, LineEvent, LineMachine, Millis};
use crate::formats::account::LinePurpose;
use crate::formats::nest::sha256_hex;

/// `HOUSE_LINE_PONG_WAIT_MS`.
pub const PONG_WAIT_MS: Millis = 10_000;
/// `HOUSE_LINE_WAKE_PONG_MS`: the shorter wait after a wake.
pub const WAKE_PONG_MS: Millis = 5_000;
/// `HOUSE_LINE_LOGIN_WAIT_MS`.
pub const LOGIN_WAIT_MS: Millis = 20_000;
/// `HOUSE_LINE_REFUSED_FIRST_MS`, doubling up to …
pub const REFUSED_FIRST_MS: Millis = 2_000;
/// … `HOUSE_LINE_REFUSED_WAIT_MS`.
pub const REFUSED_WAIT_MS: Millis = 30 * 60_000;
/// `HOUSE_LINE_MOVED_AFTER`: after this many failed dials the node may be a replaced one.
pub const MOVED_AFTER: usize = 4;
/// `SPARE_BEAT_MS` (line-beat.ts): the own ping when the session's beat stays out.
pub const SPARE_BEAT_MS: Millis = 17_000;
/// `TROUBLE_MAX`.
const TROUBLE_MAX: u32 = 10_000;
/// `HOUSE_LINE_MAX_FRAME`: the largest text a node that names none takes.
pub const MAX_FRAME: usize = 4 * 1024 * 1024;

/// When the session line last pinged: the house lines ping in that same second, so
/// a phone's radio is not woken once more for each of them (7184).
static BEAT: AtomicI64 = AtomicI64::new(0);

/// The session line's commands pass here; a ping among them is the beat.
pub fn note_beat(now: Millis, out: &[LineCommand]) {
    if out.iter().any(|c| matches!(c, LineCommand::Send(t) if t == frames::PING)) {
        BEAT.store(now, Ordering::Relaxed);
    }
}

/// `HouseLineState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Waiting,
    Connecting,
    Proving,
    Open,
    Refused,
}

impl State {
    pub fn word(self) -> &'static str {
        match self {
            State::Waiting => "waiting",
            State::Connecting => "connecting",
            State::Proving => "proving",
            State::Open => "open",
            State::Refused => "refused",
        }
    }
}

/// What a line has to say.
#[derive(Debug, Clone, PartialEq)]
pub enum Note {
    /// The state changed; the reason where there is one.
    State(State, Option<&'static str>),
    /// Three refusals in a row by a node that holds the house: it no longer knows this device.
    NoMemberAnyMore,
    /// The node stays out of reach, or another house's answers there: the node list may name a newer one.
    Moved,
    /// 5530ip: a node that holds the house keeps refusing this person; `until` = a ban's end as it was sent.
    RefusedForGood { why: &'static str, until: Option<String> },
    /// A frame that is not the line's own.
    Frame(Value),
}

#[derive(Default)]
struct Trouble {
    unreached: u32,
    login_failed: u32,
    dropped: u32,
    first_at: Millis,
    last_at: Millis,
}

pub struct HouseMachine {
    space: String,
    prover: SharedProver,
    entropy: Box<dyn Entropy>,
    /// The node's challenge on this socket: a refusal's `house` is bound to it.
    nonce: String,
    /// Whether this device has a network, shared by all lines.
    online: Arc<AtomicBool>,
    state: State,
    /// The socket is open (its `Closed` comes after our `Close`).
    sock: bool,
    swallow: u32,
    attempts: usize,
    refusals: u32,
    banned: bool,
    max_frame: usize,
    without_house: bool,
    dial_at: Option<Millis>,
    login_by: Option<Millis>,
    pong_by: Option<Millis>,
    pinged: Millis,
    beat: Millis,
    trouble: Trouble,
    notes: Vec<Note>,
}

/// `houseLineRefusedWait(refusals)`.
pub fn refused_wait(refusals: u32) -> Millis {
    let doubled = refusals.saturating_sub(1).min(20);
    (REFUSED_FIRST_MS << doubled).min(REFUSED_WAIT_MS)
}

/// `refusingHouse(nonce, spaceId)`: who knows the house's id can compare it, a stranger reads nothing out of it.
pub fn refusing_house(nonce: &str, space: &str) -> String {
    sha256_hex(format!("aregoland/house-refusal/v1|{nonce}|{space}").as_bytes())
}

impl HouseMachine {
    pub fn new(space: &str, prover: SharedProver, online: Arc<AtomicBool>) -> HouseMachine {
        HouseMachine::new_with(space, prover, online, Box::new(SystemEntropy))
    }

    pub fn new_with(space: &str, prover: SharedProver, online: Arc<AtomicBool>, entropy: Box<dyn Entropy>) -> HouseMachine {
        HouseMachine {
            space: space.into(),
            prover,
            entropy,
            nonce: String::new(),
            online,
            state: State::Waiting,
            sock: false,
            swallow: 0,
            attempts: 0,
            refusals: 0,
            banned: false,
            max_frame: MAX_FRAME,
            without_house: false,
            dial_at: None,
            login_by: None,
            pong_by: None,
            pinged: 0,
            beat: 0,
            trouble: Trouble::default(),
            notes: Vec::new(),
        }
    }

    pub fn take_notes(&mut self) -> Vec<Note> {
        std::mem::take(&mut self.notes)
    }

    pub fn state(&self) -> State {
        self.state
    }

    /// `wontOpenSoon`: shut out more often than a newcomer's first knocks explain.
    pub fn shut_out(&self) -> bool {
        self.state == State::Refused && (self.banned || self.refusals as usize >= MOVED_AFTER)
    }

    /// The largest text the node takes; a larger one would end the line.
    pub fn max_frame(&self) -> usize {
        self.max_frame
    }

    /// `houseLineWithoutHouse`: the node said at the login that it holds no house.
    pub fn without_house(&self) -> bool {
        self.without_house
    }

    fn set(&mut self, state: State, why: Option<&'static str>) {
        if self.state != state || why.is_some() {
            self.notes.push(Note::State(state, why));
        }
        self.state = state;
    }

    fn noted(&mut self, now: Millis, word: fn(&mut Trouble) -> &mut u32) {
        if !self.online.load(Ordering::Relaxed) {
            return;
        }
        let t = &mut self.trouble;
        if t.first_at == 0 {
            t.first_at = now;
        }
        t.last_at = now;
        let n = word(t);
        *n = (*n + 1).min(TROUBLE_MAX);
    }

    fn drop_socket(&mut self, out: &mut Vec<LineCommand>) {
        if self.sock {
            self.swallow += 1;
            out.push(LineCommand::Close);
        } else if self.state == State::Connecting {
            out.push(LineCommand::Close);
        }
        self.sock = false;
        self.login_by = None;
        self.pong_by = None;
    }

    /// `plan(line)`: the backoff of the reconnect ladder.
    fn plan(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        self.drop_socket(out);
        let base = RECONNECT_DELAYS_MS[self.attempts.min(RECONNECT_DELAYS_MS.len() - 1)];
        self.attempts += 1;
        self.dial_at = Some(now + jitter(base, self.entropy.unit()));
        self.set(State::Waiting, None);
        if self.attempts >= MOVED_AFTER && self.online.load(Ordering::Relaxed) {
            self.notes.push(Note::Moved);
        }
    }

    /// `plan(line, waitMs)` after a refusal.
    fn refuse(&mut self, now: Millis, wait: Millis, why: &'static str, out: &mut Vec<LineCommand>) {
        self.drop_socket(out);
        self.dial_at = Some(now + wait);
        self.set(State::Refused, Some(why));
    }

    /// `anotherHouse(line)`: another house's node behind this address, never talk to it.
    fn another_house(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        self.refuse(now, REFUSED_WAIT_MS, "wrong-house", out);
        self.banned = false;
        // Certain at once: the house's own node is elsewhere (5530iz).
        self.refusals = MOVED_AFTER as u32;
        if self.online.load(Ordering::Relaxed) {
            self.notes.push(Note::Moved);
        }
    }

    fn dial(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        self.drop_socket(out);
        self.dial_at = None;
        self.nonce.clear();
        self.login_by = Some(now + LOGIN_WAIT_MS);
        self.set(State::Connecting, None);
        out.push(LineCommand::Open);
    }

    /// The first dial.
    pub fn start(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        self.dial(now, &mut out);
        out
    }

    /// The house changed: a refused line knocks at once.
    pub fn again(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.state == State::Refused {
            self.attempts = 0;
            self.refusals = 0;
            self.dial(now, &mut out);
        }
        out
    }

    /// `wakeHouseLines`: a waiting line dials now, an open one is asked whether it still lives.
    pub fn wake(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        match self.state {
            State::Waiting => {
                self.attempts = 0;
                self.dial(now, &mut out);
            }
            State::Open => {
                out.push(LineCommand::Send(frames::PING.into()));
                self.pinged = now;
                let by = now + WAKE_PONG_MS;
                self.pong_by = Some(self.pong_by.map_or(by, |at| at.min(by)));
            }
            _ => {}
        }
        out
    }

    /// A frame of the app's; nothing while the line does not stand.
    pub fn send(&mut self, text: String) -> Vec<LineCommand> {
        if self.state == State::Open { vec![LineCommand::Send(text)] } else { Vec::new() }
    }

    fn login(&mut self, now: Millis, nonce: &str, out: &mut Vec<LineCommand>) {
        let proof = self.prover.lock().ok().and_then(|mut p| p.proof(now, nonce, LinePurpose::Auth, ""));
        match proof {
            Some(p) => {
                let fields = frames::proof_json(&p);
                out.push(LineCommand::Send(format!("{{\"type\":\"auth\",{}", &fields[1..])));
            }
            None => self.plan(now, out),
        }
    }

    fn opened(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        self.login_by = None;
        self.attempts = 0;
        self.refusals = 0;
        self.banned = false;
        self.pinged = now;
        self.beat = BEAT.load(Ordering::Relaxed);
        let t = std::mem::take(&mut self.trouble);
        if t.unreached + t.login_failed + t.dropped > 0 {
            out.push(LineCommand::Send(json!({
                "type": "line_trouble", "v": 1, "unreached": t.unreached, "login_failed": t.login_failed, "dropped": t.dropped,
                "first_at": iso_from_ms(t.first_at), "last_at": iso_from_ms(t.last_at),
            }).to_string()));
        }
        self.set(State::Open, None);
    }

    fn frame(&mut self, now: Millis, text: &str, out: &mut Vec<LineCommand>) {
        if !self.sock {
            return;
        }
        let Ok(Value::Object(m)) = serde_json::from_str::<Value>(text) else { return };
        // Any frame proves the line alive (7184).
        self.pong_by = None;
        match m.get("type").and_then(Value::as_str).unwrap_or_default() {
            "auth_challenge" => {
                let nonce = m.get("nonce").and_then(Value::as_str).unwrap_or_default();
                if self.state == State::Proving && !nonce.is_empty() && nonce.len() <= NONCE_MAX_LEN {
                    self.nonce = nonce.into();
                    self.login(now, nonce, out);
                }
            }
            "auth_ok" if self.state == State::Proving => {
                if m.get("space_id").and_then(Value::as_str) == Some(self.space.as_str()) {
                    self.max_frame = m.get("max_frame").and_then(Value::as_u64).filter(|n| *n > 0).map_or(MAX_FRAME, |n| n as usize);
                    self.without_house = m.get("house_known") == Some(&Value::Bool(false));
                    self.opened(now, out);
                } else {
                    self.another_house(now, out);
                }
            }
            "auth_error" => {
                if m.get("house").and_then(Value::as_str).is_some_and(|h| h != refusing_house(&self.nonce, &self.space)) {
                    return self.another_house(now, out);
                }
                let why = match m.get("error").and_then(Value::as_str) {
                    Some("not_member") => "not_member",
                    Some("banned") => "banned",
                    // The node closes the line; the close plans the next try.
                    _ => return,
                };
                self.refusals += 1;
                self.banned = why == "banned";
                self.refuse(now, refused_wait(self.refusals), why, out);
                // 5530ik: the server at this address may serve another house now; the node list says so.
                if why == "not_member" && self.refusals as usize >= MOVED_AFTER && self.online.load(Ordering::Relaxed) {
                    self.notes.push(Note::Moved);
                }
                let known = m.get("house_known") == Some(&Value::Bool(true));
                // A newcomer's first knock may come before the node has them.
                if why == "not_member" && self.refusals >= 3 && known {
                    self.notes.push(Note::NoMemberAnyMore);
                }
                if self.refusals as usize >= MOVED_AFTER && (known || why == "banned") {
                    let until = m.get("until").and_then(Value::as_str).filter(|_| why == "banned").map(String::from);
                    self.notes.push(Note::RefusedForGood { why, until });
                }
            }
            "auth_ok" | "pong" => {}
            kind => {
                let notice = self.state == State::Proving && kind == "space_sync_enc" && m.get("notice") == Some(&Value::Bool(true));
                if self.state == State::Open || notice {
                    self.notes.push(Note::Frame(Value::Object(m)));
                }
            }
        }
    }
}

impl LineMachine for HouseMachine {
    fn handle(&mut self, now: Millis, ev: LineEvent) -> Vec<LineCommand> {
        let mut out = Vec::new();
        match ev {
            LineEvent::Opened => {
                self.sock = true;
                self.set(State::Proving, None);
                out.push(LineCommand::Send(frames::CHALLENGE_REQUEST.into()));
            }
            LineEvent::Text(t) => self.frame(now, &t, &mut out),
            LineEvent::Closed if self.swallow > 0 => self.swallow -= 1,
            LineEvent::Closed => {
                self.sock = false;
                match self.state {
                    State::Open => self.noted(now, |t| &mut t.dropped),
                    State::Connecting => self.noted(now, |t| &mut t.unreached),
                    State::Proving => self.noted(now, |t| &mut t.login_failed),
                    State::Waiting | State::Refused => return out,
                }
                // Nothing is left to close.
                self.state = State::Waiting;
                self.notes.push(Note::State(State::Waiting, None));
                self.plan(now, &mut out);
            }
        }
        out
    }

    fn tick(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.dial_at.is_some_and(|at| now >= at) {
            self.dial(now, &mut out);
        } else if self.login_by.is_some_and(|by| now >= by) {
            if self.state == State::Connecting {
                self.noted(now, |t| &mut t.unreached);
            } else {
                self.noted(now, |t| &mut t.login_failed);
            }
            self.plan(now, &mut out);
        } else if self.pong_by.is_some_and(|by| now >= by) {
            self.noted(now, |t| &mut t.dropped);
            self.plan(now, &mut out);
        } else if self.state == State::Open {
            let beat = BEAT.load(Ordering::Relaxed);
            if beat != self.beat || (now - self.pinged).abs() >= SPARE_BEAT_MS {
                self.beat = beat;
                self.pinged = now;
                self.pong_by.get_or_insert(now + PONG_WAIT_MS);
                out.push(LineCommand::Send(frames::PING.into()));
            }
        }
        out
    }
}
