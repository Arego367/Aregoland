//! The native apps' pair line (6147d; card 0 App Module.md 0.135, „The pair
//! line"): the ONE shared signaling line of the pair rooms, the web's
//! `src/app/lib/signaling-mux.ts` (`SignalingMux`). The core's own pieces do
//! all of it — the machine ([`SignalLine`] in [`Mode::Mux`]: join proofs,
//! join retries, `full` retries, ping/pong, reconnect with backoff) driven by
//! the core's own driver ([`Net::run_line`]) on a thread of its own; the app
//! only hands in its device key and reads what happened:
//!
//! ```text
//! PairLine::open(base, device id, public JWK, signer)
//!   thread „aregoland-pairline" ─ Net::run_line("/ws-signal", PairMachine)
//!     SignalLine (Mode::Mux): open while at least one room is registered
//!       join(R)  ─► auth_challenge_request ◄─ auth_challenge N
//!                ─► {"type":"join","roomId":R,"selfId":U,"mux":true,<proof bound to N>}
//!                ◄─ joined | join_rejected | peer_joined | peer_left | {<frame>,"room":R}
//!       send(R, frame) ─► {<frame>,"room":R}   (only into a room the server confirmed)
//!       leave(R) ─► {"type":"leave","roomId":R}; the last room gone closes the socket
//!   PairMachine: every LineNote into the note queue, in order
//! PairLine::next_notes(timeout) — the app's reader takes them (blocking, off the main thread)
//! ```
//!
//! **No callback into the app.** The notes wait in a queue the app reads
//! with [`PairLine::next_notes`]: a callback would run on the line's thread,
//! and an exception thrown in it aborts the release build (the core is built
//! with `panic = abort`). The queue holds at most [`NOTE_QUEUE_MAX`] notes;
//! past that the oldest go (a reader that stopped reading loses old signals,
//! never the line).
//!
//! **Battery (Vision rule 140).** The mux machine keeps the socket only while
//! a room is registered: an app that joined nothing holds no line.
//!
//! What the line does NOT do: it gives no meaning to a room frame — offer,
//! answer, ice, id_relay, call_relay are the peer link's (6147g, 6147h).

use std::collections::VecDeque;
use std::sync::{mpsc as std_mpsc, Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use tokio::sync::mpsc;

use crate::ffi::{CoreFault, RequestSigner};
use crate::ffi_session::{identity_of, LINE_PATH, TICK_MS};
use crate::transport::line::{LineNote, Mode, Prover, SendRefused, SignalLine};
use crate::transport::net::{LineJob, Net};
use crate::transport::{LineCommand, LineEvent, LineMachine, Millis};

/// The most notes the queue keeps for a reader that does not read.
pub const NOTE_QUEUE_MAX: usize = 4_096;
/// How long [`PairLine::send`] and the room questions wait for the line's thread.
pub const ASK_WAIT_MS: u64 = 5_000;

/// What happened on the pair line, in order ([`LineNote`] without the login
/// line's notes). `other_side` is the server's `gegenseite`.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum PairNote {
    /// The line is (again) open; the registered rooms are being (re)joined.
    LineOpen,
    /// The line is gone, a reconnect is planned. Says nothing about a live
    /// data channel (2943 G LOW 9).
    LineDown,
    Joined { room: String, peers: Option<f64>, other_side: Option<bool> },
    /// The pair room is cut by a block (1831), after `Joined`.
    Refused { room: String },
    PeerJoined { room: String, peers: Option<f64>, other_side: Option<bool> },
    PeerLeft { room: String, peers: Option<f64> },
    /// The server's no, after the one fresh proof (1378).
    Rejected { room: String, reason: String },
    /// A room frame (offer/answer/ice/reoffer/id_relay/call_relay/…).
    /// `attested`: it ends in a `srv` MAC under this line's key.
    Signal { room: String, text: String, attested: bool },
}

impl PairNote {
    fn of(note: LineNote) -> Option<PairNote> {
        Some(match note {
            LineNote::LineOpen => PairNote::LineOpen,
            LineNote::LineDown => PairNote::LineDown,
            LineNote::Joined { room, peers, gegenseite } => PairNote::Joined { room, peers, other_side: gegenseite },
            LineNote::Refused { room } => PairNote::Refused { room },
            LineNote::PeerJoined { room, peers, gegenseite } => PairNote::PeerJoined { room, peers, other_side: gegenseite },
            LineNote::PeerLeft { room, peers } => PairNote::PeerLeft { room, peers },
            LineNote::Rejected { room, reason } => PairNote::Rejected { room, reason },
            LineNote::Signal { room, text, attested } => PairNote::Signal { room, text, attested },
            // A mux line sends no auth and reads no roomless frame.
            LineNote::Frame { .. } | LineNote::AuthOk { .. } | LineNote::AuthError { .. } => return None,
        })
    }
}

/// How [`PairLine::send`] ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PairSend {
    /// Handed to the socket.
    Sent,
    /// The line is not open; the caller keeps the frame.
    LineDown,
    /// The room is not registered or not confirmed by the server (1847).
    NotJoined,
    /// The frame text is not a JSON object.
    NotAnObject,
    /// The line is closed for good, or its thread did not answer in time.
    Closed,
}

impl From<SendRefused> for PairSend {
    fn from(r: SendRefused) -> Self {
        match r {
            SendRefused::LineDown => PairSend::LineDown,
            SendRefused::NotJoined => PairSend::NotJoined,
            SendRefused::NotAnObject => PairSend::NotAnObject,
            SendRefused::NoProof => PairSend::Closed,
        }
    }
}

struct Notes {
    queue: VecDeque<PairNote>,
    closed: bool,
}

type Watch = Arc<(Mutex<Notes>, Condvar)>;

fn lock(w: &Watch) -> MutexGuard<'_, Notes> {
    w.0.lock().unwrap_or_else(|p| p.into_inner())
}

/// The mux line and the queue its notes go to.
pub(crate) struct PairMachine {
    line: SignalLine,
    watch: Watch,
}

impl PairMachine {
    fn pass_notes(&mut self) {
        let notes: Vec<PairNote> = self.line.take_notes().into_iter().filter_map(PairNote::of).collect();
        if notes.is_empty() {
            return;
        }
        let mut n = lock(&self.watch);
        for note in notes {
            if n.queue.len() >= NOTE_QUEUE_MAX {
                n.queue.pop_front();
            }
            n.queue.push_back(note);
        }
        self.watch.1.notify_all();
    }

    fn with<T>(&mut self, f: impl FnOnce(&mut SignalLine) -> T) -> T {
        let out = f(&mut self.line);
        self.pass_notes();
        out
    }
}

impl LineMachine for PairMachine {
    fn handle(&mut self, now: Millis, ev: LineEvent) -> Vec<LineCommand> {
        self.with(|l| l.handle(now, ev))
    }

    fn tick(&mut self, now: Millis) -> Vec<LineCommand> {
        self.with(|l| l.tick(now))
    }
}

fn net_fault(e: impl std::fmt::Display) -> CoreFault {
    CoreFault::Net { detail: e.to_string() }
}

/// The shared signaling line of a native app's pair rooms (card 0.135,
/// 6147d). Open from [`PairLine::open`] until [`PairLine::shut`] or until
/// the object is dropped; the socket itself stands only while a room is
/// registered.
#[derive(uniffi::Object)]
pub struct PairLine {
    watch: Watch,
    device_id: String,
    jobs: Mutex<Option<mpsc::UnboundedSender<LineJob<PairMachine>>>>,
}

impl PairLine {
    fn job(&self, job: LineJob<PairMachine>) -> bool {
        match self.jobs.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            Some(tx) => tx.send(job).is_ok(),
            None => false,
        }
    }

    /// Runs `f` on the line's thread and waits for its answer.
    fn ask<T: Send + 'static>(&self, f: impl FnOnce(&mut PairMachine, Millis) -> (T, Vec<LineCommand>) + Send + 'static) -> Option<T> {
        let (tx, rx) = std_mpsc::sync_channel::<T>(1);
        let sent = self.job(Box::new(move |m: &mut PairMachine, now| {
            let (answer, out) = f(m, now);
            let _ = tx.send(answer);
            out
        }));
        if !sent {
            return None;
        }
        rx.recv_timeout(Duration::from_millis(ASK_WAIT_MS)).ok()
    }
}

#[uniffi::export]
impl PairLine {
    /// The pair line of `device_id` at `base_url` (`https://app.aregoland.eu`)
    /// on a thread of its own. `public_jwk`: the device key's public JWK
    /// (JSON text); `signer`: that key (base64 `r‖s`) — every join proves
    /// itself with it. Returns at once; nothing is opened before the first
    /// [`PairLine::join`].
    #[uniffi::constructor]
    pub fn open(base_url: String, device_id: String, public_jwk: String, signer: Box<dyn RequestSigner>) -> Result<Arc<PairLine>, CoreFault> {
        let signer: Arc<dyn RequestSigner> = Arc::from(signer);
        let identity = identity_of(&device_id, &public_jwk, signer)?;
        let device_id = identity.device_id.clone();
        let net = Net::new(&base_url).map_err(net_fault)?;
        let prover = Prover::new(Box::new(identity)).map_err(|e| net_fault(format!("no session key: {e:?}")))?.shared();
        let watch: Watch = Arc::new((Mutex::new(Notes { queue: VecDeque::new(), closed: false }), Condvar::new()));
        let mut machine = PairMachine { line: SignalLine::new(Mode::Mux, prover), watch: watch.clone() };
        let (tx, rx) = mpsc::unbounded_channel::<LineJob<PairMachine>>();
        let ended = watch.clone();
        std::thread::Builder::new()
            .name("aregoland-pairline".into())
            .spawn(move || {
                // Ends when every sender is gone (shut, drop) — or when the
                // driver could not run at all; either way: closed.
                if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
                    let _ = rt.block_on(net.run_line(LINE_PATH, &mut machine, rx, Duration::from_millis(TICK_MS)));
                }
                lock(&ended).closed = true;
                ended.1.notify_all();
            })
            .map_err(|e| net_fault(format!("no pair line thread: {e}")))?;
        Ok(Arc::new(PairLine { watch, device_id, jobs: Mutex::new(Some(tx)) }))
    }

    /// The device whose key proves the joins (normalized hex).
    pub fn device_id(&self) -> String {
        self.device_id.clone()
    }

    /// Registers `room` and joins it (opening the socket if it is the first).
    /// The answer comes as a note (`Joined`, `Rejected`, `Refused`).
    pub fn join(&self, room: String) {
        self.job(Box::new(move |m: &mut PairMachine, now| m.with(|l| l.join_room(now, &room))));
    }

    /// Leaves `room`; the last room gone closes the socket.
    pub fn leave(&self, room: String) {
        self.job(Box::new(move |m: &mut PairMachine, now| m.with(|l| l.leave_room(now, &room))));
    }

    /// Sends one frame (a JSON object as text) into `room`; the line adds the
    /// room. Only into a room the server confirmed. Blocking for at most
    /// [`ASK_WAIT_MS`]: call it off the main thread.
    pub fn send(&self, room: String, frame: String) -> PairSend {
        let answer = self.ask(move |m, now| {
            m.with(|l| match l.send_to_room(now, &room, &frame) {
                Ok(out) => (PairSend::Sent, out),
                Err(r) => (PairSend::from(r), Vec::new()),
            })
        });
        answer.unwrap_or(PairSend::Closed)
    }

    /// Whether the server confirmed `room` on this line (`isRoomJoined`).
    /// Blocking like [`PairLine::send`].
    pub fn is_joined(&self, room: String) -> bool {
        self.ask(move |m, _| (m.line.is_room_joined(&room), Vec::new())).unwrap_or(false)
    }

    /// Whether the socket is open now. Blocking like [`PairLine::send`].
    pub fn is_open(&self) -> bool {
        self.ask(|m, _| (m.line.is_line_open(), Vec::new())).unwrap_or(false)
    }

    /// The network came back or the app came to the front: an open line is
    /// probed, a closed one with rooms rebuilt at once.
    pub fn wake(&self) {
        self.job(Box::new(|m: &mut PairMachine, now| m.with(|l| l.wake(now, None))));
    }

    /// The notes since the last call, in order; waits up to `timeout_ms` for
    /// the first when there are none. Empty when the time ran out or the
    /// line is closed ([`PairLine::is_closed`]). Blocking: the app's reader
    /// calls it in a loop off the main thread.
    pub fn next_notes(&self, timeout_ms: u64) -> Vec<PairNote> {
        let until = std::time::Instant::now() + Duration::from_millis(timeout_ms);
        let mut n = lock(&self.watch);
        loop {
            if !n.queue.is_empty() {
                return n.queue.drain(..).collect();
            }
            if n.closed {
                return Vec::new();
            }
            let left = until.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                return Vec::new();
            }
            n = self.watch.1.wait_timeout(n, left).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    /// Whether the line ended for good ([`PairLine::shut`], or its thread stopped).
    pub fn is_closed(&self) -> bool {
        lock(&self.watch).closed
    }

    /// Ends the line for good: every room left, the socket closed, the
    /// reader released. (Not `close`: the generated Kotlin class already has
    /// `AutoCloseable.close`, which frees the object.)
    pub fn shut(&self) {
        let tx = self.jobs.lock().unwrap_or_else(|p| p.into_inner()).take();
        if let Some(tx) = tx {
            let _ = tx.send(Box::new(|m: &mut PairMachine, now| m.with(|l| l.destroy(now))));
        }
        lock(&self.watch).closed = true;
        self.watch.1.notify_all();
    }
}

impl Drop for PairLine {
    fn drop(&mut self) {
        // The sender goes with the object: the line's loop ends and closes the socket.
        self.jobs.lock().unwrap_or_else(|p| p.into_inner()).take();
    }
}
