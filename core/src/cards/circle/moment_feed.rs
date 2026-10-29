//! The moments' feed store (11.8, 11.26/11.27, 4000b), moved from
//! `moments.ts`:
//!
//! * the feed `aregoland_moments` in its stored form: newest first, every
//!   recipient list of three or more lying ONCE in `aregoland_moments_recipients`
//!   (1490bi, cyrb53 key, a taken key goes on with `-1`, `-2`, …) — read
//!   without the shelf (0.48, 1409n: what was not stored is not shown), a
//!   missing list read as empty;
//! * the cap of the warm feed (200, 1493) and the fair warm choice across
//!   groups (1490bq): which moments the cold archive takes, and taking out
//!   only what still stands unchanged after the archive held it;
//! * the own writers: a new moment (its record from the sheet's values), the
//!   own heart and comment, the own withdrawal, a group's moments on the own
//!   exit and on a move, the derived group of an old moment (never vetted) and
//!   the late vetting of a claim (11.27);
//! * the readers and moderation rules: the group a moment's sending proof
//!   belongs to, the group that may ground a removal right (vetted only), who
//!   may moderate a moment (the author's list AND my own mirror, 1323k/1673,
//!   2950n), removed, active hearts, medium present and its kind;
//! * the tombstones `aregoland_moments_removed` (2950d) against a late post,
//!   60 days, 500 at most, an author's tombstone only against that author;
//! * the queue of every line `aregoland_moments_pending_<room>` (dedupe slots,
//!   200 per line refusing the NEW entry, a revoke clearing its moment and
//!   always waiting, the exact-entry rule for clearing and ending).
//!
//! What it asks the web while it runs (`ask.rs`): account proof, a group's
//! members, its handed-over owners, its founder anchor and the founder proof
//! (card 11's groups in the start module, card 4's proofs), and a fresh id for
//! a moment or comment (randomness). An answer the web's function threw on
//! comes back as `{"$throws": name}` and is thrown where the code uses it.
//!
//! What stays on the web, with its reason: the cold archive and the media bytes
//! (IndexedDB, 11.37 — the core has no door there) and the work queue around
//! them, the small version of a medium (canvas), the device mirror and the
//! distributor's history, the events, the receipt marks of a queued entry and
//! the sending ledger (`circle-receipts.ts`), whether this is a child account.

use serde_json::{json, Value};

use super::ask::{Ask, Run};
use crate::cards::cooking::jsx::{self, Lit};
use crate::doors::{families, keys, LocalKey};
use crate::js::{iso, JsObject};
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The warm feed's cap (1493) — over it the overflow moves to the cold archive.
pub const MOMENTS_CAP: usize = 200;
/// How many moments one pass of the move takes.
const ARCHIVE_BATCH: usize = 200;
/// A list shorter than this stays in its entry.
const RECIPIENT_LIST_MIN: usize = 3;
/// Entries per line's queue (2950d).
const PENDING_CAP: usize = 200;
/// How long a tombstone holds, and how many.
const TOMBSTONE_TTL_MS: f64 = 60.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const TOMBSTONES_CAP: usize = 500;
/// The moderators a moment may name.
const MODERATORS_CAP: usize = 32;

/// What `String.prototype.at` / `Array.prototype.at` turn into for `<`.
const AT_FN_TEXT: &str = "function at() { [native code] }";

/// What other members send (4000c): a child of this part, on its feed.
#[path = "moment_receipt.rs"]
pub mod receipt;

/// The moments on my own devices (4000d): a child of this part, on its feed.
#[path = "moment_sync.rs"]
pub mod sync;

#[derive(Debug, Clone)]
pub enum FeedQuery {
    /// What other members send (4000c).
    Receipt(receipt::ReceiptQuery),
    /// The moments on my own devices (4000d).
    Sync(sync::SyncQuery),
    /// `loadMoments()` (JSON text).
    Load,
    /// `sendingGroupIdOfMoment(id)`.
    SendingGroup { id: Option<String> },
    /// `fairWarmMomentIds(all, cap)` — the ids in the set's order (JSON text).
    Fair { all: Option<String>, cap: f64 },
    /// What one pass of `drainMomentOverflow` moves (JSON text; `[]` = done).
    DrainPick,
    /// What `archiveWarmMoments(ids)` moves (JSON text).
    WarmPick { ids: Option<String> },
    /// The record of a new moment (`addOwnMoment` before its medium is stored).
    Draft { input: Option<String>, small: Option<String>, now: String, child: bool, answers: Option<Value> },
    /// `moderationGroupIdOf`, `isMomentRemoved`, `activeHearts`,
    /// `momentHasMedia`, `momentMediaKind` — over the members they read (the
    /// bytes only as present or not).
    Readers { moment: Option<String> },
    /// `mayModerateMoment(moment, deviceId)`.
    MayModerate { moment: Option<String>, device_id: Option<String>, answers: Option<Value> },
    /// `mayModerateGroup(groupId, deviceId)`.
    MayModerateGroup { group_id: Option<String>, device_id: Option<String>, answers: Option<Value> },
    /// `isMomentTombstoned(id, author)`.
    Tombstoned { id: Option<String>, author: Option<String>, answers: Option<Value> },
    /// `groupOf(source)`: the group id and its vetting, always as a pair (JSON text).
    GroupOf { moment: Option<String> },
    /// `unionHearts(a, b)` / `unionComments(a, b)` (JSON text; `null` = `undefined`).
    Union { comments: bool, a: Option<String>, b: Option<String> },
    /// `loadMomentPending(room)` (JSON text).
    Pending { room: String },
    /// `listMomentPendingRooms()` — the rooms whose queue the store holds.
    PendingRooms,
    /// A revoke's queue: every entry of other moments (JSON text).
    PendingWithout { room: String, id: Option<String> },
}

#[derive(Debug, Clone)]
pub enum FeedAction {
    /// What other members send (4000c).
    Receipt(receipt::ReceiptAction),
    /// The moments on my own devices (4000d).
    Sync(sync::SyncAction),
    /// `writeMoments([moment, ...loadMoments()])`.
    Add { moment: Option<String> },
    /// `setOwnMomentHeart(id, me, on)`.
    Heart { id: Option<String>, me: Option<String>, on: Option<String> },
    /// `addOwnMomentComment(id, me, text)`.
    Comment { id: Option<String>, me: Option<String>, text: Option<String>, answers: Option<Value> },
    /// `removeMomentLocal(id)` — the feed part.
    Remove { id: Option<String> },
    /// `removeGroupMomentsLocal(groupId)` — the feed part.
    RemoveGroup { group_id: Option<String> },
    /// `removeGroupMomentPendingLocal(groupId)`.
    RemoveGroupPending { group_id: Option<String> },
    /// `moveGroupMomentsLocal(from, to)` — the feed part.
    Move { from: Option<String>, to: Option<String> },
    /// `assignMissingMomentGroupIds(candidates)`.
    Assign { candidates: Option<String> },
    /// `revetClaimedMomentGroups()`.
    Revet { answers: Option<Value> },
    /// Out of the warm feed what the archive took and still stands unchanged.
    TakeArchived { leaving: Option<String> },
    /// `tombstoneMoment(id, author)`.
    Tombstone { id: Option<String>, author: Option<String> },
    /// `addMomentPending` for an entry that is no revoke (stamped).
    PendingAdd { room: String, item: Option<String> },
    /// `storePending(room, items)`.
    PendingStore { room: String, items: Option<String> },
    /// `writeMomentPending(room, items)` — the store part.
    PendingWrite { room: String, items: Option<String> },
    /// `removeMomentPending(room, item)` — the store part.
    PendingRemove { room: String, item: Option<String> },
    /// `endMomentPostTrying(room, item, now)` — the store part.
    PendingEnd { room: String, item: Option<String>, now: f64 },
    /// The waiting entries of these moments out of every queue.
    PendingDrop { ids: Option<String> },
    /// `dropMomentFromPending(id)`.
    PendingDropOne { id: Option<String> },
}

impl FeedQuery {
    pub fn parse(v: Value) -> Result<FeedQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "moment feed question")?;
        let q = match q.as_str() {
            "load" => FeedQuery::Load,
            "sendingGroup" => FeedQuery::SendingGroup { id: m.opt_string("id")? },
            "fair" => FeedQuery::Fair { all: m.opt_string("all")?, cap: m.number("cap")? },
            "drainPick" => FeedQuery::DrainPick,
            "warmPick" => FeedQuery::WarmPick { ids: m.opt_string("ids")? },
            "draft" => FeedQuery::Draft {
                input: m.opt_string("input")?,
                small: m.opt_string("small")?,
                now: m.string("now")?,
                child: m.bool("child")?,
                answers: m.value("answers"),
            },
            "readers" => FeedQuery::Readers { moment: m.opt_string("moment")? },
            "mayModerate" => FeedQuery::MayModerate { moment: m.opt_string("moment")?, device_id: m.opt_string("deviceId")?, answers: m.value("answers") },
            "mayModerateGroup" => {
                FeedQuery::MayModerateGroup { group_id: m.opt_string("groupId")?, device_id: m.opt_string("deviceId")?, answers: m.value("answers") }
            }
            "tombstoned" => FeedQuery::Tombstoned { id: m.opt_string("id")?, author: m.opt_string("author")?, answers: m.value("answers") },
            "groupOf" => FeedQuery::GroupOf { moment: m.opt_string("moment")? },
            "union" => FeedQuery::Union { comments: m.bool("comments")?, a: m.opt_string("a")?, b: m.opt_string("b")? },
            "pending" => FeedQuery::Pending { room: m.string("room")? },
            "pendingRooms" => FeedQuery::PendingRooms,
            "pendingWithout" => FeedQuery::PendingWithout { room: m.string("room")?, id: m.opt_string("id")? },
            other => match receipt::ReceiptQuery::parse(other, &mut m)? {
                Some(r) => FeedQuery::Receipt(r),
                None => match sync::SyncQuery::parse(other, &mut m)? {
                    Some(q) => FeedQuery::Sync(q),
                    None => return Err(format!("moment feed question: unknown variant `{other}`")),
                },
            },
        };
        // The plain readers take no answers.
        let _ = m.value("answers");
        m.done()?;
        Ok(q)
    }
}

impl FeedAction {
    pub fn parse(v: Value) -> Result<FeedAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "moment feed action")?;
        let a = match op.as_str() {
            "add" => FeedAction::Add { moment: m.opt_string("moment")? },
            "heart" => FeedAction::Heart { id: m.opt_string("id")?, me: m.opt_string("me")?, on: m.opt_string("on")? },
            "comment" => FeedAction::Comment { id: m.opt_string("id")?, me: m.opt_string("me")?, text: m.opt_string("text")?, answers: m.value("answers") },
            "remove" => FeedAction::Remove { id: m.opt_string("id")? },
            "removeGroup" => FeedAction::RemoveGroup { group_id: m.opt_string("groupId")? },
            "removeGroupPending" => FeedAction::RemoveGroupPending { group_id: m.opt_string("groupId")? },
            "move" => FeedAction::Move { from: m.opt_string("from")?, to: m.opt_string("to")? },
            "assign" => FeedAction::Assign { candidates: m.opt_string("candidates")? },
            "revet" => FeedAction::Revet { answers: m.value("answers") },
            "takeArchived" => FeedAction::TakeArchived { leaving: m.opt_string("leaving")? },
            "tombstone" => FeedAction::Tombstone { id: m.opt_string("id")?, author: m.opt_string("author")? },
            "pendingAdd" => FeedAction::PendingAdd { room: m.string("room")?, item: m.opt_string("item")? },
            "pendingStore" => FeedAction::PendingStore { room: m.string("room")?, items: m.opt_string("items")? },
            "pendingWrite" => FeedAction::PendingWrite { room: m.string("room")?, items: m.opt_string("items")? },
            "pendingRemove" => FeedAction::PendingRemove { room: m.string("room")?, item: m.opt_string("item")? },
            "pendingEnd" => FeedAction::PendingEnd { room: m.string("room")?, item: m.opt_string("item")?, now: m.number("now")? },
            "pendingDrop" => FeedAction::PendingDrop { ids: m.opt_string("ids")? },
            "pendingDropOne" => FeedAction::PendingDropOne { id: m.opt_string("id")? },
            other => match receipt::ReceiptAction::parse(other, &mut m)? {
                Some(r) => FeedAction::Receipt(r),
                None => match sync::SyncAction::parse(other, &mut m)? {
                    Some(a) => FeedAction::Sync(a),
                    None => return Err(format!("moment feed action: unknown variant `{other}`")),
                },
            },
        };
        let _ = m.value("answers");
        m.done()?;
        Ok(a)
    }
}

// ── JavaScript's ways with the values ───────────────────────────────────────

/// A caller's value from its JSON text (`None` = `undefined`).
fn val(text: &Option<String>) -> Result<Option<Jv>, CoreError> {
    jsx::parse_opt(text.as_deref())
}

fn s(v: &str) -> Jv {
    Jv::s(v)
}

/// `v.length` — of a string its units, of an array its elements, of an
/// object its member `length`; of anything else `undefined`.
fn length(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Str(x)) => Some(Jv::Num(x.len() as f64)),
        Some(Jv::Arr(a)) => Some(Jv::Num(a.len() as f64)),
        Some(Jv::Obj(o)) => o.get("length").cloned(),
        _ => None,
    }
}

/// `v.at`: a string's and an array's `at` is the built-in function.
enum At<'a> {
    Undefined,
    Value(&'a Jv),
    Function(u8),
}

fn at_of(v: Option<&Jv>) -> At<'_> {
    match v {
        Some(Jv::Obj(o)) => o.get("at").map_or(At::Undefined, At::Value),
        Some(Jv::Str(_)) => At::Function(0),
        Some(Jv::Arr(_)) => At::Function(1),
        _ => At::Undefined,
    }
}

/// `v.at ?? ""` as `<` compares it.
fn at_or_empty(v: Option<&Jv>) -> Jv {
    match at_of(v) {
        At::Undefined | At::Value(Jv::Null) => s(""),
        At::Value(x) => x.clone(),
        At::Function(_) => s(AT_FN_TEXT),
    }
}

/// `a?.at === b?.at`.
fn same_at(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (at_of(a), at_of(b)) {
        (At::Undefined, At::Undefined) => true,
        (At::Value(x), At::Value(y)) => x.strict_eq(y),
        (At::Function(x), At::Function(y)) => x == y,
        _ => false,
    }
}

/// SameValueZero of two values read from ONE parse, where an object is only
/// itself — `(value, index of its holder)`; values of other origins pass
/// `None` and an object then is never the same.
fn same_value(a: (Option<&Jv>, Option<usize>), b: (Option<&Jv>, Option<usize>)) -> bool {
    match (a.0, b.0) {
        (Some(Jv::Obj(_)) | Some(Jv::Arr(_)), _) | (_, Some(Jv::Obj(_)) | Some(Jv::Arr(_))) => a.1.is_some() && a.1 == b.1,
        _ => jsx::same(a.0, b.0),
    }
}

/// A `Set` / `Map` key list under SameValueZero (see [`same_value`]).
#[derive(Default)]
struct Keys<'a> {
    keys: Vec<(Option<&'a Jv>, Option<usize>)>,
}

impl<'a> Keys<'a> {
    fn position(&self, k: (Option<&'a Jv>, Option<usize>)) -> Option<usize> {
        self.keys.iter().position(|x| same_value(*x, k))
    }
    fn has(&self, k: (Option<&'a Jv>, Option<usize>)) -> bool {
        self.position(k).is_some()
    }
    /// `add`: the position (new or old).
    fn add(&mut self, k: (Option<&'a Jv>, Option<usize>)) -> usize {
        match self.position(k) {
            Some(i) => i,
            None => {
                self.keys.push(k);
                self.keys.len() - 1
            }
        }
    }
}

/// `(b?.createdAt ?? "").localeCompare(a?.createdAt ?? "")` — newest first;
/// the receiver must be a string.
fn newest_first(a: &Jv, b: &Jv) -> Result<bool, ()> {
    let recv = match b.get("createdAt") {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Str(x)) => x.clone(),
        Some(_) => return Err(()),
    };
    let arg = match a.get("createdAt") {
        None | Some(Jv::Null) => Vec::new(),
        other => jsx::to_js_string(other),
    };
    Ok(text::collate(&recv, &arg) == std::cmp::Ordering::Less)
}

/// `[...list].sort(newestFirst)` over indices into `all`.
fn sort_newest(all: &[Jv], idx: &mut [usize]) -> Result<(), CoreError> {
    let mut items: Vec<Jv> = idx.iter().map(|&i| Jv::Num(i as f64)).collect();
    let mut failed = false;
    jsx::v8_sort(&mut items, &mut |x, y| {
        if failed {
            return false;
        }
        let (Jv::Num(i), Jv::Num(j)) = (x, y) else { return false };
        match newest_first(&all[*i as usize], &all[*j as usize]) {
            Ok(b) => b,
            Err(()) => {
                failed = true;
                false
            }
        }
    });
    if failed {
        return Err(jsx::type_err());
    }
    for (k, v) in items.iter().enumerate() {
        if let Jv::Num(i) = v {
            idx[k] = *i as usize;
        }
    }
    Ok(())
}

/// `m.id` where `m` may be `null` (which throws).
fn id_of(m: &Jv) -> Result<Option<&Jv>, CoreError> {
    jsx::prop(Some(m), "id")
}

fn iso_now(cx: &Context) -> Jv {
    s(&iso(cx.clock.now()))
}

/// `{...m}` with changes: `Some(v)` sets, `None` removes.
fn with(m: &Jv, changes: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = Lit::new();
    o.spread(Some(m));
    for (k, v) in changes {
        match v {
            Some(v) => {
                o.set(k, Some(v.clone()));
            }
            None => {
                o.0.remove(k);
            }
        }
    }
    o.done()
}

/// `const { k, ...rest } = m`.
fn without(m: &Jv, k: &str) -> Jv {
    with(m, &[(k, None)])
}

fn committed(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `JSON.parse(text ?? fallback)`; `None` where it throws.
fn parse_or(text: Option<String>, fallback: &str) -> Option<Jv> {
    Jv::parse(text.as_deref().unwrap_or(fallback))
}

// ── the recipient table (1490bi) ────────────────────────────────────────────

/// `readRecipientTable()`: the stored lists, only arrays (a map without
/// prototype — every name is just a name).
fn read_table(cx: &Context) -> JsObject<Jv> {
    let mut out = JsObject::new();
    if let Some(Jv::Obj(o)) = parse_or(committed(cx, &keys::AREGOLAND_MOMENTS_RECIPIENTS), "{}") {
        for (k, v) in o.iter() {
            if matches!(v, Jv::Arr(_)) {
                out.set(k, v.clone());
            }
        }
    }
    out
}

/// cyrb53 of a text's UTF-16 units, base 36.
pub fn hash53(s: &[u16]) -> String {
    let (mut h1, mut h2): (u32, u32) = (0xdeadbeef, 0x41c6ce57);
    for &ch in s {
        h1 = (h1 ^ ch as u32).wrapping_mul(2654435761);
        h2 = (h2 ^ ch as u32).wrapping_mul(1597334677);
    }
    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2246822507) ^ (h2 ^ (h2 >> 13)).wrapping_mul(3266489909);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2246822507) ^ (h1 ^ (h1 >> 13)).wrapping_mul(3266489909);
    let mut n: u64 = 4294967296u64 * (2097151 & h2) as u64 + h1 as u64;
    if n == 0 {
        return "0".into();
    }
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    while n > 0 {
        out.push(digits[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// The lists one write has already placed, with their keys: a feed or a queue
/// holds the same list on many entries, and its text and hash are made once.
/// The key of a list never changes within one write (the table only grows),
/// and two lists are equal as values exactly when their JSON texts are.
type Placed = Vec<(Jv, String)>;

/// `recipientRef(list, table, changed)`.
fn recipient_ref(list: &Jv, table: &mut JsObject<Jv>, changed: &mut bool, placed: &mut Placed) -> String {
    if let Some((_, key)) = placed.iter().find(|(l, _)| l == list) {
        return key.clone();
    }
    let base = format!("rl-{}", hash53(&u16s(&list.text())));
    let mut n = 0usize;
    let key = loop {
        let key = if n == 0 { base.clone() } else { format!("{base}-{n}") };
        match table.get(&key) {
            None => {
                table.set(&key, list.clone());
                *changed = true;
                break key;
            }
            Some(have) if have == list => break key,
            Some(_) => n += 1,
        }
    };
    placed.push((list.clone(), key.clone()));
    key
}

/// `compactMoment(m, table, changed)`: the stored form.
fn compact(m: &Jv, table: &mut JsObject<Jv>, changed: &mut bool, placed: &mut Placed) -> Jv {
    let list = match m.get("recipients") {
        Some(l @ Jv::Arr(a)) if m.truthy() && a.len() >= RECIPIENT_LIST_MIN => l,
        _ => return m.clone(),
    };
    let key = recipient_ref(list, table, changed, placed);
    with(&without(m, "recipients"), &[("recipientsRef", Some(s(&key)))])
}

/// `expandMoment(m, table)`: the list filled in, `[]` for a missing one.
fn expand(m: Jv, table: &JsObject<Jv>) -> Jv {
    let Some(Jv::Str(r)) = m.get("recipientsRef") else { return m };
    let list = table.get(&lossy(r)).cloned().unwrap_or(Jv::Arr(Vec::new()));
    with(&without(&m, "recipientsRef"), &[("recipients", Some(list))])
}

/// `storeCompact`: the table first, then the entries.
fn store_compact(cx: &Context, key: &LocalKey, entries: Vec<Jv>, table: &JsObject<Jv>, changed: bool) -> bool {
    if changed && !jsx::write(cx, &keys::AREGOLAND_MOMENTS_RECIPIENTS, &Jv::Obj(table.clone()).text()) {
        return false;
    }
    jsx::write(cx, key, &Jv::Arr(entries).text())
}

// ── the feed ────────────────────────────────────────────────────────────────

/// `loadMoments()`.
pub fn load(cx: &Context) -> Vec<Jv> {
    let Some(Jv::Arr(raw)) = parse_or(committed(cx, &keys::AREGOLAND_MOMENTS), "[]") else { return Vec::new() };
    if !raw.iter().any(|m| matches!(m.get("recipientsRef"), Some(Jv::Str(_)))) {
        return raw;
    }
    let table = read_table(cx);
    raw.into_iter().map(|m| expand(m, &table)).collect()
}

/// `storeFeed(list)`.
fn store_feed(cx: &Context, list: &[Jv]) -> bool {
    let mut table = read_table(cx);
    let mut changed = false;
    let mut placed = Placed::new();
    let out: Vec<Jv> = list.iter().map(|m| compact(m, &mut table, &mut changed, &mut placed)).collect();
    store_compact(cx, &keys::AREGOLAND_MOMENTS, out, &table, changed)
}

/// What `writeMoments` did: stored, and whether the move into the archive is due.
struct Wrote {
    ok: bool,
    drain: bool,
}

/// `writeMoments(moments)`: newest first, stored; over the cap the move is due.
fn write_moments(cx: &Context, list: &[Jv]) -> Result<Wrote, CoreError> {
    let mut idx: Vec<usize> = (0..list.len()).collect();
    sort_newest(list, &mut idx)?;
    let sorted: Vec<Jv> = idx.iter().map(|&i| list[i].clone()).collect();
    let ok = store_feed(cx, &sorted);
    Ok(Wrote { ok, drain: ok && sorted.len() > MOMENTS_CAP })
}

/// `fairWarmMomentIds(all, cap)` as indices of the kept moments, in the set's
/// order.
fn fair_warm(all: &[Jv], cap: f64) -> Result<Vec<usize>, CoreError> {
    let mut groups_keys = Keys::default();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let empty = s("");
    for (i, m) in all.iter().enumerate() {
        if !jsx::truthy(m.get("id")) {
            continue;
        }
        let key = match m.get("groupId") {
            None | Some(Jv::Null) => Some(&empty),
            other => other,
        };
        let g = groups_keys.add((key, Some(i)));
        if g == groups.len() {
            groups.push(vec![i]);
        } else {
            groups[g].push(i);
        }
    }
    // `.sort((a, b) => a.length - b.length)`
    let mut order: Vec<Jv> = (0..groups.len()).map(|g| Jv::Num(g as f64)).collect();
    jsx::v8_sort(&mut order, &mut |x, y| match (x, y) {
        (Jv::Num(a), Jv::Num(b)) => (groups[*a as usize].len() as f64 - groups[*b as usize].len() as f64) < 0.0,
        _ => false,
    });
    let mut keep_keys = Keys::default();
    let mut keep: Vec<usize> = Vec::new();
    fn add<'a>(i: usize, keep_keys: &mut Keys<'a>, keep: &mut Vec<usize>, all: &'a [Jv]) {
        let before = keep_keys.keys.len();
        keep_keys.add((all[i].get("id"), Some(i)));
        if keep_keys.keys.len() > before {
            keep.push(i);
        }
    }
    let n = order.len();
    let mut room = cap;
    for (k, g) in order.iter().enumerate() {
        let Jv::Num(g) = g else { continue };
        let list = &groups[*g as usize];
        let share = (room / (n - k) as f64).floor();
        let len = list.len() as f64;
        // `Math.min(list.length, share)`
        let take = if share.is_nan() { f64::NAN } else { len.min(share) };
        let mut sorted = list.clone();
        sort_newest(all, &mut sorted)?;
        // `slice(0, take)`
        let end = if take.is_nan() {
            0
        } else if take < 0.0 {
            (len + take.trunc()).max(0.0) as usize
        } else {
            take.trunc().min(len) as usize
        };
        for &i in &sorted[..end] {
            add(i, &mut keep_keys, &mut keep, all);
        }
        room -= take;
    }
    if room > 0.0 {
        let mut every: Vec<usize> = (0..all.len()).collect();
        sort_newest(all, &mut every)?;
        for i in every {
            if room <= 0.0 {
                break;
            }
            let m = &all[i];
            if !jsx::truthy(m.get("id")) || keep_keys.has((m.get("id"), Some(i))) {
                continue;
            }
            add(i, &mut keep_keys, &mut keep, all);
            room -= 1.0;
        }
    }
    Ok(keep)
}

/// One pass of the move: what leaves the warm feed (`[]` = nothing).
fn drain_pick(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    let all = load(cx);
    if all.len() <= MOMENTS_CAP {
        return Ok(Vec::new());
    }
    let keep = fair_warm(&all, MOMENTS_CAP as f64)?;
    let kept: Keys<'_> = Keys { keys: keep.iter().map(|&i| (all[i].get("id"), Some(i))).collect() };
    let mut idx: Vec<usize> = (0..all.len()).collect();
    sort_newest(&all, &mut idx)?;
    Ok(idx
        .into_iter()
        .filter(|&i| jsx::truthy(all[i].get("id")) && !kept.has((all[i].get("id"), Some(i))))
        .filter(|&i| !jsx::truthy(all[i].get("photo")) && !jsx::truthy(all[i].get("video")))
        .take(ARCHIVE_BATCH)
        .map(|i| all[i].clone())
        .collect())
}

/// `archiveWarmMoments(ids)`: the warm moments of these ids without bytes.
fn warm_pick(cx: &Context, ids: Option<Jv>) -> Result<Vec<Jv>, CoreError> {
    // `new Set(ids.filter(Boolean))`
    let ids = match ids {
        Some(Jv::Arr(a)) => a.into_iter().filter(Jv::truthy).collect::<Vec<_>>(),
        _ => return Err(jsx::type_err()),
    };
    Ok(load(cx)
        .into_iter()
        .filter(|m| {
            let id = m.get("id");
            ids.iter().any(|w| same_value((Some(w), None), (id, None))) && !jsx::truthy(m.get("photo")) && !jsx::truthy(m.get("video"))
        })
        .collect())
}

/// The second half of `moveToArchive`: out of the warm feed what the archive
/// took and still stands unchanged (id + stamp). `None`: nothing moved.
fn take_archived(cx: &Context, leaving: Option<Jv>) -> Result<Option<usize>, CoreError> {
    let leaving = match leaving {
        Some(Jv::Arr(a)) => a,
        _ => return Err(jsx::type_err()),
    };
    // `new Map(leaving.map((m) => [m.id, m.updatedAt ?? ""]))` — a later entry wins.
    let empty = s("");
    let mut moved: Vec<(Option<Jv>, Jv)> = Vec::new();
    for m in &leaving {
        let id = id_of(m)?.cloned();
        let stamp = match jsx::get(Some(m), "updatedAt") {
            None | Some(Jv::Null) => empty.clone(),
            Some(x) => x.clone(),
        };
        match moved.iter_mut().find(|(k, _)| same_value((k.as_ref(), None), (id.as_ref(), None))) {
            Some(e) => e.1 = stamp,
            None => moved.push((id, stamp)),
        }
    }
    let before = load(cx);
    let next: Vec<Jv> = before
        .iter()
        .filter(|m| {
            let id = m.get("id");
            let Some((_, stamp)) = moved.iter().find(|(k, _)| same_value((k.as_ref(), None), (id, None))) else { return true };
            let now = match m.get("updatedAt") {
                None | Some(Jv::Null) => &empty,
                Some(x) => x,
            };
            !stamp.strict_eq(now)
        })
        .cloned()
        .collect();
    if next.len() == before.len() || !store_feed(cx, &next) {
        return Ok(None);
    }
    Ok(Some(next.len()))
}

/// Why an own action did not go through, or what it changed.
enum Mutated {
    Blocked(&'static str),
    Done { moment: Jv, drain: bool },
}

/// `mutateMoment(id, mutate)`.
fn mutate(cx: &Context, id: Option<&Jv>, f: impl FnOnce(&Jv) -> Result<Jv, CoreError>) -> Result<Mutated, CoreError> {
    let mut all = load(cx);
    let mut idx = None;
    for (i, m) in all.iter().enumerate() {
        if jsx::same(id_of(m)?, id) {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else { return Ok(Mutated::Blocked("gone")) };
    if jsx::truthy(all[i].get("removedBy")) {
        return Ok(Mutated::Blocked("gone"));
    }
    all[i] = f(&all[i])?;
    let w = write_moments(cx, &all)?;
    if !w.ok {
        return Ok(Mutated::Blocked("storage"));
    }
    Ok(Mutated::Done { moment: all[i].clone(), drain: w.drain })
}

fn mutated(r: Mutated, msg: impl FnOnce() -> Jv) -> Value {
    match r {
        Mutated::Blocked(b) => json!({ "blocked": b }),
        Mutated::Done { moment, drain } => json!({ "done": msg().text(), "moment": moment.text(), "drain": drain }),
    }
}

/// A map in insertion order over SameValueZero keys of values of one list.
fn union_by<'a>(items: &'a [Jv], key: impl Fn(&'a Jv) -> Result<Option<&'a Jv>, CoreError>, mut keep: impl FnMut(&Jv, &Jv) -> bool) -> Result<Vec<Jv>, CoreError> {
    let mut keys = Keys::default();
    let mut values: Vec<Jv> = Vec::new();
    for (i, h) in items.iter().enumerate() {
        let k = key(h)?;
        match keys.position((k, Some(i))) {
            Some(p) => {
                if keep(&values[p], h) {
                    values[p] = h.clone();
                }
            }
            None => {
                keys.add((k, Some(i)));
                values.push(h.clone());
            }
        }
    }
    Ok(values)
}

/// `[...(a ?? []), ...(b ?? [])]`.
fn both(a: Option<&Jv>, b: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for v in [a, b] {
        match v {
            None | Some(Jv::Null) => {}
            Some(x) => out.extend(x.iterate().map_err(|_| jsx::type_err())?),
        }
    }
    Ok(out)
}

/// `unionHearts(a, b)`: per person the latest `at`; `None` = `undefined`.
pub fn union_hearts(a: Option<&Jv>, b: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    if !jsx::truthy(length(a).as_ref()) && !jsx::truthy(length(b).as_ref()) {
        return Ok(match a {
            None | Some(Jv::Null) => b.cloned(),
            Some(x) => Some(x.clone()),
        });
    }
    let all = both(a, b)?;
    let out = union_by(&all, |h| jsx::prop(Some(h), "deviceId"), |prev, h| !prev.truthy() || jsx::lt(Some(&at_or_empty(Some(prev))), Some(&at_or_empty(Some(h)))))?;
    Ok(Some(Jv::Arr(out)))
}

/// `unionComments(a, b)`: insert-only per id, by `createdAt`.
pub fn union_comments(a: Option<&Jv>, b: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    if !jsx::truthy(length(a).as_ref()) && !jsx::truthy(length(b).as_ref()) {
        return Ok(match a {
            None | Some(Jv::Null) => b.cloned(),
            Some(x) => Some(x.clone()),
        });
    }
    let all = both(a, b)?;
    let mut out = union_by(&all, |c| jsx::prop(Some(c), "id"), |_, _| false)?;
    // `String(x.createdAt ?? "").localeCompare(String(y.createdAt ?? ""))`
    let stamp = |c: &Jv| match c.get("createdAt") {
        None | Some(Jv::Null) => Vec::new(),
        other => jsx::to_js_string(other),
    };
    jsx::v8_sort(&mut out, &mut |x, y| text::collate(&stamp(x), &stamp(y)) == std::cmp::Ordering::Less);
    Ok(Some(Jv::Arr(out)))
}

fn heart(cx: &Context, id: Option<Jv>, me: Option<Jv>, on: Option<Jv>) -> Result<Value, CoreError> {
    let at = iso_now(cx);
    let mut fields: Option<(Option<Jv>, Option<Jv>)> = None;
    let r = mutate(cx, id.as_ref(), |m| {
        let device = jsx::prop(me.as_ref(), "deviceId")?.cloned();
        let name = jsx::prop(me.as_ref(), "name")?.cloned();
        let mut h = Lit::new();
        h.set("deviceId", device.clone()).set("name", name.clone()).set("at", Some(at.clone())).set("on", on.clone());
        fields = Some((device, name));
        let hearts = union_hearts(m.get("hearts"), Some(&Jv::Arr(vec![h.done()])))?;
        Ok(with_lit(m, "hearts", hearts))
    })?;
    Ok(mutated(r, || {
        let (device, name) = fields.clone().unwrap_or((None, None));
        let mut o = Lit::new();
        o.set("_t", Some(s("moment_react"))).set("momentId", id.clone()).set("deviceId", device).set("name", name).set("on", on.clone()).set("at", Some(at.clone()));
        o.done()
    }))
}

/// `{...m, k: v}` where `v` may be `undefined`.
fn with_lit(m: &Jv, k: &str, v: Option<Jv>) -> Jv {
    let mut o = Lit::new();
    o.spread(Some(m));
    o.set(k, v);
    o.done()
}

fn comment(cx: &Context, ask: &mut Ask, id: Option<Jv>, me: Option<Jv>, text_v: Option<Jv>) -> Run<Value> {
    // `text.trim()`
    let trimmed = match &text_v {
        Some(Jv::Str(t)) => text::trim(t).to_vec(),
        _ => return Err(jsx::type_err().into()),
    };
    if trimmed.is_empty() {
        return Ok(json!({ "blocked": "empty" }));
    }
    let comment_id = ask.fresh_id("comment-")?;
    let mut c = Lit::new();
    c.set("id", Some(comment_id))
        .set("authorDeviceId", jsx::prop(me.as_ref(), "deviceId")?.cloned())
        .set("authorName", jsx::prop(me.as_ref(), "name")?.cloned())
        .set("text", Some(Jv::Str(trimmed)))
        .set("createdAt", Some(iso_now(cx)));
    let c = c.done();
    let r = mutate(cx, id.as_ref(), |m| {
        let comments = union_comments(m.get("comments"), Some(&Jv::Arr(vec![c.clone()])))?;
        Ok(with_lit(m, "comments", comments))
    })?;
    Ok(mutated(r, || {
        let mut o = Lit::new();
        o.set("_t", Some(s("moment_comment"))).set("momentId", id.clone()).set("comment", Some(c.clone()));
        o.done()
    }))
}

/// `removeMomentLocal(id)`, the feed part.
fn remove(cx: &Context, id: Option<Jv>) -> Result<Value, CoreError> {
    let all = load(cx);
    let mut next = Vec::new();
    for m in &all {
        if !jsx::same(id_of(m)?, id.as_ref()) {
            next.push(m.clone());
        }
    }
    if next.len() == all.len() {
        return Ok(json!({ "removed": false }));
    }
    let media = all.iter().find(|m| jsx::same(m.get("id"), id.as_ref())).and_then(|m| m.get("mediaId")).map(Jv::text);
    let w = write_moments(cx, &next)?;
    if !w.ok {
        return Ok(json!({ "removed": false }));
    }
    Ok(json!({ "removed": true, "media": media, "drain": w.drain }))
}

/// `removeGroupMomentsLocal(groupId)`, the feed part.
fn remove_group(cx: &Context, group: Option<Jv>) -> Result<Value, CoreError> {
    let none = json!({ "count": 0 });
    if !jsx::truthy(group.as_ref()) {
        return Ok(none);
    }
    let all = load(cx);
    let of_group = |m: &Jv| m.truthy() && (jsx::same(m.get("groupId"), group.as_ref()) || jsx::same(m.get("groupIdClaimed"), group.as_ref()));
    let gone: Vec<usize> = (0..all.len()).filter(|&i| of_group(&all[i])).collect();
    if gone.is_empty() {
        return Ok(none);
    }
    let gone_keys: Keys<'_> = Keys { keys: gone.iter().map(|&i| (all[i].get("id"), Some(i))).collect() };
    let mut media = Vec::new();
    let mut next = Vec::new();
    for (i, m) in all.iter().enumerate() {
        if gone_keys.has((id_of(m)?, Some(i))) {
            media.push(m.get("mediaId").map_or(Value::Null, |v| Value::String(v.text())));
        }
    }
    for (i, m) in all.iter().enumerate() {
        if !gone_keys.has((id_of(m)?, Some(i))) {
            next.push(m.clone());
        }
    }
    let w = write_moments(cx, &next)?;
    if !w.ok {
        return Ok(none);
    }
    // Each id as `[id]`, `undefined` as `[]` (JSON has no `undefined` in a list).
    let ids: Vec<Jv> = gone.iter().map(|&i| Jv::Arr(all[i].get("id").cloned().into_iter().collect())).collect();
    Ok(json!({ "count": gone.len(), "ids": Jv::Arr(ids).text(), "media": media, "drain": w.drain }))
}

/// `moveGroupMomentsLocal(from, to)`, the feed part.
fn move_group(cx: &Context, from: Option<Jv>, to: Option<Jv>) -> Result<Value, CoreError> {
    let none = json!({ "count": 0 });
    if !jsx::truthy(from.as_ref()) || !jsx::truthy(to.as_ref()) || jsx::same(from.as_ref(), to.as_ref()) {
        return Ok(none);
    }
    let stamp = iso_now(cx);
    let all = load(cx);
    let mut moved = Vec::new();
    let next: Vec<Jv> = all
        .iter()
        .map(|m| {
            if !m.truthy() || (!jsx::same(m.get("groupId"), from.as_ref()) && !jsx::same(m.get("groupIdClaimed"), from.as_ref())) {
                return m.clone();
            }
            let mut o = Lit::new();
            o.spread(Some(m));
            if jsx::same(m.get("groupId"), from.as_ref()) {
                o.set("groupId", to.clone());
            }
            if jsx::same(m.get("groupIdClaimed"), from.as_ref()) {
                o.set("groupIdClaimed", to.clone());
            }
            o.set("updatedAt", Some(stamp.clone()));
            let m2 = o.done();
            moved.push(m2.clone());
            m2
        })
        .collect();
    if moved.is_empty() {
        return Ok(none);
    }
    let w = write_moments(cx, &next)?;
    if !w.ok {
        return Ok(none);
    }
    Ok(json!({ "count": moved.len(), "moved": Jv::Arr(moved).text(), "drain": w.drain }))
}

/// `matchMomentGroup(moment, candidates)`.
fn match_group(moment: &Jv, candidates: &Jv) -> Result<Option<Jv>, CoreError> {
    let recipients = match moment.get("recipients") {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(jsx::type_err()),
    };
    let ids: Vec<Jv> = recipients.iter().filter_map(|r| r.get("deviceId")).filter(|d| d.truthy()).cloned().collect();
    if ids.is_empty() {
        return Ok(None);
    }
    let mut exact = Vec::new();
    let mut shifted = Vec::new();
    for c in candidates.iterate().map_err(|_| jsx::type_err())? {
        if !jsx::truthy(c.get("groupId")) || !jsx::truthy(length(c.get("memberDeviceIds")).as_ref()) {
            continue;
        }
        let round = match c.get("roundDeviceIds") {
            None | Some(Jv::Null) => Vec::new(),
            Some(x) => x.iterate().map_err(|_| jsx::type_err())?,
        };
        let in_round = |v: Option<&Jv>| round.iter().any(|r| jsx::same(Some(r), v));
        if !in_round(moment.get("authorDeviceId")) {
            continue;
        }
        let nobody_joined = ids.iter().all(|id| in_round(Some(id)));
        let Some(Jv::Arr(members)) = c.get("memberDeviceIds") else { return Err(jsx::type_err()) };
        let mut nobody_left = true;
        for devices in members {
            let Jv::Arr(devices) = devices else { return Err(jsx::type_err()) };
            if !devices.iter().any(|d| ids.iter().any(|id| jsx::same(Some(id), Some(d)))) {
                nobody_left = false;
                break;
            }
        }
        let group = c.get("groupId").cloned();
        if nobody_joined && nobody_left {
            exact.push(group);
        } else if nobody_joined || nobody_left {
            shifted.push(group);
        }
    }
    if !exact.is_empty() {
        return Ok(if exact.len() == 1 { exact.remove(0) } else { None });
    }
    Ok(if shifted.len() == 1 { shifted.remove(0) } else { None })
}

/// `assignMissingMomentGroupIds(candidates)`.
fn assign(cx: &Context, candidates: Option<Jv>) -> Result<Value, CoreError> {
    let none = json!({ "count": 0 });
    let Some(candidates) = candidates.filter(|c| jsx::truthy(length(Some(c)).as_ref())) else { return Ok(none) };
    let mut all = load(cx);
    let mut assigned = 0;
    for i in 0..all.len() {
        let m = &all[i];
        if !m.truthy() || jsx::truthy(m.get("groupId")) || jsx::truthy(m.get("family")) {
            continue;
        }
        let Some(group) = match_group(m, &candidates)? else { continue };
        all[i] = with(&without(m, "groupIdVetted"), &[("groupId", Some(group))]);
        assigned += 1;
    }
    if assigned == 0 {
        return Ok(none);
    }
    let w = write_moments(cx, &all)?;
    if !w.ok {
        return Ok(none);
    }
    Ok(json!({ "count": assigned, "drain": w.drain }))
}

/// `loadGroupMembers(id).some((m) => m.deviceId === d || isSenderAccountProven(m.deviceId, d))`.
fn is_member(ask: &mut Ask, group: Option<&Jv>, device: Option<&Jv>) -> Run<bool> {
    for m in ask.group_members(group)? {
        let d = m.get("deviceId");
        if jsx::same(d, device) || ask.account_proven(d, device) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `revetClaimedMomentGroups()`.
fn revet(cx: &Context, ask: &mut Ask) -> Run<Value> {
    let none = json!({ "count": 0 });
    let mut all = load(cx);
    let mut vetted = 0;
    for i in 0..all.len() {
        let m = &all[i];
        let claimed = m.get("groupIdClaimed").cloned();
        if !m.truthy() || !jsx::truthy(claimed.as_ref()) || jsx::truthy(m.get("groupIdVetted")) {
            continue;
        }
        if !is_member(ask, claimed.as_ref(), m.get("authorDeviceId"))? {
            continue;
        }
        all[i] = with(&without(m, "groupIdClaimed"), &[("groupId", claimed), ("groupIdVetted", Some(Jv::Bool(true)))]);
        vetted += 1;
    }
    if vetted == 0 {
        return Ok(none);
    }
    ask.check()?;
    let w = write_moments(cx, &all)?;
    if !w.ok {
        return Ok(none);
    }
    Ok(json!({ "count": vetted, "drain": w.drain }))
}

fn send_group(cx: &Context, id: Option<Jv>) -> Result<Value, CoreError> {
    if !jsx::truthy(id.as_ref()) {
        return Ok(Value::Null);
    }
    let feed = load(cx);
    for m in &feed {
        if jsx::same(id_of(m)?, id.as_ref()) {
            return Ok(match m.get("groupId") {
                Some(Jv::Str(g)) if !g.is_empty() => Value::String(lossy(g)),
                _ => Value::Null,
            });
        }
    }
    Ok(Value::Null)
}

// ── moderation (11.27) ──────────────────────────────────────────────────────

/// `moderationGroupIdOf(moment)`.
pub fn moderation_group(m: Option<&Jv>) -> U16 {
    if !jsx::truthy(jsx::get(m, "groupIdVetted")) {
        return Vec::new();
    }
    match jsx::get(m, "groupId") {
        Some(Jv::Str(g)) => g.clone(),
        _ => Vec::new(),
    }
}

/// `sanitizeModerators(list)`.
pub fn sanitize_moderators(list: Option<&Jv>) -> Option<Vec<U16>> {
    let Some(Jv::Arr(items)) = list else { return None };
    let mut out: Vec<U16> = Vec::new();
    for x in items {
        if let Jv::Str(t) = x {
            if !text::trim(t).is_empty() && !out.contains(t) {
                out.push(t.clone());
            }
        }
    }
    out.truncate(MODERATORS_CAP);
    (!out.is_empty()).then_some(out)
}

/// `isProvenBoundFounder(groupId, deviceId)`.
fn bound_founder(ask: &mut Ask, group: &Jv, device: Option<&Jv>) -> Run<bool> {
    if !group.truthy() || !jsx::truthy(device) || ask.founder_anchor(group)?.is_none() {
        return Ok(false);
    }
    if ask.group_members(Some(group))?.is_empty() {
        return Ok(false);
    }
    if !ask.handed_over(group)?.is_empty() {
        return Ok(false);
    }
    ask.founder_actor(group, device)
}

/// `isDesignatedModerator(moment, deviceId)`.
fn designated(ask: &mut Ask, m: &Jv, device: Option<&Jv>) -> Run<bool> {
    let Some(list) = sanitize_moderators(m.get("moderators")) else { return Ok(false) };
    for id in &list {
        let id = Jv::Str(id.clone());
        if jsx::same(Some(&id), device) || ask.account_proven(Some(&id), device) {
            return Ok(true);
        }
    }
    let handed = Jv::Str(moderation_group(Some(m)));
    let former = ask.handed_over(&handed)?;
    if !former.is_empty() && list.iter().any(|id| former.contains(id)) {
        for member in ask.group_members(Some(&handed))? {
            if member.get("role").is_some_and(|r| r.is_str("owner")) {
                let d = member.get("deviceId");
                if jsx::same(d, device) || ask.account_proven(d, device) {
                    return Ok(true);
                }
            }
        }
    }
    let group = moderation_group(Some(m));
    if !bound_founder(ask, &Jv::Str(group.clone()), device)? {
        return Ok(false);
    }
    let owners: Vec<Option<Jv>> = ask
        .group_members(Some(&Jv::Str(group)))?
        .iter()
        .filter(|x| x.get("role").is_some_and(|r| r.is_str("owner")))
        .map(|x| x.get("deviceId").cloned())
        .collect();
    Ok(list.iter().any(|id| owners.iter().any(|o| jsx::same(o.as_ref(), Some(&Jv::Str(id.clone()))))))
}

/// `mayModerateGroup(groupId, deviceId)`.
fn may_moderate_group(ask: &mut Ask, group: Option<&Jv>, device: Option<&Jv>) -> Run<bool> {
    if !jsx::truthy(group) || !jsx::truthy(device) {
        return Ok(false);
    }
    let mut role = None;
    for m in ask.group_members(group)? {
        let d = m.get("deviceId");
        if jsx::same(d, device) || ask.account_proven(d, device) {
            role = m.get("role").cloned();
            break;
        }
    }
    if role.is_some_and(|r| r.is_str("owner")) {
        return Ok(true);
    }
    // `isProvenBoundFounder(groupId, …)` takes the value as given.
    match group {
        Some(g) => bound_founder(ask, g, device),
        None => Ok(false),
    }
}

/// `mayModerateMoment(moment, deviceId)`.
fn may_moderate(ask: &mut Ask, m: Option<&Jv>, device: Option<&Jv>) -> Run<bool> {
    let Some(m) = m.filter(|m| m.truthy()) else { return Ok(false) };
    if !jsx::truthy(device) {
        return Ok(false);
    }
    let group = moderation_group(Some(m));
    if group.is_empty() || !designated(ask, m, device)? {
        return Ok(false);
    }
    may_moderate_group(ask, Some(&Jv::Str(group)), device)
}

/// The readers over one moment.
fn readers(m: Option<&Jv>) -> Result<Value, CoreError> {
    let t = |k: &str| jsx::truthy(jsx::get(m, k));
    let kind = match jsx::get(m, "mediaKind") {
        Some(k) if k.truthy() => k.to_value(),
        _ if t("video") => json!("video"),
        _ if t("photo") => json!("photo"),
        _ => Value::Null,
    };
    // `(moment.hearts ?? []).filter((h) => h.on !== false)`
    let active = match m {
        None | Some(Jv::Null) => None,
        Some(m) => Some(match m.get("hearts") {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Arr(a)) => {
                let mut out = Vec::new();
                for h in a {
                    if !matches!(jsx::prop(Some(h), "on")?, Some(Jv::Bool(false))) {
                        out.push(h.clone());
                    }
                }
                out
            }
            Some(_) => return Err(jsx::type_err()),
        }),
    };
    Ok(json!({
        "removed": t("removedBy"),
        "hasMedia": t("mediaId") || t("photo") || t("video"),
        "kind": kind,
        "modGroup": lossy(&moderation_group(m)),
        "active": active.map(|a| Jv::Arr(a).text()),
    }))
}

// ── a new moment (`addOwnMoment`) ───────────────────────────────────────────

/// `Math.round` as V8 runs it.
fn js_round(x: f64) -> f64 {
    let c = x.ceil();
    if c - 0.5 > x {
        c - 1.0
    } else {
        c
    }
}

/// `outgoingPlace(p)`: none for a child; two finite degrees in range, rounded
/// to 5 places, then sent with 3 (3444).
fn outgoing_place(p: Option<&Jv>, child: bool) -> Option<Jv> {
    if child {
        return None;
    }
    let (Some(Jv::Num(lat)), Some(Jv::Num(lon))) = (jsx::get(p, "lat"), jsx::get(p, "lon")) else { return None };
    if !lat.is_finite() || !lon.is_finite() || lat.abs() > 90.0 || lon.abs() > 180.0 {
        return None;
    }
    let five = |x: f64| js_round(x * 1e5) / 1e5;
    let three = |x: f64| js_round(x * 1e3) / 1e3;
    let mut o = JsObject::new();
    o.set("lat", Jv::Num(three(five(*lat))));
    o.set("lon", Jv::Num(three(five(*lon))));
    Some(Jv::Obj(o))
}

/// `wireTags(t)`: up to 20 distinct non-empty words of up to 60 units.
pub fn wire_tags(t: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Arr(items)) = t else { return None };
    let mut out: Vec<U16> = Vec::new();
    for x in items {
        if let Jv::Str(x) = x {
            // `x.replace(/\s+/g, " ").trim().slice(0, 60)`
            let mut w: U16 = Vec::new();
            let mut in_space = false;
            for &u in x {
                if text::js_space(u) {
                    if !in_space {
                        w.push(b' ' as u16);
                    }
                    in_space = true;
                } else {
                    w.push(u);
                    in_space = false;
                }
            }
            let mut w = text::trim(&w).to_vec();
            w.truncate(60);
            if !w.is_empty() && !out.iter().any(|o| jsx::to_lower(o) == jsx::to_lower(&w)) {
                out.push(w);
            }
        }
        if out.len() >= 20 {
            break;
        }
    }
    (!out.is_empty()).then(|| Jv::Arr(out.into_iter().map(Jv::Str).collect()))
}

fn draft(ask: &mut Ask, input: Option<Jv>, small: Option<Jv>, now: &str, child: bool) -> Run<Value> {
    let input = input.as_ref();
    let get = |k: &str| -> Result<Option<Jv>, CoreError> { Ok(jsx::prop(input, k)?.cloned()) };
    let (photo, video) = (get("photo")?, get("video")?);
    let media_url = match &photo {
        None | Some(Jv::Null) => video.clone(),
        p => p.clone(),
    };
    let has_kind = jsx::truthy(video.as_ref()) || jsx::truthy(photo.as_ref());
    let keep_small = jsx::truthy(get("keepSmall")?.as_ref());
    if keep_small && jsx::truthy(media_url.as_ref()) && !jsx::truthy(small.as_ref()) {
        return Ok(json!({ "blocked": "nosmall" }));
    }
    let id = ask.fresh_id("moment-")?;
    let now = s(now);
    let group = get("groupId")?;
    let moderators = if jsx::truthy(group.as_ref()) { sanitize_moderators(get("moderators")?.as_ref()) } else { None };
    let mut d = Lit::new();
    d.set("id", Some(id)).set("authorDeviceId", get("authorDeviceId")?).set("authorName", get("authorName")?).set("text", get("text")?);
    if jsx::truthy(photo.as_ref()) {
        d.set("photo", photo.clone());
    }
    if jsx::truthy(video.as_ref()) {
        d.set("video", video.clone());
    }
    if jsx::truthy(group.as_ref()) {
        d.set("groupId", group.clone()).set("groupIdVetted", Some(Jv::Bool(true)));
    }
    if let Some(list) = moderators {
        d.set("moderators", Some(Jv::Arr(list.into_iter().map(Jv::Str).collect())));
    }
    if jsx::truthy(get("family")?.as_ref()) {
        d.set("family", Some(Jv::Bool(true)));
    }
    if let Some(place) = outgoing_place(get("place")?.as_ref(), child) {
        d.set("place", Some(place));
    }
    if let Some(tags) = wire_tags(get("tags")?.as_ref()) {
        d.set("tags", Some(tags));
    }
    d.set("createdAt", Some(now.clone())).set("updatedAt", Some(now)).set("recipients", get("recipients")?);
    if keep_small && jsx::truthy(small.as_ref()) && has_kind {
        d.0.remove("photo");
        d.0.remove("video");
        d.set("photo", small).set("keepsSmall", Some(Jv::Bool(true)));
    }
    Ok(json!({ "draft": d.done().text() }))
}

fn add(cx: &Context, moment: Option<Jv>) -> Result<Value, CoreError> {
    let mut list = vec![moment.unwrap_or(Jv::Null)];
    list.extend(load(cx));
    let w = write_moments(cx, &list)?;
    Ok(json!({ "ok": w.ok, "drain": w.drain }))
}

// ── tombstones (2950d) ──────────────────────────────────────────────────────

/// The names every JavaScript object answers through `Object.prototype`.
const OBJECT_PROTO_NAMES: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

/// `readTombstones(now)`: the own entries in JavaScript's order — and a
/// stored `__proto__` entry, which `out["__proto__"] = …` makes the
/// prototype instead of a member.
struct Tombs {
    own: JsObject<Jv>,
    proto: Option<Jv>,
}

fn read_tombs(cx: &Context, now: f64) -> Tombs {
    let mut t = Tombs { own: JsObject::new(), proto: None };
    let Some(Jv::Obj(raw)) = parse_or(jsx::read(cx, &keys::AREGOLAND_MOMENTS_REMOVED), "{}") else { return t };
    for (id, v) in raw.iter() {
        let at = match v {
            Jv::Num(n) => *n,
            Jv::Obj(o) => match o.get("at") {
                Some(Jv::Num(n)) => *n,
                _ => continue,
            },
            _ => continue,
        };
        if now - at >= TOMBSTONE_TTL_MS {
            continue;
        }
        let mut e = JsObject::new();
        e.set("at", Jv::Num(at));
        if let Some(a @ Jv::Str(_)) = v.get("author") {
            e.set("author", a.clone());
        }
        if id == "__proto__" {
            t.proto = Some(Jv::Obj(e));
        } else {
            t.own.set(id, Jv::Obj(e));
        }
    }
    t
}

/// What `readTombstones()[id]` finds.
fn tomb_at(t: &Tombs, id: &str) -> Option<Jv> {
    if let Some(e) = t.own.get(id) {
        return Some(e.clone());
    }
    if id == "__proto__" {
        // The prototype: the stored entry, or `Object.prototype` (truthy, no author).
        return Some(t.proto.clone().unwrap_or_else(|| Jv::Obj(JsObject::new())));
    }
    if let Some(Jv::Obj(p)) = &t.proto {
        if let Some(v) = p.get(id) {
            return Some(v.clone());
        }
    }
    // A function of `Object.prototype`: truthy, with no `author`.
    OBJECT_PROTO_NAMES.contains(&id).then(|| Jv::Obj(JsObject::new()))
}

fn tombstoned(cx: &Context, ask: &mut Ask, id: Option<Jv>, author: Option<Jv>) -> Run<bool> {
    if !jsx::truthy(id.as_ref()) {
        return Ok(false);
    }
    let key = lossy(&jsx::to_js_string(id.as_ref()));
    let Some(t) = tomb_at(&read_tombs(cx, cx.clock.now() as f64), &key).filter(Jv::truthy) else { return Ok(false) };
    let t_author = t.get("author");
    if !jsx::truthy(t_author) {
        return Ok(true);
    }
    Ok(matches!(author, Some(Jv::Str(_))) && (jsx::same(t_author, author.as_ref()) || ask.account_proven(author.as_ref(), t_author)))
}

/// `tombstoneMoment(id, author)` — blind in its result.
fn tombstone(cx: &Context, id: Option<Jv>, author: Option<Jv>) {
    if !jsx::truthy(id.as_ref()) {
        return;
    }
    let now = cx.clock.now() as f64;
    // `{...readTombstones(now), [momentId]: …}` — the own members, then the new one.
    let mut all = read_tombs(cx, now).own;
    let mut e = JsObject::new();
    e.set("at", Jv::Num(now));
    if let Some(a) = author.filter(Jv::truthy) {
        e.set("author", a);
    }
    all.set(&lossy(&jsx::to_js_string(id.as_ref())), Jv::Obj(e));
    let at = |v: &Jv| match v.get("at") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    let mut entries: Vec<Jv> = all.iter().map(|(k, v)| Jv::Arr(vec![s(k), v.clone()])).collect();
    jsx::v8_sort(&mut entries, &mut |x, y| match (x, y) {
        (Jv::Arr(a), Jv::Arr(b)) => at(&a[1]) - at(&b[1]) < 0.0,
        _ => false,
    });
    let start = entries.len().saturating_sub(TOMBSTONES_CAP);
    // `Object.fromEntries(…)`: every name an own member, `__proto__` too.
    let mut out = JsObject::new();
    for e in &entries[start..] {
        if let Jv::Arr(kv) = e {
            if let (Jv::Str(k), v) = (&kv[0], &kv[1]) {
                out.set(&lossy(k), v.clone());
            }
        }
    }
    jsx::write(cx, &keys::AREGOLAND_MOMENTS_REMOVED, &Jv::Obj(out).text());
}

// ── the queues per line ─────────────────────────────────────────────────────

/// `dropLocal(key)`.
fn drop_key(cx: &Context, key: &LocalKey) {
    let _ = cx.store.remove(key);
}

fn pending_key(room: &str) -> LocalKey {
    families::AREGOLAND_MOMENTS_PENDING_.key(room)
}

fn is_post(x: &Jv) -> bool {
    x.get("kind").is_some_and(|k| k.is_str("post"))
}

/// `loadMomentPending(room)`.
pub fn load_pending(cx: &Context, room: &str) -> Vec<Jv> {
    let Some(Jv::Arr(raw)) = parse_or(committed(cx, &pending_key(room)), "[]") else { return Vec::new() };
    if !raw.iter().any(|x| is_post(x) && matches!(jsx::get(x.get("moment"), "recipientsRef"), Some(Jv::Str(_)))) {
        return raw;
    }
    let table = read_table(cx);
    raw.into_iter()
        .map(|x| match x.get("moment") {
            Some(m) if is_post(&x) && m.truthy() => {
                let m = expand(m.clone(), &table);
                with(&x, &[("moment", Some(m))])
            }
            _ => x,
        })
        .collect()
}

/// A line's queue as stored, unexpanded: the writers below take it as it
/// lies and fold each entry as `storePending(expanded)` would — without
/// copying a list out of the table and back (a queue of 150 posts to a group
/// of 100 held 150 copies of one list per write).
fn load_pending_raw(cx: &Context, room: &str) -> Vec<Jv> {
    match parse_or(committed(cx, &pending_key(room)), "[]") {
        Some(Jv::Arr(raw)) => raw,
        _ => Vec::new(),
    }
}

/// `compactMoment(expandMoment(m))` of a stored moment, the same bytes.
fn compact_stored(m: &Jv, table: &mut JsObject<Jv>, changed: &mut bool, placed: &mut Placed, keys: &mut Vec<(String, Option<String>)>) -> Jv {
    let Some(Jv::Str(r)) = m.get("recipientsRef") else { return compact(m, table, changed, placed) };
    let r = lossy(r);
    let key = match keys.iter().find(|(k, _)| *k == r) {
        Some((_, key)) => key.clone(),
        None => {
            let key = match table.get(&r) {
                Some(l @ Jv::Arr(a)) if a.len() >= RECIPIENT_LIST_MIN => {
                    let l = l.clone();
                    Some(recipient_ref(&l, table, changed, placed))
                }
                _ => None,
            };
            keys.push((r.clone(), key.clone()));
            key
        }
    };
    match key {
        // Expanded and folded again: the list out, the key at the end.
        Some(key) => with(&without(&without(m, "recipientsRef"), "recipients"), &[("recipientsRef", Some(s(&key)))]),
        // A missing or short list stays filled in, as it was handed out.
        None => expand(m.clone(), table),
    }
}

/// `storePending(room, items)` over entries as stored (`true`) or as handed in.
fn store_pending_mixed(cx: &Context, room: &str, items: &[(Jv, bool)]) -> bool {
    let mut table = read_table(cx);
    let mut changed = false;
    let mut placed = Placed::new();
    let mut keys = Vec::new();
    let out: Vec<Jv> = items
        .iter()
        .map(|(x, stored)| match x.get("moment") {
            Some(m) if is_post(x) && m.truthy() => {
                let m = if *stored { compact_stored(m, &mut table, &mut changed, &mut placed, &mut keys) } else { compact(m, &mut table, &mut changed, &mut placed) };
                with(x, &[("moment", Some(m))])
            }
            _ => x.clone(),
        })
        .collect();
    store_compact(cx, &pending_key(room), out, &table, changed)
}

fn stored(items: Vec<Jv>) -> Vec<(Jv, bool)> {
    items.into_iter().map(|x| (x, true)).collect()
}

/// `storePending(room, items)`.
fn store_pending(cx: &Context, room: &str, items: &[Jv]) -> bool {
    let mut table = read_table(cx);
    let mut changed = false;
    let mut placed = Placed::new();
    let out: Vec<Jv> = items
        .iter()
        .map(|x| match x.get("moment") {
            Some(m) if is_post(x) && m.truthy() => {
                let m = compact(m, &mut table, &mut changed, &mut placed);
                with(x, &[("moment", Some(m))])
            }
            _ => x.clone(),
        })
        .collect();
    store_compact(cx, &pending_key(room), out, &table, changed)
}

/// `pendingSlot(item)`.
fn slot(x: &Jv) -> Result<U16, CoreError> {
    let kind = jsx::prop(Some(x), "kind")?;
    let mut out = Vec::new();
    if kind.is_some_and(|k| k.is_str("react")) {
        out.extend(u16s("r:"));
        out.extend(jsx::to_js_string(x.get("momentId")));
    } else if kind.is_some_and(|k| k.is_str("comment")) {
        let c = jsx::prop(jsx::prop(Some(x), "msg")?, "comment")?;
        out.extend(u16s("c:"));
        out.extend(jsx::to_js_string(jsx::prop(c, "id")?));
    } else {
        out.extend(u16s("p:"));
        out.extend(jsx::to_js_string(x.get("momentId")));
    }
    Ok(out)
}

/// `samePendingEntry(x, item)`.
fn same_entry(x: &Jv, item: &Jv) -> Result<bool, CoreError> {
    if slot(x)? != slot(item)? || !jsx::same(x.get("kind"), item.get("kind")) {
        return Ok(false);
    }
    let kind = x.get("kind");
    if kind.is_some_and(|k| k.is_str("react")) && item.get("kind").is_some_and(|k| k.is_str("react")) {
        let (a, b) = (x.get("msg"), item.get("msg"));
        let on = |m: Option<&Jv>| jsx::get(m, "on").cloned();
        return Ok(same_at(a, b) && jsx::same(on(a).as_ref(), on(b).as_ref()));
    }
    if kind.is_some_and(|k| k.is_str("post")) && item.get("kind").is_some_and(|k| k.is_str("post")) {
        let stamp = |e: &Jv| match jsx::get(e.get("moment"), "updatedAt") {
            None | Some(Jv::Null) => s(""),
            Some(v) => v.clone(),
        };
        return Ok(stamp(x).strict_eq(&stamp(item)));
    }
    Ok(true)
}

/// `listMomentPendingRooms()`: the rooms whose queue the store holds (not
/// only the shelf), in code-unit order.
fn pending_rooms(cx: &Context) -> Vec<String> {
    let prefix = families::AREGOLAND_MOMENTS_PENDING_.prefix();
    let mut rooms: Vec<String> = cx
        .store
        .members(&families::AREGOLAND_MOMENTS_PENDING_)
        .unwrap_or_default()
        .iter()
        .filter(|k| committed(cx, k).is_some())
        .map(|k| k.name()[prefix.len()..].to_string())
        .collect();
    rooms.sort_by(|a, b| u16s(a).cmp(&u16s(b)));
    rooms
}

/// Keep, in every queue, what `keep` keeps; an emptied queue goes away.
fn filter_queues(cx: &Context, mut keep: impl FnMut(&Jv) -> Result<bool, CoreError>) -> Result<(), CoreError> {
    for room in pending_rooms(cx) {
        let items = load_pending_raw(cx, &room);
        let mut kept = Vec::new();
        for x in &items {
            if keep(x)? {
                kept.push(x.clone());
            }
        }
        if kept.len() == items.len() {
            continue;
        }
        if kept.is_empty() {
            drop_key(cx, &pending_key(&room));
        } else {
            store_pending_mixed(cx, &room, &stored(kept));
        }
    }
    Ok(())
}

fn pending_add(cx: &Context, room: &str, item: Option<Jv>) -> Result<bool, CoreError> {
    let before = load_pending_raw(cx, room);
    let item = item.unwrap_or(Jv::Null);
    let wanted = slot(&item)?;
    let mut rest = Vec::new();
    for x in before {
        if slot(&x)? != wanted {
            rest.push((x, true));
        }
    }
    if rest.len() >= PENDING_CAP {
        return Ok(false);
    }
    rest.push((item, false));
    Ok(store_pending_mixed(cx, room, &rest))
}

fn list(v: Option<Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

fn pending_remove(cx: &Context, room: &str, item: Option<Jv>) -> Result<(), CoreError> {
    let item = item.unwrap_or(Jv::Null);
    let mut kept = Vec::new();
    for x in load_pending_raw(cx, room) {
        if !same_entry(&x, &item)? {
            kept.push(x);
        }
    }
    if kept.is_empty() {
        drop_key(cx, &pending_key(room));
    } else {
        store_pending_mixed(cx, room, &stored(kept));
    }
    Ok(())
}

fn pending_end(cx: &Context, room: &str, item: Option<Jv>, now: f64) -> Result<bool, CoreError> {
    let item = item.unwrap_or(Jv::Null);
    let mut hit = false;
    let mut next = Vec::new();
    for x in load_pending_raw(cx, room) {
        if !same_entry(&x, &item)? {
            next.push(x);
            continue;
        }
        hit = true;
        // `{...receiptOf(x), triesUntil: now}`
        let mut r = Lit::new();
        if let Some(rec @ (Jv::Obj(_) | Jv::Arr(_))) = x.get("_receipt") {
            r.spread(Some(rec));
        }
        r.set("triesUntil", Some(Jv::Num(now)));
        next.push(with(&x, &[("_receipt", Some(r.done()))]));
    }
    if hit {
        store_pending_mixed(cx, room, &stored(next));
    }
    Ok(hit)
}

// ── the faces ───────────────────────────────────────────────────────────────

pub fn query(cx: &Context, q: FeedQuery) -> Result<Value, CoreError> {
    Ok(match q {
        FeedQuery::Receipt(q) => return receipt::query(cx, q),
        FeedQuery::Sync(q) => return sync::query(cx, q),
        FeedQuery::Load => Value::String(Jv::Arr(load(cx)).text()),
        FeedQuery::SendingGroup { id } => send_group(cx, val(&id)?)?,
        FeedQuery::Fair { all, cap } => {
            let all = list(val(&all)?)?;
            let keep = fair_warm(&all, cap)?;
            Value::String(Jv::Arr(keep.iter().map(|&i| all[i].get("id").cloned().unwrap_or(Jv::Null)).collect()).text())
        }
        FeedQuery::DrainPick => Value::String(Jv::Arr(drain_pick(cx)?).text()),
        FeedQuery::WarmPick { ids } => Value::String(Jv::Arr(warm_pick(cx, val(&ids)?)?).text()),
        FeedQuery::Draft { input, small, now, child, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let (input, small) = (val(&input)?, val(&small)?);
            let r = draft(&mut ask, input, small, &now, child);
            return ask.finish(r);
        }
        FeedQuery::Readers { moment } => readers(val(&moment)?.as_ref())?,
        FeedQuery::MayModerate { moment, device_id, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let (m, d) = (val(&moment)?, val(&device_id)?);
            let r = may_moderate(&mut ask, m.as_ref(), d.as_ref()).map(Value::Bool);
            return ask.finish(r);
        }
        FeedQuery::MayModerateGroup { group_id, device_id, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let (g, d) = (val(&group_id)?, val(&device_id)?);
            let r = may_moderate_group(&mut ask, g.as_ref(), d.as_ref()).map(Value::Bool);
            return ask.finish(r);
        }
        FeedQuery::Tombstoned { id, author, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = tombstoned(cx, &mut ask, val(&id)?, val(&author)?).map(Value::Bool);
            return ask.finish(r);
        }
        FeedQuery::GroupOf { moment } => {
            let m = val(&moment)?;
            let mut o = JsObject::new();
            if let Some(g) = jsx::prop(m.as_ref(), "groupId")?.filter(|g| g.truthy()) {
                o.set("groupId", g.clone());
                if jsx::truthy(jsx::get(m.as_ref(), "groupIdVetted")) {
                    o.set("groupIdVetted", Jv::Bool(true));
                }
            }
            Value::String(Jv::Obj(o).text())
        }
        FeedQuery::Union { comments, a, b } => {
            let (a, b) = (val(&a)?, val(&b)?);
            let u = if comments { union_comments(a.as_ref(), b.as_ref())? } else { union_hearts(a.as_ref(), b.as_ref())? };
            u.map_or(Value::Null, |u| Value::String(u.text()))
        }
        FeedQuery::Pending { room } => Value::String(Jv::Arr(load_pending(cx, &room)).text()),
        FeedQuery::PendingRooms => json!(pending_rooms(cx)),
        FeedQuery::PendingWithout { room, id } => {
            let id = val(&id)?;
            let mut out = Vec::new();
            for x in load_pending(cx, &room) {
                if !jsx::same(jsx::prop(Some(&x), "momentId")?, id.as_ref()) {
                    out.push(x);
                }
            }
            Value::String(Jv::Arr(out).text())
        }
    })
}

pub fn act(cx: &Context, a: FeedAction) -> Result<Value, CoreError> {
    Ok(match a {
        FeedAction::Receipt(a) => return receipt::act(cx, a),
        FeedAction::Sync(a) => return sync::act(cx, a),
        FeedAction::Add { moment } => add(cx, val(&moment)?)?,
        FeedAction::Heart { id, me, on } => heart(cx, val(&id)?, val(&me)?, val(&on)?)?,
        FeedAction::Comment { id, me, text, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = comment(cx, &mut ask, val(&id)?, val(&me)?, val(&text)?);
            return ask.finish(r);
        }
        FeedAction::Remove { id } => remove(cx, val(&id)?)?,
        FeedAction::RemoveGroup { group_id } => remove_group(cx, val(&group_id)?)?,
        FeedAction::RemoveGroupPending { group_id } => {
            let g = val(&group_id)?;
            if jsx::truthy(g.as_ref()) {
                filter_queues(cx, |x| {
                    let kind = jsx::prop(Some(x), "kind")?;
                    let revoke = kind.is_some_and(|k| k.is_str("revoke")) && jsx::same(x.get("groupId"), g.as_ref());
                    let post = kind.is_some_and(|k| k.is_str("post")) && jsx::same(jsx::get(x.get("moment"), "groupId"), g.as_ref());
                    Ok(!(revoke || post))
                })?;
            }
            Value::Null
        }
        FeedAction::Move { from, to } => move_group(cx, val(&from)?, val(&to)?)?,
        FeedAction::Assign { candidates } => assign(cx, val(&candidates)?)?,
        FeedAction::Revet { answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = revet(cx, &mut ask);
            return ask.finish(r);
        }
        FeedAction::TakeArchived { leaving } => match take_archived(cx, val(&leaving)?)? {
            Some(left) => json!({ "moved": true, "over": left > MOMENTS_CAP }),
            None => json!({ "moved": false }),
        },
        FeedAction::Tombstone { id, author } => {
            tombstone(cx, val(&id)?, val(&author)?);
            Value::Null
        }
        FeedAction::PendingAdd { room, item } => Value::Bool(pending_add(cx, &room, val(&item)?)?),
        FeedAction::PendingStore { room, items } => Value::Bool(store_pending(cx, &room, &list(val(&items)?)?)),
        FeedAction::PendingWrite { room, items } => {
            let items = list(val(&items)?)?;
            if items.is_empty() {
                drop_key(cx, &pending_key(&room));
                Value::Bool(true)
            } else {
                Value::Bool(store_pending(cx, &room, &items))
            }
        }
        FeedAction::PendingRemove { room, item } => {
            pending_remove(cx, &room, val(&item)?)?;
            Value::Null
        }
        FeedAction::PendingEnd { room, item, now } => Value::Bool(pending_end(cx, &room, val(&item)?, now)?),
        FeedAction::PendingDrop { ids } => {
            // Each id as `[id]`, `undefined` as `[]` (see `remove_group`).
            let ids: Vec<Option<Jv>> = list(val(&ids)?)?.into_iter().map(|e| match e {
                Jv::Arr(mut a) if !a.is_empty() => Some(a.remove(0)),
                _ => None,
            }).collect();
            filter_queues(cx, |x| {
                let id = jsx::prop(Some(x), "momentId")?;
                Ok(!ids.iter().any(|g| same_value((g.as_ref(), None), (id, None))))
            })?;
            Value::Null
        }
        FeedAction::PendingDropOne { id } => {
            let id = val(&id)?;
            if jsx::truthy(id.as_ref()) {
                filter_queues(cx, |x| Ok(!jsx::same(jsx::prop(Some(x), "momentId")?, id.as_ref())))?;
            }
            Value::Null
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folding_the_stored_form_is_expanding_and_folding() {
        let list = r#"[{"deviceId":"a"},{"deviceId":"b"},{"deviceId":"c"}]"#;
        let table_text = format!(r#"{{"rl-x":{list},"rl-short":[{{"deviceId":"a"}}],"rl-other":"no"}}"#);
        for m in [
            r#"{"id":"1","recipientsRef":"rl-x","text":"t"}"#.to_string(),
            r#"{"recipientsRef":"rl-x","id":"2"}"#.to_string(),
            format!(r#"{{"id":"3","recipients":[1],"recipientsRef":"rl-x","z":1}}"#),
            r#"{"id":"4","recipientsRef":"rl-short"}"#.to_string(),
            r#"{"id":"5","recipientsRef":"rl-missing"}"#.to_string(),
            r#"{"id":"6","recipientsRef":"rl-other"}"#.to_string(),
            format!(r#"{{"id":"7","recipients":{list}}}"#),
            r#"{"id":"8","recipientsRef":5}"#.to_string(),
        ] {
            let m = Jv::parse(&m).unwrap();
            let Some(Jv::Obj(base)) = Jv::parse(&table_text) else { panic!() };
            let read = |o: &JsObject<Jv>| {
                let mut t = JsObject::new();
                for (k, v) in o.iter() {
                    if matches!(v, Jv::Arr(_)) {
                        t.set(k, v.clone());
                    }
                }
                t
            };
            let (mut t1, mut t2) = (read(&base), read(&base));
            let (mut c1, mut c2) = (false, false);
            let a = compact(&expand(m.clone(), &t1), &mut t1, &mut c1, &mut Placed::new());
            let b = compact_stored(&m, &mut t2, &mut c2, &mut Placed::new(), &mut Vec::new());
            assert_eq!(a.text(), b.text(), "{}", m.text());
            assert_eq!(Jv::Obj(t1).text(), Jv::Obj(t2).text());
            assert_eq!(c1, c2);
        }
    }

    #[test]
    fn cyrb53_as_javascript() {
        // `hash53("")` and `hash53("[1,2,3]")`, measured with node.
        assert_eq!(hash53(&u16s("")), "wvjl67o803");
        assert_eq!(hash53(&u16s("[1,2,3]")), "1j375rlwxbu");
        assert_eq!(js_round(0.49999999999999994), 0.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
    }
}
