//! What a child device keeps about what its guardian set (card 2.5, 3642o
//! guardian side part 1, 3900a), moved into the core from
//! `src/app/lib/child-lock.ts` (the guardian's switches as the gates read
//! them, the call switch and limit, the approved contacts),
//! `src/app/lib/guardian-locks.ts` (the lock memo, the lock question every
//! settings screen asks, the setter, the categories the child decides from
//! 12 on, the hint boxes) and `src/app/lib/guardian-setting-unreadable.ts`
//! (the packages kept because this app could not apply them, 1979f).
//!
//! **Start module** (card 0.134.5): the contact list's filter, the inbox's
//! stranger routing and the call gate ask from the first screen on.
//!
//! What the web reads from other cards stays there and comes in as facts:
//! whether this is a child account (the stored flag or the server's last
//! answer), self-determined from 12 (card 0's age level), hard-locked, a
//! guardian quiet-hours window set, a guardian-hidden house, a level the
//! guardian set. The rules over them are here, since 4456au also the
//! child account itself (`childAccount`: fail closed while the status is
//! unsaved, the own flag, the server's explicit yes — 4456au), the limits at
//! a level (`limit`: hard-locked at 0/6, contacts in person only below 16,
//! strangers screened below 12, reachability unlocked from 16 with a
//! confirmed age in the test phase), what a locked child sees (`lockKeep`:
//! houses and approved contacts), and since 4456at the derivation of
//! those facts from what the web read (`factsOf`: none for a
//! non-child, quiet hours set when switched on or with a window, a hidden
//! house when one is, the level the guardian's when its method is `parent`). The notices
//! (`aregoland-child-settings-changed`, `aregoland-guardian-locks-changed`,
//! `aregoland-guardian-setting-unreadable-changed`) are counted here and sent
//! on the web.

use std::cell::Cell;

use serde_json::{json, Value};

use crate::doors::{keys, LocalKey};
use crate::js::{iso, parse_iso};
use crate::jsv::jv::{lossy, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// Kept for 30 days after it last arrived (`UNREADABLE_KEEP_MS`).
pub const UNREADABLE_KEEP_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// The categories a guardian can set on the child (`GuardianLockCategory`).
pub const CATEGORIES: [&str; 13] = [
    "language", "start_screen", "notifications", "quiet_hours", "visible_spaces", "fsk", "room_likes", "call_votes",
    "world", "allow_links", "space_search", "strangers", "rewards",
];

/// The categories with a hint box at their screen (`GUARDIAN_LOCK_NOTICE_CATEGORIES`).
pub const NOTICE_CATEGORIES: [&str; 11] = [
    "language", "start_screen", "notifications", "quiet_hours", "visible_spaces", "fsk", "room_likes", "call_votes",
    "world", "allow_links", "rewards",
];

/// Always the guardian's for a locked child, delivered or not (`STRUCTURAL`).
const STRUCTURAL: [&str; 2] = ["allow_links", "room_likes"];

/// Only the stored value counts, the memo is not enough (`VALUE_ONLY`).
const VALUE_ONLY: [&str; 5] = ["quiet_hours", "space_search", "strangers", "call_votes", "visible_spaces"];

/// The one exception to „from 12 no guardian setting" (Aras 2944z).
pub const PAST_SELF_DETERMINATION: [&str; 1] = ["rewards"];

/// From this level the account decides itself (987); below it strangers are screened.
const SELF_DETERMINATION_LEVEL: f64 = 12.0;
/// Below this level contacts are made in person only; from it reachability may be unlocked.
const IN_PERSON_BELOW: f64 = 16.0;
/// The test phase lets a confirmed 16+ open its own reachability (4.81).
const SELF_UNLOCK_TESTPHASE: bool = true;

/// What the web read from other cards for one question.
#[derive(Debug, Clone, Copy, Default)]
pub struct Facts {
    /// `isChildAccount()`.
    pub child: bool,
    /// `isChildSelfDetermined()`.
    pub self_determined: bool,
    /// `isChildLocked()`.
    pub locked: bool,
    /// The guardian's quiet hours are on or carry a window.
    pub quiet_set: bool,
    /// `loadHiddenGuardianSpaces().length > 0`.
    pub hidden: bool,
    /// `loadFsk()?.method === "parent"`.
    pub fsk_parent: bool,
}

impl Facts {
    fn from_value(v: Value) -> Result<Facts, String> {
        let mut m = Members::object(v, "guardian facts")?;
        let f = Facts {
            child: m.bool("child")?,
            self_determined: m.bool("self")?,
            locked: m.bool("locked")?,
            quiet_set: m.bool("quietSet")?,
            hidden: m.bool("hidden")?,
            fsk_parent: m.bool("fskParent")?,
        };
        m.done()?;
        Ok(f)
    }
}

/// The guardian's switches as the gates read them (child-lock.ts).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    RoomLikes,
    CallVotes,
    WorldMode,
    Strangers,
    SpaceSearch,
}

#[derive(Debug, Clone)]
pub enum Query {
    Gate { gate: Gate, child: bool, self_determined: bool },
    MaxCall,
    Approved,
    IsApproved { id: String },
    Locked { kategorie: String, facts: Facts },
    Setter { kategorie: String, guardians: Vec<Value>, facts: Facts },
    SelfDetermined { kategorie: String, self_determined: bool },
    Notice { kategorie: String },
    /// The categories with a hint box (4456bs: the web's copy is gone).
    NoticeCategories,
    /// The lock facts derived from what the web read (4456at): `child`, and
    /// for a child `self`, `locked`, `quiet` (its settings), `hidden` (how
    /// many guardian spaces are hidden), `fskMethod`.
    FactsOf { raw: Value },
    /// A child account (4456au): `unsaved` (the status the store refused),
    /// the own `local` flag, the server's last word `server` (a bool or none).
    ChildAccount { unsaved: bool, local: bool, server: Option<Value> },
    /// One limit at a level (`what`: locked, inPersonOnly, screened, selfUnlock).
    Limit { what: String, child: bool, level: f64, eudi: bool },
    /// The level from which an account decides itself (4456bw: the web's copy is gone).
    SelfLevel,
    /// Does an account at this level decide itself (987)?
    SelfDeterminedLevel { level: f64 },
    /// The indexes a locked child sees of `entries` (`{id, kind}`), null when not locked.
    LockKeep { locked: bool, entries: Vec<Value> },
}

#[derive(Debug, Clone)]
pub enum Action {
    Approve { id: String },
    Unapprove { id: String },
    Record { kategorie: String, guardian_id: Option<String> },
    ClearLocks,
    Keep { kategorie: String, guardian_id: String, timestamp: String, frame: Jv, self_determined: bool },
    MarkSafe { kategorie: String },
    Drop { kategorie: String },
    ClearUnreadable,
    /// The reads that clear a package past its deadline on the way.
    Unreadable { ask: Ask },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ask {
    Categories,
    Safe,
    Replay,
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian lock question")?;
        let out = match q.as_str() {
            "gate" => {
                let gate = match m.string("gate")?.as_str() {
                    "roomLikes" => Gate::RoomLikes,
                    "callVotes" => Gate::CallVotes,
                    "worldMode" => Gate::WorldMode,
                    "strangers" => Gate::Strangers,
                    "spaceSearch" => Gate::SpaceSearch,
                    other => return Err(format!("guardian lock: unknown gate `{other}`")),
                };
                Query::Gate { gate, child: m.bool("child")?, self_determined: m.bool("self")? }
            }
            "maxCall" => Query::MaxCall,
            "approved" => Query::Approved,
            "isApproved" => Query::IsApproved { id: m.string("id")? },
            "locked" => Query::Locked { kategorie: m.string("kategorie")?, facts: Facts::from_value(m.required("facts")?)? },
            "setter" => Query::Setter {
                kategorie: m.string("kategorie")?,
                guardians: m.list("guardians")?,
                facts: Facts::from_value(m.required("facts")?)?,
            },
            "selfDetermined" => Query::SelfDetermined { kategorie: m.string("kategorie")?, self_determined: m.bool("self")? },
            "notice" => Query::Notice { kategorie: m.string("kategorie")? },
            "noticeCategories" => Query::NoticeCategories,
            "factsOf" => Query::FactsOf { raw: m.required("raw")? },
            "childAccount" => Query::ChildAccount { unsaved: m.bool("unsaved")?, local: m.bool("local")?, server: m.opt_value("server")? },
            "limit" => {
                let what = m.string("what")?;
                let f = Members::object(m.required("f")?, "child limit facts")?;
                let mut f = f;
                let out = Query::Limit {
                    what,
                    child: f.value("child").is_some_and(|v| v == Value::Bool(true)),
                    level: f.number("level")?,
                    eudi: f.value("eudi").is_some_and(|v| v == Value::Bool(true)),
                };
                f.done()?;
                out
            }
            "selfLevel" => Query::SelfLevel,
            "selfDeterminedLevel" => Query::SelfDeterminedLevel { level: m.number("level")? },
            "lockKeep" => Query::LockKeep { locked: m.bool("locked")?, entries: m.list("entries")? },
            other => return Err(format!("guardian lock question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian lock action")?;
        let out = match op.as_str() {
            "approve" => Action::Approve { id: m.string("id")? },
            "unapprove" => Action::Unapprove { id: m.string("id")? },
            "record" => Action::Record { kategorie: m.string("kategorie")?, guardian_id: m.opt_string("guardianId")? },
            "clearLocks" => Action::ClearLocks,
            "keep" => Action::Keep {
                kategorie: m.string("kategorie")?,
                guardian_id: m.string("guardianId")?,
                timestamp: m.string("timestamp")?,
                frame: Jv::parse(&m.string("frame")?).ok_or("guardian lock: `frame` is no JSON text")?,
                self_determined: m.bool("self")?,
            },
            "markSafe" => Action::MarkSafe { kategorie: m.string("kategorie")? },
            "drop" => Action::Drop { kategorie: m.string("kategorie")? },
            "clearUnreadable" => Action::ClearUnreadable,
            "unreadable" => Action::Unreadable {
                ask: match m.string("ask")?.as_str() {
                    "categories" => Ask::Categories,
                    "safe" => Ask::Safe,
                    "replay" => Ask::Replay,
                    other => return Err(format!("guardian lock: unknown read `{other}`")),
                },
            },
            other => return Err(format!("guardian lock action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the store door ──────────────────────────────────────────────────────────

pub(super) struct Io<'a> {
    cx: &'a Context,
    wrote: Cell<bool>,
    notices: Cell<u32>,
}

impl<'a> Io<'a> {
    pub(super) fn new(cx: &'a Context) -> Io<'a> {
        Io { cx, wrote: Cell::new(false), notices: Cell::new(0) }
    }

    /// `readLocal(key)`.
    pub(super) fn get(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
    }

    /// `writeLocal(key, value)`.
    pub(super) fn put(&self, key: &LocalKey, value: &str) {
        self.wrote.set(true);
        let _ = self.cx.store.put(key, value.as_bytes());
    }

    /// `dropLocal(key)` / `localStorage.removeItem(key)`.
    fn drop(&self, key: &LocalKey) {
        self.wrote.set(true);
        let _ = self.cx.store.remove(key);
    }

    /// Whether this action wrote.
    pub(super) fn wrote(&self) -> bool {
        self.wrote.get()
    }

    fn notice(&self) {
        self.notices.set(self.notices.get() + 1);
    }

    fn done(&self, answer: Value) -> (Value, bool) {
        (json!({ "answer": answer, "notices": self.notices.get() }), self.wrote.get())
    }
}

fn is_category(k: &str) -> bool {
    CATEGORIES.contains(&k)
}

/// `JSON.parse(raw ?? "{}")`; `None` where it threw.
fn parsed_or_empty_object(raw: Option<String>) -> Option<Jv> {
    Jv::parse(raw.as_deref().unwrap_or("{}"))
}

/// `localStorage.getItem(key) === value`.
fn stored_is(io: &Io, key: &LocalKey, value: &str) -> bool {
    io.get(key).is_some_and(|v| v == value)
}

// ── child-lock.ts ───────────────────────────────────────────────────────────

fn gate(io: &Io, gate: Gate, child: bool, self_determined: bool) -> Value {
    if gate == Gate::WorldMode {
        // TS `loadChildWorldMode`: "on" for any other account and from 12 on.
        if !child || self_determined {
            return json!("on");
        }
        return match io.get(&keys::AREGOLAND_CHILD_WORLD_MODE).as_deref() {
            Some(m @ ("off" | "limited")) => json!(m),
            _ => json!("on"),
        };
    }
    if !child || self_determined {
        return json!(false);
    }
    json!(match gate {
        // Closed until the guardian releases it (552h).
        Gate::RoomLikes => !stored_is(io, &keys::AREGOLAND_CHILD_ROOM_LIKES, "true"),
        // Default on: only an explicit "false" closes.
        Gate::CallVotes => stored_is(io, &keys::AREGOLAND_CHILD_CALL_VOTES, "false"),
        Gate::Strangers => stored_is(io, &keys::AREGOLAND_CHILD_STRANGERS, "false"),
        Gate::SpaceSearch => stored_is(io, &keys::AREGOLAND_CHILD_SPACE_SEARCH, "false"),
        Gate::WorldMode => unreachable!(),
    })
}

/// TS `childMaxCallParticipants`: the guardian's limit of a child account
/// (`null` = no limit, `Infinity` on the web) — whatever value is stored.
fn max_call(io: &Io, child_loose: bool) -> Value {
    if !child_loose {
        return Value::Null;
    }
    let Some(settings) = parsed_or_empty_object(io.get(&keys::AREGOLAND_CHILD_SETTINGS)) else { return Value::Null };
    match settings.prop("max_call_participants") {
        Ok(Some(v)) if *v != Jv::Null => v.to_value(),
        _ => Value::Null,
    }
}

/// TS `loadVerwalterApproved`: the texts of a stored list.
/// The approved contacts as texts (4456bu: the asks already answered).
pub(crate) fn approved_texts(cx: &Context) -> Vec<String> {
    approved(&Io::new(cx)).iter().map(|s| lossy(s)).collect()
}

fn approved(io: &Io) -> Vec<U16> {
    let Some(raw) = io.get(&keys::AREGOLAND_GUARDIAN_APPROVED).filter(|r| !r.is_empty()) else { return Vec::new() };
    match Jv::parse(&raw) {
        Some(Jv::Arr(list)) => list.into_iter().filter_map(|x| if let Jv::Str(s) = x { Some(s) } else { None }).collect(),
        _ => Vec::new(),
    }
}

fn save_approved(io: &Io, list: Vec<U16>) {
    io.put(&keys::AREGOLAND_GUARDIAN_APPROVED, &Jv::Arr(list.into_iter().map(Jv::Str).collect()).text());
}

// ── guardian-locks.ts ───────────────────────────────────────────────────────

/// TS `loadStore`: an object, else `{}`.
fn lock_store(io: &Io) -> Jv {
    match parsed_or_empty_object(io.get(&keys::AREGOLAND_GUARDIAN_LOCKS)) {
        Some(v @ Jv::Obj(_)) => v,
        _ => Jv::Obj(Jv::obj()),
    }
}

/// TS `isGuardianCategorySelfDetermined`.
pub fn category_self_determined(kategorie: &str, self_determined: bool) -> bool {
    self_determined && !PAST_SELF_DETERMINATION.contains(&kategorie)
}

/// TS `hasGuardianValue`.
fn has_value(io: &Io, kategorie: &str, f: &Facts) -> bool {
    match kategorie {
        "quiet_hours" => f.quiet_set,
        "visible_spaces" => f.hidden,
        "fsk" => f.fsk_parent,
        "world" => io.get(&keys::AREGOLAND_CHILD_WORLD_MODE).is_some(),
        "space_search" => stored_is(io, &keys::AREGOLAND_CHILD_SPACE_SEARCH, "false"),
        "strangers" => stored_is(io, &keys::AREGOLAND_CHILD_STRANGERS, "false"),
        "call_votes" => stored_is(io, &keys::AREGOLAND_CHILD_CALL_VOTES, "false"),
        _ => false,
    }
}

/// TS `isGuardianLocked`: the one question every settings screen asks.
fn locked(io: &Io, kategorie: &str, f: &Facts) -> bool {
    if !is_category(kategorie) || !f.child {
        return false;
    }
    if kategorie == "rewards" {
        return true;
    }
    if category_self_determined(kategorie, f.self_determined) {
        return false;
    }
    if STRUCTURAL.contains(&kategorie) {
        return f.locked;
    }
    if VALUE_ONLY.contains(&kategorie) {
        return has_value(io, kategorie, f);
    }
    if lock_store(io).get(kategorie).is_some_and(Jv::truthy) {
        return true;
    }
    has_value(io, kategorie, f)
}

/// TS `guardianLockSetterId`.
fn setter(io: &Io, kategorie: &str, guardians: &[Value], f: &Facts) -> Value {
    if !locked(io, kategorie, f) {
        return Value::Null;
    }
    // `loadStore()[k]?.guardianId` of a category (`""` otherwise).
    let store = lock_store(io);
    if let Some(recorded) = store.get(kategorie).and_then(|r| r.get("guardianId")) {
        if recorded.truthy() {
            return recorded.to_value();
        }
    }
    if guardians.len() == 1 { guardians[0].clone() } else { Value::Null }
}

/// TS `recordGuardianLock`: only a category, and its record goes where it stood.
fn record(io: &Io, kategorie: &str, guardian_id: Option<String>, now: i64) {
    if !is_category(kategorie) {
        return;
    }
    let Jv::Obj(mut store) = lock_store(io) else { unreachable!() };
    let mut rec = Jv::obj();
    rec.set("guardianId", Jv::s(guardian_id.as_deref().unwrap_or("")));
    rec.set("at", Jv::s(&iso(now)));
    store.set(kategorie, Jv::Obj(rec));
    io.put(&keys::AREGOLAND_GUARDIAN_LOCKS, &Jv::Obj(store).text());
    io.notice();
}

// ── guardian-setting-unreadable.ts ──────────────────────────────────────────

/// `readLocalList(key)`: the stored array, else none.
fn read_list(io: &Io) -> Vec<Jv> {
    let Some(raw) = io.get(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE).filter(|r| !r.is_empty()) else { return Vec::new() };
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// TS `isEntry`.
fn is_entry(e: &Jv) -> bool {
    e.truthy()
        && matches!(e.get("kategorie"), Some(Jv::Str(_)))
        && matches!(e.get("guardianId"), Some(Jv::Str(_)))
        && matches!(e.get("timestamp"), Some(Jv::Str(_)))
        && matches!(e.get("receivedAt"), Some(Jv::Num(_)))
        && e.get("frame").is_some_and(|f| matches!(f, Jv::Obj(_) | Jv::Arr(_)))
}

fn text_of<'v>(e: &'v Jv, k: &str) -> &'v [u16] {
    e.get(k).and_then(Jv::as_str).unwrap_or(&[])
}

fn is(e: &Jv, k: &str, s: &str) -> bool {
    e.get(k).is_some_and(|v| v.is_str(s))
}

/// TS `save`: `writeLocalList` (an empty list drops the key) and the notice.
fn save(io: &Io, list: Vec<Jv>) {
    if list.is_empty() {
        io.drop(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE);
    } else {
        io.put(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE, &Jv::Arr(list).text());
    }
    io.notice();
}

/// TS `loadUnreadableGuardianSettings`: the kept packages, every one past its
/// deadline cleared on the way.
fn load(io: &Io, now: f64) -> Vec<Jv> {
    let all: Vec<Jv> = read_list(io).into_iter().filter(is_entry).collect();
    let count = all.len();
    let alive: Vec<Jv> = all
        .into_iter()
        .filter(|e| matches!(e.get("receivedAt"), Some(Jv::Num(at)) if now - at < UNREADABLE_KEEP_MS))
        .collect();
    if alive.len() != count {
        save(io, alive.clone());
    }
    alive
}

/// `Date.parse(a) > Date.parse(b)` (NaN compares false).
fn later(a: &[u16], b: &[u16]) -> bool {
    match (parse_iso(&lossy(a)), parse_iso(&lossy(b))) {
        (Some(x), Some(y)) => x > y,
        _ => false,
    }
}

fn keep(io: &Io, kategorie: &str, guardian_id: &str, timestamp: &str, frame: Jv, self_determined: bool, now: f64) {
    if kategorie.is_empty() || guardian_id.is_empty() {
        return;
    }
    // 987/P17: from 12 there is nothing to keep — except `rewards`.
    if category_self_determined(kategorie, self_determined) {
        return;
    }
    let list = load(io, now);
    let mine = |e: &Jv| is(e, "kategorie", kategorie) && is(e, "guardianId", guardian_id);
    let ts: U16 = timestamp.encode_utf16().collect();
    // An older package never replaces a newer one that is already kept.
    if list.iter().find(|e| mine(e)).is_some_and(|prev| later(text_of(prev, "timestamp"), &ts)) {
        return;
    }
    let mut next: Vec<Jv> = list.into_iter().filter(|e| !mine(e)).collect();
    let mut e = Jv::obj();
    e.set("kategorie", Jv::s(kategorie));
    e.set("guardianId", Jv::s(guardian_id));
    e.set("timestamp", Jv::Str(ts));
    e.set("receivedAt", Jv::Num(now));
    e.set("frame", frame);
    next.push(Jv::Obj(e));
    save(io, next);
}

fn mark_safe(io: &Io, kategorie: &str, now: f64) {
    let list = load(io, now);
    let mut changed = false;
    let next: Vec<Jv> = list
        .into_iter()
        .map(|e| {
            if !is(&e, "kategorie", kategorie) || e.get("safeStateApplied").is_some_and(Jv::truthy) {
                return e;
            }
            changed = true;
            let mut o = e.spread();
            o.set("safeStateApplied", Jv::Bool(true));
            Jv::Obj(o)
        })
        .collect();
    if changed {
        save(io, next);
    }
}

/// The categories, sorted by UTF-16 units and joined with NUL (`unreadableCategoryKey`).
fn category_key<'a>(list: impl Iterator<Item = &'a Jv>) -> String {
    let mut cats: Vec<&[u16]> = list.map(|e| text_of(e, "kategorie")).collect();
    cats.sort();
    let joined: Vec<u16> = cats.join(&0u16);
    lossy(&joined)
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    let io = Io::new(cx);
    Ok(match q {
        Query::Gate { gate: g, child, self_determined } => gate(&io, g, child, self_determined),
        Query::MaxCall => max_call(&io, super::identity::child_flag_of(cx, true)),
        Query::Approved => Value::Array(approved(&io).iter().map(|s| Value::String(lossy(s))).collect()),
        Query::IsApproved { id } => {
            let id: U16 = id.encode_utf16().collect();
            json!(approved(&io).contains(&id))
        }
        Query::Locked { kategorie, facts } => json!(locked(&io, &kategorie, &facts)),
        Query::Setter { kategorie, guardians, facts } => setter(&io, &kategorie, &guardians, &facts),
        Query::SelfDetermined { kategorie, self_determined } => json!(category_self_determined(&kategorie, self_determined)),
        Query::Notice { kategorie } => json!(NOTICE_CATEGORIES.contains(&kategorie.as_str())),
        Query::NoticeCategories => json!(NOTICE_CATEGORIES),
        Query::FactsOf { raw } => facts_of(&raw)?,
        Query::ChildAccount { unsaved, local, server } => json!(unsaved || local || server == Some(Value::Bool(true))),
        Query::Limit { what, child, level, eudi } => json!(match what.as_str() {
            "locked" => child && (level == 0.0 || level == 6.0),
            "inPersonOnly" => level < IN_PERSON_BELOW,
            "screened" => child && level < SELF_DETERMINATION_LEVEL,
            "selfUnlock" => SELF_UNLOCK_TESTPHASE && level >= IN_PERSON_BELOW && eudi,
            other => return Err(CoreError::Format(format!("guardian lock: unknown limit `{other}`"))),
        }),
        Query::SelfLevel => crate::jsv::jv::num_value(SELF_DETERMINATION_LEVEL),
        Query::SelfDeterminedLevel { level } => json!(level >= SELF_DETERMINATION_LEVEL),
        Query::LockKeep { locked, entries } => {
            if !locked {
                return Ok(Value::Null);
            }
            let ok = approved(&io);
            let mut keep = Vec::new();
            for (i, e) in entries.iter().enumerate() {
                let room = e.get("kind").and_then(Value::as_str) == Some("room");
                let id: Option<U16> = e.get("id").and_then(Value::as_str).map(|s| s.encode_utf16().collect());
                if room || id.is_some_and(|id| ok.contains(&id)) {
                    keep.push(i);
                }
            }
            json!(keep)
        }
    })
}

/// TS `lockFacts`: no child, no lock; else quiet hours count when switched on
/// or with a window, hidden spaces when one is, the level the guardian's when
/// they set it.
fn facts_of(raw: &Value) -> Result<Value, CoreError> {
    let bad = |what: &str| CoreError::Format(format!("guardian lock facts: `{what}` missing"));
    let flag = |k: &str| raw.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k));
    if !flag("child")? {
        return Ok(json!({ "child": false, "self": false, "locked": false, "quietSet": false, "hidden": false, "fskParent": false }));
    }
    let quiet = raw.get("quiet").filter(|q| q.is_object()).ok_or_else(|| bad("quiet"))?;
    let windows = quiet.get("windows").and_then(Value::as_array).ok_or_else(|| bad("quiet.windows"))?;
    let enabled = quiet.get("enabled").is_some_and(|e| e.as_bool() == Some(true));
    let hidden = raw.get("hidden").and_then(Value::as_f64).ok_or_else(|| bad("hidden"))?;
    Ok(json!({
        "child": true,
        "self": flag("self")?,
        "locked": flag("locked")?,
        "quietSet": enabled || !windows.is_empty(),
        "hidden": hidden > 0.0,
        "fskParent": raw.get("fskMethod").and_then(Value::as_str) == Some("parent"),
    }))
}

/// Every action answers `{answer, notices}`: the web sends the part's own
/// notice that many times, as the code before did.
pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let io = Io::new(cx);
    let now = cx.clock.now();
    let mut answer = Value::Null;
    match a {
        Action::Approve { id } => {
            if !id.is_empty() {
                let id: U16 = id.encode_utf16().collect();
                let mut list = approved(&io);
                if !list.contains(&id) {
                    list.push(id);
                    save_approved(&io, list);
                }
            }
        }
        Action::Unapprove { id } => {
            if !id.is_empty() {
                let id: U16 = id.encode_utf16().collect();
                let list = approved(&io).into_iter().filter(|x| *x != id).collect();
                save_approved(&io, list);
            }
        }
        Action::Record { kategorie, guardian_id } => record(&io, &kategorie, guardian_id, now),
        Action::ClearLocks => {
            io.drop(&keys::AREGOLAND_GUARDIAN_LOCKS);
            io.notice();
        }
        Action::Keep { kategorie, guardian_id, timestamp, frame, self_determined } => {
            keep(&io, &kategorie, &guardian_id, &timestamp, frame, self_determined, now as f64)
        }
        Action::MarkSafe { kategorie } => mark_safe(&io, &kategorie, now as f64),
        Action::Drop { kategorie } => {
            let list = load(&io, now as f64);
            let count = list.len();
            let next: Vec<Jv> = list.into_iter().filter(|e| !is(e, "kategorie", &kategorie)).collect();
            if next.len() != count {
                save(&io, next);
            }
        }
        Action::ClearUnreadable => {
            if !read_list(&io).is_empty() {
                save(&io, Vec::new());
            }
        }
        Action::Unreadable { ask } => {
            let list = load(&io, now as f64);
            answer = match ask {
                Ask::Categories => json!(category_key(list.iter())),
                Ask::Safe => json!(category_key(list.iter().filter(|e| e.get("safeStateApplied").is_some_and(Jv::truthy)))),
                // The frames as they arrived, as JSON texts.
                Ask::Replay => Value::Array(list.iter().map(|e| json!(e.get("frame").map(Jv::text).unwrap_or_default())).collect()),
            };
        }
    }
    Ok(io.done(answer))
}
