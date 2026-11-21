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
use crate::transport::sync::tombstones::{bundle_json, Tombstones};
use crate::transport::sync::history::{drop_peer_seq, peer_seq_of, raise_peer_seq, History};
use crate::transport::sync::incoming::{self, Outcome};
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
    tombstones: RefCell<Option<Tombstones>>,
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
    /// How often the deletion notes were parsed in this run (3644; the
    /// smoke `sync-tombstones-parse-once` reads it).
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
    /// A new sync manager: this run's memory starts again from the store.
    Forget,
    /// The manager's `rememberSeen(id, ob, sealed)` (in memory; `flushSeen` writes).
    Remember { id: String, ob: Option<String>, sealed: bool },
    /// The manager's `flushSeen`.
    FlushSeen,
    /// The manager's `noteSealedPeer(id)`.
    NoteSealed { id: String },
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
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "sync question")?;
        let out = match q.as_str() {
            "tombstonedAt" => Query::TombstonedAt { pot: m.string("pot")?, id: m.string("id")? },
            "resurrection" => Query::Resurrection { pot: m.string("pot")?, id: m.string("id")?, ts: m.number("ts")? },
            "export" => Query::Export { pots: m.strings("pots")? },
            "clampMs" => Query::ClampMs { ms: m.number("ms")?, now: m.opt_number("now")? },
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
            "mark" => Action::Mark { pot: m.string("pot")?, id: m.string("id")?, at: m.opt_number("at")? },
            "markMany" => Action::MarkMany { pot: m.string("pot")?, ids: m.strings("ids")?, at: m.opt_number("at")? },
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
            "forget" => Action::Forget,
            "remember" => Action::Remember { id: m.string("id")?, ob: m.opt_string("ob")?, sealed: m.bool("sealed")? },
            "flushSeen" => Action::FlushSeen,
            "noteSealed" => Action::NoteSealed { id: m.string("id")? },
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
            other => return Err(format!("sync action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Sync {
    fn with_tombstones<R>(&self, cx: &Context, f: impl FnOnce(&Tombstones) -> R) -> R {
        let mut t = self.tombstones.borrow_mut();
        f(t.get_or_insert_with(|| Tombstones::new(cx.store.clone())))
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
        Query::ClampMs { ms, now } => {
            let now = now.map(|n| n as i64).unwrap_or_else(|| cx.clock.now());
            num_value(clamp_future_ms(ms, now))
        }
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

    /// `writeLocalList(KEY, items)`: an empty list takes the key away.
    fn write(cx: &Context, items: &[OutboxItem]) {
        let _ = if items.is_empty() {
            cx.store.remove(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX)
        } else {
            cx.store.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, stored_text(items).as_bytes())
        };
    }

    /// `loadDeviceSyncOutbox`; the flag says whether a waiting list was dropped.
    fn load(&mut self, cx: &Context) -> (Vec<OutboxItem>, bool) {
        let raw = Self::stored(cx).unwrap_or_default();
        let mut dropped = false;
        // 3718: a store changed from outside while a write waits wins.
        if self.waiting.as_ref().is_some_and(|(base, _)| *base != raw) {
            self.waiting = None;
            dropped = true;
            self.gen += 1;
        }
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
                    Self::write(cx, &items);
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
        Self::write(cx, &items[from..]);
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
            out.push(json!({ "missed": n > 0 && !decided }));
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
