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


// ── the line key and the introduction (6147h) ─────────────────────────────

/// How the own introduction leaves: on the data channel as text, or (relay)
/// as a frame to the pair room.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PeerIntroOut {
    pub relay: bool,
    pub frame: String,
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
    /// The signed live bundle (JSON text) when it may be checked.
    pub bundle: Option<String>,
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
            bundle: i.bundle,
            key_packages: i.key_packages,
        }
    }
}

/// A relayed introduction, taken.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum PeerRelayIn {
    /// Kept until the line key stands (then [`PeerIntro::keyed`] reads it).
    Held,
    /// Four wait already: this one goes.
    Dropped,
    Read { intro: PeerIntroduced },
    Unread { reason: String },
}

/// A text frame from the data channel, taken.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum PeerChannelIn {
    Read { intro: PeerIntroduced },
    /// Another frame of the line's key layer, opened (its app type and text).
    Frame { app_type: Option<String>, text: String },
    Unread { reason: String },
}

/// One build's line key and introduction (`transport::peer::IntroLine`).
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
    /// the room's other id).
    #[uniffi::constructor]
    pub fn new(room: String, me: Option<String>) -> Arc<PeerIntro> {
        Arc::new(PeerIntro { line: Mutex::new(IntroLine::new(&room, me.as_deref())) })
    }

    /// The peer's `ek` (JSON text, from [`PeerSignal::Sdp`]) with this
    /// build's [`PeerKey`]: the line key. Returns the held relayed
    /// introductions, read now.
    pub fn keyed(&self, own: Arc<PeerKey>, peer_ek: String) -> Result<Vec<PeerIntroduced>, CoreFault> {
        self.with(|l| l.keyed(own.secret(), &peer_ek)).map(|v| v.into_iter().map(Into::into).collect()).map_err(|e| format(e.to_string()))
    }

    pub fn has_key(&self) -> bool {
        self.with(|l| l.has_key())
    }

    /// 3207: the line's own introduction went without the name.
    pub fn name_owed(&self) -> bool {
        self.with(|l| l.name_owed())
    }

    /// The build is gone: the key and what waited for it go.
    pub fn reset(&self) {
        self.with(IntroLine::reset)
    }

    /// The own introduction (identity payload `{deviceId, displayName,
    /// publicKeyJwk}` as JSON text), sealed, with its way; none when it
    /// cannot go yet.
    pub fn intro(&self, identity: String, channel_open: bool, ws_open: bool) -> Option<PeerIntroOut> {
        self.with(|l| l.intro(&identity, channel_open, ws_open)).map(|o| PeerIntroOut { relay: o.relay, frame: o.frame })
    }

    /// The payload of a relayed introduction ([`PeerSignal::Relay`], not a call).
    pub fn relay_in(&self, payload: String) -> PeerRelayIn {
        match self.with(|l| l.relay_in(&payload)) {
            intro::RelayIn::Held => PeerRelayIn::Held,
            intro::RelayIn::Dropped => PeerRelayIn::Dropped,
            intro::RelayIn::Read(i) => PeerRelayIn::Read { intro: i.into() },
            intro::RelayIn::Unread(reason) => PeerRelayIn::Unread { reason },
        }
    }

    /// A text frame the data channel carried.
    pub fn channel_in(&self, text: String) -> PeerChannelIn {
        match self.with(|l| l.channel_in(&text)) {
            intro::ChannelIn::Read(i) => PeerChannelIn::Read { intro: i.into() },
            intro::ChannelIn::Frame { app_type, text } => PeerChannelIn::Frame { app_type, text },
            intro::ChannelIn::Unread(reason) => PeerChannelIn::Unread { reason },
        }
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
    book: Mutex<OlmBook>,
}

impl PeerOlm {
    fn with<T>(&self, f: impl FnOnce(&mut OlmBook) -> T) -> T {
        let mut book = self.book.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut book)
    }
}

#[uniffi::export]
impl PeerOlm {
    #[uniffi::constructor]
    pub fn new(core: Arc<AppCore>) -> Arc<PeerOlm> {
        Arc::new(PeerOlm { book: Mutex::new(OlmBook::new(core.store())) })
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
