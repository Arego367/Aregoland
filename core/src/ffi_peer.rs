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
//! core — the session key derived from it (`formats::p2p::SessionKey`) is
//! the next part's (6147h).

use std::sync::Arc;

use crate::crypto::P256Secret;
use crate::ffi::CoreFault;
use crate::formats::p2p::ek_jwk;
use crate::formats::p2p_signal::{self as sig, RelayKind, RoomSignal, SdpKind};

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
    /// The private half, for the session key (6147h).
    #[allow(dead_code)]
    pub(crate) fn secret(&self) -> &P256Secret {
        &self.secret
    }
}

