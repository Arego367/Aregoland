//! Own-device sync (N2 3642l, card 4.49): the transport half of the web app's
//! `src/app/lib/device-sync.ts` as a sans-IO machine on
//! [`crate::formats::device_sync`].
//!
//! What it does, as in the web app: every lasting change of this device goes
//! into the outbox ([`outbox`]) and out, sealed, to every sibling it can reach;
//! a sibling opens it, hands it to the host, and answers with a sealed receipt
//! that clears the entry. Whatever did not leave waits and goes at the next
//! meeting, together with a „what came since X?" request (the snapshot). WHAT
//! is mirrored (pots, merge, history) is the host's — the web's
//! `sync-engine.ts`; this machine hands opened events up as
//! [`Output::Event`] and takes the host's answers through
//! [`SyncEngine::send_event_to`].
//!
//! ## The pieces and their TS counterparts
//!
//! | module | TS |
//! |---|---|
//! | [`SyncEngine`] (this file) | `DeviceSyncManager` in `device-sync.ts` |
//! | [`mesh`] | the frame level of `DeviceSyncMesh` (`device-sync-mesh.ts`) — no WebRTC — and its link rules (`device-sync-link.ts`) |
//! | [`outbox`] | `device-sync-outbox.ts` |
//! | [`tombstones`] | `device-sync-tombstones.ts` |
//! | [`clock`] | `device-sync-clock.ts` |
//! | [`initial`] | `device-sync-start.ts` (the first-snapshot cap and marker, the start retry) |
//! | [`pace`] | `device-sync-pace.ts` (the per-peer throttles, the heal tick) |
//! | [`mirror`] | `chat-mirror-rules.ts` (where a mirrored message lands, a room's further identity, which messages are mirrored, filled, live only) |
//! | [`pot`] | `sync-pot-rules.ts` (a pot's newer-wins, the own-entry announce mark, a child's Nest's newer own copies) |
//! | [`receive`] | `device-sync-receive.ts` (a frame's admission, the receipt's form) |
//! | [`wake`] | `device-sync-wake.ts` (who is woken when, the kept heal counts) |
//! | [`memory`] | the seen / sealed-peer / broken / known-device records of `device-sync.ts` |
//! | [`grace`] | `getPrevAccountSecret` (`src/app/auth/account-secret.ts`) |
//! | [`json`] | `JSON.stringify` member order and number form, for the stored records |
//!
//! ## The protocol, drawn out
//!
//! ```text
//!  A (sender)                       pair room / direct channel                  B (sibling)
//!  broadcast(event)
//!   outbox += {id, key, event, queuedAt}            (aregoland_device_sync_outbox)
//!   Wake{B}                                         (push /push/sync-wakeup, host)
//!   seal {...event, _bind:{id, sender:A, ob:id}} ──── {"id","sender","iv","ciphertext","ob"} ──▶
//!                                                       sender == room peer (S17), id not seen,
//!                                                       opens (key, else old key in its window),
//!                                                       _bind == clear fields, clamp future ts,
//!                                                       seen += [id, "=", 1, at]
//!                                                  ◀── {"_dsack2":1,"sender":B,"iv","ciphertext"}
//!                                                       = seal {"_ack":{"ob","from":B,"to":A}}
//!   sender == room peer, opens, from == B, to == A                               Event → host
//!   outbox -= ob, sealed peers += B
//!
//!  meeting (direct channel open, or the first fall onto the relay):
//!   drain the outbox to the peer (not what went to it in the last 5 s),
//!   {"type":"sync_state_request","since":…} (at most once a minute per peer),
//!   restore_offer_request while the reconnect question is open,
//!   the initial snapshot ask while this device was freshly paired.
//!
//!  old sender (no _bind)  ◀── {"_dsack": ob, "sender"}   the clear receipt it can read;
//!                             honoured only from a peer never seen sealed (downgrade guard)
//!  rotation  {"_dsrot": …}    handed up as Output::Rotation (its own module)
//! ```
//!
//! The link level (relay `{_dsrelay}`, pieces `{__dsc}`, link states) is in
//! [`mesh`]. 3642al: a received `{_dsrelay}` marks the sibling present and,
//! unless a direct channel is open, puts the link on the relay — so the
//! receipt can leave. A receipt that cannot leave is reported
//! ([`Output::ReceiptNotSent`]), not dropped.
//!
//! ## What the engine stores (door keys only)
//!
//! `aregoland_device_sync_outbox`, `aregoland_sync_tombstones`,
//! `aregoland_device_sync_seen`, `aregoland_device_sync_sealed_peers`,
//! `aregoland_device_sync_broken`, `aregoland_device_sync_known_devices`,
//! `aregoland_device_sync_needs_initial`, `aregoland_device_sync_heal_wakes`
//! (5985b); it reads (and, as the web app does,
//! stamps or clears) `aregoland_account_secret_prev` / `_prev_at`. All in the
//! web app's stored form — vectors in `device-sync-store.json`.
//!
//! What is the host's: the push wake-ups (signed, [`Output::Wake`]), the
//! registry read (`/identity/list`, [`Output::Reseed`] →
//! [`SyncEngine::seed_registry`]), the WebRTC peer connection
//! ([`Output::StartDirect`] …), the Nest emit gate and broadcast observers,
//! toasts, `recordContact` / `markDeviceSeen` ([`Output::PeerReachable`]).

pub mod clock;
pub mod grace;
pub mod history;
pub mod incoming;
pub mod initial;
pub mod json;
pub mod memory;
pub mod mesh;
pub mod mirror;
pub mod outbox;
pub mod pace;
pub mod pot;
pub mod receive;
pub mod tombstones;
pub mod wake;

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;

use self::json::iso;
use self::memory::{Broken, BrokenMap, SealedPeers, SeenMemory};
use self::mesh::{LinkState, Mesh, MeshEvent};
use self::outbox::Outbox;
use self::tombstones::Tombstones;
use crate::doors::keys;
use crate::formats::device_sync::{self, FrameKind, SyncError, SyncKey};
use crate::store::{Store, StoreError};
use crate::transport::Millis;

pub use pace::{FETCH_RETRY_MS, PERIODIC_HEAL_MS, RECENT_SEND_WINDOW_MS, RECENT_SNAPSHOT_WINDOW_MS, RESEED_HIDDEN_MS, RESEED_MS, RESTORE_OFFER_WINDOW_MS};
pub use initial::INITIAL_SNAPSHOT_MAX_ASKS;
pub const DECRYPT_FAIL_THRESHOLD: u32 = 3;
pub const SYNC_BROKEN_TOUCH_MS: Millis = 60_000;
pub use wake::{HEAL_COUNT_KEEP_MS, HEAL_WAKES_PER_ABSENCE, HEAL_WAKE_MAX_GAP_MS, WAKE_BUDGET_PER_WINDOW, WAKE_THROTTLE_MS, WAKE_WINDOW_MS};

/// What happened on a pair room or a direct channel, as the driver reports it.
/// The pair rooms ride the one signaling line (the line machine demultiplexes
/// by `room`); the direct channel is the driver's WebRTC data channel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkEvent {
    /// The shared line went down (the mux reconnects and re-joins by itself).
    LineDown,
    /// `joined` for a pair room, with the room's size.
    Joined { room: String, peers: u32 },
    PeerJoined { room: String },
    PeerLeft { room: String },
    /// The server refused the pair room (1378).
    Rejected { room: String, reason: String },
    /// Any other frame for a pair room: offer/answer/ice, or `{_dsrelay}`.
    Signal { room: String, text: String },
    /// The direct attempt reached ICE checking (1667).
    DirectChecking { peer: String },
    DirectOpen { peer: String },
    /// One text message on the open direct channel.
    DirectFrame { peer: String, text: String },
    DirectClosed { peer: String },
    DirectFailed { peer: String },
}

/// Why a frame was not taken.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The format refused it (malformed, own echo, wrong peer, does not open,
    /// binding, not our pair).
    Frame(SyncError),
    /// An envelope id this device already opened (replay guard).
    Repeat,
    /// A clear receipt from a sibling known to send sealed ones (downgrade guard).
    Downgrade,
}

/// What the engine wants done, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum Output {
    // ── the line (pair rooms) ──
    JoinRoom { peer: String, room: String },
    LeaveRoom { room: String },
    /// A frame into a pair room (the relay `{_dsrelay, room}`), sent after `after_ms`
    /// (pacing of relay pieces).
    Room { room: String, text: String, after_ms: u32 },
    /// Probe / rebuild the shared line at once (`mux.wake`).
    WakeLine,
    // ── the direct channel (driver's WebRTC) ──
    StartDirect { peer: String, initiator: bool, offer: Option<String> },
    CloseDirect { peer: String },
    Direct { peer: String, frame: String },
    // ── to the host ──
    /// Own devices came or went (`OWN_DEVICES_PRESENT_EVENT`).
    PresenceChanged,
    /// A sibling is freshly reachable (`recordContact`, `markDeviceSeen`,
    /// `nudgeRotationDelivery` are the host's).
    PeerReachable { peer: String },
    /// An opened event, for the host's handlers (`_bind` removed, future
    /// timestamps clamped).
    Event { from: String, event: Value },
    /// A rotation frame `{_dsrot}` for the rotation module.
    Rotation { peer: String, frame: String },
    /// A sealed (or honoured clear) receipt cleared this outbox entry.
    Acked { ob: String },
    Refused { peer: String, why: Refusal },
    /// 3642l: a receipt that could not leave (the sender resends at the next meeting).
    ReceiptNotSent { peer: String, ob: String, why: &'static str },
    /// The store refused a write; the engine goes on from memory.
    StoreRefused { what: &'static str, error: StoreError },
    /// A silent sync wake-up to this sibling (signed push, the host's).
    Wake { target: String },
    /// 3495j: the `seen` wake-up.
    WakeSeen { target: String },
    /// Ask the registry for the account's devices, then call
    /// [`SyncEngine::seed_registry`].
    Reseed { tick: bool },
    /// The broken-sync state changed (`DEVICE_SYNC_BROKEN_EVENT`).
    BrokenChanged,
    /// Show the broken-sync toast (once per session).
    BrokenToast,
    /// The first snapshot after pairing arrived.
    InitialSnapshotReceived,
    Diag { what: &'static str, detail: String },
}

/// The registry's answer about this device's own cluster (1131a).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RegistryAnswer {
    /// The own device is listed: these are the cluster's devices.
    Listed(Vec<String>),
    /// A list came without this device, or none came: not a measure.
    NotAMeasure,
}

type StateRequestBuilder = Box<dyn FnMut(&str, bool, Millis) -> Option<String> + Send>;

/// `deriveSyncMaterial` failed (no crypto backend).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartError(pub String);

pub struct SyncEngine {
    store: Arc<dyn Store>,
    own: String,
    channel_id: String,
    key: SyncKey,
    /// 685: the previous key, read-only, while the grace window is open.
    prev: Option<SyncKey>,
    mesh: Mesh,
    outbox: Outbox,
    tombstones: Tombstones,
    seen: SeenMemory,
    seen_save_at: Option<Millis>,
    sealed: SealedPeers,
    known: Vec<String>,
    recently_sent: HashMap<String, Vec<(String, Millis)>>,
    snapshot_req_at: HashMap<String, Millis>,
    restore_offer_req_at: HashMap<String, Millis>,
    last_seed_at: Option<Millis>,
    wake_after_seed: bool,
    wake_at: HashMap<String, f64>,
    /// 5308: the kept heal counts as stored text (`None`: not read yet).
    heal_wakes: Option<String>,
    wake_sent_at: Vec<f64>,
    wake_timer: Option<(Millis, bool)>,
    heal_at: Millis,
    needs_initial: bool,
    initial_asks: u32,
    fetch_retry_at: Option<Millis>,
    decrypt_fail: HashMap<String, u32>,
    broken_touch_at: HashMap<String, Millis>,
    toast_shown: bool,
    stopped: bool,
    hidden: bool,
    restore_question_open: bool,
    restore_fetch_pending: bool,
    state_request: Option<StateRequestBuilder>,
}

fn read_text(store: &dyn Store, key: &crate::doors::LocalKey) -> Option<String> {
    store.get(key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// `markDeviceNeedsInitialSnapshot` (the pairing flow, before the reload):
/// this freshly paired device asks every meeting for a full state until one
/// comes. (`beginRestoreChoice` is the host's.)
pub fn mark_device_needs_initial_snapshot(store: &dyn Store) -> Result<(), StoreError> {
    store.put(&keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL, initial::MARK.as_bytes())
}

/// `isSnapshotEvent`.
pub fn is_snapshot_event(event: &Value) -> bool {
    event.get("type").and_then(Value::as_str) == Some("sync_state") && event.get("full") == Some(&Value::Bool(true))
}

/// `loadSyncDecryptFailure`: the oldest start and the latest unreadable
/// envelope over all broken siblings.
pub fn load_sync_decrypt_failure(store: &dyn Store) -> Option<Broken> {
    let map = memory::load_broken(store);
    let mut it = map.iter().map(|(_, b)| b);
    let first = it.next()?.clone();
    Some(it.fold(first, |mut acc, e| {
        if e.since < acc.since {
            acc.since = e.since.clone();
        }
        if e.last_at > acc.last_at {
            acc.last_at = e.last_at.clone();
        }
        acc
    }))
}

impl SyncEngine {
    /// `start`: derives channel and key (and the old key while its window is
    /// open), loads what the engine remembers, lays the pair rooms for the
    /// known siblings, asks the registry and wakes the siblings.
    pub fn start(store: Arc<dyn Store>, own_device_id: &str, eudi_hash: &str, account_secret: &str, now: Millis) -> Result<SyncEngine, StartError> {
        let (channel_id, key) = device_sync::derive(eudi_hash, account_secret).map_err(|e| StartError(e.to_string()))?;
        let prev = match grace::prev_account_secret(store.as_ref(), now) {
            Some(p) if p != account_secret => SyncKey::derive(&p).ok(),
            _ => None,
        };
        let outbox = match Outbox::load(store.clone()) {
            Ok(o) => o,
            Err(e) => return Err(StartError(e.to_string())),
        };
        let mut e = SyncEngine {
            mesh: Mesh::new(&channel_id, own_device_id),
            tombstones: Tombstones::new(store.clone()),
            seen: SeenMemory::load(store.as_ref()),
            sealed: SealedPeers::load(store.as_ref()),
            known: memory::load_known(&store),
            needs_initial: initial::marked(read_text(store.as_ref(), &keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL).as_deref()),
            outbox,
            store,
            own: own_device_id.to_string(),
            channel_id,
            key,
            prev,
            seen_save_at: None,
            recently_sent: HashMap::new(),
            snapshot_req_at: HashMap::new(),
            restore_offer_req_at: HashMap::new(),
            last_seed_at: None,
            wake_after_seed: true,
            wake_at: HashMap::new(),
            heal_wakes: None,
            wake_sent_at: Vec::new(),
            wake_timer: None,
            heal_at: now + PERIODIC_HEAL_MS,
            initial_asks: 0,
            fetch_retry_at: None,
            decrypt_fail: HashMap::new(),
            broken_touch_at: HashMap::new(),
            toast_shown: false,
            stopped: false,
            hidden: false,
            restore_question_open: false,
            restore_fetch_pending: false,
            state_request: None,
        };
        e.sync_mesh_peers(now);
        e.last_seed_at = Some(now);
        e.push(Output::Reseed { tick: false });
        e.wake(false, now);
        if load_sync_decrypt_failure(e.store.as_ref()).is_some() {
            e.toast();
        }
        Ok(e)
    }

    // ── what the host reads ──

    /// Everything the engine wants done since the last call, in order.
    pub fn drain(&mut self) -> Vec<Output> {
        std::mem::take(&mut self.mesh.out)
    }

    pub fn own_device_id(&self) -> &str {
        &self.own
    }

    pub fn channel_id(&self) -> &str {
        &self.channel_id
    }

    pub fn outbox(&self) -> &Outbox {
        &self.outbox
    }

    pub fn tombstones(&self) -> &Tombstones {
        &self.tombstones
    }

    pub fn seen(&self) -> &SeenMemory {
        &self.seen
    }

    pub fn sealed_peers(&self) -> &SealedPeers {
        &self.sealed
    }

    pub fn known_devices(&self) -> &[String] {
        &self.known
    }

    pub fn mesh(&self) -> &Mesh {
        &self.mesh
    }

    pub fn link_state(&self, peer: &str) -> Option<LinkState> {
        self.mesh.state(peer)
    }

    pub fn has_prev_key(&self) -> bool {
        self.prev.is_some()
    }

    pub fn needs_initial_snapshot(&self) -> bool {
        self.needs_initial
    }

    /// `presentOwnDeviceIds` (3510z).
    pub fn present_own_device_ids(&self) -> Vec<String> {
        self.mesh.present_peer_ids()
    }

    pub fn reachable_peer_ids(&self) -> Vec<String> {
        self.mesh.reachable_peer_ids()
    }

    // ── what the host sets ──

    /// `setStateRequestBuilder`: the sync engine's „what came since X?"
    /// (peer, force_full, now) → event JSON, `None` = do not ask.
    pub fn set_state_request_builder(&mut self, f: impl FnMut(&str, bool, Millis) -> Option<String> + Send + 'static) {
        self.state_request = Some(Box::new(f));
    }

    /// `isRestoreQuestionOpen` (869).
    pub fn set_restore_question_open(&mut self, open: bool) {
        self.restore_question_open = open;
    }

    /// `isRestoreFetchPending` (2943cj).
    pub fn set_restore_fetch_pending(&mut self, pending: bool) {
        self.restore_fetch_pending = pending;
    }

    /// `document.visibilityState === "hidden"` (3435b: the registry every five minutes).
    pub fn set_hidden(&mut self, hidden: bool) {
        self.hidden = hidden;
    }

    // ── internals ──

    fn push(&mut self, o: Output) {
        self.mesh.out.push(o);
    }

    fn diag(&mut self, what: &'static str, detail: String) {
        self.push(Output::Diag { what, detail });
    }

    fn refuse(&mut self, peer: &str, why: Refusal) {
        self.push(Output::Refused { peer: peer.to_string(), why });
    }

    fn store_result(&mut self, what: &'static str, r: Result<(), StoreError>) {
        if let Err(error) = r {
            self.push(Output::StoreRefused { what, error });
        }
    }

    fn toast(&mut self) {
        if !self.toast_shown {
            self.toast_shown = true;
            self.push(Output::BrokenToast);
        }
    }

    /// The mesh's events, handled until none are left.
    fn pump(&mut self, now: Millis) {
        loop {
            let events = std::mem::take(&mut self.mesh.events);
            if events.is_empty() {
                return;
            }
            for ev in events {
                match ev {
                    MeshEvent::Reachable(peer) => self.on_peer_reachable(&peer, now),
                    MeshEvent::Frame(raw, peer) => self.handle_frame(&raw, &peer, now),
                }
            }
        }
    }

    fn sync_mesh_peers(&mut self, now: Millis) {
        let ids = self.known.clone();
        self.mesh.set_peers(&ids);
        self.pump(now);
    }

    /// 685/1531: is the old key still allowed? Decided at use; a closed window drops it.
    fn prev_usable(&mut self, now: Millis) -> bool {
        if self.prev.is_none() {
            return false;
        }
        if grace::prev_account_secret(self.store.as_ref(), now).is_some() {
            return true;
        }
        self.prev = None;
        false
    }

    // ── the driver's reports ──

    /// A pair-room or direct-channel report.
    pub fn link_event(&mut self, ev: LinkEvent, now: Millis) {
        if self.stopped {
            return;
        }
        self.mesh.link_event(ev, now);
        self.pump(now);
    }

    /// The timers: direct retries, the replay memory's delayed write, the
    /// heal tick (every 30 s), a pending wake-up.
    pub fn tick(&mut self, now: Millis) {
        if self.stopped {
            return;
        }
        self.mesh.tick(now);
        self.pump(now);
        if self.seen_save_at.is_some_and(|t| t <= now) {
            self.flush_seen();
        }
        if let Some((at, heal)) = self.wake_timer {
            if at <= now {
                self.wake_timer = None;
                self.wake(heal, now);
            }
        }
        if now >= self.heal_at {
            self.heal_at = now + PERIODIC_HEAL_MS;
            self.periodic_heal(now);
        }
    }

    /// `nudge`: foreground, online, a received wake-up (`wake_back` false, 3358).
    pub fn nudge(&mut self, wake_back: bool, now: Millis) {
        if self.stopped {
            return;
        }
        self.mesh.nudge_all(now);
        self.pump(now);
        self.maybe_reseed(now);
        if wake_back {
            self.wake(false, now);
        }
    }

    /// `refreshOwnDevices` (1840): a new session token or a confirmed pairing.
    pub fn refresh_own_devices(&mut self, now: Millis) {
        if self.stopped {
            return;
        }
        self.last_seed_at = Some(now);
        self.push(Output::Reseed { tick: false });
    }

    /// The registry's answer to [`Output::Reseed`] (`seedKnownDevices`).
    pub fn seed_registry(&mut self, answer: RegistryAnswer, now: Millis) {
        if self.stopped {
            return;
        }
        if let RegistryAnswer::Listed(linked) = answer {
            let mut changed = false;
            let own = self.own.clone();
            let before = self.known.len();
            self.known.retain(|id| *id == own || linked.contains(id));
            changed |= self.known.len() != before;
            for id in &linked {
                if *id != own && !self.known.contains(id) {
                    self.known.push(id.clone());
                    changed = true;
                }
            }
            if changed {
                let r = self.store.put(&keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES, memory::string_array(&self.known).as_bytes());
                self.store_result("known devices", r);
            }
            // 662p: a removed device never heals its broken mark.
            let mut broken = memory::load_broken(self.store.as_ref());
            let before = broken.len();
            broken.retain(|id, _| linked.iter().any(|l| l == id));
            if broken.len() != before {
                let r = memory::save_broken(self.store.as_ref(), &broken);
                self.store_result("broken map", r);
                self.push(Output::BrokenChanged);
            }
        }
        self.sync_mesh_peers(now);
        if std::mem::take(&mut self.wake_after_seed) {
            self.wake(false, now);
        }
    }

    pub fn stop(&mut self) {
        if self.stopped {
            return;
        }
        self.stopped = true;
        self.wake_timer = None;
        self.mesh.stop();
        self.flush_seen();
        self.recently_sent.clear();
    }

    /// `dropPrevKey` (1531): the rotation finished.
    pub fn drop_prev_key(&mut self) {
        self.prev = None;
    }

    pub fn reset_decrypt_failure_counters(&mut self) {
        self.decrypt_fail.clear();
        self.broken_touch_at.clear();
    }

    /// `clearSyncDecryptFailure` (after a relink).
    pub fn clear_decrypt_failure(&mut self) {
        self.reset_decrypt_failure_counters();
        let r = memory::save_broken(self.store.as_ref(), &BrokenMap::new());
        self.store_result("broken map", r);
        self.push(Output::BrokenChanged);
    }

    // ── sending ──

    /// `broadcast`: a lasting change goes into the outbox first (a transient
    /// one does not), then sealed to every reachable sibling. Returns the
    /// outbox id (`None` for a transient event).
    pub fn broadcast(&mut self, event_json: &str, now: Millis) -> Option<String> {
        if self.stopped {
            return None;
        }
        let id = match device_sync::random_uuid() {
            Ok(id) => id,
            Err(e) => {
                self.diag("send failed", e.to_string());
                return None;
            }
        };
        let (ob, r) = self.outbox.enqueue(event_json, &id, now as f64);
        self.store_result("outbox", r);
        let parsed: Value = serde_json::from_str(event_json).unwrap_or(Value::Null);
        let kind = parsed.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        let pot = match parsed.get("pot").and_then(Value::as_str) {
            Some(p) if kind == "sync_change" => format!(" pot={p}"),
            _ => String::new(),
        };
        self.diag("send", format!("kind={kind}{pot}{}", if ob.is_some() { " (Outbox)" } else { " (flüchtig)" }));
        if ob.is_some() {
            self.wake(false, now);
        }
        let raw = match device_sync::seal_envelope(&self.key, &self.own, event_json, ob.as_deref()) {
            Ok(r) => r,
            Err(e) => {
                self.diag("seal failed", format!("{e}"));
                return ob;
            }
        };
        let reached = self.mesh.broadcast(&raw);
        if let Some(ob) = &ob {
            for peer in reached {
                self.note_sent(&peer, ob, now);
            }
        }
        ob
    }

    /// `sendEventTo`: one live event to one sibling (no outbox). `false` = it
    /// did not leave.
    pub fn send_event_to(&mut self, peer: &str, event_json: &str) -> bool {
        if self.stopped {
            return false;
        }
        match device_sync::seal_envelope(&self.key, &self.own, event_json, None) {
            Ok(raw) => self.mesh.send_to(peer, &raw),
            Err(_) => false,
        }
    }

    /// A frame as it is (the rotation module's `{_dsrot}`).
    pub fn send_raw(&mut self, peer: &str, raw: &str) -> bool {
        !self.stopped && self.mesh.send_to(peer, raw)
    }

    /// `wakeSeen` (3495j).
    pub fn wake_seen(&mut self) {
        if self.stopped {
            return;
        }
        for t in self.known.clone() {
            if t != self.own {
                self.push(Output::WakeSeen { target: t });
            }
        }
    }

    /// `injectEvent`: a state from another source (the Nest), into the same
    /// handlers.
    pub fn inject_event(&mut self, event: Value, from: &str) {
        if is_snapshot_event(&event) {
            self.mark_initial_received();
        }
        self.push(Output::Event { from: from.to_string(), event });
    }

    /// `resumeAfterRestoreChoice` (869).
    pub fn resume_after_restore_choice(&mut self, now: Millis) {
        self.snapshot_req_at.clear();
        self.restore_offer_req_at.clear();
        self.initial_asks = 0;
        self.fetch_retry_at = Some(now);
        if self.stopped {
            return;
        }
        if self.needs_initial {
            self.request_initial_snapshot(now);
        } else {
            for p in self.mesh.reachable_peer_ids() {
                self.request_snapshot_from(&p, now);
            }
        }
    }

    // ── meetings ──

    fn on_peer_reachable(&mut self, peer: &str, now: Millis) {
        self.push(Output::PeerReachable { peer: peer.to_string() });
        self.drop_heal_count(peer, now);
        self.drain_outbox_to(peer, now);
        self.request_snapshot_from(peer, now);
        if self.restore_question_open {
            self.request_restore_offer_from(peer, now);
        }
        if self.needs_initial {
            self.initial_asks = 0;
            self.request_initial_snapshot(now);
        }
    }

    fn drain_outbox_to(&mut self, peer: &str, now: Millis) {
        let due: Vec<(String, String)> =
            self.outbox.items().iter().filter(|i| !self.sent_recently(peer, &i.id, now)).map(|i| (i.id.clone(), i.event.clone())).collect();
        if due.is_empty() {
            return;
        }
        self.diag("outbox drain", format!("{} offen → {peer}", due.len()));
        for (id, event) in due {
            let Ok(raw) = device_sync::seal_envelope(&self.key, &self.own, &event, Some(&id)) else { continue };
            if self.mesh.send_to(peer, &raw) {
                self.note_sent(peer, &id, now);
            }
        }
    }

    fn build_state_request(&mut self, peer: &str, force_full: bool, now: Millis) -> Option<String> {
        if let Some(f) = self.state_request.as_mut() {
            return f(peer, force_full, now);
        }
        if self.restore_question_open {
            return None;
        }
        Some(format!("{{\"type\":\"sync_state_request\",\"since\":null,\"ts\":\"{}\"}}", iso(now)))
    }

    fn request_snapshot_from(&mut self, peer: &str, now: Millis) {
        if !pace::may(pace::Gate::Snapshot, self.snapshot_req_at.get(peer).copied().unwrap_or(0) as f64, now as f64) {
            return;
        }
        let Some(req) = self.build_state_request(peer, false, now) else { return };
        self.snapshot_req_at.insert(peer.to_string(), now);
        if let Ok(raw) = device_sync::seal_envelope(&self.key, &self.own, &req, None) {
            self.mesh.send_to(peer, &raw);
        }
    }

    fn request_restore_offer_from(&mut self, peer: &str, now: Millis) {
        if !pace::may(pace::Gate::Offer, self.restore_offer_req_at.get(peer).copied().unwrap_or(0) as f64, now as f64) {
            return;
        }
        self.restore_offer_req_at.insert(peer.to_string(), now);
        let ev = format!("{{\"type\":\"restore_offer_request\",\"ts\":\"{}\"}}", iso(now));
        self.send_event_to(peer, &ev);
    }

    fn request_initial_snapshot(&mut self, now: Millis) {
        if self.stopped || !self.needs_initial || !initial::may_ask(self.initial_asks as f64) {
            return;
        }
        let reachable = self.mesh.reachable_peer_ids();
        let Some(first) = reachable.first().cloned() else { return };
        let Some(req) = self.build_state_request(&first, true, now) else {
            for p in &reachable {
                self.request_restore_offer_from(p, now);
            }
            return;
        };
        self.initial_asks += 1;
        let Ok(raw) = device_sync::seal_envelope(&self.key, &self.own, &req, None) else { return };
        for p in &reachable {
            self.mesh.send_to(p, &raw);
        }
    }

    fn mark_initial_received(&mut self) {
        if !self.needs_initial {
            return;
        }
        self.needs_initial = false;
        let r = self.store.remove(&keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL);
        self.store_result("initial marker", r);
        self.push(Output::InitialSnapshotReceived);
        self.diag("initial snapshot received (Erstabgleich erledigt)", String::new());
    }

    fn periodic_heal(&mut self, now: Millis) {
        self.maybe_reseed(now);
        self.mesh.nudge_all(now);
        self.pump(now);
        if self.needs_initial || !self.outbox.is_empty() || self.restore_fetch_pending {
            self.wake(true, now);
        }
        if self.needs_initial {
            self.request_initial_snapshot(now);
        } else if self.restore_fetch_pending && pace::may(pace::Gate::Fetch, self.fetch_retry_at.unwrap_or(0) as f64, now as f64) {
            self.fetch_retry_at = Some(now);
            for p in self.mesh.reachable_peer_ids() {
                self.request_snapshot_from(&p, now);
            }
        }
    }

    fn maybe_reseed(&mut self, now: Millis) {
        let gate = if self.hidden { pace::Gate::ReseedHidden } else { pace::Gate::Reseed };
        if !pace::may(gate, self.last_seed_at.unwrap_or(0) as f64, now as f64) {
            return;
        }
        self.last_seed_at = Some(now);
        self.push(Output::Reseed { tick: true });
    }

    /// 5308: the kept heal counts, read once per run.
    fn heal_text(&mut self) -> String {
        if self.heal_wakes.is_none() {
            self.heal_wakes = Some(read_text(self.store.as_ref(), &keys::AREGOLAND_DEVICE_SYNC_HEAL_WAKES).unwrap_or_default());
        }
        self.heal_wakes.clone().unwrap_or_default()
    }

    fn save_heal(&mut self, text: &str) {
        let r = self.store.put(&keys::AREGOLAND_DEVICE_SYNC_HEAL_WAKES, text.as_bytes());
        self.store_result("heal counts", r);
    }

    /// 3491: a meeting starts the heal count over.
    fn drop_heal_count(&mut self, peer: &str, now: Millis) {
        let text = self.heal_text();
        let (after, save) = wake::heal_drop(&text, peer, now as f64);
        if save {
            self.save_heal(&after);
        }
        self.heal_wakes = Some(after);
    }

    /// `wakeOwnDevices` ([`wake::plan`], 5985b): each sibling at most every
    /// 30 s (on the heal tick a doubling pause, at most ten per absence and
    /// the count kept, 3491/5308), the whole inside 30 per 61 s; the longest
    /// waiting first, the rest on one timer.
    fn wake(&mut self, heal: bool, now: Millis) {
        if self.stopped {
            return;
        }
        let heal_text = if heal { Some(self.heal_text()) } else { self.heal_wakes.clone() };
        let answer = wake::plan(&wake::WakeAsk {
            known: &self.known,
            own: &self.own,
            now: now as f64,
            sent_at: &self.wake_sent_at,
            wake_at: &self.wake_at,
            heal,
            heal_text: heal_text.as_deref(),
            key: true,
            timer: self.wake_timer.is_some(),
        });
        self.wake_sent_at = answer.sent_at;
        self.wake_at = answer.wake_at;
        self.heal_wakes = answer.heal_text;
        if answer.save {
            if let Some(t) = self.heal_wakes.clone() {
                self.save_heal(&t);
            }
        }
        for target in answer.send {
            self.push(Output::Wake { target });
        }
        if let Some(wait) = answer.timer_ms {
            self.wake_timer = Some((now + wait as Millis, heal));
        }
    }

    // ── 2943: recent sends, the replay memory ──

    fn note_sent(&mut self, peer: &str, ob: &str, now: Millis) {
        let m = self.recently_sent.entry(peer.to_string()).or_default();
        m.retain(|(_, at)| pace::may(pace::Gate::Sent, *at as f64, now as f64));
        m.retain(|(id, _)| id != ob);
        m.push((ob.to_string(), now));
    }

    fn sent_recently(&self, peer: &str, ob: &str, now: Millis) -> bool {
        self.recently_sent.get(peer).is_some_and(|m| m.iter().any(|(id, at)| id == ob && pace::may(pace::Gate::Sent, *at as f64, now as f64)))
    }

    fn remember_seen(&mut self, id: &str, ob: Option<&str>, sealed: bool, now: Millis) {
        self.seen.remember(id, ob, sealed, now as f64);
        if self.seen_save_at.is_none() {
            self.seen_save_at = Some(now + memory::SEEN_PERSIST_DELAY_MS);
        }
    }

    fn flush_seen(&mut self) {
        self.seen_save_at = None;
        let r = self.seen.save(self.store.as_ref());
        self.store_result("seen memory", r);
    }

    fn note_sealed_peer(&mut self, peer: &str) {
        let r = self.sealed.note(peer, self.store.as_ref());
        self.store_result("sealed peers", r);
    }

    // ── 662p: broken sync ──

    fn note_decrypt_failure(&mut self, sender: &str, now: Millis) {
        let count = self.decrypt_fail.get(sender).copied().unwrap_or(0) + 1;
        self.decrypt_fail.insert(sender.to_string(), count);
        self.diag("decrypt failed (Konto-Geheimnis passt nicht?)", format!("from={sender} #{count}"));
        if count < DECRYPT_FAIL_THRESHOLD {
            return;
        }
        let mut map = memory::load_broken(self.store.as_ref());
        let at = iso(now);
        if let Some(existing) = map.get(sender).cloned() {
            if self.broken_touch_at.get(sender).is_some_and(|&t| now - t < SYNC_BROKEN_TOUCH_MS) {
                return;
            }
            self.broken_touch_at.insert(sender.to_string(), now);
            map.set(sender, Broken { since: existing.since, last_at: at });
            let r = memory::save_broken(self.store.as_ref(), &map);
            self.store_result("broken map", r);
            self.push(Output::BrokenChanged);
            return;
        }
        map.set(sender, Broken { since: at.clone(), last_at: at });
        self.broken_touch_at.insert(sender.to_string(), now);
        let r = memory::save_broken(self.store.as_ref(), &map);
        self.store_result("broken map", r);
        self.push(Output::BrokenChanged);
        self.toast();
    }

    fn note_decrypt_success(&mut self, sender: &str) {
        self.decrypt_fail.remove(sender);
        let mut map = memory::load_broken(self.store.as_ref());
        if map.remove(sender).is_none() {
            return;
        }
        self.broken_touch_at.remove(sender);
        let r = memory::save_broken(self.store.as_ref(), &map);
        self.store_result("broken map", r);
        self.push(Output::BrokenChanged);
        self.diag("decrypt healed (Abgleich-Ausfall vorbei)", format!("from={sender}"));
    }

    // ── receiving ──

    /// `sendAck`: the sealed receipt (or the clear one for an old sender).
    /// One that cannot leave is reported (3642l).
    fn send_ack(&mut self, ob: &str, peer: &str, sealed: bool) {
        let frame = if sealed {
            match device_sync::seal_ack(&self.key, &self.own, peer, ob) {
                Ok(f) => f,
                Err(_) => return self.receipt_not_sent(peer, ob, "seal failed"),
            }
        } else {
            device_sync::clear_ack(&self.own, ob)
        };
        if !self.mesh.send_to(peer, &frame) {
            self.receipt_not_sent(peer, ob, "no line");
        }
    }

    fn receipt_not_sent(&mut self, peer: &str, ob: &str, why: &'static str) {
        self.diag("receipt not sent", format!("{why} → {peer}"));
        self.push(Output::ReceiptNotSent { peer: peer.to_string(), ob: ob.to_string(), why });
    }

    /// `handleIncomingFrame`: one whole frame from the link of `peer`.
    fn handle_frame(&mut self, raw: &str, peer: &str, now: Millis) {
        let kind = match device_sync::kind(raw) {
            Ok(k) => k,
            Err(e) => return self.refuse(peer, Refusal::Frame(e)),
        };
        match kind {
            FrameKind::Rotation => self.push(Output::Rotation { peer: peer.to_string(), frame: raw.to_string() }),
            FrameKind::SealedAck => {
                let mut r = device_sync::open_ack(&self.key, None, &self.own, peer, raw);
                if r == Err(SyncError::DoesNotOpen) && self.prev_usable(now) {
                    r = device_sync::open_ack(&self.key, self.prev.as_ref(), &self.own, peer, raw);
                }
                match r {
                    Ok(ob) => {
                        self.note_sealed_peer(peer);
                        self.diag("ack received (Outbox-Eintrag quittiert)", format!("from={peer}"));
                        self.clear_outbox(&ob);
                    }
                    Err(e) => self.refuse(peer, Refusal::Frame(e)),
                }
            }
            FrameKind::ClearAck => match device_sync::open_clear_ack(&self.own, peer, raw) {
                Ok(_) if self.sealed.has(peer) => self.refuse(peer, Refusal::Downgrade),
                Ok(ob) => {
                    self.diag("clear ack received (old sibling)", format!("from={peer}"));
                    self.clear_outbox(&ob);
                }
                Err(e) => self.refuse(peer, Refusal::Frame(e)),
            },
            FrameKind::Envelope => self.handle_envelope(raw, peer, now),
        }
    }

    fn clear_outbox(&mut self, ob: &str) {
        match self.outbox.remove(ob) {
            Ok(true) => self.push(Output::Acked { ob: ob.to_string() }),
            Ok(false) => {}
            Err(error) => self.push(Output::StoreRefused { what: "outbox", error }),
        }
    }

    fn handle_envelope(&mut self, raw: &str, peer: &str, now: Millis) {
        // The clear fields first: the replay check comes before any decryption.
        let Ok(Value::Object(env)) = serde_json::from_str::<Value>(raw) else {
            return self.refuse(peer, Refusal::Frame(SyncError::Malformed));
        };
        let field = |k: &str| env.get(k).and_then(Value::as_str).filter(|s| !s.is_empty());
        let (Some(id), Some(_), Some(_), Some(sender)) = (field("id"), field("iv"), field("ciphertext"), field("sender")) else {
            return self.refuse(peer, Refusal::Frame(SyncError::Malformed));
        };
        if sender == self.own {
            return self.refuse(peer, Refusal::Frame(SyncError::OwnEcho));
        }
        // 1530 (S17): the sender is the peer this room was laid for.
        if sender != peer {
            return self.refuse(peer, Refusal::Frame(SyncError::WrongPeer));
        }
        let clear_ob = field("ob").map(str::to_string);
        let id = id.to_string();
        if let Some(first) = self.seen.get(&id).cloned() {
            // Already handled: acknowledge again so the resends stop — but only
            // for the `ob` the first, opened copy was bound to.
            if let Some(ob) = clear_ob.as_deref() {
                if first.ob.as_deref() == Some(ob) {
                    self.send_ack(ob, peer, first.sealed);
                }
            }
            return self.refuse(peer, Refusal::Repeat);
        }
        let mut r = device_sync::open_envelope(&self.key, None, &self.own, peer, raw);
        if r.as_ref().err() == Some(&SyncError::DoesNotOpen) && self.prev_usable(now) {
            r = device_sync::open_envelope(&self.key, self.prev.as_ref(), &self.own, peer, raw);
        }
        let opened = match r {
            Ok(o) => o,
            Err(SyncError::DoesNotOpen) => {
                // Not opened → no receipt; counted (662p).
                self.note_decrypt_failure(peer, now);
                return self.refuse(peer, Refusal::Frame(SyncError::DoesNotOpen));
            }
            Err(SyncError::Binding) => {
                // It opened, so the key is right; the clear fields were moved.
                self.note_decrypt_success(peer);
                self.diag("envelope binding mismatch (dropped)", format!("from={peer}"));
                return self.refuse(peer, Refusal::Frame(SyncError::Binding));
            }
            Err(e) => return self.refuse(peer, Refusal::Frame(e)),
        };
        self.note_decrypt_success(peer);
        if opened.bound {
            self.note_sealed_peer(peer);
        }
        let mut event = Value::Object(opened.event);
        clock::clamp_future_timestamps(&mut event, now);
        let kind = event.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        self.diag("received", format!("kind={kind} from={peer}"));
        if is_snapshot_event(&event) {
            self.mark_initial_received();
        }
        self.remember_seen(&opened.id, opened.ob.as_deref(), opened.bound, now);
        if let Some(ob) = opened.ob.as_deref().filter(|o| !o.is_empty()) {
            self.send_ack(ob, peer, opened.bound);
        }
        self.push(Output::Event { from: opened.sender, event });
    }
}
