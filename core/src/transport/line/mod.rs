//! The signaling line (N2, 3642l): the ONE WebSocket of the app to the
//! signaling server, as a sans-IO machine ([`SignalLine`], a
//! [`LineMachine`]).
//!
//! **Counterparts.** Web: `src/app/lib/signaling-mux.ts` (`SignalingMux`, the
//! shared line of all pair rooms, [`Mode::Mux`]), the login handshake of
//! `src/app/hooks/use-inbox-listener.ts` (`handleOpen`, `connect`,
//! [`Mode::Login`]), `src/app/auth/ownership-proof.ts` (the auth_v 3 proof,
//! [`proof`]) and `src/app/lib/server-frame-proof.ts` (attested `srv` frames,
//! through `crate::formats::account`). Server: `signaling-server/server.js`
//! (`wss.on('connection')`: `ping`, `leave`, `join`, `auth_challenge_request`,
//! `auth`; `verifyLineSessionProof`, `provenJoinDeviceId`, `attestedFor`) and
//! `signaling-server/server-frame-proof.js`. The web side is documented on
//! card 2 (Verbindung: Signaling-Leitung, Eigentums-Nachweis 1378/2955,
//! server-attested frames 1859).
//!
//! **The protocol** (frames byte for byte in [`frames`]):
//!
//! ```text
//! Mux line (no session at the server; every join proves itself)
//!   Open ─► Opened
//!          ─► {"type":"auth_challenge_request"}        once per line, when a join needs a proof
//!          ◄─ {"type":"auth_challenge","nonce":N}      (1..64 chars; 10 s, else joins go unproven)
//!          ─► {"type":"join","roomId":R,"selfId":U,"mux":true,<proof bound to N, purpose join>}
//!          ◄─ {"type":"joined","room":R,"peers":n,"gegenseite":b[,"abgewiesen":true]}
//!           | {"type":"join_rejected","room":R,"reason":…}
//!          ◄─ {"type":"peer_joined"|"peer_left","room":R,"peers":n}
//!          ─► {<frame>,"room":R}  ◄─ {<frame>,"room":R}          (room frames)
//!          ─► {"type":"leave","roomId":R}
//!          ─► {"type":"ping"} every 15 s  ◄─ {"type":"pong"}  (10 s, else a new line)
//!
//! Login line (a proven session: inbox, presence, server-built frames)
//!   Open ─► Opened ─► auth_challenge_request ◄─ auth_challenge N
//!          ─► {"type":"auth",…,<proof bound to N + frame_key, purpose auth>,"frame_key":K}
//!          ─► {"type":"join","roomId":"inbox:<id>"}   (plain: the session proves it)
//!          ◄─ {"type":"auth_ok","proven":true|false,…} | {"type":"auth_error","error":…} (+ close)
//!          ◄─ server-built frames ending in ,"srv":"<HMAC-SHA256(K, domain ‖ text)>"}
//! ```
//!
//! **Timers** (all in [`LineMachine::tick`]): connect timeout 10 s; reconnect
//! backoff 1/2/5/15/30 s (mux, each step jittered to ½..1×) or 1/2/5/15/60 s
//! (login, as the inbox line); a join without an answer is sent again after
//! 10/20/40/60 s (jittered, mux); a `full` refusal is retried after
//! 10/20/40/60/90 s and then not again (1902); the nonce wait is 10 s.
//!
//! **The driver contract** (`transport::net`): every `Opened` is followed by
//! exactly one `Closed`, also after our own `Close`; a `Close` while
//! connecting drops the attempt silently; an `Open` replaces a line without a
//! `Closed` for the old one. The machine counts the `Closed` its own `Close`
//! will bring and does not take it for a drop.
//!
//! **What the app hears**: [`SignalLine::take_notes`] — the `MuxRoomHandlers`
//! callbacks and the inbox line's answers as [`LineNote`]s, in order.
//!
//! **Deliberate differences from the web**: [`SignalLine::send_to_room`]
//! refuses a room that is not confirmed joined (the web sends it and the
//! server drops it silently — callers asked `isRoomJoined` first); the login
//! line keeps the same ping/pong keepalive as the mux (the web inbox line has
//! none and relies on `visibilitychange`, which a native app does not have);
//! the window lock (Web Locks, 1902), the listen latch (1966) and
//! `pagehide`/`pageshow` are browser matters and stay in the web adapter.

pub mod frames;
pub mod proof;

use serde_json::Value;

use crate::crypto;
use crate::formats::account::{self, LinePurpose};
use crate::transport::{LineCommand, LineEvent, LineMachine, Millis};

pub use frames::LoginFields;
pub use proof::{IdentitySigner, ProofFields, Prover, SharedProver, Signer, SoftwareIdentity, SoftwareKey, PROOF_MAX_AGE_MS};

/// signaling-mux.ts `RECONNECT_DELAYS_MS`.
pub const RECONNECT_DELAYS_MS: [Millis; 5] = [1_000, 2_000, 5_000, 15_000, 30_000];
/// use-inbox-listener.ts `RECONNECT_DELAYS_MS` (not jittered there).
pub const LOGIN_RECONNECT_DELAYS_MS: [Millis; 5] = [1_000, 2_000, 5_000, 15_000, 60_000];
pub const HEARTBEAT_INTERVAL_MS: Millis = 15_000;
pub const PONG_TIMEOUT_MS: Millis = 10_000;
pub const CONNECT_TIMEOUT_MS: Millis = 10_000;
/// ownership-proof.ts `LINE_NONCE_WAIT_MS`.
pub const LINE_NONCE_WAIT_MS: Millis = 10_000;
pub const JOIN_RETRY_DELAYS_MS: [Millis; 4] = [10_000, 20_000, 40_000, 60_000];
pub const FULL_RETRY_DELAYS_MS: [Millis; 5] = [10_000, 20_000, 40_000, 60_000, 90_000];
/// ownership-proof.ts `lineNonce`: a nonce longer than this is not taken.
pub const NONCE_MAX_LEN: usize = 64;

/// The randomness a line needs, behind a seam (tests and vectors hand in
/// their own). The system one draws from `crate::crypto::random`.
pub trait Entropy: Send {
    /// A number in [0, 1) — the jitter of the backoff steps (`Math.random`).
    fn unit(&mut self) -> f64;
    /// A frame key: 32 random bytes as 64 lowercase hex (`createFrameKey`).
    fn frame_key(&mut self) -> String;
    /// The line's `selfId` (`crypto.randomUUID`).
    fn uuid(&mut self) -> String;
}

/// [`Entropy`] from the system's randomness.
pub struct SystemEntropy;

impl Entropy for SystemEntropy {
    fn unit(&mut self) -> f64 {
        let b = crypto::random::<8>().unwrap_or([0; 8]);
        (u64::from_le_bytes(b) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn frame_key(&mut self) -> String {
        // A failed draw gives no key: the login then carries no frame_key and
        // nothing is attested on that line (any doubt is `false`, S10).
        account::create_frame_key().unwrap_or_default()
    }
    fn uuid(&mut self) -> String {
        uuid_v4(crypto::random::<16>().unwrap_or([0; 16]))
    }
}

/// An RFC 4122 v4 UUID text from 16 random bytes (the `crypto.randomUUID` form).
pub fn uuid_v4(mut b: [u8; 16]) -> String {
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = crypto::hex(&b);
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

/// Which line this is.
pub enum Mode {
    /// The shared line of the pair rooms (signaling-mux.ts): no `auth`, every
    /// `join` carries the proof. Open while at least one room is registered.
    Mux,
    /// A login line (use-inbox-listener.ts): a proven `auth` with this line's
    /// frame key, then plain joins. Open from [`SignalLine::start`] until
    /// [`SignalLine::destroy`], rooms or not.
    Login(LoginFields),
}

/// What the app hears from the line, in the order it happened.
#[derive(Debug, Clone, PartialEq)]
pub enum LineNote {
    /// The line is (again) open; the rooms are being (re)joined (`onLineOpen`).
    LineOpen,
    /// The line is gone, a reconnect is planned (`onLineDown`). Not after a
    /// zombie kill (2943 G LOW 9: a dead signaling socket says nothing about a
    /// live WebRTC channel).
    LineDown,
    /// `onJoined`. `peers` / `gegenseite` as the server sent them, `None` when absent.
    Joined { room: String, peers: Option<f64>, gegenseite: Option<bool> },
    /// `onRefused` (1831): the pair room is cut by a block — after `Joined`.
    Refused { room: String },
    PeerJoined { room: String, peers: Option<f64>, gegenseite: Option<bool> },
    PeerLeft { room: String, peers: Option<f64> },
    /// `onRejected`: the server's no, after the one fresh proof (1378).
    Rejected { room: String, reason: String },
    /// A room frame (offer/answer/ice/…/_dsrelay), demultiplexed by `room`.
    /// `attested`: it ends in a `srv` MAC that verifies under this line's key.
    Signal { room: String, text: String, attested: bool },
    /// A login line's frame for no room (inbox deliveries, server notices).
    Frame { text: String, attested: bool },
    /// The answer to this line's `auth` (the first after it was sent).
    /// `proven: false` = the id was taken as a claim only: nothing is delivered
    /// to this line (1247). `sent_proof`: our `auth` carried one (2998).
    AuthOk { proven: bool, sent_proof: bool, text: String },
    /// `auth_error` (`missing_id`, `id_form`, `account_deleted`, …); the server closes the line.
    AuthError { error: String, text: String },
}

/// Why [`SignalLine::send_to_room`] did not send.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendRefused {
    /// The line is not open (the web's `false`; the caller keeps the frame).
    LineDown,
    /// The room is not registered, or the server has not confirmed it on this
    /// line (1847: a frame into a room the line does not stand in is dropped).
    NotJoined,
    /// The frame text is not a JSON object.
    NotAnObject,
    /// [`SignalLine::prove_identity`]: not a login line, its `auth` not
    /// answered yet, no nonce on the line, or the key did not sign.
    NoProof,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sock {
    Idle,
    Connecting { since: Millis },
    Open,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Nonce {
    None,
    Asked { since: Millis },
    Have(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Auth {
    /// Not sent on this line yet (waits for the nonce).
    Waiting,
    Sent { proof: bool },
    Answered,
}

#[derive(Debug, Clone, Copy, Default)]
struct Retry {
    attempts: usize,
    due: Option<Millis>,
}

struct Room {
    id: String,
    /// Joined as a further own identity (3301 H4b); `None` = the line's prover.
    prover: Option<SharedProver>,
    joined: bool,
    /// A join is out, waiting for its answer (1847).
    pending: Option<Retry>,
    /// The join waits for this line's nonce.
    waiting_nonce: bool,
    /// One fresh signature after `proof_required` per room and line (1378).
    reproved: bool,
    /// The last refusal, until a `joined` or the room is left (1902).
    rejection: Option<String>,
    /// The follow-ups after a transient refusal (`full`).
    full_retry: Option<Retry>,
}

/// The signaling line. See the module doc.
pub struct SignalLine {
    mode: Mode,
    prover: SharedProver,
    entropy: Box<dyn Entropy>,
    self_id: String,
    full_retry_delays: Vec<Millis>,
    rooms: Vec<Room>,
    sock: Sock,
    nonce: Nonce,
    auth: Auth,
    frame_key: Option<String>,
    /// `Closed` events our own `Close` on an open line will bring.
    swallow_closed: u32,
    reconnect_at: Option<Millis>,
    reconnect_attempts: usize,
    next_ping: Option<Millis>,
    ping_sent: Option<(Millis, Millis)>,
    started: bool,
    destroyed: bool,
    notes: Vec<LineNote>,
}

pub(crate) fn jitter(base: Millis, unit: f64) -> Millis {
    // `baseMs / 2 + Math.random() * (baseMs / 2)`
    base / 2 + ((base as f64 / 2.0) * unit.clamp(0.0, 1.0)) as Millis
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}

fn bool_of(v: &Value, k: &str) -> Option<bool> {
    v.get(k).and_then(Value::as_bool)
}

impl SignalLine {
    /// A line with the system's randomness.
    pub fn new(mode: Mode, prover: SharedProver) -> SignalLine {
        SignalLine::new_with(mode, prover, Box::new(SystemEntropy))
    }

    /// A line with given randomness (tests, vectors).
    pub fn new_with(mode: Mode, prover: SharedProver, mut entropy: Box<dyn Entropy>) -> SignalLine {
        let self_id = entropy.uuid();
        SignalLine {
            mode,
            prover,
            entropy,
            self_id,
            full_retry_delays: FULL_RETRY_DELAYS_MS.to_vec(),
            rooms: Vec::new(),
            sock: Sock::Idle,
            nonce: Nonce::None,
            auth: Auth::Waiting,
            frame_key: None,
            swallow_closed: 0,
            reconnect_at: None,
            reconnect_attempts: 0,
            next_ping: None,
            ping_sent: None,
            started: false,
            destroyed: false,
            notes: Vec::new(),
        }
    }

    /// signaling-mux.ts `opts.fullRetryDelaysMs` (tests only in the web).
    pub fn with_full_retry_delays(mut self, delays: Vec<Millis>) -> SignalLine {
        self.full_retry_delays = delays;
        self
    }

    fn is_login(&self) -> bool {
        matches!(self.mode, Mode::Login(_))
    }

    fn wants_line(&self) -> bool {
        // A login line lives from `start` (rooms registered before it wait);
        // a mux line while it has rooms.
        !self.destroyed && if self.is_login() { self.started } else { !self.rooms.is_empty() }
    }

    fn room(&self, id: &str) -> Option<&Room> {
        self.rooms.iter().find(|r| r.id == id)
    }

    fn room_mut(&mut self, id: &str) -> Option<&mut Room> {
        self.rooms.iter_mut().find(|r| r.id == id)
    }

    // ── what the app calls ───────────────────────────────────────────────────

    /// What the line has to say since the last call (the room handlers'
    /// callbacks and the login answers), in order.
    pub fn take_notes(&mut self) -> Vec<LineNote> {
        std::mem::take(&mut self.notes)
    }

    /// The line's `selfId` (one per line instance, 654).
    pub fn self_id(&self) -> &str {
        &self.self_id
    }

    /// This connection's frame key (login line, while it lives).
    pub fn frame_key(&self) -> Option<&str> {
        self.frame_key.as_deref()
    }

    /// A login line: open it and keep it open (use-inbox-listener `connect`).
    /// On a mux line the rooms decide; this is then a no-op.
    pub fn start(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.destroyed || !self.is_login() {
            return out;
        }
        self.started = true;
        self.ensure_line(now, &mut out);
        out
    }

    /// `joinRoom`: register a room and join it (now if the line is open, else at `Opened`).
    pub fn join_room(&mut self, now: Millis, room: &str) -> Vec<LineCommand> {
        self.join_room_inner(now, room, None)
    }

    /// `joinRoom` for a pair room of a further own identity (3301 H4b): joined
    /// as that identity, proven with its prover.
    pub fn join_room_as(&mut self, now: Millis, room: &str, prover: SharedProver) -> Vec<LineCommand> {
        self.join_room_inner(now, room, Some(prover))
    }

    fn join_room_inner(&mut self, now: Millis, room: &str, prover: Option<SharedProver>) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.destroyed {
            return out;
        }
        match self.room_mut(room) {
            Some(r) => r.prover = prover,
            None => self.rooms.push(Room {
                id: room.to_string(),
                prover,
                joined: false,
                pending: None,
                waiting_nonce: false,
                reproved: false,
                rejection: None,
                full_retry: None,
            }),
        }
        self.ensure_line(now, &mut out);
        if self.sock == Sock::Open {
            self.send_join(now, room, &mut out);
        }
        out
    }

    /// `leaveRoom`: the line stays for the other rooms; a mux line with no room left closes.
    pub fn leave_room(&mut self, _now: Millis, room: &str) -> Vec<LineCommand> {
        let mut out = Vec::new();
        let Some(at) = self.rooms.iter().position(|r| r.id == room) else { return out };
        self.rooms.remove(at);
        if self.sock == Sock::Open {
            out.push(LineCommand::Send(frames::leave(room)));
        }
        if !self.wants_line() {
            self.close_line(&mut out);
        }
        out
    }

    /// `sendToRoom`: `{...frame, room}` into a joined room. Refused (and
    /// nothing sent) when the line is down, the room is not confirmed joined
    /// on this line, or the frame is not a JSON object.
    pub fn send_to_room(&mut self, _now: Millis, room: &str, frame_text: &str) -> Result<Vec<LineCommand>, SendRefused> {
        if self.sock != Sock::Open {
            return Err(SendRefused::LineDown);
        }
        if !self.room(room).is_some_and(|r| r.joined) {
            return Err(SendRefused::NotJoined);
        }
        let text = frames::to_room(frame_text, room).ok_or(SendRefused::NotAnObject)?;
        Ok(vec![LineCommand::Send(text)])
    }

    /// A frame of the line itself (login line: `update_presence`,
    /// `auth_identity`, …). Refused when the line is down or the text is not
    /// a JSON object.
    pub fn send_line(&mut self, _now: Millis, frame_text: &str) -> Result<Vec<LineCommand>, SendRefused> {
        if self.sock != Sock::Open {
            return Err(SendRefused::LineDown);
        }
        match serde_json::from_str::<Value>(frame_text) {
            Ok(Value::Object(_)) => Ok(vec![LineCommand::Send(frame_text.to_string())]),
            _ => Err(SendRefused::NotAnObject),
        }
    }

    pub fn is_line_open(&self) -> bool {
        self.sock == Sock::Open
    }

    /// `hasRoom`: registered — NOT that the server took it.
    pub fn has_room(&self, room: &str) -> bool {
        self.room(room).is_some()
    }

    /// `isRoomJoined`: the server confirmed the join on the open line.
    pub fn is_room_joined(&self, room: &str) -> bool {
        self.sock == Sock::Open && self.room(room).is_some_and(|r| r.joined)
    }

    /// `joinRejection`: the last refusal, until a `joined` or a leave.
    pub fn join_rejection(&self, room: &str) -> Option<&str> {
        self.room(room).and_then(|r| r.rejection.as_deref())
    }

    /// `joinState` (3489), the web's words.
    pub fn join_state(&self, room: &str) -> String {
        match self.room(room) {
            None => "nicht angemeldet".into(),
            Some(r) if r.joined => "drin".into(),
            Some(r) => match &r.rejection {
                Some(reason) => format!("abgelehnt ({reason})"),
                None if r.pending.is_some() || r.waiting_nonce => "tritt bei".into(),
                None => "angemeldet, nicht drin".into(),
            },
        }
    }

    /// `getRoomIds`, in the order they were registered.
    pub fn room_ids(&self) -> Vec<String> {
        self.rooms.iter().map(|r| r.id.clone()).collect()
    }

    /// `retryRejected` (1902): one join on an outside occasion for a room
    /// refused for a transient reason, unless one is out or the follow-ups run.
    pub fn retry_rejected(&mut self, now: Millis, room: &str) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.destroyed || self.sock != Sock::Open {
            return out;
        }
        let Some(r) = self.room(room) else { return out };
        if r.joined || r.rejection.as_deref() != Some("full") || r.pending.is_some() || r.waiting_nonce {
            return out;
        }
        if r.full_retry.is_some_and(|f| f.due.is_some()) {
            return out;
        }
        self.send_join(now, room, &mut out);
        out
    }

    /// `retryUnproven` (3536e): unlock, foreground, network back — rooms
    /// refused for a missing proof get one more round each.
    pub fn retry_unproven(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.destroyed || self.sock != Sock::Open {
            return out;
        }
        let due: Vec<String> = self
            .rooms
            .iter()
            .filter(|r| r.rejection.as_deref() == Some("proof_required") && !r.joined && r.pending.is_none() && !r.waiting_nonce)
            .map(|r| r.id.clone())
            .collect();
        for id in due {
            if let Some(r) = self.room_mut(&id) {
                r.reproved = false;
            }
            self.send_join(now, &id, &mut out);
        }
        out
    }

    /// `wake`: check the line now — an open line is probed (`urgent_pong_ms`
    /// = a short pong deadline for a call wake), a closed one is rebuilt at
    /// once, past the backoff wait but keeping its count (3630g).
    pub fn wake(&mut self, now: Millis, urgent_pong_ms: Option<Millis>) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if !self.wants_line() {
            return out;
        }
        match self.sock {
            Sock::Open => self.probe(now, urgent_pong_ms.unwrap_or(PONG_TIMEOUT_MS), &mut out),
            Sock::Connecting { .. } => {}
            Sock::Idle => {
                self.reconnect_at = None;
                self.boot(now, &mut out);
            }
        }
        out
    }

    /// `onReprove` ("Jetzt ausweisen", 1378): forget the cached proof and
    /// build the line anew, so every room joins with a fresh signature.
    pub fn reprove(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        self.prover.lock().map(|mut p| p.reset()).ok();
        if self.wants_line() {
            self.kill_and_reconnect(now, &mut out);
        }
        out
    }

    /// The login line's relogin (use-inbox-listener `reconnectAttempt = 0;
    /// connect()`): a new line at once, the backoff count reset — after a
    /// login without a proof on a touch-free key (3644, the delay is the
    /// app's `unprovenReloginDelay`), on the foreground (3577). The cached
    /// proof stays (that is [`SignalLine::reprove`]).
    pub fn relogin(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.wants_line() {
            self.kill_and_reconnect(now, &mut out);
        }
        out
    }

    /// 3301 (F6) `proveOne`: a FURTHER own identity on a login line that has
    /// its `auth` answered — `{type:'auth_identity', ...proof}`, the proof
    /// signed fresh by that identity over this run's session key and bound to
    /// the line's nonce with purpose `auth-identity` (`getIdentityLineProof`).
    /// The server answers `auth_identity_ok` / `auth_identity_error`
    /// ([`LineNote::Frame`]).
    pub fn prove_identity(&mut self, now: Millis, identity: &mut dyn IdentitySigner) -> Result<Vec<LineCommand>, SendRefused> {
        if self.sock != Sock::Open {
            return Err(SendRefused::LineDown);
        }
        let Nonce::Have(nonce) = &self.nonce else { return Err(SendRefused::NoProof) };
        if !self.is_login() || self.auth != Auth::Answered {
            return Err(SendRefused::NoProof);
        }
        let nonce = nonce.clone();
        let proof = self.prover.lock().ok().and_then(|mut p| p.identity_proof(now, identity, &nonce)).ok_or(SendRefused::NoProof)?;
        Ok(vec![LineCommand::Send(frames::auth_identity(&proof))])
    }

    /// `destroy`: close for good (app teardown).
    pub fn destroy(&mut self, _now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        self.destroyed = true;
        self.rooms.clear();
        self.close_line(&mut out);
        out
    }

    // ── the line's life ──────────────────────────────────────────────────────

    fn ensure_line(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        if self.destroyed || self.sock != Sock::Idle {
            return;
        }
        // 3630g: a planned reconnect stands — the rooms join when it opens.
        if self.reconnect_at.is_some() {
            return;
        }
        self.boot(now, out);
    }

    fn boot(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        if !self.wants_line() {
            return;
        }
        self.reconnect_at = None;
        // 1378: a new line is a new try for the proof as well.
        for r in &mut self.rooms {
            r.reproved = false;
        }
        self.reset_joins();
        self.stop_heartbeat();
        self.nonce = Nonce::None;
        self.auth = Auth::Waiting;
        self.frame_key = if self.is_login() { Some(self.entropy.frame_key()).filter(|k| !k.is_empty()) } else { None };
        self.sock = Sock::Connecting { since: now };
        out.push(LineCommand::Open);
    }

    fn close_line(&mut self, out: &mut Vec<LineCommand>) {
        self.stop_heartbeat();
        self.reconnect_at = None;
        self.reconnect_attempts = 0;
        self.reset_joins();
        match self.sock {
            Sock::Open => {
                self.swallow_closed += 1;
                out.push(LineCommand::Close);
            }
            Sock::Connecting { .. } => out.push(LineCommand::Close),
            Sock::Idle => {}
        }
        self.sock = Sock::Idle;
        self.frame_key = None;
        self.nonce = Nonce::None;
    }

    fn schedule_reconnect(&mut self, now: Millis) {
        if !self.wants_line() {
            return;
        }
        let delays: &[Millis] = if self.is_login() { &LOGIN_RECONNECT_DELAYS_MS } else { &RECONNECT_DELAYS_MS };
        let base = delays[self.reconnect_attempts.min(delays.len() - 1)];
        self.reconnect_attempts += 1;
        let wait = if self.is_login() { base } else { jitter(base, self.entropy.unit()) };
        self.reconnect_at = Some(now + wait);
    }

    /// `killAndReconnect`: the dead line goes, a new one at once (no backoff).
    /// An `Open` replaces the old socket without a `Closed` for it.
    fn kill_and_reconnect(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        if self.destroyed {
            return;
        }
        self.stop_heartbeat();
        self.reset_joins();
        self.sock = Sock::Idle;
        self.reconnect_at = None;
        self.reconnect_attempts = 0;
        if self.wants_line() {
            self.boot(now, out);
        }
    }

    fn reset_joins(&mut self) {
        for r in &mut self.rooms {
            r.joined = false;
            r.pending = None;
            r.waiting_nonce = false;
            r.full_retry = None;
        }
    }

    fn stop_heartbeat(&mut self) {
        self.next_ping = None;
        self.ping_sent = None;
    }

    fn probe(&mut self, now: Millis, timeout: Millis, out: &mut Vec<LineCommand>) {
        if self.destroyed || self.sock != Sock::Open || self.ping_sent.is_some() {
            return;
        }
        self.ping_sent = Some((now, timeout));
        out.push(LineCommand::Send(frames::PING.to_string()));
    }

    // ── joins ────────────────────────────────────────────────────────────────

    fn ask_nonce(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        if self.nonce == Nonce::None {
            self.nonce = Nonce::Asked { since: now };
            out.push(LineCommand::Send(frames::CHALLENGE_REQUEST.to_string()));
        }
    }

    /// `sendJoin`: a mux join with the proof bound to this line's nonce (asked
    /// once per line, the join wave shares it); without a proof it goes out
    /// all the same (P14). A login line joins plainly, after its `auth`.
    fn send_join(&mut self, now: Millis, room: &str, out: &mut Vec<LineCommand>) {
        if self.sock != Sock::Open || self.room(room).is_none() {
            return;
        }
        if self.is_login() {
            if !matches!(self.auth, Auth::Sent { .. } | Auth::Answered) {
                if let Some(r) = self.room_mut(room) {
                    r.waiting_nonce = true;
                }
                return;
            }
            out.push(LineCommand::Send(frames::join_plain(room)));
            return;
        }
        let nonce = match &self.nonce {
            Nonce::Have(n) => Some(n.clone()),
            Nonce::Asked { .. } => None,
            Nonce::None => {
                self.ask_nonce(now, out);
                None
            }
        };
        let Some(nonce) = nonce else {
            if let Some(r) = self.room_mut(room) {
                r.waiting_nonce = true;
            }
            return;
        };
        self.send_join_with(now, room, Some(&nonce), out);
    }

    fn send_join_with(&mut self, now: Millis, room: &str, nonce: Option<&str>, out: &mut Vec<LineCommand>) {
        let Some(r) = self.room(room) else { return };
        let prover = r.prover.clone().unwrap_or_else(|| self.prover.clone());
        let proof = nonce.and_then(|n| prover.lock().ok().and_then(|mut p| p.proof(now, n, LinePurpose::Join, "")));
        out.push(LineCommand::Send(frames::join(room, &self.self_id, proof.as_ref())));
        self.await_join_answer(now, room);
    }

    /// `awaitJoinAnswer` (1847): no answer is a no (S10) — the same room is
    /// joined again on the same line, each step longer.
    fn await_join_answer(&mut self, now: Millis, room: &str) {
        let unit = self.entropy.unit();
        let Some(r) = self.room_mut(room) else { return };
        r.waiting_nonce = false;
        let mut entry = r.pending.unwrap_or_default();
        let base = JOIN_RETRY_DELAYS_MS[entry.attempts.min(JOIN_RETRY_DELAYS_MS.len() - 1)];
        entry.due = Some(now + jitter(base, unit));
        r.pending = Some(entry);
    }

    /// The nonce came (or the wait ended): the waiting login and joins go out.
    fn flush_waiting(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        if self.is_login() {
            if self.auth == Auth::Waiting {
                self.send_auth(now, out);
            }
            let waiting: Vec<String> = self.rooms.iter().filter(|r| r.waiting_nonce).map(|r| r.id.clone()).collect();
            for id in waiting {
                if let Some(r) = self.room_mut(&id) {
                    r.waiting_nonce = false;
                }
                out.push(LineCommand::Send(frames::join_plain(&id)));
            }
            return;
        }
        let nonce = match &self.nonce {
            Nonce::Have(n) => Some(n.clone()),
            _ => None,
        };
        let waiting: Vec<String> = self.rooms.iter().filter(|r| r.waiting_nonce).map(|r| r.id.clone()).collect();
        for id in waiting {
            self.send_join_with(now, &id, nonce.as_deref(), out);
        }
    }

    /// handleOpen's `auth`: the proof bound to this line's nonce AND frame key.
    fn send_auth(&mut self, now: Millis, out: &mut Vec<LineCommand>) {
        let Mode::Login(fields) = &self.mode else { return };
        let fk = self.frame_key.clone().unwrap_or_default();
        let (device_id, jwk, proof) = match self.prover.lock() {
            Ok(mut p) => {
                let proof = match &self.nonce {
                    Nonce::Have(n) => p.proof(now, n, LinePurpose::Auth, &fk),
                    _ => None,
                };
                (p.device_id(), p.public_jwk_text(), proof)
            }
            Err(_) => return,
        };
        out.push(LineCommand::Send(frames::auth(&device_id, &jwk, fields, proof.as_ref(), self.frame_key.as_deref())));
        self.auth = Auth::Sent { proof: proof.is_some() };
    }

    /// `scheduleRejectedRetry` (1902): `true` when one more try is planned.
    fn schedule_full_retry(&mut self, now: Millis, room: &str) -> bool {
        let unit = self.entropy.unit();
        let delays = self.full_retry_delays.clone();
        let Some(r) = self.room_mut(room) else { return false };
        let mut entry = r.full_retry.unwrap_or_default();
        entry.due = None;
        if entry.attempts >= delays.len() {
            r.full_retry = Some(entry);
            return false;
        }
        let base = delays[entry.attempts];
        entry.attempts += 1;
        entry.due = Some(now + jitter(base, unit));
        r.full_retry = Some(entry);
        true
    }

    // ── what arrives ─────────────────────────────────────────────────────────

    /// `roomHandler`: the room a frame names; without one, the only room.
    fn route(&self, msg: &Value) -> Option<String> {
        match msg.get("room") {
            Some(Value::String(r)) if !r.is_empty() => self.room(r).map(|r| r.id.clone()),
            // The mux rule (signaling-mux `roomHandler`): a frame without a room
            // goes to the only room. Not on a login line: there such a frame is
            // the line's own (pair_knock, inbox deliveries, server notices), as
            // use-inbox-listener reads it, also while only its inbox is joined.
            _ if self.rooms.len() == 1 && !self.is_login() => Some(self.rooms[0].id.clone()),
            _ => None,
        }
    }

    fn on_text(&mut self, now: Millis, raw: String, out: &mut Vec<LineCommand>) {
        let Ok(msg) = serde_json::from_str::<Value>(&raw) else { return };
        if !msg.is_object() {
            return;
        }
        let ty = msg.get("type").and_then(Value::as_str).unwrap_or("");
        match ty {
            "pong" => {
                self.ping_sent = None;
                return;
            }
            "auth_challenge" => {
                // ownership-proof.ts `lineNonce`: only the answer to our request.
                if let (Nonce::Asked { .. }, Some(n)) = (&self.nonce, msg.get("nonce").and_then(Value::as_str)) {
                    // `msg.nonce.length` counts UTF-16 units.
                    if !n.is_empty() && n.encode_utf16().count() <= NONCE_MAX_LEN {
                        self.nonce = Nonce::Have(n.to_string());
                        self.flush_waiting(now, out);
                    }
                }
                return;
            }
            _ => {}
        }
        let attested = self.frame_key.as_deref().is_some_and(|k| account::is_server_frame(&raw, k));
        if self.is_login() {
            if let Auth::Sent { proof } = self.auth {
                if ty == "auth_ok" {
                    self.auth = Auth::Answered;
                    let proven = bool_of(&msg, "proven") != Some(false);
                    self.notes.push(LineNote::AuthOk { proven, sent_proof: proof, text: raw });
                    return;
                }
                if ty == "auth_error" {
                    self.auth = Auth::Answered;
                    let error = msg.get("error").and_then(Value::as_str).unwrap_or("").to_string();
                    self.notes.push(LineNote::AuthError { error, text: raw });
                    return;
                }
            }
        }
        match ty {
            "joined" => {
                self.reconnect_attempts = 0;
                if let Some(Value::String(room)) = msg.get("room") {
                    if let Some(r) = self.room_mut(room) {
                        r.reproved = false;
                        r.pending = None;
                        r.waiting_nonce = false;
                        r.full_retry = None;
                        r.rejection = None;
                        r.joined = true;
                    }
                }
                if let Some(room) = self.route(&msg) {
                    self.notes.push(LineNote::Joined { room: room.clone(), peers: num(&msg, "peers"), gegenseite: bool_of(&msg, "gegenseite") });
                    if bool_of(&msg, "abgewiesen") == Some(true) {
                        self.notes.push(LineNote::Refused { room });
                    }
                }
            }
            "peer_joined" => {
                if let Some(room) = self.route(&msg) {
                    self.notes.push(LineNote::PeerJoined { room, peers: num(&msg, "peers"), gegenseite: bool_of(&msg, "gegenseite") });
                }
            }
            "peer_left" => {
                if let Some(room) = self.route(&msg) {
                    self.notes.push(LineNote::PeerLeft { room, peers: num(&msg, "peers") });
                }
            }
            "join_rejected" => self.on_rejected(now, &msg, out),
            _ => match self.route(&msg) {
                Some(room) => self.notes.push(LineNote::Signal { room, text: raw, attested }),
                None if self.is_login() => self.notes.push(LineNote::Frame { text: raw, attested }),
                None => {}
            },
        }
    }

    fn on_rejected(&mut self, now: Millis, msg: &Value, out: &mut Vec<LineCommand>) {
        let reason = match msg.get("reason") {
            None | Some(Value::Null) => "rejected".to_string(),
            Some(Value::String(s)) => s.clone(),
            Some(v) => v.to_string(),
        };
        let named = match msg.get("room") {
            Some(Value::String(r)) => Some(r.clone()),
            _ => None,
        };
        if let Some(room) = &named {
            if let Some(r) = self.room_mut(room) {
                r.pending = None;
                r.joined = false;
            }
            // 1378: one fresh signature for a refused proof, then the no stands.
            if reason == "proof_required" && !self.is_login() {
                if let Some(r) = self.room_mut(room) {
                    if !r.reproved {
                        r.reproved = true;
                        self.prover.lock().map(|mut p| p.reset()).ok();
                        if let Some(p) = self.room(room).and_then(|r| r.prover.clone()) {
                            p.lock().map(|mut p| p.reset()).ok();
                        }
                        let room = room.clone();
                        self.send_join(now, &room, out);
                        return;
                    }
                }
            }
            if self.room(room).is_some() {
                if let Some(r) = self.room_mut(room) {
                    r.rejection = Some(reason.clone());
                }
                if reason == "full" {
                    self.schedule_full_retry(now, room);
                }
            }
        }
        if let Some(room) = self.route(msg) {
            self.notes.push(LineNote::Rejected { room, reason });
        }
    }
}

impl LineMachine for SignalLine {
    fn handle(&mut self, now: Millis, ev: LineEvent) -> Vec<LineCommand> {
        let mut out = Vec::new();
        match ev {
            LineEvent::Opened => {
                if !matches!(self.sock, Sock::Connecting { .. }) {
                    // Not an attempt of ours (stale): it is closed, its Closed is ours.
                    self.swallow_closed += 1;
                    out.push(LineCommand::Close);
                    return out;
                }
                if self.destroyed || !self.wants_line() {
                    self.sock = Sock::Open;
                    self.close_line(&mut out);
                    return out;
                }
                self.sock = Sock::Open;
                // Login: handleOpen resets the backoff. Mux: only a `joined` does
                // (onopen fires before the server's join decision).
                if self.is_login() {
                    self.reconnect_attempts = 0;
                    self.ask_nonce(now, &mut out);
                }
                let ids: Vec<String> = self.rooms.iter().map(|r| r.id.clone()).collect();
                for id in ids {
                    self.send_join(now, &id, &mut out);
                }
                self.notes.push(LineNote::LineOpen);
                self.next_ping = Some(now + HEARTBEAT_INTERVAL_MS);
            }
            LineEvent::Text(t) => {
                if self.sock == Sock::Open && !self.destroyed {
                    self.on_text(now, t, &mut out);
                }
            }
            LineEvent::Closed => {
                if self.swallow_closed > 0 {
                    self.swallow_closed -= 1;
                    return out;
                }
                if self.sock == Sock::Idle {
                    return out;
                }
                self.sock = Sock::Idle;
                self.stop_heartbeat();
                self.reset_joins();
                self.frame_key = None;
                self.nonce = Nonce::None;
                if self.destroyed {
                    return out;
                }
                if !self.rooms.is_empty() || self.started {
                    self.notes.push(LineNote::LineDown);
                }
                self.schedule_reconnect(now);
            }
        }
        out
    }

    fn tick(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = Vec::new();
        if self.destroyed {
            return out;
        }
        match self.sock {
            Sock::Connecting { since } => {
                // 2943 (G MED 2): a connect that hangs is dropped; next try via the backoff.
                if now - since >= CONNECT_TIMEOUT_MS {
                    self.sock = Sock::Idle;
                    out.push(LineCommand::Close);
                    self.reset_joins();
                    self.frame_key = None;
                    self.schedule_reconnect(now);
                }
            }
            Sock::Idle => {
                if let Some(at) = self.reconnect_at {
                    if now >= at {
                        self.reconnect_at = None;
                        self.boot(now, &mut out);
                    }
                } else if self.wants_line() {
                    self.boot(now, &mut out);
                }
            }
            Sock::Open => {
                if let Nonce::Asked { since } = self.nonce {
                    if now - since >= LINE_NONCE_WAIT_MS {
                        // No nonce: no proof. Login goes unproven, joins too (P14);
                        // the next need asks again.
                        self.nonce = Nonce::None;
                        self.flush_waiting(now, &mut out);
                    }
                }
                if let Some((sent, timeout)) = self.ping_sent {
                    if now - sent >= timeout {
                        self.kill_and_reconnect(now, &mut out);
                        return out;
                    }
                }
                if let Some(at) = self.next_ping {
                    if now >= at {
                        self.next_ping = Some(at.max(now - HEARTBEAT_INTERVAL_MS) + HEARTBEAT_INTERVAL_MS);
                        self.probe(now, PONG_TIMEOUT_MS, &mut out);
                    }
                }
                let mut again = Vec::new();
                for r in &mut self.rooms {
                    if r.joined {
                        continue;
                    }
                    if let Some(p) = &mut r.pending {
                        if p.due.is_some_and(|d| now >= d) {
                            p.due = None;
                            p.attempts += 1;
                            again.push(r.id.clone());
                            continue;
                        }
                    }
                    if let Some(f) = &mut r.full_retry {
                        if f.due.is_some_and(|d| now >= d) {
                            f.due = None;
                            again.push(r.id.clone());
                        }
                    }
                }
                for id in again {
                    self.send_join(now, &id, &mut out);
                }
            }
        }
        out
    }
}
