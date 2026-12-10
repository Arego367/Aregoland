//! The frame level of the own-device mesh (TS `src/app/lib/device-sync-mesh.ts`,
//! 577l): one link per sibling over its pair room, frames over the direct
//! channel or — when the direct way failed and the sibling is in the room —
//! the server's live relay `{_dsrelay}`; big frames in pieces `{__dsc}`.
//!
//! WebRTC itself is not here. The driver builds the peer connection when the
//! mesh says [`Output::StartDirect`] and reports what became of it
//! ([`LinkEvent::DirectChecking`], `DirectOpen`, `DirectFailed`, `DirectClosed`).
//! For the mesh a direct channel is open or not.
//!
//! ```text
//! link states   offline ──peer present──▶ connecting ──channel open──▶ connected
//!                  ▲                          │ RELAY_AFTER_ATTEMPTS (2) failed tries
//!                  │                          ▼
//!                  └──peer left / line down── relay   (direct tries go on every 10 s;
//!                                                      a channel that opens wins back)
//! relay frame   {"_dsrelay": "<frame>", "room": "<pair room>"}   — what the line sends
//! piece         {"__dsc": "<uuid>", "i": k, "n": total, "d": "<48000 UTF-16 units>"}
//! ```
//!
//! A received `{_dsrelay}` marks the sibling present and, unless a direct
//! channel is open, puts this side's link on the relay too (3642al): then the
//! answers to it — the sealed receipt above all — can leave.

use super::json::js_str;
use super::{LinkEvent, Output};
use crate::formats::device_sync::{pair_room, random_uuid, PAIR_ROOM_PREFIX};
use crate::transport::Millis;

pub const DIRECT_RETRY_INTERVAL_MS: Millis = 10_000;
pub const RELAY_AFTER_ATTEMPTS: u32 = 2;
pub const HANDSHAKE_STALL_MS: Millis = 2 * DIRECT_RETRY_INTERVAL_MS;
/// Piece size, in UTF-16 code units (JavaScript's `length`).
pub const CHUNK_SIZE: usize = 48_000;
pub const MAX_CHUNKS: u64 = 4_000;
pub const MAX_INFLIGHT_FRAMES: usize = 32;
pub const RELAY_CHUNK_GAP_MS: u32 = 25;
pub const RELAY_LONG_FRAME_CHUNKS: usize = 64;
pub const RELAY_CHUNK_GAP_LONG_MS: u32 = 60;
pub const CHUNK_STALE_MS: Millis = 60_000;

/// 5985f, `meshAttempt` (`device-sync-link.ts`): one direct try, the web's
/// peer-connection state (`cs`) and the time since its offer (`waited`) in.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Attempt {
    /// ICE is checking, or an offer waits for its answer shorter than the
    /// stall (1667): no new try, only the next retry.
    Wait,
    /// The try counts (`attempts` after it); this side offers when it has
    /// the smaller id; a link not connected falls onto the relay after
    /// RELAY_AFTER_ATTEMPTS tries (the direct tries go on).
    Go { attempts: f64, initiator: bool, relay: bool },
}

pub fn attempt(cs: Option<&str>, waited: f64, attempts: f64, connected: bool, own: &str, peer: &str) -> Attempt {
    if cs == Some("connecting") || (cs == Some("new") && !(waited >= HANDSHAKE_STALL_MS as f64)) {
        return Attempt::Wait;
    }
    let n = attempts + 1.0;
    Attempt::Go { attempts: n, initiator: offers(own, peer), relay: !connected && n >= f64::from(RELAY_AFTER_ATTEMPTS) }
}

/// Who offers: the smaller device id, compared as JavaScript does (UTF-16 units).
pub fn offers(own: &str, peer: &str) -> bool {
    own.encode_utf16().lt(peer.encode_utf16())
}

/// 5985f, `meshWhole`: a frame of `len` UTF-16 units goes whole.
pub fn whole(len: f64) -> bool {
    len <= CHUNK_SIZE as f64
}

/// 5985f, `meshGap`: the relay's pause between two pieces of a frame of `total`.
pub fn gap(total: f64) -> u32 {
    if total > RELAY_LONG_FRAME_CHUNKS as f64 {
        RELAY_CHUNK_GAP_LONG_MS
    } else {
        RELAY_CHUNK_GAP_MS
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkState {
    Offline,
    Connecting,
    Connected,
    Relay,
}

/// Where the driver's direct attempt stands (1667): offered and waiting for
/// the answer (`new` — can hang for ever, hence the stall limit), or ICE
/// checking (ends on its own in open or failed).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Handshake {
    None,
    Offered(Millis),
    Checking,
}

struct Partial {
    parts: Vec<Option<String>>,
    got: usize,
    at: Millis,
}

/// What became of one received frame text ([`Pieces::take`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    /// No piece: it goes up as it came.
    NotAPiece,
    /// A piece, held until its frame is whole.
    Held,
    /// A piece refused by a guard (fractional or out of range, another total).
    Dropped,
    /// The last piece: the whole frame.
    Whole(String),
}

/// The unfinished pieced frames of one link, oldest first (`chunkBuf`, 3996k:
/// the mesh's links and card 2's part `sync` for the web hold one each).
#[derive(Default)]
pub struct Pieces {
    buf: Vec<(String, Partial)>,
}

impl Pieces {
    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    pub fn clear(&mut self) {
        self.buf.clear();
    }

    /// `receiveFrame`: a piece is held until its frame is whole; anything
    /// else goes up as it came. The guards: only short texts are read as
    /// pieces; `n` in 1..=MAX_CHUNKS, `i` in 0..n, both whole numbers; a piece
    /// naming another total for the same frame is not part of it; at most
    /// MAX_INFLIGHT_FRAMES unfinished frames (the oldest goes), none older
    /// than CHUNK_STALE_MS without a new piece; a repeated piece counts once.
    pub fn take(&mut self, data: &str, now: Millis) -> Piece {
        let mut piece = None;
        if utf16_len(data) <= CHUNK_SIZE + 256 && data.contains("\"__dsc\"") {
            if let Ok(serde_json::Value::Object(p)) = serde_json::from_str::<serde_json::Value>(data) {
                if let (Some(id), Some(k), Some(n), Some(d)) = (p.get("__dsc").and_then(|v| v.as_str()), p.get("i").and_then(|v| v.as_f64()), p.get("n").and_then(|v| v.as_f64()), p.get("d").and_then(|v| v.as_str())) {
                    piece = Some((id.to_string(), k, n, d.to_string()));
                }
            }
        }
        let Some((id, k, n, d)) = piece else { return Piece::NotAPiece };
        // Whole numbers only: JavaScript would index a fractional piece as a
        // property and count it (see the report) — here it is dropped.
        if n.fract() != 0.0 || k.fract() != 0.0 || n <= 0.0 || n > MAX_CHUNKS as f64 || k < 0.0 || k >= n {
            return Piece::Dropped;
        }
        let (k, n) = (k as usize, n as usize);
        let buf = &mut self.buf;
        buf.retain(|(_, e)| now - e.at <= CHUNK_STALE_MS);
        let pos = match buf.iter().position(|(f, _)| *f == id) {
            Some(p) => {
                if buf[p].1.parts.len() != n {
                    return Piece::Dropped;
                }
                p
            }
            None => {
                while buf.len() >= MAX_INFLIGHT_FRAMES {
                    buf.remove(0);
                }
                buf.push((id.clone(), Partial { parts: vec![None; n], got: 0, at: now }));
                buf.len() - 1
            }
        };
        let e = &mut buf[pos].1;
        if e.parts[k].is_none() {
            e.parts[k] = Some(d);
            e.got += 1;
            e.at = now;
        }
        if e.got == e.parts.len() {
            let (_, done) = buf.remove(pos);
            return Piece::Whole(done.parts.into_iter().map(|p| p.unwrap_or_default()).collect());
        }
        Piece::Held
    }
}

/// `sendOnLink`'s split: `None` for a frame that goes whole (≤ CHUNK_SIZE
/// UTF-16 units), else its pieces `{__dsc, i, n, d}` under the frame id `id`.
pub fn split(raw: &str, id: &str) -> Option<Vec<String>> {
    let len = utf16_len(raw);
    if len <= CHUNK_SIZE {
        return None;
    }
    let total = len.div_ceil(CHUNK_SIZE);
    Some((0..total).map(|k| format!("{{\"__dsc\":{},\"i\":{k},\"n\":{total},\"d\":{}}}", js_str(id), js_str(&utf16_slice(raw, k * CHUNK_SIZE, (k + 1) * CHUNK_SIZE)))).collect())
}

struct Link {
    peer: String,
    room: String,
    state: LinkState,
    present: bool,
    direct_open: bool,
    room_joined: bool,
    hs: Handshake,
    attempts: u32,
    retry_at: Option<Millis>,
    /// Unfinished pieced frames, oldest first.
    chunks: Pieces,
}

/// What the mesh hands up to the engine, in order.
pub(crate) enum MeshEvent {
    /// Freshly reachable (direct channel open, or first fall onto the relay).
    Reachable(String),
    /// One whole frame from a sibling.
    Frame(String, String),
}

pub struct Mesh {
    links: Vec<Link>,
    channel_id: String,
    own: String,
    prefix: String,
    stopped: bool,
    pub(crate) out: Vec<Output>,
    pub(crate) events: Vec<MeshEvent>,
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `raw.slice(from, to)` in UTF-16 units (the engine's frames are ASCII; a
/// cut inside a surrogate pair, which JavaScript would make, cannot happen).
fn utf16_slice(s: &str, from: usize, to: usize) -> String {
    if s.is_ascii() {
        return s[from.min(s.len())..to.min(s.len())].to_string();
    }
    let units: Vec<u16> = s.encode_utf16().collect();
    String::from_utf16_lossy(&units[from.min(units.len())..to.min(units.len())])
}

impl Mesh {
    pub fn new(channel_id: &str, own: &str) -> Mesh {
        Mesh::with_prefix(channel_id, own, PAIR_ROOM_PREFIX)
    }

    /// A second mesh on the same devices needs its own prefix (577h, Nest).
    pub fn with_prefix(channel_id: &str, own: &str, prefix: &str) -> Mesh {
        Mesh { links: Vec::new(), channel_id: channel_id.to_string(), own: own.to_string(), prefix: prefix.to_string(), stopped: false, out: Vec::new(), events: Vec::new() }
    }

    fn idx(&self, peer: &str) -> Option<usize> {
        self.links.iter().position(|l| l.peer == peer)
    }

    fn idx_room(&self, room: &str) -> Option<usize> {
        self.links.iter().position(|l| l.room == room)
    }

    fn reachable(l: &Link) -> bool {
        l.state == LinkState::Connected || (l.state == LinkState::Relay && l.present)
    }

    pub fn state(&self, peer: &str) -> Option<LinkState> {
        self.idx(peer).map(|i| self.links[i].state)
    }

    pub fn room_of(&self, peer: &str) -> Option<&str> {
        self.idx(peer).map(|i| self.links[i].room.as_str())
    }

    pub fn is_reachable(&self, peer: &str) -> bool {
        self.idx(peer).is_some_and(|i| Mesh::reachable(&self.links[i]))
    }

    /// `reachablePeerIds`: direct, or relay while present.
    pub fn reachable_peer_ids(&self) -> Vec<String> {
        self.links.iter().filter(|l| Mesh::reachable(l)).map(|l| l.peer.clone()).collect()
    }

    /// `presentPeerIds` (3510z): in the pair room or reachable.
    pub fn present_peer_ids(&self) -> Vec<String> {
        self.links.iter().filter(|l| l.present || Mesh::reachable(l)).map(|l| l.peer.clone()).collect()
    }

    pub fn peers(&self) -> Vec<String> {
        self.links.iter().map(|l| l.peer.clone()).collect()
    }

    /// Unfinished pieced frames held for `peer` (for tests and the memory guard).
    pub fn pending_pieces(&self, peer: &str) -> usize {
        self.idx(peer).map_or(0, |i| self.links[i].chunks.len())
    }

    fn set_present(&mut self, i: usize, present: bool) {
        if self.links[i].present == present {
            return;
        }
        self.links[i].present = present;
        self.out.push(Output::PresenceChanged);
    }

    /// `setPeers`: new siblings get a link (their pair room joined), gone ones
    /// are torn down. Idempotent.
    pub fn set_peers(&mut self, ids: &[String]) {
        if self.stopped {
            return;
        }
        let mut wanted: Vec<&str> = Vec::new();
        for id in ids {
            if !id.is_empty() && *id != self.own && !wanted.contains(&id.as_str()) {
                wanted.push(id);
            }
        }
        let mut i = 0;
        while i < self.links.len() {
            if wanted.contains(&self.links[i].peer.as_str()) {
                i += 1;
            } else {
                self.teardown_link(i);
                self.links.remove(i);
            }
        }
        for peer in wanted {
            if self.idx(peer).is_some() {
                continue;
            }
            let room = pair_room(&self.prefix, &self.channel_id, &self.own, peer);
            self.out.push(Output::JoinRoom { peer: peer.to_string(), room: room.clone() });
            self.links.push(Link {
                peer: peer.to_string(),
                room,
                state: LinkState::Offline,
                present: false,
                direct_open: false,
                room_joined: false,
                hs: Handshake::None,
                attempts: 0,
                retry_at: None,
                chunks: Pieces::default(),
            });
        }
    }

    pub fn stop(&mut self) {
        self.stopped = true;
        for i in 0..self.links.len() {
            self.teardown_link(i);
        }
        self.links.clear();
    }

    /// `teardownPeer`: only the direct connection; half pieces are dropped.
    fn teardown_peer(&mut self, i: usize) {
        let l = &mut self.links[i];
        if l.direct_open || l.hs != Handshake::None {
            self.out.push(Output::CloseDirect { peer: l.peer.clone() });
        }
        l.direct_open = false;
        l.hs = Handshake::None;
        l.chunks.clear();
    }

    fn teardown_link(&mut self, i: usize) {
        self.links[i].retry_at = None;
        self.teardown_peer(i);
        if !self.links[i].room.is_empty() {
            self.out.push(Output::LeaveRoom { room: self.links[i].room.clone() });
        }
        self.set_present(i, false);
        self.links[i].state = LinkState::Offline;
        self.links[i].room_joined = false;
    }

    fn arm_retry(&mut self, i: usize, now: Millis) {
        self.links[i].retry_at = Some(now + DIRECT_RETRY_INTERVAL_MS);
    }

    fn start_direct(&mut self, i: usize, initiator: bool, offer: Option<String>, now: Millis) {
        self.teardown_peer(i);
        self.links[i].hs = Handshake::Offered(now);
        self.out.push(Output::StartDirect { peer: self.links[i].peer.clone(), initiator, offer });
    }

    /// `onPeerPresent`.
    fn on_peer_present(&mut self, i: usize, now: Millis) {
        self.set_present(i, true);
        if self.links[i].state == LinkState::Connected {
            return;
        }
        if self.links[i].state != LinkState::Relay {
            self.links[i].state = LinkState::Connecting;
        }
        self.attempt_direct(i, now);
    }

    /// `attemptDirect`: the smaller device id offers; after
    /// RELAY_AFTER_ATTEMPTS failed tries the relay is allowed for sending.
    fn attempt_direct(&mut self, i: usize, now: Millis) {
        if self.stopped || !self.links[i].present || self.links[i].direct_open {
            return;
        }
        let (cs, waited) = match self.links[i].hs {
            Handshake::Checking => (Some("connecting"), 0.0),
            Handshake::Offered(at) => (Some("new"), (now - at) as f64),
            Handshake::None => (None, 0.0),
        };
        let l = &self.links[i];
        match attempt(cs, waited, f64::from(l.attempts), l.state == LinkState::Connected, &self.own, &l.peer) {
            Attempt::Wait => {}
            Attempt::Go { attempts, initiator, relay } => {
                self.links[i].attempts = attempts as u32;
                if initiator {
                    self.start_direct(i, true, None, now);
                }
                if relay {
                    self.mark_relay(i);
                }
            }
        }
        self.arm_retry(i, now);
    }

    /// `markRelay`: the first fall onto the relay is a fresh meeting.
    fn mark_relay(&mut self, i: usize) {
        if !self.links[i].present {
            self.links[i].state = LinkState::Offline;
            return;
        }
        let was = self.links[i].state == LinkState::Relay;
        self.links[i].state = LinkState::Relay;
        if !was {
            self.out.push(Output::Diag { what: "fallback to notweg", detail: format!("peer={}", self.links[i].peer) });
            self.events.push(MeshEvent::Reachable(self.links[i].peer.clone()));
        }
    }

    /// The driver's report about a pair room or a direct channel.
    pub fn link_event(&mut self, ev: LinkEvent, now: Millis) {
        if self.stopped {
            return;
        }
        match ev {
            LinkEvent::LineDown => {
                for i in 0..self.links.len() {
                    self.teardown_peer(i);
                    self.set_present(i, false);
                    let l = &mut self.links[i];
                    l.attempts = 0;
                    l.state = LinkState::Offline;
                    l.retry_at = None;
                    l.room_joined = false;
                }
            }
            LinkEvent::Joined { room, peers } => {
                let Some(i) = self.idx_room(&room) else { return };
                self.links[i].room_joined = true;
                if peers >= 2 {
                    self.on_peer_present(i, now);
                }
            }
            LinkEvent::PeerJoined { room } => {
                if let Some(i) = self.idx_room(&room) {
                    self.on_peer_present(i, now);
                }
            }
            LinkEvent::PeerLeft { room } => {
                let Some(i) = self.idx_room(&room) else { return };
                self.set_present(i, false);
                self.links[i].attempts = 0;
                self.teardown_peer(i);
                self.links[i].state = LinkState::Offline;
                self.links[i].retry_at = None;
            }
            LinkEvent::Rejected { room, reason } => {
                let Some(i) = self.idx_room(&room) else { return };
                self.out.push(Output::Diag { what: "Paar-Raum verweigert", detail: format!("peer={} grund={reason}", self.links[i].peer) });
                self.links[i].room_joined = false;
                self.teardown_peer(i);
                self.set_present(i, false);
                self.links[i].state = LinkState::Offline;
                self.links[i].retry_at = None;
            }
            LinkEvent::Signal { room, text } => {
                let Some(i) = self.idx_room(&room) else { return };
                let Ok(serde_json::Value::Object(o)) = serde_json::from_str::<serde_json::Value>(&text) else { return };
                if let Some(frame) = o.get("_dsrelay").and_then(|v| v.as_str()) {
                    // 3642al: the sibling is here and cannot reach us directly —
                    // our side takes the relay too, so answers can leave.
                    self.set_present(i, true);
                    if !self.links[i].direct_open {
                        self.mark_relay(i);
                    }
                    self.receive_frame(i, frame, now);
                } else if o.get("type").and_then(|v| v.as_str()) == Some("offer") {
                    // Answered as the responder (also if we thought we offer: the last offer wins).
                    self.set_present(i, true);
                    self.start_direct(i, false, Some(text.clone()), now);
                }
                // answer / ice belong to the driver's peer connection.
            }
            LinkEvent::DirectChecking { peer } => {
                if let Some(i) = self.idx(&peer) {
                    self.links[i].hs = Handshake::Checking;
                }
            }
            LinkEvent::DirectOpen { peer } => {
                let Some(i) = self.idx(&peer) else { return };
                let l = &mut self.links[i];
                l.direct_open = true;
                l.state = LinkState::Connected;
                l.attempts = 0;
                l.retry_at = None;
                l.hs = Handshake::None;
                self.out.push(Output::Diag { what: "direct channel open", detail: format!("peer={peer}") });
                self.events.push(MeshEvent::Reachable(peer));
            }
            LinkEvent::DirectFrame { peer, text } => {
                if let Some(i) = self.idx(&peer).filter(|&i| self.links[i].direct_open) {
                    self.receive_frame(i, &text, now);
                }
            }
            LinkEvent::DirectClosed { peer } => {
                let Some(i) = self.idx(&peer) else { return };
                self.links[i].direct_open = false;
                if self.links[i].present {
                    if self.links[i].state == LinkState::Connected {
                        self.links[i].state = LinkState::Connecting;
                    }
                    self.attempt_direct(i, now);
                }
            }
            LinkEvent::DirectFailed { peer } => {
                let Some(i) = self.idx(&peer) else { return };
                self.teardown_peer(i);
                if self.links[i].present {
                    if self.links[i].state == LinkState::Connected {
                        self.links[i].state = LinkState::Connecting;
                    }
                    self.arm_retry(i, now);
                }
            }
        }
    }

    /// The retry timers.
    pub fn tick(&mut self, now: Millis) {
        if self.stopped {
            return;
        }
        for i in 0..self.links.len() {
            if self.links[i].retry_at.is_some_and(|t| t <= now) {
                self.links[i].retry_at = None;
                if self.links[i].present && !self.links[i].direct_open {
                    self.attempt_direct(i, now);
                }
            }
        }
    }

    /// `nudgeAll`: wake the line, try direct at once for present siblings.
    pub fn nudge_all(&mut self, now: Millis) {
        if self.stopped {
            return;
        }
        self.out.push(Output::WakeLine);
        for i in 0..self.links.len() {
            if self.links[i].present && !self.links[i].direct_open {
                self.attempt_direct(i, now);
            }
        }
    }

    /// `emitFrame`: the direct channel, else the relay when the link is on it,
    /// the sibling present and the room joined; else nothing (the outbox waits).
    fn emit(&mut self, i: usize, frame: &str, after_ms: u32) -> bool {
        let l = &self.links[i];
        if l.direct_open {
            self.out.push(Output::Direct { peer: l.peer.clone(), frame: frame.to_string() });
            return true;
        }
        if l.state == LinkState::Relay && l.present && l.room_joined {
            let text = format!("{{\"_dsrelay\":{},\"room\":{}}}", js_str(frame), js_str(&l.room));
            let (room, peer) = (l.room.clone(), l.peer.clone());
            self.out.push(Output::Room { room, text, after_ms });
            self.out.push(Output::Diag { what: "notweg relay", detail: format!("peer={peer}") });
            return true;
        }
        false
    }

    /// `sendOnLink`: whole, or in pieces when longer than CHUNK_SIZE.
    fn send_on_link(&mut self, i: usize, raw: &str) -> bool {
        if whole(utf16_len(raw) as f64) {
            return self.emit(i, raw, 0);
        }
        if !self.links[i].direct_open && !Mesh::reachable(&self.links[i]) {
            return false;
        }
        let Ok(id) = random_uuid() else { return false };
        let pieces = split(raw, &id).unwrap_or_default();
        let total = pieces.len();
        // The relay has no send buffer to wait on: the pieces are paced.
        let gap = gap(total as f64);
        for (k, piece) in pieces.iter().enumerate() {
            let after = if k > 0 && !self.links[i].direct_open { gap } else { 0 };
            // A piece that did not leave ends the transfer.
            if !self.emit(i, piece, after) {
                break;
            }
        }
        true
    }

    /// `sendTo`: `false` = it did not leave.
    pub fn send_to(&mut self, peer: &str, raw: &str) -> bool {
        match self.idx(peer) {
            Some(i) => self.send_on_link(i, raw),
            None => false,
        }
    }

    /// `broadcast`: the siblings the frame left for.
    pub fn broadcast(&mut self, raw: &str) -> Vec<String> {
        let mut reached = Vec::new();
        for i in 0..self.links.len() {
            if self.send_on_link(i, raw) {
                reached.push(self.links[i].peer.clone());
            }
        }
        reached
    }

    /// `receiveFrame` ([`Pieces::take`]): a whole frame goes up.
    fn receive_frame(&mut self, i: usize, data: &str, now: Millis) {
        let peer = self.links[i].peer.clone();
        match self.links[i].chunks.take(data, now) {
            Piece::NotAPiece => self.events.push(MeshEvent::Frame(data.to_string(), peer)),
            Piece::Whole(whole) => self.events.push(MeshEvent::Frame(whole, peer)),
            Piece::Held | Piece::Dropped => {}
        }
    }
}
