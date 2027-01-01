//! The own-device sync's records beside its outbox (card 2 „Geräte", card
//! 4.49; 2943, 662p, 483g/634a/1131a, 710e, 3644), moved into the core from
//! `src/app/lib/device-sync.ts`, `device-sync-tombstones.ts` and
//! `device-sync-clock.ts` (3642o, card 2 rest part 7, 3996b) — a face over
//! the sync engine's own pieces (`transport::sync::{tombstones, clock,
//! memory}`, 3642l), so the web and the native apps keep one set of rules:
//!
//! * the deletion notes `aregoland_sync_tombstones` (mark, mark many in one
//!   write (4030), clear, export,
//!   merge with the future clamp and the allowed pots, the sweep: 180 days,
//!   delivery notes 14 days and 1,500) and the resurrection question every
//!   received record asks — read through a parse cache keyed by the stored
//!   text (3644);
//! * the outbox `aregoland_device_sync_outbox` (3996d, over the engine's
//!   `outbox.rs`): transient events, the dedupe key, the 200 cap, the parse
//!   cache of 3660 and the write-behind of 3718 — the first change into an
//!   empty outbox is written at once, later ones wait in memory until the
//!   web's two-second timer or the page going away flushes them; every read
//!   sees the waiting list; a store changed from outside while a write
//!   waits wins (the answer says so, the web drops its timer);
//! * the sync key and its sent forms (3996e, over `formats::device_sync`):
//!   the key derived from the account secret (and the channel id from the
//!   anchor) held here, the previous key read-only while the grace of part
//!   `secret` stands and dropped when it ends; the envelope sealed with the
//!   id and IV the web draws, opened with its binding checked (the plaintext
//!   handed back as text, so the event keeps its order); the sealed receipt
//!   built and opened for exactly this pair;
//! * the mesh's pieces (3996k, over `transport::sync::mesh`): a frame longer
//!   than CHUNK_SIZE split into `{__dsc, i, n, d}` under the id the web drew,
//!   and a received text read as a piece and held per pair room until its
//!   frame is whole — with the guards of 2943/3642at (whole numbers, the
//!   total, 32 unfinished frames, the 60-second staleness, repeats once);
//! * the future clamp of a received event's `ts`/`updatedAt` (710e): the
//!   paths to set, so the web changes its object in place as before;
//! * the replay memory `aregoland_device_sync_seen` (2,000 rows, newest
//!   last) and the sealed-receipt peers `aregoland_device_sync_sealed_peers`
//!   (64), both this run's memory loaded once from the store;
//! * the known own devices `aregoland_device_sync_known_devices` and their
//!   reconcile with the registry's answer (only an answer listing this
//!   device counts, 1131a — the caller hands in only such an answer);
//! * who of the own siblings is woken now and the kept heal counts
//!   `aregoland_device_sync_heal_wakes` (5985b, over `transport::sync::wake`,
//!   the same rules the engine follows): the manager's state handed in and
//!   back, the kept counts as their stored text;
//! * the per-peer throttles (snapshot ask 60 s, restore offer 20 s, recent
//!   send 5 s), the way-back fetch's retry (90 s), the reseed (60 s, hidden
//!   5 min) and the heal tick's period (5985c, over `transport::sync::pace`,
//!   the gates the engine follows too);
//! * the start caps of a freshly paired device (5985d, over
//!   `transport::sync::initial`): the first-snapshot marker's text, the 40
//!   asks per meeting phase, the start retry (2 s, 12 times, pairing only);
//! * what one frame from the line is and whether it is taken, and the
//!   receipt's form (5985e, over `transport::sync::receive`): the rotation
//!   handshake, the sealed receipt (S17), the clear one with the downgrade
//!   guard, a repeat and its receipt, an envelope to open;
//! * a sibling link's direct try and its frames (5985f, over
//!   `transport::sync::mesh`, the rules the core's `Mesh` follows too): wait
//!   while ICE checks or an offer is younger than 20 s, the smaller id
//!   offers, the relay after 2 tries, a frame whole up to 48,000 units, the
//!   relay's pause between pieces (25 ms, 60 ms past 64), the 10 s retry;
//! * a pot's own rules (5985g, over `transport::sync::pot`): newer wins and
//!   a tie keeps what is here, the announce mark of an own entry (FNV-1a over
//!   UTF-16), and which of a child's Nest's seen stamps count and when the own
//!   copy is strictly newer;
//! * the chat mirror's rules (5985h, over `transport::sync::mirror`): where
//!   a mirrored message lands (canonical, the contact, as it came), the
//!   further identity of a room, a hidden identity's peer, an incoming call
//!   not mirrored, a known message only filling its bytes, media live only;
//! * the deletion notes that travel while a hidden identity keeps ids at
//!   home (5985v, 3301 H5b): the ids the platform's matcher named and a pot
//!   left empty are left out, the order stays;
//! * the proven decrypt failures `aregoland_device_sync_broken` (662p):
//!   three in a row without a success, then the failure is stored; a stored
//!   one only touches `lastAt` once a minute; a readable envelope heals it;
//!   the registry prunes a removed device's entry; the summary.
//!
//! **Start module** (card 0.134.5): the device sync starts at boot, and
//! nineteen modules ask the deletion notes synchronously from the first
//! screen (contacts, calendar, tasks, world, houses).
//!
//! What stays on the web: the WebRTC mesh, the timers (the seen memory's
//! 1.5-second write, the heal tick), the registry fetch, the diagnostics
//! lines, the toast and the events.

use std::cell::RefCell;
use std::collections::HashMap;

use serde_json::{json, Value};

use crate::doors::keys;
use crate::jsv::jv::{lossy, num_value, Jv};
use crate::jsv::wire::Members;
use crate::transport::sync::clock::{clamp_future_ms, MAX_FUTURE_SKEW_MS};
use crate::crypto;
use crate::formats::device_sync::{self as ds, SyncError, SyncKey};
use crate::transport::sync::json::{iso, parse_iso};
use crate::transport::sync::mesh::{self, Piece, Pieces};
use crate::transport::sync::outbox::{is_transient, outbox_key, parse as parse_outbox, stored_text, OutboxItem, CAP as OUTBOX_CAP};
use crate::transport::sync::memory::{load_broken, load_known, save_broken, string_array, Broken, SealedPeers, SeenMemory};
use crate::transport::sync::tombstones::{bundle_json, travelling, Tombstones};
use crate::transport::sync::history::{drop_peer_seq, peer_seq_of, raise_peer_seq, History};
use crate::transport::sync::incoming::{self, Outcome};
use crate::transport::sync::initial;
use crate::transport::sync::pace;
use crate::transport::sync::mirror::{self, IdentitySide, MirrorRoom, RoomPart};
use crate::transport::sync::pot;
use crate::transport::sync::receive;
use crate::transport::sync::wake;
use crate::viewmodel::{Context, CoreError};

/// Failures in a row (without one success) that prove a broken channel.
pub const DECRYPT_FAIL_THRESHOLD: u32 = 3;
/// A stored failure's `lastAt` is written at most this often.
pub const SYNC_BROKEN_TOUCH_MS: i64 = 60_000;
/// How deep the future clamp walks into an event.
const CLAMP_DEPTH: usize = 6;

/// This run's memory of the sync records (one manager per page).
#[derive(Default)]
pub struct Sync {
    seen: RefCell<Option<SeenMemory>>,
    sealed: RefCell<Option<SealedPeers>>,
    fail_counts: HashMap<String, u32>,
    touch_at: HashMap<String, i64>,
    /// The outbox between two writes (module memory on the web: a new sync
    /// manager does not reset it).
    outbox: OutboxMem,
    /// The sync key of this run and the previous one (read-only, the grace).
    key: Option<SyncKey>,
    prev_key: Option<SyncKey>,
    /// The mesh's unfinished pieced frames per pair room (3996k; the room,
    /// not the peer: the Nest's second mesh meets the same devices).
    pieces: HashMap<String, Pieces>,
    /// The sync engine's change history (4928c): module state of
    /// `sync-engine.ts`, so a new manager does not reset it.
    history: RefCell<History>,
    /// 869: when each sibling was last served a reconnect offer (module
    /// state of `sync-engine.ts`, kept across a new manager).
    offer_served: HashMap<String, i64>,
    /// 4928g, module state of `sync-engine.ts`: the calls for unregistered
    /// pots already said (`call|pot`), the value each value pot sent last,
    /// and while a sibling's value is applied the one before it.
    missing_said: std::collections::HashSet<String>,
    last_value: HashMap<String, String>,
    value_before: HashMap<String, Option<String>>,
}

/// `parsed` (3660) and `waiting` (3718) of `device-sync-outbox.ts`.
#[derive(Default)]
struct OutboxMem {
    parsed: Option<(String, Vec<OutboxItem>)>,
    /// The stored text the waiting list was derived from, and the list.
    waiting: Option<(String, Vec<OutboxItem>)>,
    /// Counts every change of the list a read hands out, so the web keeps
    /// its parsed copy while nothing changed (3660: a read crossing the
    /// border as text would be a parse of the whole outbox again).
    gen: u64,
    /// 6373: the store's stamp of the outbox text when [`Self::load`] last
    /// saw it match this state (`parsed`, or the waiting list's base), as the
    /// delivery queue does (5522). Each enqueue and each receipt read the
    /// whole stored text into the core only to compare it: on kind ~190 times
    /// (23 M characters) a minute in the catch-up after a start.
    fresh_at: Option<u64>,
}

impl std::fmt::Debug for Sync {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Sync").field("fail_counts", &self.fail_counts).finish_non_exhaustive()
    }
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `tombstonedAt(pot, id)`.
    TombstonedAt { pot: String, id: String },
    /// TS `isResurrection(pot, id, recordTsMs)`.
    Resurrection { pot: String, id: String, ts: f64 },
    /// TS `exportTombstones(pots)`: the bundle as JSON text.
    Export { pots: Vec<String> },
    /// 7179: the notes while a change waits, for the cards module's store door
    /// (`app-core.ts`): `null` when nothing waits, else `{gen, text}` — without
    /// `text` while `have` is the current number.
    NotesWaiting { have: Option<f64> },
    /// 5985v (3301 H5b): the notes of `pots` that travel — those whose
    /// (pot, id) the platform's hidden-identity matcher named in `home` are
    /// left out, a pot left empty too; the bundle as JSON text.
    Travelling { pots: Vec<String>, home: Vec<(String, String)> },
    /// TS `clampFutureMs(ms, now)`.
    ClampMs { ms: f64, now: Option<f64> },
    /// TS `clampFutureTimestamps(value)`: `{now, paths}` — every path whose
    /// value becomes `now` (the ISO text of the core's clock).
    ClampPaths { value: Jv },
    /// TS `loadOwnLinkedDeviceIds` (`dedupe` false) or the manager's
    /// `loadKnownDevices` (`dedupe` true, a `Set`).
    Known { dedupe: bool },
    /// The manager's `seenMap().get(id)`: `{ob, sealed, at}` or `null`.
    Seen { id: String },
    /// The manager's `isSealedPeer(id)`.
    SealedPeer { id: String },
    /// TS `loadSyncDecryptFailure`.
    Failure,
    /// How often the deletion notes were parsed in this run (3644).
    TombstoneParses,
    /// `encodeEnvelope`: the wire text, sealed with the held key and the id
    /// and IV (hex) the web drew; `null` without a key.
    Envelope { sender: String, event: String, id: String, ob: Option<String>, iv: String },
    /// `sendAck` (sealed): the receipt's wire text, `null` without a key.
    Ack { own: String, to: String, ob: String, iv: String },
    /// `sendOnLink`: `null` for a frame that goes whole, else its pieces
    /// (texts) under the frame id the web drew.
    Pieces { raw: String, id: String },
    /// 4928c, the change history: `{seq, start, full, rows}` — `full` as
    /// `since === null || since < start` (`since` as the request carried it,
    /// `None` = not there), and when not full the rows newer than `since`,
    /// each `{pot, id, c, d, o}` (`c` = `c ?? s`, `d` = `d ?? null`, `o`
    /// left out when the row has none).
    HistorySince { since: Option<Value> },
    /// The rows' writer names of one pot: `{id: o}`.
    HistoryOrigins { pot: String },
    /// `changedAtOf(pot, id)`.
    ChangedAt { pot: String, id: String },
    /// `changedAtOf` for many entries of one pot, in their order.
    ChangedAtMany { pot: String, ids: Vec<String> },
    /// `loadPeerSeq()[peer] ?? null`.
    PeerSeq { peer: String },
    /// 4928s, a sibling's entry before its pot is asked: `{go: true}`, or
    /// `{outcome, why}` (unknown pot, no id, a deletion note newer than `ts`).
    EntryPlan { pot: String, known: bool, id: Option<String>, ts: f64 },
    /// `pruneTombstonedLocals`: the positions of the pot's entries (`[id, ts]`
    /// in the pot's order, `""` for none) a deletion note now covers.
    PruneIds { pot: String, items: Vec<(String, f64)> },
    /// `missedText`: `[[key, n], …]` as one line.
    MissedText { entries: Vec<(String, f64)> },
    /// 5985b, `wakeOwnDevices`: who of the own siblings is woken now
    /// (`transport::sync::wake::plan`); the manager's state in and out.
    WakePlan { known: Vec<String>, own: String, now: f64, sent_at: Vec<f64>, wake_at: HashMap<String, f64>, heal: bool, heal_text: Option<String>, key: bool, timer: bool },
    /// 5985b, `dropHealCount`: `{healText, save}` after a meeting.
    HealDrop { text: String, peer: String, now: f64 },
    /// 5985c, the per-peer throttles (`transport::sync::pace`): may the
    /// gate go now (`last`: the last one, 0 for never); for `sent`, is the
    /// send at `last` still recent?
    Pace { gate: pace::Gate, last: f64, now: f64 },
    /// 5985c: the heal tick's period.
    HealTickMs,
    /// 5985d (`transport::sync::initial`): may the first snapshot be asked
    /// again (`asks` so far in this phase)?
    InitialMayAsk { asks: f64 },
    /// 5985d: the start retry's delay, or `null` (not pairing, armed, cap).
    StartRetry { pairing: bool, armed: bool, count: f64 },
    /// 5985d: is the first-snapshot marker set (its stored text)?
    InitialMarked { text: Option<String> },
    /// 5985d: the marker's text as the pairing flow stores it.
    InitialMark,
    /// 5985e (`transport::sync::receive`): what one frame from the line's
    /// peer is and whether it is taken; the replay memory and the sealed
    /// peers are read here. `inflight`: the ids being opened now.
    FrameAdmit { raw: String, from: String, own: Option<String>, has_key: bool, inflight: Vec<String> },
    /// 5985e: the receipt's form for `ob`.
    ReceiptPlan { own: Option<String>, line: bool, ob: String, sealed: bool, has_key: bool },
    /// 5985f (`transport::sync::mesh`): one direct try of a sibling's link —
    /// the peer connection's state, the time since its offer, the tries so
    /// far, whether the link is connected and the two device ids.
    MeshAttempt { cs: Option<String>, waited: f64, attempts: f64, connected: bool, own: String, peer: String },
    /// 5985f: does a frame of `len` UTF-16 units go whole?
    MeshWhole { len: f64 },
    /// 5985f: the relay's pause between two pieces of a frame of `total`.
    MeshGap { total: f64 },
    /// 5985f: the direct retry's period.
    MeshRetryMs,
    /// 5985g (`transport::sync::pot`): does a pot keep the entry it holds
    /// (`have`) over the incoming one (`came`), the stamps in ms?
    PotKeepsOwn { have: f64, came: f64 },
    /// 5985g: `{send, mark}` for an own entry's text against the kept mark.
    AnnounceMark { text: String, kept: Option<String> },
    /// 5985g: does a seen stamp from a child's Nest count?
    SeenUsable { at: Option<Value> },
    /// 5985g: is the own copy's stamp (`null`: it does not read) strictly newer?
    OwnIsNewer { mine: Option<f64>, at: f64 },
    /// 5985h (`transport::sync::mirror`): where a mirrored pair room lands —
    /// `{as: "asIs"|"canon"}` or `{as: "contact", contact}`.
    MirrorRoom { room: String, me: Option<String>, own: Vec<String>, parts: Vec<RoomPart> },
    /// 5985h: the further identity a pair room belongs to, or `null`.
    IdentityOwner { room: String, page: Option<String>, sides: Vec<IdentitySide> },
    /// 5985h: the peer of a hidden identity's mirrored room, or `null`.
    IdentityRoom { room: String, mine: Option<String>, devices: Vec<String> },
    /// 5985h: is a message mirrored (`type` / `sender` as given, absent = undefined)?
    MirrorsMessage { kind: Option<String>, sender: Option<String> },
    /// 5985h: does a known message fill its bytes?
    MirrorFill { persistable: bool, has_bytes: bool },
    /// 5985h: does an item travel only live (`media`: `null` = no `mediaId`)?
    MirrorLiveOnly { media: Option<bool>, has_bytes: bool },
    /// 4928e, `buildFullState` / the full `exportChangesSince`: per pot (in
    /// the platform's order, `{pot, ids, home}`) which entries go — `keep` (positions),
    /// `changedAt` (`[[id, at]]` in their order), `origins` (one per kept
    /// entry, when asked) — and `maxSeq`. `restore`: the reconnect choice as
    /// JSON text; `needId`: an entry without id stays out (the export).
    FullPlan { restore: Option<String>, need_id: bool, origins: bool, pots: Vec<Value> },
    /// `buildStateSince` / the delta `exportChangesSince`: the history's rows
    /// newer than `since`, each matched with the pot's entry (`pots`:
    /// `{pot: {ids, home}}`, only the pots that are known and not held back by
    /// the Nest; `rowHome`: per row, whether its id stays here) — `picks`
    /// (`{row, pot, id, o?, item, c}` or `{row, pot, id, at}` for a removal
    /// with evidence) and `touched` (the pots whose rows were looked at).
    DeltaPlan { since: Option<Value>, pots: Value, row_home: Vec<bool> },
    /// 4928f, `applyState` before the pots are asked: whether the sender is a
    /// sibling (not the cloud, not the Nest), and per pot (`{pot, known, ids |
    /// n, changedAt}`) either `{missed}` (an unknown pot the reconnect choice
    /// did not decide whole) or per entry `{drop, at}` (held back by the
    /// choice; the sender's change time).
    StatePlan { from: String, full: bool, pots: Vec<Value> },
    /// `buildRestoreOffer`: per pot (`{pot, sizes, ats}`) `[pot, {n, bytes,
    /// oldest?, newest?}]` for the pots that hold entries.
    RestoreOffer { pots: Vec<Value> },
    /// 4928g, `announcePotChanges` after a bulk change: per pot (`{pot,
    /// value, rows: [[id | null, was, ts]]}`, `was` 0 = not in the snapshot,
    /// 1 = other there, 2 = the same) per row `"skip"`, `"send"`, `"value"`
    /// (a value pot's change) or `"keep"` (new, but a deletion note covers it:
    /// removed again, not sent).
    AnnouncePlan { pots: Vec<Value> },
    /// 4928g, a value pot's `readState`: the stamp its row travels with, or
    /// `null` for no row (no value and no stamp). `empty`: the value is null.
    ValueRow { key: String, empty: bool },
    /// 4928h, `syncBackfillOnce`: how many of the pot's `len` entries a
    /// backfill announces — `slice(0, cap)`, the cap 300 when none is named.
    BackfillTake { cap: Option<Value>, len: f64 },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `markTombstone(pot, id, deletedAtMs)`; without `at` the core's clock.
    Mark { pot: String, id: String, at: Option<f64> },
    /// TS `markTombstones(pot, ids, deletedAtMs)` (4030): one write for all.
    MarkMany { pot: String, ids: Vec<String>, at: Option<f64> },
    /// TS `clearTombstone(pot, id)`.
    Clear { pot: String, id: String },
    /// TS `mergeTombstones(incoming, allowedPots)`: the effective notes as JSON text.
    Merge { incoming: Option<String>, allowed: Option<Vec<String>> },
    /// 4182: the web's `holdTombstoneWrites` — from now on a changed note
    /// waits for `notesFlush` (its two-second timer, the page going away).
    NotesLater,
    /// 4182: `flushTombstones` — a waiting change written now; `true` when written.
    NotesFlush,
    /// 7179: the cards module stored the waiting notes with its own change.
    NotesTaken,
    /// A new sync manager: this run's memory starts again from the store.
    Forget,
    /// The manager's `rememberSeen(id, ob, sealed)` (in memory; `flushSeen` writes).
    Remember { id: String, ob: Option<String>, sealed: bool },
    /// The manager's `flushSeen`.
    FlushSeen,
    /// The manager's `noteSealedPeer(id)`.
    NoteSealed { id: String },
    /// 4476bx: the kept heal counts (`healText` of `wakePlan` / `healDrop`)
    /// written — for a platform without a store door of its own.
    HealKeep { text: String },
    /// 4476by: the first full state is in (`markInitialSnapshotReceived`): the
    /// marker of a freshly joined device goes.
    InitialDone,
    /// TS `shouldAnnounceOwn(pot, entry)` in one act for a native caller
    /// (4476fd): whether the own entry is new since the last announce; `true`
    /// keeps its mark, the caller sends it then.
    AnnounceOwn { pot: String, text: String },
    /// The registry part of `seedKnownDevices`: `{known, changed, brokenChanged}`.
    Reconcile { me: Option<String>, known: Vec<String>, allowed: Vec<String> },
    /// The manager's `noteDecryptFailure(sender)`: `{count, stored}` with
    /// `stored` `"no"`, `"new"` or `"touched"`.
    Fail { sender: String },
    /// The manager's `noteDecryptSuccess(sender)`: whether a stored failure healed.
    Heal { sender: String },
    /// The manager's `resetDecryptFailureCounters`.
    ResetCounters,
    /// TS `clearSyncDecryptFailure`.
    ClearBroken,
    /// TS `loadDeviceSyncOutbox`: `{items, gen, dropped}` — the list as JSON
    /// text, or `{same: true}` instead of `items` while `have` is the
    /// generation the web already holds.
    OutboxLoad { have: Option<f64> },
    /// TS `enqueueDeviceSyncOutbox(event, id, queuedAt)`: `{id, wait, dropped}`.
    OutboxEnqueue { event: String, id: String, at: f64 },
    /// TS `removeDeviceSyncOutbox(id)`: `{wait, dropped}`.
    OutboxRemove { id: String },
    /// TS `flushDeviceSyncOutbox`: the waiting list written now.
    OutboxFlush,
    /// `deriveSyncMaterial` at the start: the keys held here, `{channelId}`
    /// back; `prev` only while it is another secret than `secret`.
    Keys { eudi: String, secret: String, prev: Option<String> },
    /// The previous key leaves the running sync (1531: the rotation ended).
    DropPrev,
    /// `openEnvelope`'s decrypt and binding: `{result, plain, bound, droppedPrev}`
    /// with `result` `"noKey"`, `"failed"` (no key opens it), `"binding"`
    /// (opened, its `_bind` names another frame) or `"ok"`.
    Open { own: String, from: String, raw: String },
    /// A sealed receipt: the outbox id it clears for this pair, or `null`.
    OpenAck { own: String, from: String, raw: String },
    /// `receiveFrame`: `null` = no piece (it goes up as it came), `{frame}` =
    /// the last piece made it whole, `{held}` / `{dropped}`.
    Piece { room: String, data: String },
    /// `teardownPeer`: the room's unfinished frames go (the sender resends).
    DropPieces { room: String },
    /// 4928c, `recordHistory(pot, id, origin, deleted, changed)`: `{arm}` —
    /// `true` when the platform arms its two-second write timer now.
    HistoryRecord { pot: String, id: String, origin: String, deleted: Option<f64>, changed: Option<Value> },
    /// `flushSyncHistory`.
    HistoryFlush,
    /// The watermark of a sibling raised to `seq` (never lowered).
    PeerSeqRaise { peer: String, seq: f64 },
    /// `fetchAgainAfterRestoreChoice`: every watermark dropped.
    PeerSeqDrop,
    /// 4928s, after the pot's check and write: `{outcome, why, arm}`; an
    /// applied entry clears its deletion note and records its history row.
    EntryDone { pot: String, id: String, origin: String, changed: Option<Value>, accepted: bool, rejected: bool, applied: bool, deferred: bool },
    /// A sibling's removal: `{go: true}` with the deletion note marked, or
    /// `{outcome, why}`. `local_ts`: the local entry's stamp, if it is here.
    /// `at` as given, or `rawAt`: the wire's value, read as
    /// `clampFutureMs(Number(e.at) || Date.now())` at this moment (4928f).
    RemovalStart { pot: String, known: bool, id: Option<String>, at: Option<f64>, raw_at: Option<Value>, local_ts: Option<f64> },
    /// 4928f, after an answer was taken in: `{ev, detail}` (the diagnostics
    /// line) and `complete` (the way back has ended). Misses (`[pot, why]`)
    /// hold the watermark; an answer to an older fetch holds it too;
    /// otherwise a sibling's watermark rises to `maxSeq`.
    StateEnd { from: String, full: bool, answers: Option<Value>, max_seq: Option<Value>, notes_refused: bool, misses: Vec<(String, String)> },
    /// 869: may a reconnect offer be built for this sibling now (one per 10 s)?
    OfferServe { from: String },
    /// After the pot's removal: `{outcome, why, arm}`; an applied one records
    /// its history row with the deletion time.
    RemovalDone { pot: String, id: String, origin: String, at: f64, rejected: bool, removed: bool },
    /// 4928g: a call for a pot nobody registered — the line to say, once per
    /// call and pot (`null` after that).
    Missing { call: String, pot: String },
    /// 4928g, `syncUpsert` / `syncResend` of one entry: `{send: false}` or
    /// `{send: true, updatedAt, at, ts, vol}` (+ `notes`, `arm`). An upsert
    /// clears the deletion note and records its row with `origin` first;
    /// a resend does neither. `hidden`: a hidden identity's entry (sent not).
    Upsert { pot: String, id: Option<String>, stamp: String, hidden: bool, vol: bool, origin: String, resend: bool },
    /// 4928g, `syncRemove` (`many` false: the first id) / `syncRemoveMany`:
    /// the notes marked, the rows recorded with the deletion time, `{sends:
    /// [{id, updatedAt, ts}], notes, arm}` — none for an id that stays here
    /// (`hidden`, per given id). `at`: the deletion time (absent: now).
    Remove { pot: String, ids: Vec<String>, at: Option<Value>, many: bool, origin: String, hidden: Vec<bool> },
    /// 4928g, `syncValueChanged`: `{send: false}` or `{send: true, updatedAt}`
    /// — sent only when `ser` is not what was sent last, and only once the
    /// stamp under `key` reads back as written.
    ValueSend { pot: String, key: String, ser: String },
    /// 4928g: a value pot is wired; `ser` counts as sent. `key`: its stamp
    /// key, refused here when the core does not know it.
    ValueWire { pot: String, key: String, ser: String },
    /// 4928g, a sibling's value before the pot is asked: `{take}` or
    /// `{take: false, deferred}`. `has`: the entry carries a value; `oldest`:
    /// the account-key merge (the oldest creation wins: `cur`, `curAt`,
    /// `incAt`); else by the stamp under `key` (`stampMs`) against `incTs`,
    /// held back while the own value has no stamp and its key is `refused`.
    /// A taken value counts as sent (`ser`) before the pot applies it.
    ValueTake { pot: String, key: String, has: bool, oldest: bool, cur: bool, cur_at: f64, inc_at: f64, stamp_ms: f64, inc_ts: f64, refused: bool, ser: String },
    /// 4928g, after the pot's apply: `{deferred}` — refused (`ok` false): the
    /// last sent value is the one before; else the stamp raised to the
    /// entry's (`updatedAt`, `incTs`; empty: now) unless it is newer already.
    ValueTaken { pot: String, key: String, ok: bool, stamp_ms: f64, updated_at: String, inc_ts: f64 },
    /// 4928h: does the pot's one-time backfill run now? Not once its marker
    /// lies in the store — a marker only on the shelf does not count (the
    /// run goes again: harmless, the engine dedupes by id).
    BackfillStart { pot: String },
    /// 4928h: the backfill ran — the marker with the time (a refused write:
    /// it runs again next start).
    BackfillDone { pot: String },
    /// 4476hw: entries of a pot this build has no row for came and are passed
    /// over: `true` when that is noted, and then they hold no watermark;
    /// `false` = not noted, they count as missed.
    Pass { pot: String },
    /// 4476hw: the pots this build has a row for. One of them that was passed
    /// over before drops every watermark, so the next question to each sibling
    /// is for the full state and brings what was passed: `true` when one was.
    PassedHere { pots: Vec<String> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "sync question")?;
        let out = match q.as_str() {
            "tombstonedAt" => Query::TombstonedAt { pot: m.string("pot")?, id: m.string("id")? },
            "resurrection" => Query::Resurrection { pot: m.string("pot")?, id: m.string("id")?, ts: js_ms(m.value("ts"), "ts")? },
            "export" => Query::Export { pots: m.strings("pots")? },
            "notesWaiting" => Query::NotesWaiting { have: m.opt_number("have")? },
            "travelling" => Query::Travelling {
                pots: m.strings("pots")?,
                home: m
                    .list("home")?
                    .into_iter()
                    .map(|v| match v {
                        Value::Array(a) if a.len() == 2 => match (a[0].as_str(), a[1].as_str()) {
                            (Some(p), Some(i)) => Ok((p.to_string(), i.to_string())),
                            _ => Err("sync: a home pair holds no texts".to_string()),
                        },
                        _ => Err("sync: a home entry is no [pot, id]".to_string()),
                    })
                    .collect::<Result<_, String>>()?,
            },
            "clampMs" => Query::ClampMs {
                ms: js_ms(m.value("ms"), "ms")?,
                now: match m.value("now") {
                    None | Some(Value::Null) => None,
                    v => Some(js_ms(v, "now")?),
                },
            },
            "clampPaths" => Query::ClampPaths { value: Jv::parse(&m.string("value")?).ok_or("sync: `value` is no JSON text")? },
            "known" => Query::Known { dedupe: m.bool("dedupe")? },
            "seen" => Query::Seen { id: m.string("id")? },
            "sealedPeer" => Query::SealedPeer { id: m.string("id")? },
            "failure" => Query::Failure,
            "tombstoneParses" => Query::TombstoneParses,
            "envelope" => Query::Envelope { sender: m.string("sender")?, event: m.string("event")?, id: m.string("id")?, ob: m.opt_string("ob")?, iv: m.string("iv")? },
            "pieces" => Query::Pieces { raw: m.string("raw")?, id: m.string("id")? },
            "ack" => Query::Ack { own: m.string("own")?, to: m.string("to")?, ob: m.string("ob")?, iv: m.string("iv")? },
            "historySince" => Query::HistorySince { since: m.opt_value("since")? },
            "historyOrigins" => Query::HistoryOrigins { pot: m.string("pot")? },
            "changedAt" => Query::ChangedAt { pot: m.string("pot")?, id: m.string("id")? },
            "changedAtMany" => Query::ChangedAtMany { pot: m.string("pot")?, ids: m.strings("ids")? },
            "peerSeq" => Query::PeerSeq { peer: m.string("peer")? },
            "entryPlan" => Query::EntryPlan { pot: m.string("pot")?, known: m.bool("known")?, id: m.opt_string("id")?, ts: m.number("ts")? },
            "pruneIds" => Query::PruneIds {
                pot: m.string("pot")?,
                items: m
                    .list("items")?
                    .into_iter()
                    .map(|v| match v {
                        Value::Array(a) if a.len() == 2 => Ok((a[0].as_str().ok_or("sync: an item's id is no text")?.to_string(), a[1].as_f64().ok_or("sync: an item's stamp is no number")?)),
                        _ => Err("sync: an item is no [id, ts]".to_string()),
                    })
                    .collect::<Result<_, String>>()?,
            },
            "fullPlan" => Query::FullPlan { restore: m.opt_string("restore")?, need_id: m.bool("needId")?, origins: m.bool("origins")?, pots: m.list("pots")? },
            "deltaPlan" => Query::DeltaPlan {
                since: m.opt_value("since")?,
                pots: m.required("pots")?,
                row_home: m.list("rowHome")?.into_iter().map(|v| v.as_bool().ok_or("sync: rowHome holds booleans")).collect::<Result<_, _>>()?,
            },
            "restoreOffer" => Query::RestoreOffer { pots: m.list("pots")? },
            "announcePlan" => Query::AnnouncePlan { pots: m.list("pots")? },
            "valueRow" => Query::ValueRow { key: m.string("key")?, empty: m.bool("empty")? },
            "backfillTake" => Query::BackfillTake { cap: m.opt_value("cap")?, len: m.number("len")? },
            "statePlan" => Query::StatePlan { from: m.string("from")?, full: m.bool("full")?, pots: m.list("pots")? },
            "missedText" => Query::MissedText {
                entries: m
                    .list("entries")?
                    .into_iter()
                    .map(|v| match v {
                        Value::Array(a) if a.len() == 2 => Ok((a[0].as_str().ok_or("sync: a missed key is no text")?.to_string(), a[1].as_f64().ok_or("sync: a missed count is no number")?)),
                        _ => Err("sync: a missed entry is no [key, n]".to_string()),
                    })
                    .collect::<Result<_, String>>()?,
            },
            "wakePlan" => Query::WakePlan {
                known: m.strings("known")?,
                own: m.string("own")?,
                now: m.number("now")?,
                sent_at: m.list("sentAt")?.into_iter().map(|v| v.as_f64().ok_or("sync: sentAt holds numbers")).collect::<Result<_, _>>()?,
                wake_at: match m.required("wakeAt")? {
                    Value::Object(o) => o.into_iter().map(|(k, v)| Ok((k, v.as_f64().ok_or("sync: wakeAt holds numbers")?))).collect::<Result<_, String>>()?,
                    _ => return Err("sync: wakeAt is no object".to_string()),
                },
                heal: m.bool("heal")?,
                heal_text: m.opt_string("healText")?,
                key: m.bool("key")?,
                timer: m.bool("timer")?,
            },
            "pace" => Query::Pace {
                gate: pace::Gate::parse(&m.string("gate")?).ok_or("sync: unknown pace gate")?,
                last: m.number("last")?,
                now: m.number("now")?,
            },
            "healTickMs" => Query::HealTickMs,
            "initialMayAsk" => Query::InitialMayAsk { asks: m.number("asks")? },
            "startRetry" => Query::StartRetry { pairing: m.bool("pairing")?, armed: m.bool("armed")?, count: m.number("count")? },
            "initialMarked" => Query::InitialMarked { text: m.opt_string("text")? },
            "initialMark" => Query::InitialMark,
            "frameAdmit" => Query::FrameAdmit {
                raw: m.string("raw")?,
                from: m.string("from")?,
                own: m.opt_string("own")?,
                has_key: m.bool("hasKey")?,
                inflight: m.strings("inflight")?,
            },
            "receiptPlan" => Query::ReceiptPlan {
                own: m.opt_string("own")?,
                line: m.bool("line")?,
                ob: m.string("ob")?,
                sealed: m.bool("sealed")?,
                has_key: m.bool("hasKey")?,
            },
            "meshAttempt" => Query::MeshAttempt {
                cs: m.opt_string("cs")?,
                waited: m.number("waited")?,
                attempts: m.number("attempts")?,
                connected: m.bool("connected")?,
                own: m.string("own")?,
                peer: m.string("peer")?,
            },
            "meshWhole" => Query::MeshWhole { len: m.number("len")? },
            "meshGap" => Query::MeshGap { total: m.number("total")? },
            "meshRetryMs" => Query::MeshRetryMs,
            "potKeepsOwn" => Query::PotKeepsOwn { have: m.number("have")?, came: m.number("came")? },
            "announceMark" => Query::AnnounceMark { text: m.string("text")?, kept: m.opt_string("kept")? },
            "seenUsable" => Query::SeenUsable { at: m.value("at") },
            "ownIsNewer" => Query::OwnIsNewer { mine: m.opt_number("mine")?, at: m.number("at")? },
            "mirrorRoom" => Query::MirrorRoom {
                room: m.string("room")?,
                me: m.opt_string("me")?,
                own: m.strings("own")?,
                parts: m
                    .list("parts")?
                    .into_iter()
                    .map(|v| {
                        let mut p = Members::object(v, "sync mirror part")?;
                        let part = RoomPart { known: p.opt_string("known")?, contact: p.bool("contact")?, child: p.bool("child")? };
                        p.done()?;
                        Ok(part)
                    })
                    .collect::<Result<_, String>>()?,
            },
            "identityOwner" => Query::IdentityOwner {
                room: m.string("room")?,
                page: m.opt_string("page")?,
                sides: m
                    .list("sides")?
                    .into_iter()
                    .map(|v| {
                        let mut p = Members::object(v, "sync identity side")?;
                        let side = IdentitySide { further: p.opt_string("further")?, listed: p.opt_string("listed")? };
                        p.done()?;
                        Ok(side)
                    })
                    .collect::<Result<_, String>>()?,
            },
            "identityRoom" => Query::IdentityRoom { room: m.string("room")?, mine: m.opt_string("mine")?, devices: m.strings("devices")? },
            "mirrorsMessage" => {
                let text = |v: Option<Value>| match v {
                    Some(Value::String(s)) => Some(s),
                    _ => None,
                };
                Query::MirrorsMessage { kind: text(m.value("type")), sender: text(m.value("sender")) }
            }
            "mirrorFill" => Query::MirrorFill { persistable: m.bool("persistable")?, has_bytes: m.bool("hasBytes")? },
            "mirrorLiveOnly" => Query::MirrorLiveOnly {
                media: match m.value("media") {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(b),
                    Some(_) => return Err("sync question: `media` is no boolean".to_string()),
                },
                has_bytes: m.bool("hasBytes")?,
            },
            "healDrop" => Query::HealDrop { text: m.string("text")?, peer: m.string("peer")?, now: m.number("now")? },
            other => return Err(format!("sync question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "sync action")?;
        let out = match op.as_str() {
            "mark" => Action::Mark { pot: m.string("pot")?, id: m.string("id")?, at: opt_js_ms(m.value("at"), "at")? },
            "markMany" => Action::MarkMany { pot: m.string("pot")?, ids: m.strings("ids")?, at: opt_js_ms(m.value("at"), "at")? },
            "clear" => Action::Clear { pot: m.string("pot")?, id: m.string("id")? },
            "merge" => Action::Merge {
                incoming: m.opt_string("incoming")?,
                allowed: match m.opt_value("allowed")? {
                    Some(Value::Null) | None => None,
                    Some(Value::Array(a)) => Some(a.into_iter().map(|v| v.as_str().map(str::to_string).ok_or("sync: an allowed pot is no text")).collect::<Result<_, _>>()?),
                    Some(_) => return Err("sync: `allowed` is no list".into()),
                },
            },
            "notesLater" => Action::NotesLater,
            "notesFlush" => Action::NotesFlush,
            "notesTaken" => Action::NotesTaken,
            "forget" => Action::Forget,
            "remember" => Action::Remember { id: m.string("id")?, ob: m.opt_string("ob")?, sealed: m.bool("sealed")? },
            "flushSeen" => Action::FlushSeen,
            "noteSealed" => Action::NoteSealed { id: m.string("id")? },
            "healKeep" => Action::HealKeep { text: m.string("text")? },
            "initialDone" => Action::InitialDone,
            "announceOwn" => Action::AnnounceOwn { pot: m.string("pot")?, text: m.string("text")? },
            "reconcile" => Action::Reconcile { me: m.opt_string("me")?, known: m.strings("known")?, allowed: m.strings("allowed")? },
            "fail" => Action::Fail { sender: m.string("sender")? },
            "heal" => Action::Heal { sender: m.string("sender")? },
            "resetCounters" => Action::ResetCounters,
            "clearBroken" => Action::ClearBroken,
            "outboxLoad" => Action::OutboxLoad { have: m.opt_number("have")? },
            "outboxEnqueue" => Action::OutboxEnqueue { event: m.string("event")?, id: m.string("id")?, at: m.number("at")? },
            "outboxRemove" => Action::OutboxRemove { id: m.string("id")? },
            "outboxFlush" => Action::OutboxFlush,
            "keys" => Action::Keys { eudi: m.string("eudi")?, secret: m.string("secret")?, prev: m.opt_string("prev")? },
            "dropPrev" => Action::DropPrev,
            "open" => Action::Open { own: m.string("own")?, from: m.string("from")?, raw: m.string("raw")? },
            "piece" => Action::Piece { room: m.string("room")?, data: m.string("data")? },
            "dropPieces" => Action::DropPieces { room: m.string("room")? },
            "openAck" => Action::OpenAck { own: m.string("own")?, from: m.string("from")?, raw: m.string("raw")? },
            "historyRecord" => Action::HistoryRecord {
                pot: m.string("pot")?,
                id: m.string("id")?,
                origin: m.string("origin")?,
                deleted: m.opt_number("deleted")?,
                changed: m.opt_value("changed")?,
            },
            "historyFlush" => Action::HistoryFlush,
            "peerSeqRaise" => Action::PeerSeqRaise { peer: m.string("peer")?, seq: m.number("seq")? },
            "peerSeqDrop" => Action::PeerSeqDrop,
            "entryDone" => Action::EntryDone {
                pot: m.string("pot")?,
                id: m.string("id")?,
                origin: m.string("origin")?,
                changed: m.opt_value("changed")?,
                accepted: m.bool("accepted")?,
                rejected: m.bool("rejected")?,
                applied: m.bool("applied")?,
                deferred: m.bool("deferred")?,
            },
            "removalStart" => Action::RemovalStart { pot: m.string("pot")?, known: m.bool("known")?, id: m.opt_string("id")?, at: m.opt_number("at")?, raw_at: m.opt_value("rawAt")?, local_ts: m.opt_number("localTs")? },
            "stateEnd" => Action::StateEnd {
                from: m.string("from")?,
                full: m.bool("full")?,
                answers: m.opt_value("answers")?,
                max_seq: m.opt_value("maxSeq")?,
                notes_refused: m.bool("notesRefused")?,
                misses: m
                    .list("misses")?
                    .into_iter()
                    .map(|v| match v {
                        Value::Array(a) if a.len() == 2 => Ok((a[0].as_str().ok_or("sync: a miss's pot is no text")?.to_string(), a[1].as_str().ok_or("sync: a miss's reason is no text")?.to_string())),
                        _ => Err("sync: a miss is no [pot, why]".to_string()),
                    })
                    .collect::<Result<_, String>>()?,
            },
            "offerServe" => Action::OfferServe { from: m.string("from")? },
            "removalDone" => Action::RemovalDone { pot: m.string("pot")?, id: m.string("id")?, origin: m.string("origin")?, at: m.number("at")?, rejected: m.bool("rejected")?, removed: m.bool("removed")? },
            "missing" => Action::Missing { call: m.string("call")?, pot: m.string("pot")? },
            "upsert" => Action::Upsert {
                pot: m.string("pot")?,
                id: m.opt_string("id")?,
                stamp: m.string("stamp")?,
                hidden: m.bool("hidden")?,
                vol: m.bool("vol")?,
                origin: m.string("origin")?,
                resend: m.bool("resend")?,
            },
            "remove" => Action::Remove {
                pot: m.string("pot")?,
                ids: m.strings("ids")?,
                at: m.opt_value("at")?,
                many: m.bool("many")?,
                origin: m.string("origin")?,
                hidden: m.list("hidden")?.into_iter().map(|v| v.as_bool().ok_or("sync: hidden holds booleans")).collect::<Result<_, _>>()?,
            },
            "valueSend" => Action::ValueSend { pot: m.string("pot")?, key: m.string("key")?, ser: m.string("ser")? },
            "backfillStart" => Action::BackfillStart { pot: m.string("pot")? },
            "pass" => Action::Pass { pot: m.string("pot")? },
            "passedHere" => Action::PassedHere { pots: m.strings("pots")? },
            "backfillDone" => Action::BackfillDone { pot: m.string("pot")? },
            "valueWire" => Action::ValueWire { pot: m.string("pot")?, key: m.string("key")?, ser: m.string("ser")? },
            "valueTake" => Action::ValueTake {
                pot: m.string("pot")?,
                key: m.string("key")?,
                has: m.bool("has")?,
                oldest: m.bool("oldest")?,
                cur: m.bool("cur")?,
                cur_at: m.number("curAt")?,
                inc_at: m.number("incAt")?,
                stamp_ms: m.number("stampMs")?,
                inc_ts: m.number("incTs")?,
                refused: m.bool("refused")?,
                ser: m.string("ser")?,
            },
            "valueTaken" => Action::ValueTaken { pot: m.string("pot")?, key: m.string("key")?, ok: m.bool("ok")?, stamp_ms: m.number("stampMs")?, updated_at: m.string("updatedAt")?, inc_ts: m.number("incTs")? },
            other => return Err(format!("sync action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Sync {
    fn with_tombstones<R>(&self, cx: &Context, f: impl FnOnce(&Tombstones) -> R) -> R {
        f(&cx.notes)
    }

    fn with_seen<R>(&self, cx: &Context, f: impl FnOnce(&mut SeenMemory) -> R) -> R {
        let mut s = self.seen.borrow_mut();
        f(s.get_or_insert_with(|| SeenMemory::load(cx.store.as_ref())))
    }

    fn with_sealed<R>(&self, cx: &Context, f: impl FnOnce(&mut SealedPeers) -> R) -> R {
        let mut s = self.sealed.borrow_mut();
        f(s.get_or_insert_with(|| SealedPeers::load(cx.store.as_ref())))
    }
}

/// A path step of the future clamp: an array index or a member name.
/// 5985j: a time in ms from the web — a number, or the text JavaScript's
/// `String(n)` gives for one JSON cannot carry (`NaN`, `Infinity`, `-Infinity`).
fn js_ms(v: Option<Value>, k: &str) -> Result<f64, String> {
    match v {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| format!("sync: `{k}` is no number")),
        Some(v @ Value::String(_)) => Ok(crate::js::js_number(&v)),
        Some(_) => Err(format!("sync: `{k}` is no number")),
        None => Err(format!("sync: missing field `{k}`")),
    }
}

/// `js_ms`, absent or `null` as none.
fn opt_js_ms(v: Option<Value>, k: &str) -> Result<Option<f64>, String> {
    match v {
        None | Some(Value::Null) => Ok(None),
        v => js_ms(v, k).map(Some),
    }
}

/// A time answer: a number, or its text when JSON cannot carry it.
fn ms_answer(n: f64) -> Value {
    if n.is_finite() {
        num_value(n)
    } else if n.is_nan() {
        json!("NaN")
    } else if n > 0.0 {
        json!("Infinity")
    } else {
        json!("-Infinity")
    }
}

fn clamp_paths(v: &Jv, depth: usize, max: i64, path: &mut Vec<Value>, out: &mut Vec<Value>) {
    if depth > CLAMP_DEPTH {
        return;
    }
    match v {
        Jv::Arr(items) => {
            for (i, item) in items.iter().enumerate() {
                path.push(json!(i));
                clamp_paths(item, depth + 1, max, path, out);
                path.pop();
            }
        }
        Jv::Obj(o) => {
            for (k, val) in o.iter() {
                match val {
                    Jv::Str(s) if k == "ts" || k == "updatedAt" => {
                        // `Date.parse`: the ISO forms the devices write (other
                        // forms count as unparsable, as everywhere in the core).
                        if parse_iso(&lossy(s)).is_some_and(|t| t > max) {
                            path.push(json!(k));
                            out.push(Value::Array(path.clone()));
                            path.pop();
                        }
                    }
                    Jv::Obj(_) | Jv::Arr(_) => {
                        path.push(json!(k));
                        clamp_paths(val, depth + 1, max, path, out);
                        path.pop();
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

pub fn query(sync: &Sync, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::TombstonedAt { pot, id } => num_value(sync.with_tombstones(cx, |t| t.tombstoned_at(&pot, &id))),
        Query::Resurrection { pot, id, ts } => json!(sync.with_tombstones(cx, |t| t.is_resurrection(&pot, &id, ts))),
        Query::Export { pots } => {
            let pots: Vec<&str> = pots.iter().map(String::as_str).collect();
            json!(bundle_json(&sync.with_tombstones(cx, |t| t.export(&pots))))
        }
        Query::NotesWaiting { have } => match sync.with_tombstones(cx, |t| t.waiting_text(have.map(|n| n as u64))) {
            None => Value::Null,
            Some((gen, None)) => json!({ "gen": gen }),
            Some((gen, Some(text))) => json!({ "gen": gen, "text": text }),
        },
        Query::Travelling { pots, home } => {
            let pots: Vec<&str> = pots.iter().map(String::as_str).collect();
            json!(bundle_json(&travelling(sync.with_tombstones(cx, |t| t.export(&pots)), &home)))
        }
        Query::ClampMs { ms, now } => match now {
            // 5985j: a stamp or a now that is no finite number compares as
            // JavaScript does (`ms > now + skew ? now : ms`) and goes back as text.
            Some(now) if !ms.is_finite() || !now.is_finite() => ms_answer(if ms > now + MAX_FUTURE_SKEW_MS as f64 { now } else { ms }),
            None if !ms.is_finite() => ms_answer(ms),
            now => {
                let now = now.map(|n| n as i64).unwrap_or_else(|| cx.clock.now());
                num_value(clamp_future_ms(ms, now))
            }
        },
        Query::ClampPaths { value } => {
            let now = cx.clock.now();
            let mut out = Vec::new();
            clamp_paths(&value, 0, now + MAX_FUTURE_SKEW_MS, &mut Vec::new(), &mut out);
            json!({ "now": iso(now), "paths": out })
        }
        Query::Known { dedupe } => {
            if dedupe {
                // The manager's load: a missing list is empty; one that is no
                // list (or unreadable) leaves the manager's set as it was (`null`).
                let raw = cx.store.get(&keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
                match raw.as_deref().map(serde_json::from_str::<Value>) {
                    None => json!([]),
                    Some(Ok(Value::Array(_))) => json!(load_known(&cx.store)),
                    Some(_) => Value::Null,
                }
            } else {
                // `loadOwnLinkedDeviceIds`: every string of the stored array, doubles kept.
                let raw = cx.store.get(&keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
                let ids: Vec<String> = match raw.as_deref().map(serde_json::from_str::<Value>) {
                    Some(Ok(Value::Array(a))) => a.into_iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
                    _ => Vec::new(),
                };
                json!(ids)
            }
        }
        Query::Seen { id } => sync.with_seen(cx, |s| match s.get(&id) {
            Some(e) => json!({ "ob": e.ob, "sealed": e.sealed, "at": num_value(e.at) }),
            None => Value::Null,
        }),
        Query::SealedPeer { id } => json!(sync.with_sealed(cx, |s| s.has(&id))),
        Query::TombstoneParses => json!(sync.with_tombstones(cx, |t| t.parses())),
        Query::Envelope { sender, event, id, ob, iv } => {
            let Some(key) = &sync.key else { return Ok(Value::Null) };
            let iv = iv12(&iv)?;
            json!(ds::seal_envelope_with(key, &sender, &event, &id, ob.as_deref(), &iv).map_err(|e| CoreError::Format(format!("sync envelope: {e}")))?)
        }
        Query::Pieces { raw, id } => json!(mesh::split(&raw, &id)),
        Query::HistorySince { since } => {
            let (seq, start, full, rows) = since_rows(sync, cx, &since);
            let rows: Vec<Value> = rows.iter().map(SinceRow::to_value).collect();
            json!({ "seq": num_value(seq), "start": num_value(start), "full": full, "rows": rows })
        }
        Query::FullPlan { restore, need_id, origins, pots } => full_plan(sync, cx, restore.as_deref(), need_id, origins, &pots)?,
        Query::DeltaPlan { since, pots, row_home } => delta_plan(sync, cx, &since, &pots, &row_home)?,
        Query::RestoreOffer { pots } => restore_offer(&pots)?,
        Query::AnnouncePlan { pots } => announce_plan(sync, cx, &pots)?,
        Query::BackfillTake { cap, len } => num_value(backfill_take(cap.as_ref(), len)),
        Query::ValueRow { key, empty } => {
            let at = stamp_text(cx, &key)?;
            // A value cleared on purpose (stamp there, value gone) travels as
            // null — else an old device kept its outdated stand at a full sync.
            if empty && at.is_empty() { Value::Null } else { json!(at) }
        }
        Query::StatePlan { from, full, pots } => state_plan(cx, &from, full, &pots)?,
        Query::HistoryOrigins { pot } => {
            let now = cx.clock.now();
            let mut hist = sync.history.borrow_mut();
            let h = hist.rows(cx.store.as_ref(), now);
            let mut out = serde_json::Map::new();
            for (key, row) in h.entries.iter() {
                let Some((p, id)) = key.split_once('\u{0}') else { continue };
                if p != pot {
                    continue;
                }
                if let Some(o) = row.origin() {
                    out.insert(id.to_string(), o.to_value());
                }
            }
            Value::Object(out)
        }
        Query::ChangedAt { pot, id } => num_value(sync.history.borrow_mut().changed_at(cx.store.as_ref(), cx.clock.now(), &pot, &id)),
        Query::ChangedAtMany { pot, ids } => {
            let now = cx.clock.now();
            let mut hist = sync.history.borrow_mut();
            Value::Array(ids.iter().map(|id| num_value(hist.changed_at(cx.store.as_ref(), now, &pot, id))).collect())
        }
        Query::PeerSeq { peer } => peer_seq_of(cx.store.as_ref(), &peer).to_value(),
        Query::EntryPlan { pot, known, id, ts } => {
            let id = id.unwrap_or_default();
            if incoming::is_former(&pot) {
                return Ok(outcome_json(Outcome::Declined, None));
            }
            match incoming::entry_plan(known, !id.is_empty(), || sync.with_tombstones(cx, |t| t.is_resurrection(&pot, &id, ts))) {
                None => json!({ "go": true }),
                Some(o) => outcome_json(o, None),
            }
        }
        Query::PruneIds { pot, items } => {
            let at: Vec<usize> = sync.with_tombstones(cx, |t| items.iter().enumerate().filter(|(_, (id, ts))| !id.is_empty() && t.is_resurrection(&pot, id, *ts)).map(|(i, _)| i).collect());
            json!(at)
        }
        Query::MissedText { entries } => json!(incoming::missed_text(&entries)),
        Query::WakePlan { known, own, now, sent_at, wake_at, heal, heal_text, key, timer } => wake::plan(&wake::WakeAsk {
            known: &known,
            own: &own,
            now,
            sent_at: &sent_at,
            wake_at: &wake_at,
            heal,
            heal_text: heal_text.as_deref(),
            key,
            timer,
        })
        .to_value(),
        Query::Pace { gate, last, now } => json!(pace::may(gate, last, now)),
        Query::HealTickMs => json!(pace::PERIODIC_HEAL_MS),
        Query::InitialMayAsk { asks } => json!(initial::may_ask(asks)),
        Query::StartRetry { pairing, armed, count } => initial::start_retry(pairing, armed, count).map_or(Value::Null, num_value),
        Query::InitialMarked { text } => json!(initial::marked(text.as_deref())),
        Query::InitialMark => json!(initial::MARK),
        Query::FrameAdmit { raw, from, own, has_key, inflight } => receive::admit(
            &raw,
            &from,
            own.as_deref(),
            has_key,
            &inflight,
            |id| sync.with_seen(cx, |s| s.get(id).map(|e| (e.ob.clone(), e.sealed))),
            |peer| sync.with_sealed(cx, |s| s.has(peer)),
        )
        .to_value(),
        Query::ReceiptPlan { own, line, ob, sealed, has_key } => receive::receipt_plan(own.as_deref(), line, &ob, sealed, has_key),
        Query::MeshAttempt { cs, waited, attempts, connected, own, peer } => match mesh::attempt(cs.as_deref(), waited, attempts, connected, &own, &peer) {
            mesh::Attempt::Wait => json!({ "wait": true }),
            mesh::Attempt::Go { attempts, initiator, relay } => json!({ "wait": false, "attempts": num_value(attempts), "initiator": initiator, "relay": relay }),
        },
        Query::MeshWhole { len } => json!(mesh::whole(len)),
        Query::MeshGap { total } => json!(mesh::gap(total)),
        Query::MeshRetryMs => json!(mesh::DIRECT_RETRY_INTERVAL_MS),
        Query::PotKeepsOwn { have, came } => json!(pot::keeps_own(have, came)),
        Query::AnnounceMark { text, kept } => {
            let (send, mark) = pot::announce_mark(&text, kept.as_deref());
            json!({ "send": send, "mark": mark })
        }
        Query::SeenUsable { at } => json!(pot::seen_usable(at.as_ref())),
        Query::OwnIsNewer { mine, at } => json!(pot::own_is_newer(mine, at)),
        Query::MirrorRoom { room, me, own, parts } => match mirror::mirror_room(&room, me.as_deref(), &own, &parts) {
            MirrorRoom::AsIs => json!({ "as": "asIs" }),
            MirrorRoom::Canon => json!({ "as": "canon" }),
            MirrorRoom::Contact(contact) => json!({ "as": "contact", "contact": contact }),
        },
        Query::IdentityOwner { room, page, sides } => json!(mirror::identity_owner(&room, page.as_deref(), &sides)),
        Query::IdentityRoom { room, mine, devices } => json!(mirror::identity_room(&room, mine.as_deref(), &devices)),
        Query::MirrorsMessage { kind, sender } => json!(mirror::mirrors_message(kind.as_deref(), sender.as_deref())),
        Query::MirrorFill { persistable, has_bytes } => json!(mirror::mirror_fill(persistable, has_bytes)),
        Query::MirrorLiveOnly { media, has_bytes } => json!(mirror::live_only(media, has_bytes)),
        Query::HealDrop { text, peer, now } => {
            let (text, save) = wake::heal_drop(&text, &peer, now);
            json!({ "healText": text, "save": save })
        }
        Query::Ack { own, to, ob, iv } => {
            let Some(key) = &sync.key else { return Ok(Value::Null) };
            let iv = iv12(&iv)?;
            json!(ds::seal_ack_with(key, &own, &to, &ob, &iv).map_err(|e| CoreError::Format(format!("sync receipt: {e}")))?)
        }
        Query::Failure => {
            let map = load_broken(cx.store.as_ref());
            let mut it = map.iter().map(|(_, b)| b);
            match it.next() {
                None => Value::Null,
                Some(first) => {
                    let (mut since, mut last) = (first.since.clone(), first.last_at.clone());
                    for b in map.iter().map(|(_, b)| b) {
                        // ISO texts, compared as JavaScript compares strings.
                        if b.since.encode_utf16().lt(since.encode_utf16()) {
                            since = b.since.clone();
                        }
                        if b.last_at.encode_utf16().gt(last.encode_utf16()) {
                            last = b.last_at.clone();
                        }
                    }
                    json!({ "since": since, "lastAt": last })
                }
            }
        }
    })
}

/// A 12-byte IV the web drew, as hex.
fn iv12(hex: &str) -> Result<[u8; 12], CoreError> {
    let bytes = crypto::hex_decode(hex).map_err(|_| CoreError::Format("sync: the IV is no hex".into()))?;
    bytes.try_into().map_err(|_| CoreError::Format("sync: the IV is not 12 bytes".into()))
}

impl Sync {
    /// The previous key may read only while the grace of part `secret`
    /// stands (`getPrevAccountSecret()`, which may end it); else it leaves.
    fn prev_in_grace(&mut self, cx: &Context) -> (Option<&SyncKey>, bool) {
        if self.prev_key.is_none() {
            return (None, false);
        }
        if super::secret::prev(cx).is_some() {
            (self.prev_key.as_ref(), false)
        } else {
            self.prev_key = None;
            (None, true)
        }
    }
}

impl OutboxMem {
    /// `readLocal(KEY)`: what the store holds, a refused write on the shelf counting.
    fn stored(cx: &Context) -> Option<String> {
        cx.store.get(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    /// `writeLocalList(KEY, items)`: an empty list takes the key away. 6373:
    /// a stored text is remembered as read, with its stamp, so the next
    /// load neither copies it back nor parses it again.
    fn write(&mut self, cx: &Context, items: &[OutboxItem]) {
        let key = &keys::AREGOLAND_DEVICE_SYNC_OUTBOX;
        let (ok, text) = if items.is_empty() {
            (cx.store.remove(key).is_ok(), String::new())
        } else {
            let text = stored_text(items);
            (cx.store.put(key, text.as_bytes()).is_ok(), text)
        };
        if ok {
            self.parsed = Some((text, items.to_vec()));
            self.fresh_at = cx.store.stamp(key);
        } else {
            self.fresh_at = None;
        }
    }

    /// `loadDeviceSyncOutbox`; the flag says whether a waiting list was dropped.
    fn load(&mut self, cx: &Context) -> (Vec<OutboxItem>, bool) {
        // 6373: an unchanged stamp says the stored text is the one last
        // compared — what it gave then stands.
        let stamp = cx.store.stamp(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX);
        if stamp.is_some() && stamp == self.fresh_at {
            if let Some((_, items)) = &self.waiting {
                return (items.clone(), false);
            }
            if let Some((_, items)) = &self.parsed {
                return (items.clone(), false);
            }
        }
        let raw = Self::stored(cx).unwrap_or_default();
        let mut dropped = false;
        // 3718: a store changed from outside while a write waits wins.
        if self.waiting.as_ref().is_some_and(|(base, _)| *base != raw) {
            self.waiting = None;
            dropped = true;
            self.gen += 1;
        }
        self.fresh_at = stamp;
        if let Some((_, items)) = &self.waiting {
            return (items.clone(), dropped);
        }
        if let Some((text, items)) = &self.parsed {
            if *text == raw {
                return (items.clone(), dropped);
            }
        }
        let items = if raw.is_empty() { Vec::new() } else { parse_outbox(&raw) };
        self.parsed = Some((raw, items.clone()));
        self.gen += 1;
        (items, dropped)
    }

    /// `save(items)`: `true` when the list now waits for the timer.
    fn save(&mut self, cx: &Context, items: Vec<OutboxItem>) -> bool {
        self.gen += 1;
        match &mut self.waiting {
            Some((_, waiting)) => *waiting = items,
            None => {
                // An empty outbox takes its first change at once: a wait needs
                // a stored stand to compare with.
                let Some(base) = Self::stored(cx) else {
                    self.write(cx, &items);
                    return false;
                };
                self.waiting = Some((base, items));
            }
        }
        true
    }

    /// `flushDeviceSyncOutbox`.
    fn flush(&mut self, cx: &Context) {
        let Some((base, items)) = self.waiting.take() else { return };
        // Changed from outside inside the wait: that wins.
        if Self::stored(cx).as_deref() != Some(base.as_str()) {
            return;
        }
        let from = items.len().saturating_sub(OUTBOX_CAP);
        self.write(cx, &items[from..]);
    }
}

/// The answer and whether anything a screen shows changed.
pub fn act(sync: &mut Sync, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let now = cx.clock.now();
    Ok(match a {
        Action::Mark { pot, id, at } => {
            let at = at.unwrap_or(now as f64);
            let _ = sync.with_tombstones(cx, |t| t.mark(&pot, &id, at, now));
            (Value::Null, false)
        }
        Action::MarkMany { pot, ids, at } => {
            let at = at.unwrap_or(now as f64);
            let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
            let _ = sync.with_tombstones(cx, |t| t.mark_many(&pot, &ids, at, now));
            (Value::Null, false)
        }
        Action::Clear { pot, id } => {
            let _ = sync.with_tombstones(cx, |t| t.clear(&pot, &id));
            (Value::Null, false)
        }
        Action::Merge { incoming, allowed } => {
            let Some(incoming) = incoming else { return Ok((json!("{}"), false)) };
            let allowed: Option<Vec<&str>> = allowed.as_ref().map(|a| a.iter().map(String::as_str).collect());
            let effective = sync.with_tombstones(cx, |t| t.merge(&incoming, allowed.as_deref(), now)).unwrap_or_default();
            (json!(bundle_json(&effective)), false)
        }
        Action::NotesLater => {
            sync.with_tombstones(cx, |t| t.write_later());
            (Value::Null, false)
        }
        Action::NotesFlush => (json!(sync.with_tombstones(cx, |t| t.flush()).unwrap_or(false)), false),
        Action::NotesTaken => {
            sync.with_tombstones(cx, |t| t.taken_over());
            (Value::Null, false)
        }
        Action::Forget => {
            *sync.seen.borrow_mut() = None;
            *sync.sealed.borrow_mut() = None;
            sync.fail_counts.clear();
            sync.touch_at.clear();
            // A new manager starts without a key (3996e), as the web's did.
            sync.key = None;
            sync.prev_key = None;
            (Value::Null, false)
        }
        Action::Remember { id, ob, sealed } => {
            sync.with_seen(cx, |s| s.remember(&id, ob.as_deref(), sealed, now as f64));
            (Value::Null, false)
        }
        Action::FlushSeen => {
            if let Some(s) = sync.seen.borrow().as_ref() {
                let _ = s.save(cx.store.as_ref());
            }
            (Value::Null, false)
        }
        Action::NoteSealed { id } => {
            let _ = sync.with_sealed(cx, |s| s.note(&id, cx.store.as_ref()));
            (Value::Null, false)
        }
        Action::HealKeep { text } => (json!(cx.store.put(&keys::AREGOLAND_DEVICE_SYNC_HEAL_WAKES, text.as_bytes()).is_ok()), false),
        Action::AnnounceOwn { pot, text } => {
            let key = crate::doors::families::AREGOLAND_ANNOUNCED_OWN_.key(&pot);
            let kept = cx.store.get(&key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
            let (send, mark) = pot::announce_mark(&text, kept.as_deref());
            if send {
                let _ = cx.store.put(&key, mark.as_bytes());
            }
            (json!(send), false)
        }
        Action::InitialDone => (json!(cx.store.remove(&keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL).is_ok()), false),
        Action::Reconcile { me, known, allowed } => {
            let mut set: Vec<String> = Vec::new();
            for id in known {
                if !set.contains(&id) {
                    set.push(id);
                }
            }
            let mut changed = false;
            let before = set.len();
            set.retain(|id| me.as_deref() == Some(id.as_str()) || allowed.contains(id));
            changed |= set.len() != before;
            for id in &allowed {
                if me.as_deref() != Some(id.as_str()) && !set.contains(id) {
                    set.push(id.clone());
                    changed = true;
                }
            }
            if changed {
                let _ = cx.store.put(&keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES, string_array(&set).as_bytes());
            }
            // A removed device never sends again — its failure could never heal.
            let mut broken = load_broken(cx.store.as_ref());
            let before = broken.len();
            broken.retain(|id, _| allowed.iter().any(|a| a == id));
            let broken_changed = broken.len() != before;
            if broken_changed {
                let _ = save_broken(cx.store.as_ref(), &broken);
            }
            (json!({ "known": set, "changed": changed, "brokenChanged": broken_changed }), broken_changed)
        }
        Action::Fail { sender } => {
            let count = sync.fail_counts.get(&sender).copied().unwrap_or(0) + 1;
            sync.fail_counts.insert(sender.clone(), count);
            if count < DECRYPT_FAIL_THRESHOLD {
                return Ok((json!({ "count": count, "stored": "no" }), false));
            }
            let mut map = load_broken(cx.store.as_ref());
            let at = iso(now);
            let stored = match map.get(&sender).cloned() {
                Some(existing) => {
                    let touched = sync.touch_at.get(&sender).copied().unwrap_or(0);
                    if now - touched < SYNC_BROKEN_TOUCH_MS {
                        return Ok((json!({ "count": count, "stored": "no" }), false));
                    }
                    sync.touch_at.insert(sender.clone(), now);
                    map.set(&sender, Broken { since: existing.since, last_at: at });
                    "touched"
                }
                None => {
                    map.set(&sender, Broken { since: at.clone(), last_at: at });
                    sync.touch_at.insert(sender.clone(), now);
                    "new"
                }
            };
            let _ = save_broken(cx.store.as_ref(), &map);
            (json!({ "count": count, "stored": stored }), true)
        }
        Action::Heal { sender } => {
            sync.fail_counts.remove(&sender);
            let mut map = load_broken(cx.store.as_ref());
            if map.remove(&sender).is_none() {
                return Ok((json!(false), false));
            }
            sync.touch_at.remove(&sender);
            let _ = save_broken(cx.store.as_ref(), &map);
            (json!(true), true)
        }
        Action::ResetCounters => {
            sync.fail_counts.clear();
            sync.touch_at.clear();
            (Value::Null, false)
        }
        Action::OutboxLoad { have } => {
            let (items, dropped) = sync.outbox.load(cx);
            let gen = sync.outbox.gen;
            if have == Some(gen as f64) {
                return Ok((json!({ "same": true, "gen": gen, "dropped": dropped }), false));
            }
            (json!({ "items": stored_text(&items), "gen": gen, "dropped": dropped }), false)
        }
        Action::OutboxEnqueue { event, id, at } => {
            let parsed: Value = serde_json::from_str(&event).map_err(|_| CoreError::Format("sync: the outbox event is no JSON".into()))?;
            if is_transient(&parsed) {
                return Ok((json!({ "id": Value::Null, "wait": false, "dropped": false }), false));
            }
            let key = outbox_key(&parsed);
            let (mut items, dropped) = sync.outbox.load(cx);
            items.retain(|i| i.key != key);
            items.push(OutboxItem::new(&id, key, &event, at));
            let from = items.len().saturating_sub(OUTBOX_CAP);
            let wait = sync.outbox.save(cx, items.split_off(from));
            // 1445: the id comes back also when the store refused the list.
            (json!({ "id": id, "wait": wait, "dropped": dropped }), false)
        }
        Action::OutboxRemove { id } => {
            let (items, dropped) = sync.outbox.load(cx);
            let before = items.len();
            let next: Vec<OutboxItem> = items.into_iter().filter(|i| i.id != id).collect();
            let wait = next.len() != before && sync.outbox.save(cx, next);
            (json!({ "wait": wait, "dropped": dropped }), false)
        }
        Action::OutboxFlush => {
            sync.outbox.flush(cx);
            (Value::Null, false)
        }
        Action::Keys { eudi, secret, prev } => {
            let (channel, key) = ds::derive(&eudi, &secret).map_err(|e| CoreError::Format(format!("sync keys: {e}")))?;
            sync.key = Some(key);
            sync.prev_key = match prev.filter(|p| !p.is_empty() && *p != secret) {
                Some(p) => SyncKey::derive(&p).ok(),
                None => None,
            };
            (json!({ "channelId": channel }), false)
        }
        Action::DropPrev => {
            sync.prev_key = None;
            (Value::Null, false)
        }
        Action::Open { own, from, raw } => {
            let Some(key) = sync.key.as_ref() else { return Ok((json!({ "result": "noKey" }), false)) };
            let mut opened = ds::open_envelope(key, None, &own, &from, &raw);
            let mut dropped = false;
            if matches!(opened, Err(SyncError::DoesNotOpen)) {
                // 685: the grace — the previous key reads, never seals; once
                // the grace has ended it leaves the running sync (1531).
                let (prev, d) = sync.prev_in_grace(cx);
                dropped = d;
                if let Some(prev) = prev {
                    opened = ds::open_envelope(prev, None, &own, &from, &raw);
                }
            }
            let out = match opened {
                Ok(o) => json!({ "result": "ok", "plain": o.plain, "bound": o.bound, "droppedPrev": dropped }),
                Err(SyncError::DoesNotOpen) => json!({ "result": "failed", "droppedPrev": dropped }),
                Err(SyncError::Binding) => json!({ "result": "binding", "droppedPrev": dropped }),
                // Another line's sender, an own echo, a clear field of the
                // wrong type: refused before opening (the web checks the first
                // two itself; an `ob` that is no string the web opened and then
                // never matched).
                Err(_) => json!({ "result": "refused", "droppedPrev": dropped }),
            };
            (out, false)
        }
        Action::Piece { room, data } => {
            let out = match sync.pieces.entry(room).or_default().take(&data, now) {
                Piece::NotAPiece => Value::Null,
                Piece::Held => json!({ "held": true }),
                Piece::Dropped => json!({ "dropped": true }),
                Piece::Whole(frame) => json!({ "frame": frame }),
            };
            (out, false)
        }
        Action::DropPieces { room } => {
            sync.pieces.remove(&room);
            (Value::Null, false)
        }
        Action::OpenAck { own, from, raw } => {
            let Some(key) = sync.key.as_ref() else { return Ok((Value::Null, false)) };
            let mut ob = ds::open_ack(key, None, &own, &from, &raw);
            if matches!(ob, Err(SyncError::DoesNotOpen)) && sync.prev_key.is_some() && super::secret::prev(cx).is_some() {
                ob = ds::open_ack(sync.prev_key.as_ref().expect("checked"), None, &own, &from, &raw);
            }
            (ob.map(|o| json!(o)).unwrap_or(Value::Null), false)
        }
        Action::ClearBroken => {
            sync.fail_counts.clear();
            sync.touch_at.clear();
            let _ = save_broken(cx.store.as_ref(), &Default::default());
            (Value::Null, true)
        }
        // 4928c: the change history changes no screen.
        Action::HistoryRecord { pot, id, origin, deleted, changed } => {
            let changed = match changed {
                Some(Value::Number(n)) => n.as_f64(),
                _ => None,
            };
            let arm = sync.history.borrow_mut().record(cx.store.as_ref(), now, &pot, &id, &origin, deleted, changed);
            (json!({ "arm": arm }), false)
        }
        Action::HistoryFlush => {
            sync.history.borrow_mut().flush(cx.store.as_ref());
            (Value::Null, false)
        }
        Action::PeerSeqRaise { peer, seq } => {
            raise_peer_seq(cx.store.as_ref(), &peer, seq);
            (Value::Null, false)
        }
        Action::PeerSeqDrop => {
            drop_peer_seq(cx.store.as_ref());
            (Value::Null, false)
        }
        // 4928s: the incoming decisions change no screen (the pots announce their own changes).
        Action::EntryDone { pot, id, origin, changed, accepted, rejected, applied, deferred } => {
            let o = incoming::entry_done(accepted, rejected, applied, deferred);
            let mut arm = None;
            if o == Outcome::Applied {
                let _ = sync.with_tombstones(cx, |t| t.clear(&pot, &id));
                let changed = match changed {
                    Some(Value::Number(n)) => n.as_f64(),
                    _ => None,
                };
                arm = Some(sync.history.borrow_mut().record(cx.store.as_ref(), now, &pot, &id, &origin, None, changed));
            }
            (outcome_json(o, arm), false)
        }
        Action::RemovalStart { pot, known, id, at, raw_at, local_ts } => {
            let id = id.unwrap_or_default();
            let at = match (at, raw_at) {
                (Some(a), _) => a,
                (None, raw) => {
                    // `Number(e.at) || Date.now()`, then the future clamp.
                    let n = raw.as_ref().map_or(f64::NAN, crate::js::js_number);
                    let n = if n == 0.0 || n.is_nan() { now as f64 } else { n };
                    clamp_future_ms(n, now)
                }
            };
            if incoming::is_former(&pot) {
                return Ok((outcome_json(Outcome::Declined, None), false));
            }
            match incoming::removal_plan(known, !id.is_empty(), at, local_ts) {
                Some(o) => (outcome_json(o, None), false),
                None => {
                    let _ = sync.with_tombstones(cx, |t| t.mark(&pot, &id, at, now));
                    (json!({ "go": true, "at": num_value(at) }), false)
                }
            }
        }
        Action::StateEnd { from, full, answers, max_seq, notes_refused, misses } => (state_end(sync, cx, &from, full, answers, max_seq, notes_refused, &misses)?, false),
        Action::OfferServe { from } => {
            let last = sync.offer_served.get(&from).copied().unwrap_or(0);
            if now - last < OFFER_SERVE_THROTTLE_MS {
                (json!(false), false)
            } else {
                sync.offer_served.insert(from, now);
                (json!(true), false)
            }
        }
        Action::RemovalDone { pot, id, origin, at, rejected, removed } => {
            let o = incoming::removal_done(rejected, removed);
            let arm = (o == Outcome::Applied).then(|| sync.history.borrow_mut().record(cx.store.as_ref(), now, &pot, &id, &origin, Some(at), None));
            (outcome_json(o, arm), false)
        }
        // 4928g: the write side changes no screen either.
        Action::Missing { call, pot } => {
            if !sync.missing_said.insert(format!("{call}|{pot}")) {
                return Ok((Value::Null, false)); // once per pair, no constant shouting
            }
            (json!(missing_line(&call, &pot)), false)
        }
        Action::Upsert { pot, id, stamp, hidden, vol, origin, resend } => (upsert(sync, cx, &pot, id.as_deref().unwrap_or(""), &stamp, hidden, vol, &origin, resend), false),
        Action::Remove { pot, ids, at, many, origin, hidden } => (remove(sync, cx, &pot, &ids, at.as_ref(), many, &origin, &hidden), false),
        Action::ValueSend { pot, key, ser } => (value_send(sync, cx, &pot, &key, ser)?, false),
        Action::BackfillStart { pot } => {
            let marker = crate::doors::families::AREGOLAND_SYNC_BACKFILL_.key(&pot);
            (json!(cx.store.get_committed(&marker).ok().flatten().is_none_or(|b| b.is_empty())), false)
        }
        Action::BackfillDone { pot } => {
            let _ = cx.store.put(&crate::doors::families::AREGOLAND_SYNC_BACKFILL_.key(&pot), iso(now).as_bytes());
            (Value::Null, false)
        }
        Action::Pass { pot } => {
            let marker = crate::doors::families::AREGOLAND_SYNC_PASSED_.key(&pot);
            let lies = || cx.store.get_committed(&marker).ok().flatten().is_some_and(|b| !b.is_empty());
            (json!(!pot.is_empty() && (lies() || (cx.store.put(&marker, iso(now).as_bytes()).is_ok() && lies()))), false)
        }
        Action::PassedHere { pots } => {
            let markers: Vec<_> = pots
                .iter()
                .map(|p| crate::doors::families::AREGOLAND_SYNC_PASSED_.key(p))
                .filter(|k| cx.store.get(k).ok().flatten().is_some_and(|b| !b.is_empty()))
                .collect();
            // The watermarks first: a marker goes only once the full state is sure to be asked for.
            let again = !markers.is_empty() && cx.store.remove(&crate::doors::keys::AREGOLAND_SYNC_PEER_SEQ).is_ok();
            if again {
                for k in &markers {
                    let _ = cx.store.remove(k);
                }
            }
            (json!(again), false)
        }
        Action::ValueWire { pot, key, ser } => {
            stamp_key(&key)?;
            sync.last_value.insert(pot, ser);
            (Value::Null, false)
        }
        Action::ValueTake { pot, key, has, oldest, cur, cur_at, inc_at, stamp_ms, inc_ts, refused, ser } => {
            let take = if !has {
                Some(false)
            } else if oldest {
                // Convergence instead of LWW: the OLDEST value wins (the account key).
                (cur && cur_at <= inc_at).then_some(false)
            } else if !stamp_text(cx, &key)?.is_empty() {
                (stamp_ms >= inc_ts).then_some(false)
            } else if cur && refused {
                // No own stamp but an own value — and the store refuses this
                // very stamp key now (1409b): ours may be the newer one and
                // cannot prove it. Held back; it comes again at the next sync.
                return Ok((json!({ "take": false, "deferred": true }), false));
            } else {
                None
            };
            if take == Some(false) {
                return Ok((json!({ "take": false, "deferred": false }), false));
            }
            // Counts as sent BEFORE the apply: the change event it fires must
            // not send it straight back.
            let before = sync.last_value.insert(pot.clone(), ser);
            sync.value_before.insert(pot, before);
            (json!({ "take": true }), false)
        }
        Action::ValueTaken { pot, key, ok, stamp_ms, updated_at, inc_ts } => {
            let before = sync.value_before.remove(&pot).flatten();
            if !ok {
                // Not stored: no stamp, no acknowledgement — "not yet", it comes again.
                match before {
                    None => sync.last_value.remove(&pot),
                    Some(b) => sync.last_value.insert(pot, b),
                };
                return Ok((json!({ "deferred": true }), false));
            }
            // A merging apply may have offered its merged result back during
            // the call (a newer stamp) — that stamp stays.
            let (stamp, ms) = if updated_at.is_empty() { (iso(now), now as f64) } else { (updated_at, inc_ts) };
            if stamp_ms < ms {
                let _ = cx.store.put(&stamp_key(&key)?, stamp.as_bytes());
            }
            (json!({ "deferred": false }), false)
        }
    })
}

/// An incoming decision for the web: `{outcome, why}` (+ `arm`: whether the
/// platform arms the history's write timer now).
fn outcome_json(o: Outcome, arm: Option<bool>) -> Value {
    let mut v = json!({ "outcome": o.name(), "why": o.why().map(|w| w.text()) });
    if let Some(a) = arm {
        v["arm"] = json!(a);
    }
    v
}

// ── 4928e: the state the siblings get ────────────────────────────────────────

/// One history row newer than the asked sequence.
struct SinceRow {
    pot: String,
    id: String,
    c: f64,
    d: Option<f64>,
    o: Option<Jv>,
}

impl SinceRow {
    fn to_value(&self) -> Value {
        let mut r = serde_json::Map::new();
        r.insert("pot".into(), json!(self.pot));
        r.insert("id".into(), json!(self.id));
        r.insert("c".into(), num_value(self.c));
        r.insert("d".into(), self.d.map(num_value).unwrap_or(Value::Null));
        if let Some(o) = &self.o {
            r.insert("o".into(), o.to_value());
        }
        Value::Object(r)
    }
}

/// `since === null || since < start` (JS compares as numbers), and when not
/// full the rows with `s > since`, in the history's order.
fn since_rows(sync: &Sync, cx: &Context, since: &Option<Value>) -> (f64, f64, bool, Vec<SinceRow>) {
    let now = cx.clock.now();
    let mut hist = sync.history.borrow_mut();
    let h = hist.rows(cx.store.as_ref(), now);
    let n = match since {
        None | Some(Value::Null) => None,
        Some(v) => Some(crate::js::js_number(v)),
    };
    let full = matches!(since, Some(Value::Null)) || n.is_some_and(|n| n < h.start);
    let mut rows = Vec::new();
    if !full {
        for (key, row) in h.entries.iter() {
            if n.is_some_and(|n| row.s <= n) {
                continue;
            }
            let Some((pot, id)) = key.split_once('\u{0}') else { continue };
            rows.push(SinceRow { pot: pot.to_string(), id: id.to_string(), c: row.changed, d: row.deleted_at, o: row.origin().cloned() });
        }
    }
    (h.seq, h.start, full, rows)
}

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("sync: {why}"))
}

/// A pot's entries as the platform read them: the ids (`null` = no text id)
/// and whether each stays on this device (a hidden identity's, 3301 H5b).
fn pot_entries(v: &Value) -> Result<(Vec<Option<String>>, Vec<bool>), CoreError> {
    let ids = v.get("ids").and_then(Value::as_array).ok_or_else(|| bad("a pot without ids"))?;
    let home = v.get("home").and_then(Value::as_array).ok_or_else(|| bad("a pot without home"))?;
    if ids.len() != home.len() {
        return Err(bad("ids and home differ in length"));
    }
    let ids = ids.iter().map(|i| i.as_str().map(str::to_string)).collect();
    let home = home.iter().map(|h| h.as_bool().ok_or_else(|| bad("home holds booleans"))).collect::<Result<_, _>>()?;
    Ok((ids, home))
}

fn full_plan(sync: &Sync, cx: &Context, restore: Option<&str>, need_id: bool, origins: bool, pots: &[Value]) -> Result<Value, CoreError> {
    let now = cx.clock.now();
    let filter = match restore {
        None => None,
        Some(t) => Some(Jv::parse(t).ok_or_else(|| bad("`restore` is no JSON text"))?),
    };
    let mut out = Vec::with_capacity(pots.len());
    for p in pots {
        let pot = p.get("pot").and_then(Value::as_str).ok_or_else(|| bad("a pot without name"))?;
        let (ids, home) = pot_entries(p)?;
        let mut hist = sync.history.borrow_mut();
        let orig = if origins {
            let h = hist.rows(cx.store.as_ref(), now);
            let mut m: HashMap<String, Value> = HashMap::new();
            for (key, row) in h.entries.iter() {
                if let Some((rp, id)) = key.split_once('\u{0}') {
                    if rp == pot {
                        if let Some(o) = row.origin() {
                            m.insert(id.to_string(), o.to_value());
                        }
                    }
                }
            }
            Some(m)
        } else {
            None
        };
        let (mut keep, mut changed, mut os) = (vec![], vec![], vec![]);
        for (i, id) in ids.iter().enumerate() {
            let id = id.as_deref().filter(|t| !t.is_empty());
            if need_id && id.is_none() {
                continue;
            }
            let at = id.map(|id| hist.changed_at(cx.store.as_ref(), now, pot, id));
            if let (Some(f), Some(t)) = (&filter, at) {
                if t.is_finite() && super::restore::drops(f, pot, Some(t), "full")? {
                    continue;
                }
            }
            if home[i] {
                continue;
            }
            keep.push(json!(i));
            if let (Some(id), Some(t)) = (id, at) {
                changed.push(json!([id, num_value(t)]));
            }
            if let Some(m) = &orig {
                os.push(id.and_then(|id| m.get(id).cloned()).unwrap_or(Value::Null));
            }
        }
        let mut r = json!({ "keep": keep, "changedAt": changed });
        if origins {
            r["origins"] = Value::Array(os);
        }
        out.push(r);
    }
    let seq = sync.history.borrow_mut().rows(cx.store.as_ref(), now).seq;
    Ok(json!({ "maxSeq": num_value(seq), "pots": out }))
}

fn delta_plan(sync: &Sync, cx: &Context, since: &Option<Value>, pots: &Value, row_home: &[bool]) -> Result<Value, CoreError> {
    let (seq, start, full, rows) = since_rows(sync, cx, since);
    if full {
        return Ok(json!({ "seq": num_value(seq), "start": num_value(start), "full": true, "picks": [], "touched": [] }));
    }
    let pots = pots.as_object().ok_or_else(|| bad("`pots` is no object"))?;
    let mut read: HashMap<&str, (Vec<Option<String>>, Vec<bool>)> = HashMap::new();
    for (pot, v) in pots {
        read.insert(pot.as_str(), pot_entries(v)?);
    }
    let mut picks = vec![];
    let mut touched: Vec<String> = vec![];
    for (k, r) in rows.iter().enumerate() {
        let Some((ids, home)) = read.get(r.pot.as_str()) else { continue }; // unknown, or held back by the Nest
        if row_home.get(k).copied().unwrap_or(false) {
            continue; // 3301 (H5b)
        }
        // The pot's first entry with this id (`find` order).
        let item = ids.iter().position(|i| i.as_deref() == Some(r.id.as_str()));
        if item.is_some_and(|i| home[i]) {
            continue;
        }
        if !touched.contains(&r.pot) {
            touched.push(r.pot.clone());
        }
        let mut p = json!({ "row": k, "pot": r.pot, "id": r.id });
        if let Some(o) = &r.o {
            p["o"] = o.to_value();
        }
        match item {
            Some(i) => {
                p["item"] = json!(i);
                p["c"] = num_value(r.c);
            }
            None => {
                // 1445: missing here is no deletion without evidence — a note, or the row's own deletion time.
                let tomb = sync.with_tombstones(cx, |t| t.tombstoned_at(&r.pot, &r.id));
                let at = if tomb > 0.0 { Some(tomb) } else { r.d };
                let Some(at) = at else { continue };
                p["at"] = num_value(at);
            }
        }
        picks.push(p);
    }
    Ok(json!({ "seq": num_value(seq), "start": num_value(start), "full": false, "picks": picks, "touched": touched }))
}

/// 869: per pot the count, the rough bytes and the span of its stamps — no
/// content, no ids. Stamps compare as JavaScript compares strings.
fn restore_offer(pots: &[Value]) -> Result<Value, CoreError> {
    let mut out = vec![];
    for p in pots {
        let pot = p.get("pot").and_then(Value::as_str).ok_or_else(|| bad("a pot without name"))?;
        let sizes = p.get("sizes").and_then(Value::as_array).ok_or_else(|| bad("a pot without sizes"))?;
        let ats = p.get("ats").and_then(Value::as_array).ok_or_else(|| bad("a pot without ats"))?;
        if sizes.is_empty() {
            continue;
        }
        let bytes: f64 = sizes.iter().map(|v| v.as_f64().unwrap_or(0.0)).sum();
        let (mut oldest, mut newest): (Option<&str>, Option<&str>) = (None, None);
        for at in ats.iter().filter_map(Value::as_str).filter(|t| !t.is_empty()) {
            if oldest.is_none_or(|o| at.encode_utf16().lt(o.encode_utf16())) {
                oldest = Some(at);
            }
            if newest.is_none_or(|n| at.encode_utf16().gt(n.encode_utf16())) {
                newest = Some(at);
            }
        }
        let mut e = serde_json::Map::new();
        e.insert("n".into(), json!(sizes.len()));
        e.insert("bytes".into(), num_value(bytes));
        if let Some(o) = oldest {
            e.insert("oldest".into(), json!(o));
        }
        if let Some(n) = newest {
            e.insert("newest".into(), json!(n));
        }
        out.push(json!([pot, Value::Object(e)]));
    }
    Ok(Value::Array(out))
}

// ── 4928f: taking a state in ─────────────────────────────────────────────────

/// 869: a reconnect offer costs a pass over every pot — at most one per sibling in this time.
pub const OFFER_SERVE_THROTTLE_MS: i64 = 10_000;

/// Not the cloud restore, not the Nest bridge: a sibling device.
fn from_device(from: &str) -> bool {
    from != "cloud" && from != "nest"
}

/// The reconnect filter in force for a sibling's answer (869), parsed.
fn active_filter(cx: &Context) -> Result<Option<Jv>, CoreError> {
    match super::restore::query(cx, super::restore::Query::Active)? {
        Value::String(t) => Ok(Jv::parse(&t)),
        _ => Ok(None),
    }
}

/// `filterDropsEntry(filter, pot, at, kind)`: only a finite number counts.
fn drops_at(filter: &Jv, pot: &str, at: Option<&Value>, kind: &str) -> Result<bool, CoreError> {
    match at.and_then(Value::as_f64).filter(|n| n.is_finite()) {
        Some(n) => super::restore::drops(filter, pot, Some(n), kind),
        None => Ok(false),
    }
}

fn state_plan(cx: &Context, from: &str, full: bool, pots: &[Value]) -> Result<Value, CoreError> {
    let device = from_device(from);
    let filter = if device { active_filter(cx)? } else { None };
    let kind = if full { "full" } else { "delta" };
    let mut out = Vec::with_capacity(pots.len());
    for p in pots {
        let pot = p.get("pot").and_then(Value::as_str).ok_or_else(|| bad("a pot without name"))?;
        let changed = p.get("changedAt").and_then(Value::as_object);
        if p.get("known") != Some(&Value::Bool(true)) {
            let n = p.get("n").and_then(Value::as_u64).ok_or_else(|| bad("an unknown pot without n"))? as usize;
            // Decided only when the choice dropped every single entry it names.
            let decided = match (&filter, changed) {
                (Some(f), Some(c)) if c.len() == n => {
                    let mut all = true;
                    for v in c.values() {
                        if !drops_at(f, pot, Some(v), kind)? {
                            all = false;
                            break;
                        }
                    }
                    all
                }
                _ => false,
            };
            out.push(json!({ "missed": n > 0 && !decided && !incoming::is_former(pot) }));
            continue;
        }
        let ids = p.get("ids").and_then(Value::as_array).ok_or_else(|| bad("a known pot without ids"))?;
        let mut items = Vec::with_capacity(ids.len());
        for id in ids {
            let at = id.as_str().filter(|t| !t.is_empty()).and_then(|id| changed.and_then(|c| c.get(id)));
            let drop = match &filter {
                Some(f) => drops_at(f, pot, at, kind)?,
                None => false,
            };
            items.push(json!({ "drop": drop, "at": at.cloned().unwrap_or(Value::Null) }));
        }
        out.push(json!({ "items": items }));
    }
    Ok(json!({ "device": device, "pots": out }))
}

#[allow(clippy::too_many_arguments)]
fn state_end(sync: &Sync, cx: &Context, from: &str, full: bool, answers: Option<Value>, max_seq: Option<Value>, notes_refused: bool, misses: &[(String, String)]) -> Result<Value, CoreError> {
    let device = from_device(from);
    // 3630f: by pot and reason, in the order met; a refused note write first.
    let mut by: Vec<(String, f64)> = vec![];
    let mut note = |k: String| match by.iter_mut().find(|(x, _)| *x == k) {
        Some((_, n)) => *n += 1.0,
        None => by.push((k, 1.0)),
    };
    if notes_refused {
        note("Lösch-Notizen: Speicher abgelehnt".to_string());
    }
    for (pot, why) in misses {
        note(format!("{pot}: {why}"));
    }
    let missed: f64 = by.iter().map(|(_, n)| n).sum();
    // 1708: the watermark only moves when everything wanted lies here.
    if missed > 0.0 {
        let detail = format!("{} nicht übernommen ({}), Merker bleibt", crate::js::js_num(missed), incoming::missed_text(&by));
        return Ok(json!({ "ev": "state ← device unvollständig", "detail": detail, "complete": false }));
    }
    // 2780: an answer that was on its way before „Zurückholen" neither ends the fetch nor sets the watermark.
    if device {
        let ends = super::restore::query(cx, super::restore::Query::EndsFetch { answers, full })?;
        if ends != Value::Bool(true) {
            return Ok(json!({ "ev": "state ← device vor dem Holen", "detail": "Merker bleibt, Holen läuft weiter", "complete": false }));
        }
    }
    if let Some(Value::Number(n)) = &max_seq {
        if device && !from.is_empty() {
            raise_peer_seq(cx.store.as_ref(), from, n.as_f64().unwrap_or(f64::NAN));
        }
    }
    // 869: the way back has run — from now on the normal sync without filter.
    let complete = device && super::restore::query(cx, super::restore::Query::Phase)? == json!("chosen");
    let _ = sync;
    Ok(json!({ "complete": complete }))
}

// ── 4928g: the write side (this device's own changes) ────────────────────────

/// The line for a call on a pot nobody registered (said once per call and pot).
fn missing_line(call: &str, pot: &str) -> String {
    format!(
        "[sync-engine] {call}(\"{pot}\", …): Topf \"{pot}\" ist NICHT angemeldet — diese \
         Änderung bleibt auf DIESEM Gerät und reist zu keinem anderen. Fehlt ein \
         registerSyncPot/registerJsonArrayPot/registerSyncedValue für \"{pot}\", oder \
         lief der Aufruf vor der Anmelde-Kette in App.tsx?"
    )
}

/// One own entry: an upsert clears its note and records its row (a resend is
/// the same again, no change: neither, and its change time stays the old one);
/// a hidden identity's entry stays here (3301 H5b: the history has it).
#[allow(clippy::too_many_arguments)]
fn upsert(sync: &Sync, cx: &Context, pot: &str, id: &str, stamp: &str, hidden: bool, vol: bool, origin: &str, resend: bool) -> Value {
    if id.is_empty() {
        return json!({ "send": false });
    }
    let now = cx.clock.now();
    let mut out = json!({ "send": false });
    if !resend {
        // A legitimate re-creation overrides an old deletion note.
        let _ = sync.with_tombstones(cx, |t| t.clear(pot, id));
        let arm = sync.history.borrow_mut().record(cx.store.as_ref(), now, pot, id, origin, None, None);
        out = json!({ "send": false, "notes": true, "arm": arm });
    }
    if hidden {
        return out;
    }
    out["send"] = json!(true);
    out["updatedAt"] = json!(if stamp.is_empty() { iso(now) } else { stamp.to_string() });
    out["at"] = num_value(sync.history.borrow_mut().changed_at(cx.store.as_ref(), now, pot, id));
    out["ts"] = json!(iso(now));
    out["vol"] = json!(resend || vol);
    out
}

/// `new Date(ms).toISOString()` holds years 0..=9999 here (beyond: no removal).
const ISO_MIN_MS: f64 = -62_167_219_200_000.0;
const ISO_MAX_MS: f64 = 253_402_300_799_999.0;

/// Own removals: the notes, the rows with the deletion time, the sends.
#[allow(clippy::too_many_arguments)]
fn remove(sync: &Sync, cx: &Context, pot: &str, ids: &[String], at: Option<&Value>, many: bool, origin: &str, hidden: &[bool]) -> Value {
    let now = cx.clock.now();
    let none = json!({ "sends": [], "notes": false, "arm": false });
    // A time without a date (NaN, ±Infinity, beyond the calendar) removes nothing.
    let at = match at {
        None | Some(Value::Null) => now as f64,
        Some(Value::Number(n)) => match n.as_f64() {
            Some(a) if (ISO_MIN_MS..=ISO_MAX_MS).contains(&a) => a,
            _ => return none,
        },
        Some(_) => return none,
    };
    let real: Vec<(usize, &str)> = ids.iter().enumerate().take(if many { ids.len() } else { 1 }).filter(|(_, id)| !id.is_empty()).map(|(i, id)| (i, id.as_str())).collect();
    if real.is_empty() {
        return none;
    }
    let _ = sync.with_tombstones(cx, |t| {
        if many {
            let list: Vec<&str> = real.iter().map(|(_, id)| *id).collect();
            t.mark_many(pot, &list, at, now)
        } else {
            t.mark(pot, real[0].1, at, now)
        }
    });
    let mut arm = false;
    let mut sends = Vec::new();
    for (i, id) in real {
        arm |= sync.history.borrow_mut().record(cx.store.as_ref(), now, pot, id, origin, Some(at), None);
        if hidden.get(i).copied().unwrap_or(false) {
            continue; // 3301 (H5b): even the id would tell
        }
        sends.push(json!({ "id": id, "updatedAt": iso(at.trunc() as i64), "ts": iso(now) }));
    }
    json!({ "sends": sends, "notes": true, "arm": arm })
}

/// The value pots' own stamp keys (`atKey`), as the web declares them.
const STAMP_KEYS: [&crate::doors::LocalKey; 15] = [
    &keys::AREGOLAND_ACCOUNT_PROOF_FP_AT,
    // 5819: missing here, `initSyncEngine` threw at every start and the shared
    // line stayed shut on every device (5356aq).
    &keys::AREGOLAND_ACCOUNT_PROOF_PENDING_AT,
    &keys::AREGOLAND_ALLOW_LINKS_AT,
    &keys::AREGOLAND_APP_SETTING_AT_CALENDAR_COLORS,
    &keys::AREGOLAND_APP_SETTING_AT_CONTACT_REQUEST_POLICY,
    &keys::AREGOLAND_APP_SETTING_AT_JOIN_ALWAYS_MAIN,
    &keys::AREGOLAND_APP_SETTING_AT_PRIVACY_VISIBILITY,
    &keys::AREGOLAND_APP_SETTING_AT_UNKNOWN_CALL_POLICY,
    &keys::AREGOLAND_APP_SETTING_AT_UNKNOWN_POLICY,
    &keys::AREGOLAND_APP_SETTING_AT_WEATHER_LOCATIONS,
    &keys::AREGOLAND_BACKUP_CLOUD_ACCESS_AT,
    &keys::AREGOLAND_LINK_SAFETY_AT,
    &keys::AREGOLAND_NEST_ENDPOINTS_AT,
    &keys::AREGOLAND_OWN_PROFILE_SYNC_AT,
    &keys::AREGOLAND_UNLOCK_SECRET_AT,
];

/// The stamp key of a value pot: one of the declared `atKey`s, or the
/// default family `aregoland_sync_at_<pot>`. Resolved from this fixed set and
/// not through the whole key registry: that would link every declared key —
/// the test world's too — into the start module (card 0.130, 4928bq). A value
/// pot with a key outside the set fails at its wiring (`valueWire`).
fn stamp_key(name: &str) -> Result<crate::doors::LocalKey, CoreError> {
    if let Some(k) = STAMP_KEYS.iter().find(|k| k.name() == name) {
        return Ok((*k).clone());
    }
    let fam = &crate::doors::families::AREGOLAND_SYNC_AT_;
    match name.strip_prefix(fam.prefix()) {
        Some(pot) if !pot.is_empty() => Ok(fam.key(pot)),
        _ => Err(bad(&format!("`{name}` is no value pot's stamp key (add it to STAMP_KEYS)"))),
    }
}

/// The stamp under `name` as stored (`""`: none).
fn stamp_text(cx: &Context, name: &str) -> Result<String, CoreError> {
    Ok(cx.store.get(&stamp_key(name)?).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default())
}

/// A value pot's own change: the stamp first, then the send (1409b). Without
/// the stamp the value would travel with an empty `updatedAt` and the
/// sibling's OLDER stand would win — for `link_safety` and `unlock_secret` the
/// looser one (P16). A stamp on the store's shelf IS the stand the app means.
fn value_send(sync: &mut Sync, cx: &Context, pot: &str, key: &str, ser: String) -> Result<Value, CoreError> {
    if sync.last_value.get(pot) == Some(&ser) {
        return Ok(json!({ "send": false }));
    }
    let k = stamp_key(key)?;
    let updated = iso(cx.clock.now());
    let _ = cx.store.put(&k, updated.as_bytes());
    if stamp_text(cx, key)? != updated {
        return Ok(json!({ "send": false })); // no stamp, no offer
    }
    // Only now counts as sent: else the same value never went again once
    // there is room.
    sync.last_value.insert(pot.to_string(), ser);
    Ok(json!({ "send": true, "updatedAt": updated }))
}

/// After a bulk change (a profile merge): what is announced — a changed or new
/// entry, but a new one a deletion note covers is removed again (kept deleted).
fn announce_plan(sync: &Sync, cx: &Context, pots: &[Value]) -> Result<Value, CoreError> {
    let mut out = Vec::with_capacity(pots.len());
    for p in pots {
        let pot = p.get("pot").and_then(Value::as_str).ok_or_else(|| bad("a pot without name"))?;
        let value = p.get("value").and_then(Value::as_bool).unwrap_or(false);
        let rows = p.get("rows").and_then(Value::as_array).ok_or_else(|| bad("a pot without rows"))?;
        let mut verdicts = Vec::with_capacity(rows.len());
        // An entry sent here clears its note on the way (`syncUpsert`): a
        // second entry of the same id is no resurrection any more.
        let mut sent: std::collections::HashSet<&str> = std::collections::HashSet::new();
        for r in rows {
            let (id, was, ts) = match r.as_array().map(Vec::as_slice) {
                Some([id, was, ts]) => (id.as_str().unwrap_or(""), was.as_f64().unwrap_or(0.0), ts.as_f64().unwrap_or(0.0)),
                _ => return Err(bad("a row is no [id, was, ts]")),
            };
            let v = if was == 2.0 {
                "skip"
            } else if value {
                "value"
            } else if id.is_empty() {
                "skip"
            } else if was == 0.0 && !sent.contains(id) && sync.with_tombstones(cx, |t| t.is_resurrection(pot, id, ts)) {
                "keep"
            } else {
                sent.insert(id);
                "send"
            };
            verdicts.push(json!(v));
        }
        out.push(Value::Array(verdicts));
    }
    Ok(Value::Array(out))
}

// ── 4928h: the one-time backfill ────────────────────────────────────────────

/// A run announces at most this many of a pot's entries.
pub const SYNC_BACKFILL_CAP: f64 = 300.0;

/// `items.slice(0, cap).length` for `len` entries (JavaScript's `slice`: a
/// negative end counts from the back, a fraction is cut, NaN is 0).
fn backfill_take(cap: Option<&Value>, len: f64) -> f64 {
    let cap = match cap {
        None | Some(Value::Null) => SYNC_BACKFILL_CAP,
        Some(v) => crate::js::js_number(v),
    };
    let end = if cap.is_nan() { 0.0 } else { cap.trunc() };
    let end = if end < 0.0 { (len + end).max(0.0) } else { end.min(len) };
    end.max(0.0)
}
