//! The native apps' mesh line (cover 6147, part 6147dx; card 0.133): the
//! core's mesh ([`crate::transport::sync::mesh::Mesh`]) for a native driver —
//! first for the line to a contact's Nest (the `ncl:` mesh, 4353d), the same
//! machine as the web's `DeviceSyncMesh`.
//!
//! The mesh decides; the driver acts. The driver hands in what the pair line
//! and the WebRTC peer connection said ([`MeshIn`]) and the clock
//! ([`MeshLine::tick`]), then drains what to do ([`MeshLine::drain`],
//! [`MeshOut`]): join or leave a room, put a frame into a room, start or close
//! a direct channel (as offerer, or answering the offer it names), put a
//! frame on a direct channel; and what came: a whole frame from a peer, a
//! peer freshly reachable. Pieces (`__dsc`) are cut and joined here.
//!
//! A relay frame (`_dsrelay` into the room) is put out only by a mesh whose
//! [`MeshLine::new`] allowed it; the Nest line does not — its pieces go only
//! over a direct channel (or TURN), never over the server (4353d).

use std::sync::{Arc, Mutex};

use crate::formats::device_sync::pair_room;
use crate::transport::sync::mesh::{Mesh, MeshEvent};
use crate::transport::sync::{LinkEvent, Output};

/// What the driver tells the mesh.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum MeshIn {
    /// The shared line went down.
    LineDown,
    /// The server confirmed a room, with its size.
    Joined { room: String, peers: u32 },
    PeerJoined { room: String },
    PeerLeft { room: String },
    Rejected { room: String, reason: String },
    /// A frame in a room (offer, answer, ice, relay).
    Signal { room: String, text: String },
    /// The direct attempt reached ICE checking.
    DirectChecking { peer: String },
    DirectOpen { peer: String },
    /// One text message on the open direct channel.
    DirectFrame { peer: String, text: String },
    DirectClosed { peer: String },
    DirectFailed { peer: String },
}

/// What the driver does, or what came.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum MeshOut {
    JoinRoom { peer: String, room: String },
    LeaveRoom { room: String },
    /// A frame into a room after `after_ms`.
    Room { room: String, text: String, after_ms: u32 },
    /// Probe or rebuild the shared line.
    WakeLine,
    /// Build the peer connection: offer when `initiator`, else answer `offer` (its frame text).
    StartDirect { peer: String, initiator: bool, offer: Option<String> },
    CloseDirect { peer: String },
    /// One frame (or piece) on the direct channel.
    Direct { peer: String, frame: String },
    /// A peer is freshly reachable.
    Reachable { peer: String },
    /// One whole frame from a peer.
    Frame { peer: String, text: String },
}

/// One mesh, its links per peer.
#[derive(uniffi::Object)]
pub struct MeshLine {
    mesh: Mutex<Mesh>,
    relay: bool,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[uniffi::export]
impl MeshLine {
    /// A mesh on `channel_id` for this device `own`, its rooms named with
    /// `prefix` (`ncl:` for the Nest line); `relay` = whether a frame may go
    /// through the server's room when no direct channel stands.
    #[uniffi::constructor]
    pub fn new(channel_id: String, own: String, prefix: String, relay: bool) -> Arc<MeshLine> {
        Arc::new(MeshLine { mesh: Mutex::new(Mesh::with_prefix(&channel_id, &own, &prefix)), relay })
    }

    /// The peers this mesh links to (joins their rooms, drops the others').
    pub fn set_peers(&self, peers: Vec<String>) {
        self.with(|m| m.set_peers(&peers));
    }

    /// One note of the line or the peer connection.
    pub fn take(&self, ev: MeshIn) {
        let ev = match ev {
            MeshIn::LineDown => LinkEvent::LineDown,
            MeshIn::Joined { room, peers } => LinkEvent::Joined { room, peers },
            MeshIn::PeerJoined { room } => LinkEvent::PeerJoined { room },
            MeshIn::PeerLeft { room } => LinkEvent::PeerLeft { room },
            MeshIn::Rejected { room, reason } => LinkEvent::Rejected { room, reason },
            MeshIn::Signal { room, text } => LinkEvent::Signal { room, text },
            MeshIn::DirectChecking { peer } => LinkEvent::DirectChecking { peer },
            MeshIn::DirectOpen { peer } => LinkEvent::DirectOpen { peer },
            MeshIn::DirectFrame { peer, text } => LinkEvent::DirectFrame { peer, text },
            MeshIn::DirectClosed { peer } => LinkEvent::DirectClosed { peer },
            MeshIn::DirectFailed { peer } => LinkEvent::DirectFailed { peer },
        };
        self.with(|m| m.link_event(ev, now_ms()));
    }

    /// The retry timers; call about every second while the mesh stands.
    pub fn tick(&self) {
        self.with(|m| m.tick(now_ms()));
    }

    /// Sends one frame to `peer` (in pieces when large); false when no way stands.
    pub fn send_to(&self, peer: String, raw: String) -> bool {
        self.with(|m| m.send_to(&peer, &raw))
    }

    /// Whether `peer` is reachable now (a direct channel, or the relay where allowed).
    pub fn is_reachable(&self, peer: String) -> bool {
        self.with(|m| m.is_reachable(&peer))
    }

    /// The peers that are there now (`presentPeerIds`).
    pub fn present(&self) -> Vec<String> {
        self.with(|m| m.present_peer_ids())
    }

    /// The room of `peer` (where its offer, answer and ice go), if linked.
    pub fn room_of(&self, peer: String) -> Option<String> {
        self.with(|m| m.room_of(&peer).map(str::to_string))
    }

    /// Ends every link (leaves the rooms, closes the channels — drain after).
    pub fn stop(&self) {
        self.with(|m| m.stop());
    }

    /// What to do and what came, in order.
    pub fn drain(&self) -> Vec<MeshOut> {
        let relay = self.relay;
        self.with(|m| {
            let mut out = Vec::new();
            for o in std::mem::take(&mut m.out) {
                out.push(match o {
                    Output::JoinRoom { peer, room } => MeshOut::JoinRoom { peer, room },
                    Output::LeaveRoom { room } => MeshOut::LeaveRoom { room },
                    Output::Room { room, text, after_ms } if relay => MeshOut::Room { room, text, after_ms },
                    Output::WakeLine => MeshOut::WakeLine,
                    Output::StartDirect { peer, initiator, offer } => MeshOut::StartDirect { peer, initiator, offer },
                    Output::CloseDirect { peer } => MeshOut::CloseDirect { peer },
                    Output::Direct { peer, frame } => MeshOut::Direct { peer, frame },
                    _ => continue,
                });
            }
            for e in std::mem::take(&mut m.events) {
                out.push(match e {
                    MeshEvent::Reachable(peer) => MeshOut::Reachable { peer },
                    MeshEvent::Frame(text, peer) => MeshOut::Frame { peer, text },
                });
            }
            out
        })
    }
}

impl MeshLine {
    fn with<T>(&self, f: impl FnOnce(&mut Mesh) -> T) -> T {
        let mut m = self.mesh.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut m)
    }
}

/// The room of a pair in a mesh (`pairRoom`): `prefix` + base64url of
/// SHA-256 of `channel|a|b`, the two ids sorted.
#[uniffi::export]
pub fn mesh_pair_room(prefix: String, channel_id: String, own: String, peer: String) -> String {
    pair_room(&prefix, &channel_id, &own, &peer)
}
