//! The native peer link's core face (card 0 App Module.md 0.135, „The peer
//! link"; cover 6147, part 6147g): the pair room's signal frames and the
//! line's ephemeral key, for the native apps' WebRTC link. The frames are
//! the web's (`p2p-signal.ts` over [`crate::formats::p2p_signal`]), so a
//! native phone and a web page build the same line; the platform carries
//! only bytes and the WebRTC calls.
//!
//! The ephemeral key ([`PeerKey`]): one fresh P-256 key per build of a line
//! (the web's `generateEphemeralKeyPair`, forward secrecy). Its public half
//! is the `ek` an offer or answer carries; the private half never leaves the
//! core — the line key derived from it with the peer's `ek` lives in
//! [`PeerIntro`] (6147h, `transport::peer`), beside the introduction.

use std::sync::{Arc, Mutex};

use crate::crypto::P256Secret;
use crate::ffi::{AppCore, CoreFault, RequestSigner};
use crate::formats::p2p::ek_jwk;
use crate::formats::p2p_signal::{self as sig, RelayKind, RoomSignal, SdpKind};
use crate::transport::peer::olm::{OlmBook, OlmFault};
use crate::transport::peer::{self as intro, IntroLine};

fn format(detail: String) -> CoreFault {
    CoreFault::Format { detail }
}

/// Offer or answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PeerSdpKind {
    Offer,
    Answer,
}

impl From<PeerSdpKind> for SdpKind {
    fn from(k: PeerSdpKind) -> SdpKind {
        match k {
            PeerSdpKind::Offer => SdpKind::Offer,
            PeerSdpKind::Answer => SdpKind::Answer,
        }
    }
}

impl From<SdpKind> for PeerSdpKind {
    fn from(k: SdpKind) -> PeerSdpKind {
        match k {
            SdpKind::Offer => PeerSdpKind::Offer,
            SdpKind::Answer => PeerSdpKind::Answer,
        }
    }
}

/// A pair-room frame as the link reads it (`readRoomSignal`).
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum PeerSignal {
    /// An offer or answer: its SDP, the other side's `ek` (its JWK as JSON
    /// text, already proven a P-256 point) and whether it speaks the proven
    /// session (379e).
    Sdp { kind: PeerSdpKind, sdp: String, ek: String, signal_capable: bool },
    /// „Your side is dead, offer again" (680).
    Reoffer,
    /// One ICE candidate of the other side, its `toJSON()` as JSON text.
    Ice { candidate: String },
    /// A sealed introduction (`id_relay`) or call signal (`call_relay`)
    /// the server passed on blind; `call` tells which.
    Relay { call: bool, payload: String },
    /// A frame of a known type that cannot be taken, with the reason.
    Refused { reason: String },
    /// No signaling frame of the link.
    Other,
}

/// Reads one frame the pair line handed over (`PairNote::Signal`'s text).
#[uniffi::export]
pub fn peer_read_signal(text: String) -> PeerSignal {
    match sig::read_room_signal(&text) {
        RoomSignal::Sdp { kind, sdp, ek, signal_capable } => {
            PeerSignal::Sdp { kind: kind.into(), sdp, ek: ek_jwk(&ek).to_string(), signal_capable }
        }
        RoomSignal::Reoffer => PeerSignal::Reoffer,
        RoomSignal::Ice { candidate } => PeerSignal::Ice { candidate },
        RoomSignal::Relay { kind, payload } => PeerSignal::Relay { call: kind == RelayKind::Call, payload },
        RoomSignal::Refused(reason) => PeerSignal::Refused { reason },
        RoomSignal::Other => PeerSignal::Other,
    }
}

/// The frame of an offer or answer: the SDP, this side's `ek` (from
/// [`PeerKey::public_jwk`]) and whether it speaks the proven session.
#[uniffi::export]
pub fn peer_sdp_frame(kind: PeerSdpKind, sdp: String, ek: String, signal_capable: bool) -> Result<String, CoreFault> {
    sig::sdp_frame(kind.into(), &sdp, &ek, signal_capable).map_err(|e| format(e.to_string()))
}

/// The frame of one own ICE candidate (`{candidate, sdpMid, sdpMLineIndex,
/// usernameFragment}` as JSON text).
#[uniffi::export]
pub fn peer_ice_frame(candidate: String) -> Result<String, CoreFault> {
    sig::ice_frame(&candidate).map_err(|e| format(e.to_string()))
}

/// The „offer again" nudge (680).
#[uniffi::export]
pub fn peer_reoffer_frame() -> String {
    sig::reoffer_frame()
}

/// The line's ephemeral key for one build: fresh each time, its private half
/// kept in the core.
#[derive(uniffi::Object)]
pub struct PeerKey {
    secret: P256Secret,
    public_jwk: String,
}

#[uniffi::export]
impl PeerKey {
    /// A fresh key from the system's randomness.
    #[uniffi::constructor]
    pub fn fresh() -> Result<Arc<PeerKey>, CoreFault> {
        let secret = P256Secret::generate().map_err(|e| format(e.to_string()))?;
        let public_jwk = ek_jwk(&secret.public()).to_string();
        Ok(Arc::new(PeerKey { secret, public_jwk }))
    }

    /// The public half as the `ek` JWK (JSON text, WebCrypto's members).
    pub fn public_jwk(&self) -> String {
        self.public_jwk.clone()
    }
}

impl PeerKey {
    /// The private half, for the line key ([`PeerIntro::keyed`]).
    pub(crate) fn secret(&self) -> &P256Secret {
        &self.secret
    }
}


// ── the line key, the introduction and the Olm frames (6147h, 6147az) ─────

/// How the own introduction leaves: on the data channel as text, or (relay)
/// as a frame to the pair room.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerIntroOut {
    pub relay: bool,
    pub frame: String,
}

/// What the own introduction is made of.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerIntroAsk {
    /// The identity payload `{deviceId, displayName, publicKeyJwk}` (JSON text).
    pub identity: String,
    /// The own signed live bundle (`PeerOlm.ownBundle`), when there is one.
    pub bundle: Option<String>,
    /// The peer may see the name (asked only when [`PeerIntro::asks_name`]).
    pub name_visible: bool,
    /// Over the ECDH layer, as a first contact (when a frame said [`PeerAgain::Ecdh`]).
    pub via_ecdh: bool,
    pub channel_open: bool,
    pub ws_open: bool,
}

/// A peer's introduction and what it may change (card App part `idframe`
/// `take`): the key proven to be the id's and the id the room's peer.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerIntroduced {
    pub device_id: String,
    /// The identity key, JSON text.
    pub public_key_jwk: String,
    pub display_name: Option<String>,
    pub contact: bool,
    pub no_name: bool,
    pub learn_key: bool,
    pub drop_name: bool,
    /// The capabilities (JSON text, `readIdCaps` shape) when they count.
    pub caps: Option<String>,
    /// Its live bundle was checked and kept.
    pub bundle_kept: bool,
    /// The MLS key packages (JSON list text) when they may be stored.
    pub key_packages: Option<String>,
}

impl From<intro::Introduced> for PeerIntroduced {
    fn from(i: intro::Introduced) -> PeerIntroduced {
        PeerIntroduced {
            device_id: i.device_id,
            public_key_jwk: i.public_key_jwk,
            display_name: i.display_name,
            contact: i.contact,
            no_name: i.no_name,
            learn_key: i.learn_key,
            drop_name: i.drop_name,
            caps: i.caps,
            bundle_kept: i.bundle_kept,
            key_packages: i.key_packages,
        }
    }
}

/// What a frame brought.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PeerGot {
    Intro { intro: PeerIntroduced },
    /// Another opened frame: its app type (none = untagged chat) and text.
    Frame { app_type: Option<String>, text: String },
    /// A relayed introduction kept until the line key stands.
    Held,
    /// A relayed introduction past the four held.
    Dropped,
    /// The second copy of an Olm frame already opened.
    Twin,
    Unread { reason: String },
}

/// Which introduction goes again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PeerAgain {
    No,
    /// The line's own (on Olm when it stands).
    Line,
    /// Over the ECDH layer, to a peer stuck outside Olm.
    Ecdh,
}

/// A frame taken, with what follows from it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerTaken {
    pub got: PeerGot,
    pub again: PeerAgain,
    /// The line converged on Olm or the peer started over: what is unacknowledged goes again.
    pub flush: bool,
    /// A line for the connection trail.
    pub log: Option<String>,
}

impl From<intro::Taken> for PeerTaken {
    fn from(t: intro::Taken) -> PeerTaken {
        PeerTaken {
            got: match t.got {
                intro::Got::Intro(i) => PeerGot::Intro { intro: i.into() },
                intro::Got::Frame { app_type, text } => PeerGot::Frame { app_type, text },
                intro::Got::Held => PeerGot::Held,
                intro::Got::Dropped => PeerGot::Dropped,
                intro::Got::Twin => PeerGot::Twin,
                intro::Got::Unread(reason) => PeerGot::Unread { reason },
            },
            again: match t.again {
                intro::Again::No => PeerAgain::No,
                intro::Again::Line => PeerAgain::Line,
                intro::Again::Ecdh => PeerAgain::Ecdh,
            },
            flush: t.flush,
            log: t.log,
        }
    }
}

/// One plain packet for the line's send box (6147j): its send way (a row of
/// card 0 part `sendtable`), the message id that arms the receipt, the text,
/// and for the `items` check how many things it says.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerPacket {
    pub way: String,
    pub msg_id: Option<String>,
    pub body: String,
    pub items: Option<u32>,
}

/// What goes on the channel: the compact frame (binary) or the old text.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PeerWire {
    Binary { bytes: Vec<u8> },
    Text { text: String },
}

/// What became of a send.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PeerSent {
    /// Sealed: put [wire] on the channel; [arm_ms] — how long its receipt is waited for.
    Went { wire: PeerWire, arm_ms: Option<u64> },
    /// Waits in the box for the line.
    Held { why: String },
    /// Goes nowhere.
    Dropped { why: String },
}

/// A held packet's end at a flush.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerFlushed {
    pub msg_id: Option<String>,
    pub way: String,
    pub sent: PeerSent,
}

impl From<intro::send::Sent> for PeerSent {
    fn from(s: intro::send::Sent) -> PeerSent {
        match s {
            intro::send::Sent::Went { wire, arm_ms } => PeerSent::Went {
                wire: match wire {
                    intro::send::Wire::Binary(bytes) => PeerWire::Binary { bytes },
                    intro::send::Wire::Text(text) => PeerWire::Text { text },
                },
                arm_ms,
            },
            intro::send::Sent::Held { why } => PeerSent::Held { why },
            intro::send::Sent::Dropped { why } => PeerSent::Dropped { why },
        }
    }
}

/// One link's line key, introduction and Olm state (`transport::peer::IntroLine`).
#[derive(uniffi::Object)]
pub struct PeerIntro {
    line: Mutex<IntroLine>,
}

impl PeerIntro {
    fn with<T>(&self, f: impl FnOnce(&mut IntroLine) -> T) -> T {
        let mut line = self.line.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut line)
    }
}

#[uniffi::export]
impl PeerIntro {
    /// The link of the pair room [room], this device being [me] (its peer is
    /// the room's other id); [olm] the profile's Olm sessions.
    #[uniffi::constructor]
    pub fn new(room: String, me: Option<String>, olm: Option<Arc<PeerOlm>>) -> Arc<PeerIntro> {
        Arc::new(PeerIntro { line: Mutex::new(IntroLine::new(&room, me.as_deref(), olm.map(|o| o.book.clone()))) })
    }

    /// The peer's `ek` (JSON text, from [`PeerSignal::Sdp`]) with this
    /// build's [`PeerKey`]: the line key. Returns the held relayed
    /// introductions, taken now.
    pub fn keyed(&self, own: Arc<PeerKey>, peer_ek: String, now: f64) -> Result<Vec<PeerTaken>, CoreFault> {
        self.with(|l| l.keyed(own.secret(), &peer_ek, now)).map(|v| v.into_iter().map(Into::into).collect()).map_err(|e| format(e.to_string()))
    }

    pub fn has_key(&self) -> bool {
        self.with(|l| l.has_key())
    }

    /// The line is on Olm.
    pub fn on_olm(&self) -> bool {
        self.with(|l| l.on_olm())
    }

    /// 3207: the line's own introduction went without the name.
    pub fn name_owed(&self) -> bool {
        self.with(|l| l.name_owed())
    }

    /// The owed name may go now (`idAgain` „name").
    pub fn name_due(&self) -> bool {
        self.with(|l| l.name_due())
    }

    /// Whether the next introduction carries the name (then say whether the peer may see it).
    pub fn asks_name(&self, via_ecdh: bool) -> bool {
        self.with(|l| l.asks_name(via_ecdh))
    }

    /// The build is gone: the key, the channel's proof and what waited for the key go.
    pub fn reset(&self) {
        self.with(IntroLine::reset)
    }

    /// One plain packet out (6147j): the row's checks, then sealed — or held
    /// until the line stands, or refused. [channel_open] and [blocked] are
    /// the platform's (the channel, card 4 `blocked` `has`).
    pub fn send(&self, packet: PeerPacket, channel_open: bool, blocked: bool, now: f64) -> PeerSent {
        let p = intro::send::Packet { way: packet.way, msg_id: packet.msg_id, body: packet.body, items: packet.items };
        self.with(|l| l.send(p, intro::send::Facts { channel_open, blocked }, now)).into()
    }

    /// The line stands (anew): the held packets, each with its end; what still cannot go stays held.
    pub fn flush(&self, channel_open: bool, blocked: bool, now: f64) -> Vec<PeerFlushed> {
        let out = self.with(|l| l.flush(intro::send::Facts { channel_open, blocked }, now));
        out.into_iter().map(|(p, s)| PeerFlushed { msg_id: p.msg_id, way: p.way, sent: s.into() }).collect()
    }

    /// The peer's receipt (`msg_ack`) for these ids; returns how many waited.
    pub fn acked(&self, ids: Vec<String>) -> u32 {
        self.with(|l| l.acked(&ids)) as u32
    }

    /// The ids whose receipt is late at [now]; they go back into the box for the next line.
    pub fn late(&self, now: f64) -> Vec<String> {
        self.with(|l| l.late(now))
    }

    /// When the next receipt is due (ms epoch), if one waits.
    pub fn next_late(&self) -> Option<f64> {
        self.with(|l| l.next_late())
    }

    /// How many packets wait for the line.
    pub fn held_out(&self) -> u32 {
        self.with(|l| l.held_out()) as u32
    }

    /// 2943 (I MED 4): the receiver refused this send for good (`file_resume`
    /// with `refused`): it is dropped from the box and never sent again (6147ez).
    pub fn refuse_send(&self, msg_id: String) {
        self.with(|l| l.refuse_send(&msg_id))
    }

    /// A streamed send's receipt timer, once its chunks went: [delivery] —
    /// the peer receipts files, [rest] — chunks were left to send. Returns
    /// the wait in ms, none when nothing is armed (6147ez).
    pub fn arm_file(&self, packet: PeerPacket, delivery: bool, rest: bool, now: f64) -> Option<u64> {
        let p = intro::send::Packet { way: packet.way, msg_id: packet.msg_id, body: packet.body, items: packet.items };
        self.with(|l| l.arm_file(p, delivery, rest, now))
    }

    /// A further piece of a streamed send (a file's chunk), sealed under the
    /// way's tag like its head; none when it cannot seal (6147ez).
    pub fn seal_more(&self, way: String, body: String, now: f64) -> Option<PeerWire> {
        self.with(|l| l.seal_more(&way, &body, now)).map(|w| match w {
            intro::send::Wire::Binary(bytes) => PeerWire::Binary { bytes },
            intro::send::Wire::Text(text) => PeerWire::Text { text },
        })
    }

    /// The own introduction, sealed, with its way; none when it cannot go yet.
    pub fn intro(&self, ask: PeerIntroAsk, now: f64) -> Option<PeerIntroOut> {
        let ask = intro::IntroAsk {
            identity: ask.identity,
            bundle: ask.bundle,
            name_visible: ask.name_visible,
            via_ecdh: ask.via_ecdh,
            channel_open: ask.channel_open,
            ws_open: ask.ws_open,
        };
        self.with(|l| l.intro(&ask, now)).map(|o| PeerIntroOut { relay: o.relay, frame: o.frame })
    }

    /// The payload of a relayed introduction ([`PeerSignal::Relay`], not a call).
    pub fn relay_in(&self, payload: String, now: f64) -> PeerTaken {
        self.with(|l| l.relay_in(&payload, now)).into()
    }

    /// A text frame the data channel carried.
    pub fn channel_text(&self, text: String, now: f64) -> PeerTaken {
        self.with(|l| l.channel_text(&text, now)).into()
    }

    /// A binary frame the data channel carried.
    pub fn channel_binary(&self, bytes: Vec<u8>, now: f64) -> PeerTaken {
        self.with(|l| l.channel_binary(&bytes, now)).into()
    }
}

// ── the Olm sessions (6147i) ───────────────────────────────────────────────

/// Why an Olm message did not seal or open.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum PeerOlmFault {
    /// No session and no bundle with Olm keys for the peer.
    NoSession,
    /// A first message with an identity key not bound to the peer.
    Untrusted,
    /// A first message on a fallback key rotated away: the peer needs a fresh bundle.
    Stale { detail: String },
    /// A broken message, the store, a pickle.
    Other { detail: String },
}

impl std::fmt::Display for PeerOlmFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PeerOlmFault::NoSession => write!(f, "olm_no_session"),
            PeerOlmFault::Untrusted => write!(f, "olm_untrusted_identity"),
            PeerOlmFault::Stale { detail } => write!(f, "olm_stale_key: {detail}"),
            PeerOlmFault::Other { detail } => write!(f, "{detail}"),
        }
    }
}

impl From<OlmFault> for PeerOlmFault {
    fn from(e: OlmFault) -> PeerOlmFault {
        match e {
            OlmFault::NoSession => PeerOlmFault::NoSession,
            OlmFault::Untrusted => PeerOlmFault::Untrusted,
            OlmFault::Stale(detail) => PeerOlmFault::Stale { detail },
            OlmFault::Other(detail) => PeerOlmFault::Other { detail },
        }
    }
}

/// One sealed Olm message: 0 = pre-key (opens a session), 1 = normal.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerOlmMessage {
    pub message_type: u32,
    pub body: Vec<u8>,
}

/// One opened Olm message.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerOlmOpened {
    pub plaintext: Vec<u8>,
    /// A pre-key message: the peer opened a session on us.
    pub pre_key: bool,
    /// It opened a new session beside standing ones: the peer started over.
    pub restarted: bool,
}

/// What this side holds for a peer (counts and yes/no only, for the diagnostics).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerOlmState {
    pub sessions: u32,
    pub bundle: bool,
    pub bound: bool,
}

/// The profile's Olm sessions (`transport::peer::olm::OlmBook`): one per
/// profile, its state in the profile's sealed store. Times are ms since the epoch.
#[derive(uniffi::Object)]
pub struct PeerOlm {
    book: Arc<Mutex<OlmBook>>,
}

impl PeerOlm {
    pub(crate) fn with<T>(&self, f: impl FnOnce(&mut OlmBook) -> T) -> T {
        let mut book = self.book.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut book)
    }
}

#[uniffi::export]
impl PeerOlm {
    #[uniffi::constructor]
    pub fn new(core: Arc<AppCore>) -> Arc<PeerOlm> {
        Arc::new(PeerOlm { book: Arc::new(Mutex::new(OlmBook::new(core.store()))) })
    }

    /// The own signed live bundle (JSON text) for [device_id]; none when the
    /// device key would not sign.
    pub fn own_bundle(&self, device_id: String, now: f64, signer: Box<dyn RequestSigner>) -> Result<Option<String>, PeerOlmFault> {
        Ok(self.with(|b| b.own_bundle(&device_id, now, &|text: &str| signer.sign(text.to_string())))?)
    }

    /// A peer's bundle from its introduction, checked against its identity key
    /// and kept; whether it held.
    pub fn learn_bundle(&self, peer: String, public_key_jwk: String, bundle: String) -> Result<bool, PeerOlmFault> {
        Ok(self.with(|b| b.learn_bundle(&peer, &public_key_jwk, &bundle))?)
    }

    /// Whether Olm can be talked with the peer (a learned bundle or a session).
    pub fn usable(&self, peer: String, now: f64) -> Result<bool, PeerOlmFault> {
        Ok(self.with(|b| b.usable(&peer, now))?)
    }

    pub fn peer_state(&self, peer: String, now: f64) -> Result<PeerOlmState, PeerOlmFault> {
        let (sessions, bundle, bound) = self.with(|b| b.peer_state(&peer, now))?;
        Ok(PeerOlmState { sessions, bundle, bound })
    }

    pub fn encrypt(&self, peer: String, plaintext: Vec<u8>, now: f64) -> Result<PeerOlmMessage, PeerOlmFault> {
        let (message_type, body) = self.with(|b| b.encrypt(&peer, &plaintext, now))?;
        Ok(PeerOlmMessage { message_type, body })
    }

    pub fn decrypt(&self, peer: String, message: PeerOlmMessage, now: f64) -> Result<PeerOlmOpened, PeerOlmFault> {
        let o = self.with(|b| b.decrypt(&peer, message.message_type, &message.body, now))?;
        Ok(PeerOlmOpened { plaintext: o.plaintext, pre_key: o.pre_key, restarted: o.restarted })
    }

    /// A fresh outbound session from the learned bundle, put first (the repair).
    pub fn start_fresh(&self, peer: String, now: f64) -> Result<bool, PeerOlmFault> {
        Ok(self.with(|b| b.start_fresh(&peer, now))?)
    }

    /// The live pair room's peer may open one session without a known bundle, for a short while.
    pub fn grant_first_use(&self, peer: String, now: f64) {
        self.with(|b| b.grant_first_use(&peer, now))
    }

    /// The peer opened a session on us (a pre-key frame of it opened).
    pub fn note_peer_opened(&self, peer: String, now: f64) {
        self.with(|b| b.note_peer_opened(&peer, now))
    }

    /// For a frame no session of ours opens: start fresh (true) or keep (false, the peer's own new session is young).
    pub fn repair_fresh(&self, peer: String, now: f64) -> bool {
        self.with(|b| b.repair_fresh(&peer, now))
    }

    /// The peer's sessions, bound key and bundle go (a removed contact, a forgotten device).
    pub fn drop_peer(&self, peer: String) -> Result<(), PeerOlmFault> {
        Ok(self.with(|b| b.drop_peer(&peer))?)
    }
}

// ── The wake series (6147bq, `transport::peer::wake`) ──

/// What a wake-up asked for does: send it now (`send`) with its blinded chat
/// tags, or not now (`why`: `paused`/`throttled`).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerWakeDo {
    pub send: bool,
    pub kind: String,
    pub chat_nonce: Option<String>,
    pub chat_tags: Vec<String>,
    pub why: Option<String>,
}

/// A held wake-up that is due again.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerCatchUp {
    pub target: String,
    pub kind: String,
    pub chats: Option<Vec<String>>,
}

impl From<intro::wake::CatchUp> for PeerCatchUp {
    fn from(c: intro::wake::CatchUp) -> Self {
        PeerCatchUp { target: c.target, kind: c.kind, chats: c.chats }
    }
}

/// The wake series of every target device (card 0 0.135, „The wake").
#[derive(uniffi::Object)]
pub struct PeerWake {
    book: Mutex<intro::wake::WakeBook>,
}

#[uniffi::export]
impl PeerWake {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(PeerWake { book: Mutex::new(intro::wake::WakeBook::new()) })
    }

    pub fn ask(&self, target: String, kind: String, chats: Option<Vec<String>>, catch_up: bool, now: f64) -> PeerWakeDo {
        match self.book.lock().unwrap_or_else(|p| p.into_inner()).ask(&target, &kind, chats, catch_up, now) {
            intro::wake::WakeDo::Send { kind, chat_nonce, chat_tags } => {
                PeerWakeDo { send: true, kind, chat_nonce, chat_tags, why: None }
            }
            intro::wake::WakeDo::Held { why } => {
                PeerWakeDo { send: false, kind, chat_nonce: None, chat_tags: Vec::new(), why: Some(why) }
            }
        }
    }

    pub fn answered(&self, target: String, kind: String, chats: Option<Vec<String>>, status: Option<u16>, now: f64) {
        self.book.lock().unwrap_or_else(|p| p.into_inner()).answered(&target, &kind, chats, None, status, now);
    }

    pub fn due(&self, now: f64) -> Vec<PeerCatchUp> {
        self.book.lock().unwrap_or_else(|p| p.into_inner()).due(now).into_iter().map(Into::into).collect()
    }

    /// 6469: every held catch-up at once, to go before the app is stopped.
    pub fn flush(&self) -> Vec<PeerCatchUp> {
        self.book.lock().unwrap_or_else(|p| p.into_inner()).flush().into_iter().map(Into::into).collect()
    }

    pub fn next_due(&self) -> Option<f64> {
        self.book.lock().unwrap_or_else(|p| p.into_inner()).next_due()
    }

    pub fn alive(&self, target: String, wake_held: bool) -> Option<PeerCatchUp> {
        self.book.lock().unwrap_or_else(|p| p.into_inner()).alive(&target, wake_held).map(Into::into)
    }
}
