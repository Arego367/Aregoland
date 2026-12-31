//! The native apps' server session (6085; card 0.133 „The server session"):
//! the signed-in signaling line of a native app and the session token it
//! brings, for every route of the table that asks for one (`Auth::Session`,
//! `Auth::SessionAndSigned`, and the token way of the `callerIsDevice`
//! routes).
//!
//! The web's counterpart is the inbox line's login
//! (`src/app/hooks/use-inbox-listener.ts` `handleOpen` → `auth_ok`) and
//! `src/app/auth/session-token.ts` (the token in memory, never stored, 3359;
//! its end from `session_token_ttl_ms`, 3961c; dropped on a 401 and the line
//! logs in again). Here it is the core's own pieces, driven by the core's own
//! driver — the app only hands in its device key:
//!
//! ```text
//! ServerSession::start(base, device id, public JWK, signer)
//!   thread „aregoland-session" ─ Net::run_line("/ws-signal", SessionMachine)
//!     SignalLine (Mode::Login): Opened ─► auth_challenge_request
//!                               ◄─ auth_challenge N
//!                               ─► auth (auth_v 3: identity → session key → N + frame key)
//!                               ◄─ auth_ok {proven, session_token, session_token_ttl_ms}
//!     SessionMachine: auth_ok proven → SessionTokens::adopt (the token, in memory)
//!                     auth_ok unproven, no proof sent (key locked) → relogin after
//!                         5 s / 15 s / 60 s / 5 min (proof_state UNPROVEN_RELOGIN_DELAYS_MS)
//!                     line down → reconnect with the line's backoff, a new auth_ok
//!                         renews the token
//! ServerSession::call(route, …) — ApiCall over SessionTokens: the token where the
//!   route takes one, the signature where it needs one; a refused token is dropped
//!   and the line logs in again (`Effects::relogin`); the support request id
//!   (`x-support-request`) where the route table marks one (6095).
//! ```
//!
//! **Roomless frames (6147cx).** What the server sends to the signed-in
//! device outside any room — the guardians' presence (`presence_update`,
//! the answer to `update_presence`), the guardian relay's answers
//! (`guardian_relay_ack`, returned notes), notices — wait in a queue the app
//! reads with [`ServerSession::next_frames`], led by every `auth_ok` reply
//! (it carries who is online). [`ServerSession::send_frame`] sends a frame of
//! the line itself (`guardian_relay`, `update_presence`) once the login was
//! answered. The queue holds at most [`FRAME_QUEUE_MAX`]; past that the
//! oldest go.
//!
//! 6147fy: the line joins `inbox:<own device id>` (a plain join after the
//! `auth`, as `use-inbox-listener.ts` does; the session proves it) and joins it
//! again on every new line (the room stays registered). What the server
//! delivers there (`relayToInbox`: a guardian's `child_contact_revoked`,
//! settings deliveries, `guardian_pull_child_state`, …) comes out of
//! [`ServerSession::next_frames`] like the roomless frames. While the line is
//! open the server counts the device as online.
//!
//! 6470: the inbox bolt's first gate stands here (`inbox_proof`, card 0
//! 0.134.8): a frame of a type only the server builds (`server-attested`,
//! e.g. `sym_pairing`) is handed on only when it carries the server's
//! attestation for this line ([`admitted`]); every other frame is the app's
//! listener's to check, as before.
//!
//! The token never leaves memory: a new run signs in anew (3359).

use std::collections::VecDeque;
use std::sync::{mpsc as std_mpsc, Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::Value;
use tokio::sync::mpsc;

use crate::cards::account::proof_state::UNPROVEN_RELOGIN_DELAYS_MS;
use crate::crypto::P256Public;
use crate::ffi::{CoreFault, RequestSigner, ServerAnswer};
use crate::ffi_line::{PairSend, ASK_WAIT_MS};
use crate::formats::account;
use crate::transport::api::{self, Answer, ApiCall, Call, Refusal, SessionTokens, Step};
use crate::transport::line::{IdentitySigner, LineNote, LoginFields, Mode, Prover, SignalLine, Signer};
use crate::transport::net::{now_ms, LineJob, Net};
use crate::transport::{HttpRequest, LineCommand, LineEvent, LineMachine, Method, Millis};

/// The server's signaling path (server-base.ts `wsUrl('/ws-signal')`).
pub const LINE_PATH: &str = "/ws-signal";

/// 6147fy: when `relay_to_inbox` sends its frame (ms after the join), as `inbox-relay.ts`.
const RELAY_DELAYS_MS: [u64; 4] = [0, 1500, 4000, 9000];
/// The driver's beat: the line's timers (connect 10 s, nonce 10 s, ping 15 s) need no finer one.
pub const TICK_MS: u64 = 1_000;
/// The most roomless frames the queue keeps for a reader that does not read.
pub const FRAME_QUEUE_MAX: usize = 1_024;

/// Where the session stands.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum SessionState {
    /// Opening the line or waiting for the server's answer to the login.
    Connecting,
    /// The server took the proof: a token is held.
    Proven,
    /// The server answered `proven: false` (the key did not sign, or the
    /// proof was refused): no token from this login.
    Unproven,
    /// `auth_error` (`account_deleted`, `id_form`, …): the server closed the line.
    Refused { error: String },
    /// The line dropped; a reconnect is planned.
    Down,
    /// [`ServerSession::sign_out`]: ended for good.
    Closed,
}

struct Shared {
    tokens: SessionTokens,
    state: SessionState,
    /// Roomless frames for the app (6147cx), oldest first.
    frames: VecDeque<String>,
}

impl Shared {
    fn frame(&mut self, text: String) {
        if self.frames.len() >= FRAME_QUEUE_MAX {
            self.frames.pop_front();
        }
        self.frames.push_back(text);
    }
}

type Watch = Arc<(Mutex<Shared>, Condvar)>;

fn lock(w: &Watch) -> MutexGuard<'_, Shared> {
    w.0.lock().unwrap_or_else(|p| p.into_inner())
}

/// The platform key as the line's identity: the app's [`RequestSigner`]
/// with the public key it belongs to.
pub(crate) struct KeyIdentity {
    signer: Arc<dyn RequestSigner>,
    pub(crate) device_id: String,
    public: P256Public,
    jwk_text: String,
}

/// The signer's answer. The release build aborts on a panic, so a callback
/// that throws in the app cannot be caught here: the app's signer catches
/// everything itself and answers none (DeviceKeys.signer).
fn sign_with(signer: &dyn RequestSigner, data: &str) -> Option<String> {
    signer.sign(data.to_string())
}

impl Signer for KeyIdentity {
    fn public_key(&self) -> P256Public {
        self.public.clone()
    }
    fn sign(&mut self, data: &str) -> Option<String> {
        sign_with(self.signer.as_ref(), data)
    }
}

impl IdentitySigner for KeyIdentity {
    fn device_id(&self) -> &str {
        &self.device_id
    }
    fn public_jwk_text(&self) -> String {
        self.jwk_text.clone()
    }
}

fn format(detail: String) -> CoreFault {
    CoreFault::Format { detail }
}

/// The public JWK text as the frames carry it, and its point. The device id
/// must be the key's own (self-certifying, 454r): the server would refuse
/// the proof otherwise, and every token would be someone else's.
pub(crate) fn identity_of(device_id: &str, public_jwk: &str, signer: Arc<dyn RequestSigner>) -> Result<KeyIdentity, CoreFault> {
    let jwk: Value = serde_json::from_str(public_jwk).map_err(|e| format(format!("the public key is no JSON: {e}")))?;
    let (Some(x), Some(y)) = (jwk.get("x").and_then(Value::as_str), jwk.get("y").and_then(Value::as_str)) else {
        return Err(format("the public key has no x and y".into()));
    };
    let public = P256Public::from_jwk(x, y).map_err(|e| format(format!("the public key: {e:?}")))?;
    if !account::device_id_self_certifies(&account::device_id(&public), device_id) {
        return Err(format(format!("{device_id:?} is not the id of this key")));
    }
    Ok(KeyIdentity { signer, device_id: account::normalized_id(device_id), public, jwk_text: public_jwk.trim().to_string() })
}

/// The login line and what the session keeps of its answers.
pub(crate) struct SessionMachine {
    line: SignalLine,
    watch: Watch,
    device_id: String,
    /// The next login after an unproven one without our own proof.
    relogin_at: Option<Millis>,
    unproven: usize,
}

/// 6470: the inbox bolt's server gate (`inbox_proof::admit`): a type the
/// table marks `server-attested` passes only in a frame the server attested
/// for this line; every other frame passes (its listener checks it).
fn admitted(text: &str, attested: bool) -> bool {
    use crate::transport::delivery::inbox_proof::{kind_of, Kind};
    let kind = serde_json::from_str::<Value>(text).ok().and_then(|v| v.get("type").and_then(Value::as_str).and_then(kind_of));
    attested || kind != Some(Kind::ServerAttested)
}

impl SessionMachine {
    fn new(line: SignalLine, watch: Watch, device_id: String) -> Self {
        SessionMachine { line, watch, device_id, relogin_at: None, unproven: 0 }
    }

    fn set(&self, s: &mut Shared, state: SessionState) {
        s.state = state;
        self.watch.1.notify_all();
    }

    fn read_notes(&mut self, now: Millis) {
        for note in self.line.take_notes() {
            let mut s = lock(&self.watch);
            match note {
                LineNote::LineOpen => self.set(&mut s, SessionState::Connecting),
                LineNote::LineDown => {
                    // The token stays: the server keeps it for its 12 h,
                    // the next auth_ok hands it back or a fresh one.
                    // 6147gn: an `auth_error` is followed by the server's close;
                    // the refusal stays the state (it named `account_deleted`
                    // as a bare „down" before) until a new line opens.
                    if !matches!(s.state, SessionState::Refused { .. }) {
                        self.set(&mut s, SessionState::Down);
                    }
                }
                LineNote::AuthOk { proven, sent_proof, text } => {
                    let reply: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                    s.frame(text.clone());
                    if proven && s.tokens.adopt(&self.device_id, &reply, now) {
                        self.unproven = 0;
                        self.relogin_at = None;
                        self.set(&mut s, SessionState::Proven);
                    } else {
                        // proof_state `reloginDelay`: only when we sent no
                        // proof (the key did not sign) — a refused proof is
                        // not repeated on a timer. The device key signs
                        // without a touch (HardwareKeyStore: no user auth).
                        if !sent_proof {
                            let delays = &UNPROVEN_RELOGIN_DELAYS_MS;
                            self.relogin_at = Some(now + delays[self.unproven.min(delays.len() - 1)] as Millis);
                            self.unproven += 1;
                        }
                        self.set(&mut s, SessionState::Unproven);
                    }
                }
                LineNote::AuthError { error, .. } => self.set(&mut s, SessionState::Refused { error }),
                LineNote::Frame { text, attested } => {
                    if admitted(&text, attested) {
                        s.frame(text);
                        self.watch.1.notify_all();
                    }
                }
                // 6147fy: a delivery into my inbox room, handed on as a roomless frame.
                LineNote::Signal { room, text, attested } if room == self.inbox_room() => {
                    if admitted(&text, attested) {
                        s.frame(text);
                        self.watch.1.notify_all();
                    }
                }
                _ => {}
            }
        }
    }

    /// 6147fy: `inbox:<own device id>`, the room the server delivers into.
    fn inbox_room(&self) -> String {
        format!("inbox:{}", self.device_id)
    }

    pub(crate) fn start(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = self.line.start(now);
        let room = self.inbox_room();
        out.extend(self.line.join_room(now, &room));
        self.read_notes(now);
        out
    }

    pub(crate) fn relogin(&mut self, now: Millis) -> Vec<LineCommand> {
        self.relogin_at = None;
        let out = self.line.relogin(now);
        self.read_notes(now);
        out
    }

    pub(crate) fn wake(&mut self, now: Millis) -> Vec<LineCommand> {
        let out = self.line.wake(now, None);
        self.read_notes(now);
        out
    }

    pub(crate) fn destroy(&mut self, now: Millis) -> Vec<LineCommand> {
        self.relogin_at = None;
        self.line.destroy(now)
    }
}

impl LineMachine for SessionMachine {
    fn handle(&mut self, now: Millis, ev: LineEvent) -> Vec<LineCommand> {
        let out = self.line.handle(now, ev);
        self.read_notes(now);
        out
    }

    fn tick(&mut self, now: Millis) -> Vec<LineCommand> {
        let mut out = self.line.tick(now);
        if self.relogin_at.is_some_and(|at| now >= at) {
            self.relogin_at = None;
            out.extend(self.line.relogin(now));
        }
        self.read_notes(now);
        // The house lines ping in the same second (7184).
        crate::transport::house::note_beat(now, &out);
        out
    }
}

/// [`api::Call`]'s fields from the app: an array of `[name, value]` pairs in
/// the request's order (as [`crate::ffi::ServerLine::call`] reads them).
fn pairs(text: &str, what: &str) -> Result<Vec<(String, Value)>, CoreFault> {
    let v: Value = serde_json::from_str(text).map_err(|e| format(format!("{what} is no JSON: {e}")))?;
    let list = v.as_array().ok_or_else(|| format(format!("{what} is no array of [name, value] pairs")))?;
    list.iter()
        .map(|p| match p.as_array().map(Vec::as_slice) {
            Some([Value::String(n), v]) => Ok((n.clone(), v.clone())),
            _ => Err(format(format!("{what}: {p} is no [name, value] pair"))),
        })
        .collect()
}

/// The signed-in line of a native app and its session token (card 0.133,
/// 6085). It signs in on [`ServerSession::start`] and stays signed in —
/// reconnecting, renewing the token at every login — until
/// [`ServerSession::sign_out`] or until the object is dropped.
#[derive(uniffi::Object)]
pub struct ServerSession {
    watch: Watch,
    device_id: String,
    signer: Arc<dyn RequestSigner>,
    jobs: Mutex<Option<mpsc::UnboundedSender<LineJob<SessionMachine>>>>,
    http: Net,
    base_url: String,
    rt: Mutex<tokio::runtime::Runtime>,
    /// 6147gn: the line driver's last fault ([`Net::line_fault`]).
    line_fault: Arc<Mutex<Option<String>>>,
}

impl ServerSession {
    /// One prepared call sent with the session: signed or with the token,
    /// a refused token dropped and the login renewed (see [`Self::call`]).
    fn run(&self, call: Call, route: &str) -> Result<ServerAnswer, CoreFault> {
        let rt = self.rt.lock().unwrap_or_else(|p| p.into_inner());
        let mut m = ApiCall::new(call);
        let mut step = m.start(now_ms(), &lock(&self.watch).tokens);
        let mut last = None;
        let answer = loop {
            step = match step {
                Step::Sign { canonical } => {
                    let Some(sig) = sign_with(self.signer.as_ref(), &canonical) else {
                        break Err(CoreFault::Refused { rule: "sign".into() });
                    };
                    m.signed(&sig, now_ms(), &lock(&self.watch).tokens)
                }
                Step::Send(req) => {
                    let resp = match rt.block_on(self.http.request(req)) {
                        Ok(r) => r,
                        Err(e) => break Err(Self::net_fault(e)),
                    };
                    let next = m.on_response(&resp, now_ms(), &mut lock(&self.watch).tokens);
                    last = Some(resp);
                    next
                }
                Step::Done(done) => match (last.take(), done) {
                    (Some(resp), _) => break Ok(ServerAnswer { status: resp.status, body: String::from_utf8_lossy(&resp.body).into_owned() }),
                    (None, Answer::Refused(Refusal::NoSession)) => break Err(CoreFault::Refused { rule: "session".into() }),
                    (None, other) => break Err(format(format!("{route}: {other:?}"))),
                },
            };
        };
        drop(rt);
        if m.effects.relogin {
            self.relogin();
        }
        answer
    }

    /// `text` signed by this device's key.
    pub(crate) fn sign(&self, text: &str) -> Option<String> {
        sign_with(self.signer.as_ref(), text)
    }

    /// A request a card built and signed itself (`{method, path, headers, body}`), sent as it stands; none without an answer.
    pub(crate) fn raw(&self, request: &str) -> Option<(u16, String)> {
        let r: serde_json::Value = serde_json::from_str(request).ok()?;
        let method = [Method::Get, Method::Post, Method::Put, Method::Delete].into_iter().find(|m| Some(m.as_str()) == r["method"].as_str())?;
        let headers = r["headers"].as_array().into_iter().flatten().filter_map(|h| Some((h[0].as_str()?.to_string(), h[1].as_str()?.to_string()))).collect();
        let req = HttpRequest { method, path: r["path"].as_str()?.into(), headers, body: r["body"].as_str().unwrap_or_default().as_bytes().to_vec() };
        let rt = self.rt.lock().unwrap_or_else(|p| p.into_inner());
        let resp = rt.block_on(self.http.request(req)).ok()?;
        Some((resp.status, String::from_utf8_lossy(&resp.body).into_owned()))
    }

    fn job(&self, job: LineJob<SessionMachine>) {
        if let Some(tx) = self.jobs.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            let _ = tx.send(job);
        }
    }

    fn net_fault(e: impl std::fmt::Display) -> CoreFault {
        CoreFault::Net { detail: e.to_string() }
    }
}

/// The login's own fields: the seal certificate, when it is a JSON object
/// (anything else is left out — the server would refuse its shape), and
/// `takes` (7101): the app over this session answers a contact frame that
/// carries a `hand` with `inbox_taken` ([`ServerSession::send_frame`]) once it
/// has dealt with it. Until then the server does not call it delivered and the
/// sender keeps its job; an app that never answered would never be delivered to.
fn login_fields(seal_cert: Option<&str>) -> LoginFields {
    let mut fields = LoginFields::default();
    if let Some(cert) = seal_cert.and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok()).filter(|v| v.is_object()) {
        fields.tail.push(("sealCert".into(), cert));
    }
    fields.tail.push(("takes".into(), serde_json::Value::Bool(true)));
    fields
}

#[uniffi::export]
impl ServerSession {
    /// Signs `device_id` in at `base_url` (`https://app.aregoland.eu`) on a
    /// thread of its own and keeps it signed in. `public_jwk`: the device
    /// key's public JWK (JSON text, sent as it is); `signer`: that key
    /// (base64 `r‖s`, as for [`crate::ffi::ServerLine::call`]). Returns at
    /// once; [`ServerSession::wait_token`] waits for the first login.
    /// `seal_cert`: this device's own seal certificate (JSON text of an
    /// object, card 2 „Seal certificate", 2952/6331) or none; it goes as
    /// `sealCert` after the proof, as the web's login does, and the server
    /// hands it to whoever gets this device's key (`sealCerts`).
    #[uniffi::constructor]
    pub fn start(base_url: String, device_id: String, public_jwk: String, signer: Box<dyn RequestSigner>, seal_cert: Option<String>) -> Result<Arc<ServerSession>, CoreFault> {
        let signer: Arc<dyn RequestSigner> = Arc::from(signer);
        let identity = identity_of(&device_id, &public_jwk, signer.clone())?;
        let device_id = identity.device_id.clone();
        // Two drivers: a reqwest client stays with the runtime it first ran on.
        let line_net = Net::new(&base_url).map_err(Self::net_fault)?;
        let line_fault = line_net.line_fault();
        let http = Net::new(&base_url).map_err(Self::net_fault)?;
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| Self::net_fault(format!("no runtime: {e}")))?;
        let prover = Prover::new(Box::new(identity)).map_err(|e| Self::net_fault(format!("no session key: {e:?}")))?.shared();
        let watch: Watch = Arc::new((Mutex::new(Shared { tokens: SessionTokens::new(), state: SessionState::Connecting, frames: VecDeque::new() }), Condvar::new()));
        let mut machine = SessionMachine::new(SignalLine::new(Mode::Login(login_fields(seal_cert.as_deref())), prover), watch.clone(), device_id.clone());
        let (tx, rx) = mpsc::unbounded_channel::<LineJob<SessionMachine>>();
        let _ = tx.send(Box::new(|m: &mut SessionMachine, now| m.start(now)));
        let ended = watch.clone();
        std::thread::Builder::new()
            .name("aregoland-session".into())
            .spawn(move || {
                // The loop ends when every sender is gone (close, drop) — or
                // when the driver could not run at all; either way: closed.
                if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
                    let _ = rt.block_on(line_net.run_line(LINE_PATH, &mut machine, rx, Duration::from_millis(TICK_MS)));
                }
                lock(&ended).state = SessionState::Closed;
                ended.1.notify_all();
            })
            .map_err(|e| Self::net_fault(format!("no session thread: {e}")))?;
        Ok(Arc::new(ServerSession { watch, device_id, signer, jobs: Mutex::new(Some(tx)), http, base_url, rt: Mutex::new(rt), line_fault }))
    }

    /// The device this session signs in (normalized hex).
    pub fn device_id(&self) -> String {
        self.device_id.clone()
    }

    pub fn state(&self) -> SessionState {
        lock(&self.watch).state.clone()
    }

    /// 6147gn: why the line last failed to open or went down — the connect
    /// error with its causes (TLS, DNS, refused, no answer in 15 s), the
    /// server's close frame, or a read error; none while it stands or before
    /// it ever failed. Content-free: no frame text, only the transport's words.
    pub fn line_fault(&self) -> Option<String> {
        self.line_fault.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// The session token while it is fresh (until a minute before the end
    /// the server named, at most 12 h), else none. For
    /// [`crate::ffi::ServerLine::call`]'s `token`.
    pub fn token(&self) -> Option<String> {
        lock(&self.watch).tokens.token_for(&self.device_id, now_ms()).map(String::from)
    }

    /// The token, waiting up to `timeout_ms` for a login to bring one; none
    /// when the time ran out, the server refused the login or the session
    /// is closed. Blocking: call it off the main thread.
    pub fn wait_token(&self, timeout_ms: u64) -> Option<String> {
        let until = std::time::Instant::now() + Duration::from_millis(timeout_ms);
        let mut s = lock(&self.watch);
        loop {
            if let Some(t) = s.tokens.token_for(&self.device_id, now_ms()) {
                return Some(t.to_string());
            }
            if matches!(s.state, SessionState::Refused { .. } | SessionState::Closed) {
                return None;
            }
            let left = until.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                return None;
            }
            s = self.watch.1.wait_timeout(s, left).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    /// The network came back or the app came to the front: an open line is
    /// probed, a closed one rebuilt at once.
    pub fn wake(&self) {
        self.job(Box::new(|m: &mut SessionMachine, now| m.wake(now)));
    }

    /// A frame of the line itself, outside any room (6147cx: `guardian_relay`,
    /// `update_presence`): sent only once the login was answered (proven or
    /// not — the server decides what an unproven line may do); `LineDown`
    /// before, `NotAnObject` for a text that is no JSON object, `Closed` when
    /// the session ended or its thread did not answer in time. Blocking: call
    /// it off the main thread.
    pub fn send_frame(&self, frame: String) -> PairSend {
        if !matches!(self.state(), SessionState::Proven | SessionState::Unproven) {
            return PairSend::LineDown;
        }
        let (tx, rx) = std_mpsc::sync_channel::<PairSend>(1);
        self.job(Box::new(move |m: &mut SessionMachine, now| {
            let (answer, out) = match m.line.send_line(now, &frame) {
                Ok(out) => (PairSend::Sent, out),
                Err(r) => (PairSend::from(r), Vec::new()),
            };
            let _ = tx.send(answer);
            out
        }));
        rx.recv_timeout(Duration::from_millis(ASK_WAIT_MS)).unwrap_or(PairSend::Closed)
    }

    /// 6147fy: `relayToInbox` (`inbox-relay.ts`) — `frame` (a JSON object's
    /// text) into `inbox:<target_id>` over a short socket of its own, not
    /// this session's line: joined plainly, the frame sent at 0, 1.5, 4 and
    /// 9 s (`once`: only at 0), closed 1.5 s after the last; connect capped at
    /// 10 s, replies dropped. Returns at once (false: no target, no JSON
    /// object, or no thread); the sending runs on a thread of its own.
    pub fn relay_to_inbox(&self, target_id: String, frame: String, once: bool) -> bool {
        if target_id.is_empty() || !matches!(serde_json::from_str::<Value>(&frame), Ok(Value::Object(_))) {
            return false;
        }
        let Ok(net) = Net::new(&self.base_url) else { return false };
        let join = crate::transport::line::frames::join_plain(&format!("inbox:{target_id}"));
        let delays: Vec<u64> = if once { vec![0] } else { RELAY_DELAYS_MS.to_vec() };
        std::thread::Builder::new()
            .name("aregoland-inbox-relay".into())
            .spawn(move || {
                if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
                    let _ = rt.block_on(net.relay_once(LINE_PATH, join, frame, &delays));
                }
            })
            .is_ok()
    }

    /// The roomless frames that came in (oldest first; every `auth_ok` reply
    /// among them), waiting up to `timeout_ms` for the first; empty when the
    /// time ran out or the session is closed. Blocking: call it off the main
    /// thread.
    pub fn next_frames(&self, timeout_ms: u64) -> Vec<String> {
        let until = std::time::Instant::now() + Duration::from_millis(timeout_ms);
        let mut s = lock(&self.watch);
        loop {
            if !s.frames.is_empty() {
                return s.frames.drain(..).collect();
            }
            if matches!(s.state, SessionState::Closed) {
                return Vec::new();
            }
            let left = until.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                return Vec::new();
            }
            s = self.watch.1.wait_timeout(s, left).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    /// A new login at once (the backoff count reset; the cached proof stays).
    pub fn relogin(&self) {
        self.job(Box::new(|m: &mut SessionMachine, now| m.relogin(now)));
    }

    /// Ends the session for good: the line closes, the token is forgotten.
    /// (Not `close`: the generated Kotlin class already has `AutoCloseable.close`,
    /// which frees the object.)
    pub fn sign_out(&self) {
        let tx = self.jobs.lock().unwrap_or_else(|p| p.into_inner()).take();
        if let Some(tx) = tx {
            let _ = tx.send(Box::new(|m: &mut SessionMachine, now| m.destroy(now)));
        }
        let mut s = lock(&self.watch);
        s.tokens.forget(&self.device_id);
        s.state = SessionState::Closed;
        self.watch.1.notify_all();
    }

    /// One call of the route table as this device, with the session: the
    /// token where the route takes one, a signature by the session's key
    /// where it needs one (fields as [`crate::ffi::ServerLine::call`]). A
    /// session route without a token is refused before anything is sent
    /// (`Refused { rule: "session" }`); a token the server refuses is
    /// dropped and the line logs in again — a `callerIsDevice` route then
    /// goes the signed way in the same call. `request_id` names one support
    /// request (`x-support-request`, 32 lowercase hex digits; 6095): only a
    /// route the table marks `request_id` takes one (support-message,
    /// support-report, support-report-amend, support-followup), and the
    /// same id on a retry gets the ticket that already stands instead of a
    /// second one. Blocking: call it off the main thread; calls run one
    /// after the other.
    pub fn call(&self, route: String, path: Vec<String>, query: String, body: String, public_jwk: Option<String>, request_id: Option<String>) -> Result<ServerAnswer, CoreFault> {
        let r = api::route(&route).ok_or_else(|| format(format!("no route {route:?}")))?;
        let mut call = Call::new(r, &self.device_id);
        if let Some(id) = request_id {
            if !r.request_id {
                return Err(format(format!("{route}: the route takes no request id")));
            }
            if !api::request_id_ok(&id) {
                return Err(format(format!("{route}: the request id is not 32 lowercase hex digits")));
            }
            call.request_id = Some(id);
        }
        call.path = path;
        call.query = pairs(&query, "the query")?
            .into_iter()
            .map(|(k, v)| match v {
                Value::String(s) => Ok((k, s)),
                other => Err(format(format!("query value {k:?} is no text: {other}"))),
            })
            .collect::<Result<_, _>>()?;
        call.body = pairs(&body, "the body")?;
        if let Some(j) = public_jwk {
            call.public_jwk = Some(serde_json::from_str(&j).map_err(|e| format(format!("the public key is no JSON: {e}")))?);
        }
        self.run(call, &route)
    }

    /// `redeemShortCode(code, presence)` (share.ts, 1349e): route
    /// `code-redeem` with the code as its path, and — where the code came
    /// from a contact QR — its presence proof as `x-arego-presence`, so the
    /// server answers the scan's gate (in person) and not the typed one's.
    /// A proof not of its form (28 of A–Z, 2–9) is refused before anything
    /// is sent. Blocking, as [`Self::call`].
    pub fn redeem_code(&self, code: String, presence: Option<String>) -> Result<ServerAnswer, CoreFault> {
        let route = "code-redeem";
        let r = api::route(route).ok_or_else(|| format(format!("no route {route:?}")))?;
        let mut call = Call::new(r, &self.device_id);
        call.path = vec![code];
        if let Some(p) = presence {
            if !api::presence_ok(&p) {
                return Err(format(format!("{route}: the presence proof is not 28 of A-Z and 2-9")));
            }
            call.presence = Some(p);
        }
        self.run(call, route)
    }
}

impl Drop for ServerSession {
    fn drop(&mut self) {
        // The sender goes with the object: the line's loop ends and closes the socket.
        self.jobs.lock().unwrap_or_else(|p| p.into_inner()).take();
    }
}
