//! Points (Vision#124): collect points for tasks and redeem them for rewards.
//! One set of rules for three kinds of system that never mix (Regel 169): my
//! own (`own`), one per group (`group:<id>`), one per house (`house:<id>`).
//! The scope is the only thing that names a system from outside.
//!
//! THREE RECORDS, three stores:
//!  * the SYSTEM (`aregoland_points_systems`) — its manager, every version of
//!    the counting settings, the rewards. Only the manager writes it.
//!  * the ENTRIES (`aregoland_points_entries`) — earned for a task, the weekly
//!    bonus, given or taken by the manager. Every member holds them; the sum
//!    is the ranking. Merged by id, the balance is derived and never stored.
//!  * the REDEMPTIONS (`aregoland_points_redemptions`) — PRIVATE between the
//!    person and the manager. They lie on the person's devices, and on the
//!    manager's only while a request waits: a decided one keeps nothing there
//!    but its id and state, so a repeated packet does not bring it back. What
//!    somebody redeemed and has left is therefore known to nobody else.
//!
//! WHO MAY WRITE (checked on receive, `receive`): the system, given and taken
//! entries and the answer to a request come from the manager; an earned entry
//! and a request from the person they belong to. Whether the sender is a
//! member of the group or house is the caller's question. A manager who handed
//! over stays the author of what they gave before (`past`). A piece passed on
//! by somebody else (`relay`) counts only where nothing first-hand lies, is
//! marked `relayed`, and gives way to the first-hand one; an ENTRY is passed
//! on by the manager alone, who could give the same points anyway.
//!
//! A NEW MEMBER asks once and gets (`owed`): the system and everything given
//! or taken from the manager, the earned entries from each member — and from
//! the manager also those of the asker, who may have been here before.
//!
//! A GROUP'S TASKS: which of them I finished comes from card 5
//! (`rwFinished`); `settle` books what is missing and takes back what was
//! opened again, so it does not matter on which device or by whose yes a task
//! became done.
//!
//! WHAT FOR (`note`) is for the person and the manager. The other members get
//! the entry without it (`entryFor`); a `quiet` note leaves for nobody.
//!
//! TWO SYSTEMS SET UP AT ONCE: the earlier one stands (`createdAt`, then the
//! id), on every device the same. Only within [`CONTEST_DAYS`] of its making —
//! a back-dated system can never push out one that runs. Whose system gave way
//! is told on the page until they have read it (`gave_way`).
//!
//! AN ENDED SYSTEM STAYS ENDED: one set up after it names it (`ended`), so a
//! copy of the old one that was still on its way never counts as the earlier
//! one (6791bd).
//!
//! EXPIRY: on the last day of the month or of the year everything not redeemed
//! and not set aside goes. Which setting held on that day is read from the
//! versions, so a changed setting never reaches back.
//!
//! The web hands in: today (the LOCAL day), my member id, who follows a
//! manager who left (`heir`), and for my own system what I earned (`earned` —
//! card 5 derives it from my done tasks and holds how they count; of my own
//! system only the expiry and the rewards lie here). `Ask` asks whether two device ids
//! are one account and draws the ids.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::ask::{Ask, Halt, Run};
use super::stamp::FUTURE_TOLERANCE_MS;
use crate::cards::cooking::jsx;
use crate::doors::{keys, LocalKey};
use crate::js::{iso, iso_form_ms};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The most points one entry carries, and the highest price (four digits).
const MAX_POINTS: i64 = 9_999;
const MAX_BONUS: i64 = 500;
const MAX_REWARDS: usize = 100;
const MAX_VERSIONS: usize = 400;
/// Live and undone entries one system holds; a new one beyond it is refused.
const MAX_ENTRIES: usize = 20_000;
/// Waiting requests the manager keeps of ONE person.
const MAX_WAITING: usize = MAX_REWARDS;
const TEXT_MAX: usize = 200;
const ID_MAX: usize = 200;
/// An entry's id is built of a system, a task and a member id.
const ENTRY_ID_MAX: usize = 3 * ID_MAX + 40;
const MAX_PAST: usize = 100;
const MAX_ENDED: usize = 50;
const CONTEST_DAYS: f64 = 14.0;
/// So long a changed setting may still be replaced by the next tap.
const SETTLING_MS: f64 = 60_000.0;
const DAY_MS: f64 = 86_400_000.0;
const OWN: &str = "own";

// ── The records ─────────────────────────────────────────────────────────────

/// One state of the counting settings, valid from `from` until the next.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub from: String,
    /// The manager's local day of `from`; the expiry reads it.
    pub from_day: String,
    /// Points per finished task.
    pub task: i64,
    /// Active days a week needs for the bonus, 1–7.
    pub goal: i64,
    /// The weekly bonus; 0 = none.
    pub bonus: i64,
    /// `never`, `month` or `year`.
    pub expire: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reward {
    pub id: String,
    pub name: String,
    pub price: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Past {
    pub manager: String,
    pub until: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct System {
    pub scope: String,
    pub id: String,
    pub manager: String,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub versions: Vec<Version>,
    #[serde(default)]
    pub rewards: Vec<Reward>,
    /// Who managed it before, and until when.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub past: Vec<Past>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub deleted: bool,
    /// The systems that ended here before this one; none of them comes back.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ended: Vec<String>,
    /// Heard from somebody other than the manager. Local, never sent.
    #[serde(default, skip_serializing_if = "is_false")]
    pub relayed: bool,
    /// When it came in here from somebody else. My own devices order their
    /// copies by it: after leaving and coming back an old record is new again.
    /// Never sent to others.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub here: Option<String>,
    /// My own system gave way to this one: `true` until I have read it, then
    /// `false`. For my devices alone, never sent to others.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gave_way: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub scope: String,
    /// The system it counts in; an entry of an ended one counts nowhere.
    pub system: String,
    /// `task`, `week`, `given` or `taken`.
    pub kind: String,
    pub member: String,
    /// Always above 0; `taken` counts it down.
    pub points: i64,
    /// The local day it was earned on (the weekly goal reads it).
    pub day: String,
    /// The local day it was booked on — later than `day` when somebody had to
    /// confirm first. The expiry reads it, so nothing is gone on arrival.
    pub booked: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub quiet: bool,
    pub by: String,
    pub updated_at: String,
    /// The task was opened again.
    #[serde(default, skip_serializing_if = "is_false")]
    pub undone: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub relayed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub here: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Redemption {
    pub id: String,
    pub scope: String,
    pub system: String,
    pub member: String,
    /// `asked`, `confirmed` or `declined`.
    pub status: String,
    pub asked_at: String,
    pub asked_day: String,
    /// What it is about: gone at the manager's once decided.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reward: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_day: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub here: Option<String>,
}

/// What I earned outside the entries: my own system's points, from card 5.
#[derive(Debug, Clone, Deserialize)]
pub struct Earned {
    pub day: String,
    pub points: i64,
    /// `task`, `week` or `older` (what is left of a finished week as a sum).
    pub kind: String,
    #[serde(default)]
    pub note: Option<String>,
    /// How many tasks an `older` line stands for.
    #[serde(default)]
    pub count: Option<i64>,
}

/// One line of the history: the day, what it did to the sum, why.
#[derive(Debug, Clone)]
struct Line {
    day: i64,
    points: i64,
    kind: String,
    note: Option<String>,
    count: Option<i64>,
}

impl Line {
    fn new(day: i64, points: i64, kind: &str, note: Option<String>) -> Line {
        Line { day, points, kind: kind.into(), note, count: None }
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(b: &bool) -> bool {
    !*b
}

impl System {
    fn now(&self) -> &Version {
        self.versions.last().expect("a stored system has a version")
    }

    /// Somebody else manages it from here on.
    fn pass_to(&mut self, manager: &str, at: String) {
        if self.past.len() >= MAX_PAST {
            self.past.remove(0);
        }
        self.past.push(Past { manager: std::mem::replace(&mut self.manager, manager.into()), until: at });
    }

    /// This one takes the place of `old` (or is its newer state): what ended stays named.
    fn follow(&mut self, old: &System) {
        let last = (old.deleted).then_some(&old.id);
        for id in old.ended.iter().chain(last) {
            if *id != self.id && !self.ended.contains(id) {
                self.ended.push(id.clone());
            }
        }
        let over = self.ended.len().saturating_sub(MAX_ENDED);
        self.ended.drain(..over);
    }
}

impl Entry {
    /// What it does to the sum.
    fn signed(&self) -> i64 {
        if self.undone {
            0
        } else if self.kind == "taken" {
            -self.points
        } else {
            self.points
        }
    }

    fn counts_from(&self) -> &str {
        if self.booked > self.day { &self.booked } else { &self.day }
    }
}

// ── The day arithmetic (plain dates, no clock) ──────────────────────────────

/// The number of a day `YYYY-MM-DD`; `None` for anything that is no date.
fn day_no(day: &str) -> Option<i64> {
    let ms = iso_form_ms(&u16s(&format!("{day}T00:00:00.000Z")))?;
    let n = (ms / DAY_MS) as i64;
    // `iso_form_ms` counts 31 February on into March: no such day.
    (day_text(n) == day).then_some(n)
}

fn day_text(n: i64) -> String {
    iso(n * 86_400_000).chars().take(10).collect()
}

/// The Monday of the day's week (day 0, 1 January 1970, was a Thursday).
fn monday(n: i64) -> i64 {
    n - (n + 3).rem_euclid(7)
}

/// The last day of the month `n` lies in.
fn month_end(n: i64) -> i64 {
    let first = n - day_of_month(n) + 1;
    // The 32nd day from the first always lies in the next month.
    let next = first + 31;
    next - day_of_month(next)
}

fn day_of_month(n: i64) -> i64 {
    day_text(n)[8..].parse().unwrap_or(1)
}

// ── The balance ─────────────────────────────────────────────────────────────

#[derive(Debug, Default, PartialEq)]
struct Balance {
    /// Collected and neither redeemed nor expired; set-aside points included.
    rest: i64,
    /// Set aside for requests that wait.
    held: i64,
    /// (day, points) that expired.
    expired: Vec<(i64, i64)>,
    /// The next day on which what is free now would go.
    expires_on: Option<i64>,
}

impl Balance {
    fn free(&self) -> i64 {
        self.rest - self.held
    }
}

/// `items`: (day, points) of everything collected, given and taken.
fn balance(versions: &[Version], items: &[(i64, i64)], redemptions: &[&Redemption], today: i64) -> Balance {
    let price = |r: &Redemption| r.price.unwrap_or(0);
    let day = |d: &Option<String>| d.as_deref().and_then(day_no);
    let sum: i64 = items.iter().map(|i| i.1).sum();
    let mode_on = |d: i64| versions.iter().rev().find(|v| day_no(&v.from_day).is_some_and(|f| f <= d)).map_or("never", |v| v.expire.as_str());
    let ends = |mode: &str, end: i64| mode == "month" || (mode == "year" && day_text(end).ends_with("12-31"));

    let mut b = Balance::default();
    let mut gone = 0;
    if let Some(first) = versions.first().and_then(|v| day_no(&v.from_day)) {
        // A century of months at most: a first day far off costs no time.
        let mut end = month_end(first.max(today - 36_525));
        while end < today {
            if ends(mode_on(end), end) {
                let had: i64 = items.iter().filter(|i| i.0 <= end).map(|i| i.1).sum();
                let kept: i64 = redemptions
                    .iter()
                    .filter(|r| day_no(&r.asked_day).is_some_and(|d| d <= end))
                    .filter(|r| r.status != "declined" || day(&r.decided_day).is_none_or(|d| d > end))
                    .map(|r| price(r))
                    .sum();
                let free = had - gone - kept;
                if free > 0 {
                    gone += free;
                    b.expired.push((end, free));
                }
            }
            end = month_end(end + 1);
        }
    }
    let of = |s: &str| redemptions.iter().filter(|r| r.status == s).map(|r| price(r)).sum::<i64>();
    b.rest = sum - gone - of("confirmed");
    b.held = of("asked");
    if b.free() > 0 {
        let mode = versions.last().map_or("never", |v| v.expire.as_str());
        let mut end = month_end(today);
        while mode != "never" && !ends(mode, end) {
            end = month_end(end + 1);
        }
        b.expires_on = (mode != "never").then_some(end);
    }
    b
}

// ── The stores ──────────────────────────────────────────────────────────────

/// One store: its readable records, and what this version cannot read — kept
/// and written back as it is.
struct Store<T> {
    key: LocalKey,
    all: Vec<T>,
    other: Vec<Value>,
}

impl<T: Serialize + for<'a> Deserialize<'a>> Store<T> {
    fn open(cx: &Context, key: LocalKey) -> Store<T> {
        let text = jsx::read(cx, &key).unwrap_or_else(|| "[]".into());
        // A year of a family is 2 MB: straight into the records, the long way
        // only where one of them is not readable.
        if let Ok(all) = serde_json::from_str::<Vec<T>>(&text) {
            return Store { key, all, other: Vec::new() };
        }
        let stored = serde_json::from_str::<Vec<Value>>(&text).unwrap_or_default();
        let (mut all, mut other) = (Vec::with_capacity(stored.len()), Vec::new());
        for v in stored {
            match T::deserialize(&v) {
                Ok(x) => all.push(x),
                Err(_) => other.push(v),
            }
        }
        Store { key, all, other }
    }

    /// `false` = it lies nowhere (neither stored nor on the shelf).
    fn save(&self, cx: &Context, ask: &Ask) -> Run<bool> {
        ask.check()?;
        let mut list: Vec<Value> = Vec::with_capacity(self.all.len() + self.other.len());
        for x in &self.all {
            list.push(value(x)?);
        }
        list.extend(self.other.iter().cloned());
        Ok(jsx::place(cx, &self.key, &Value::Array(list).to_string()))
    }
}

fn value<T: Serialize>(x: &T) -> Result<Value, CoreError> {
    serde_json::to_value(x).map_err(|e| CoreError::Format(format!("points: {e}")))
}

fn systems(cx: &Context) -> Store<System> {
    let mut s: Store<System> = Store::open(cx, keys::AREGOLAND_POINTS_SYSTEMS);
    // Without a version nothing can be counted (never written so).
    s.all.retain(|x| x.deleted || !x.versions.is_empty());
    s
}

fn entries(cx: &Context) -> Store<Entry> {
    Store::open(cx, keys::AREGOLAND_POINTS_ENTRIES)
}

fn redemptions(cx: &Context) -> Store<Redemption> {
    Store::open(cx, keys::AREGOLAND_POINTS_REDEMPTIONS)
}

/// The running system of a scope.
fn live(cx: &Context, scope: &str) -> Option<System> {
    systems(cx).all.into_iter().find(|s| s.scope == scope && !s.deleted)
}

// ── Answers ─────────────────────────────────────────────────────────────────

/// Why something was not done; the web words it.
fn no(why: &str) -> Value {
    json!({ "ok": false, "why": why })
}

/// Done: `items` are the changed records, to be mirrored to my own devices
/// and sent on (`{kind, item}`).
fn done(items: Vec<Value>) -> Value {
    json!({ "ok": true, "items": items })
}

fn item<T: Serialize>(kind: &str, x: &T) -> Result<Value, CoreError> {
    Ok(json!({ "kind": kind, "item": value(x)? }))
}

fn same(ask: &mut Ask, a: &str, b: &str) -> bool {
    ask.same_account(Some(&Jv::s(a)), Some(&Jv::s(b)))
}

fn fresh(ask: &mut Ask, prefix: &str) -> Run<String> {
    match ask.fresh_id(prefix)? {
        Jv::Str(s) => Ok(crate::jsv::jv::lossy(&s)),
        _ => Err(Halt::Err(CoreError::Format("points: the drawn id is no text".into()))),
    }
}

/// A stamp later than `prev`, also when this clock runs behind.
fn stamp_after(now: f64, prev: Option<&str>) -> String {
    let before = prev.and_then(|p| iso_form_ms(&u16s(p))).unwrap_or(0.0);
    iso(if now > before { now } else { before + 1.0 } as i64)
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

fn text_ok(s: &str) -> bool {
    !s.trim().is_empty() && units(s) <= TEXT_MAX
}

fn id_ok(s: &str) -> bool {
    !s.is_empty() && units(s) <= ID_MAX
}

fn stamp_ok(s: &str, now: f64) -> bool {
    iso_form_ms(&u16s(s)).is_some_and(|ms| ms <= now + FUTURE_TOLERANCE_MS)
}

/// A day that has begun somewhere on earth.
fn day_ok(d: &str, today: i64) -> bool {
    day_no(d).is_some_and(|n| n <= today + 1)
}

fn ms_of(s: &str) -> f64 {
    iso_form_ms(&u16s(s)).unwrap_or(0.0)
}

fn version_ok(v: &Version) -> bool {
    (1..=MAX_POINTS).contains(&v.task) && (1..=7).contains(&v.goal) && (0..=MAX_BONUS).contains(&v.bonus) && ["never", "month", "year"].contains(&v.expire.as_str()) && day_no(&v.from_day).is_some()
}

fn reward_ok(r: &Reward) -> bool {
    id_ok(&r.id) && text_ok(&r.name) && (1..=MAX_POINTS).contains(&r.price)
}

fn system_ok(s: &System, now: f64) -> bool {
    [&s.scope, &s.id, &s.manager, &s.created_by].into_iter().all(|x| id_ok(x))
        && stamp_ok(&s.created_at, now)
        && stamp_ok(&s.updated_at, now)
        && s.versions.len() <= MAX_VERSIONS
        && s.rewards.len() <= MAX_REWARDS
        && (s.deleted || !s.versions.is_empty())
        && s.versions.iter().all(|v| version_ok(v) && stamp_ok(&v.from, now))
        && s.rewards.iter().all(reward_ok)
        && s.ended.len() <= MAX_ENDED
        && s.ended.iter().all(|x| id_ok(x))
        && s.past.len() <= MAX_PAST
        && s.past.iter().all(|p| id_ok(&p.manager) && stamp_ok(&p.until, now))
}

fn task_entry_id(system: &str, task: &str, occurrence: Option<&str>, member: &str) -> String {
    match occurrence {
        Some(o) => format!("task:{system}:{task}:{o}:{member}"),
        None => format!("task:{system}:{task}:{member}"),
    }
}

fn week_entry_id(system: &str, member: &str, day: i64) -> String {
    format!("week:{system}:{member}:{}", day_text(monday(day)))
}

fn entry_ok(e: &Entry, now: f64, today: i64) -> bool {
    let bound = match e.kind.as_str() {
        "task" => e.id.starts_with(&format!("task:{}:", e.system)) && e.id.ends_with(&format!(":{}", e.member)),
        "week" => day_no(&e.day).is_some_and(|d| e.id == week_entry_id(&e.system, &e.member, d)) && e.points <= MAX_BONUS,
        "given" | "taken" => !e.undone,
        _ => false,
    };
    bound
        && units(&e.id) <= ENTRY_ID_MAX
        && [&e.id, &e.scope, &e.system, &e.member, &e.by].into_iter().all(|x| !x.is_empty())
        && [&e.scope, &e.system, &e.member, &e.by].into_iter().all(|x| units(x) <= ID_MAX)
        && (1..=MAX_POINTS).contains(&e.points)
        && day_ok(&e.day, today)
        && day_ok(&e.booked, today)
        && stamp_ok(&e.updated_at, now)
        && e.note.as_ref().is_none_or(|n| units(n) <= TEXT_MAX)
}

// ── What the manager does ───────────────────────────────────────────────────

/// The counting settings as the page hands them in.
#[derive(Debug, Clone, Deserialize)]
pub struct Settings {
    pub task: i64,
    pub goal: i64,
    pub bonus: i64,
    pub expire: String,
}

fn version(set: &Settings, from: String, today: &str) -> Version {
    Version { from, from_day: today.into(), task: set.task, goal: set.goal, bonus: set.bonus, expire: set.expire.clone() }
}

/// Set the points of a scope up; whoever does is their manager.
fn create(cx: &Context, ask: &mut Ask, scope: &str, me: &str, set: &Settings, today: &str, now: f64) -> Run<Value> {
    if scope == OWN {
        return Ok(no("exists"));
    }
    let mut all = systems(cx);
    let old = all.all.iter().position(|s| s.scope == scope);
    if old.is_some_and(|i| !all.all[i].deleted) {
        return Ok(no("exists"));
    }
    // Later than the end of the one before, or it would not count as new.
    let at = stamp_after(now, old.map(|i| all.all[i].updated_at.as_str()));
    let v = version(set, at.clone(), today);
    if !version_ok(&v) || !id_ok(scope) || !id_ok(me) {
        return Ok(no("shape"));
    }
    let mut s = System {
        scope: scope.into(),
        id: fresh(ask, "pts-")?,
        manager: me.into(),
        created_by: me.into(),
        created_at: at.clone(),
        updated_at: at,
        versions: vec![v],
        rewards: Vec::new(),
        past: Vec::new(),
        deleted: false,
        ended: Vec::new(),
        relayed: false,
        here: None,
        gave_way: None,
    };
    match old {
        Some(i) => {
            s.follow(&all.all[i]);
            all.all[i] = s.clone();
        }
        None => all.all.push(s.clone()),
    }
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("system", &s)?]))
}

/// My own system before anything was set: nothing expires, no reward. It is
/// the same one on all my devices (fixed id), so two of them never contest it.
fn own_default(me: &str, now: f64) -> System {
    let at = iso(now as i64);
    System {
        scope: OWN.into(),
        id: OWN.into(),
        manager: me.into(),
        created_by: me.into(),
        created_at: at.clone(),
        updated_at: at.clone(),
        versions: vec![Version { from: at.clone(), from_day: at.chars().take(10).collect(), task: 1, goal: 6, bonus: 0, expire: "never".into() }],
        rewards: Vec::new(),
        past: Vec::new(),
        deleted: false,
        ended: Vec::new(),
        relayed: false,
        here: None,
        gave_way: None,
    }
}

/// The running system of a scope; my own always runs.
fn live_or_own(cx: &Context, scope: &str, me: &str, now: f64) -> Option<System> {
    live(cx, scope).or_else(|| (scope == OWN).then(|| own_default(me, now)))
}

/// The manager changes the system: `f` answers why not, or `None`.
fn change(cx: &Context, ask: &mut Ask, scope: &str, me: &str, now: f64, f: &mut dyn FnMut(&mut System, &mut Ask) -> Run<Option<&'static str>>) -> Run<Value> {
    let mut all = systems(cx);
    if scope == OWN && !all.all.iter().any(|s| s.scope == OWN && !s.deleted) {
        all.all.retain(|s| s.scope != OWN);
        all.all.push(own_default(me, now));
    }
    let Some(s) = all.all.iter_mut().find(|s| s.scope == scope && !s.deleted) else { return Ok(no("none")) };
    if scope != OWN && !same(ask, me, &s.manager) {
        return Ok(no("manager"));
    }
    if let Some(why) = f(s, ask)? {
        return Ok(no(why));
    }
    s.updated_at = stamp_after(now, Some(&s.updated_at));
    s.relayed = false;
    let s = s.clone();
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    if s.deleted {
        clear(cx, ask, scope, None)?;
    }
    Ok(done(vec![item("system", &s)?]))
}

fn settings(cx: &Context, ask: &mut Ask, scope: &str, me: &str, set: &Settings, today: &str, now: f64) -> Run<Value> {
    // Tapping through the choices leaves one version, not one per tap: a
    // version of moments ago under which nothing was counted gives way.
    let booked = entries(cx);
    change(cx, ask, scope, me, now, &mut |s, _| {
        let last = s.now().clone();
        let v = version(set, stamp_after(now, Some(&last.from)), today);
        if !version_ok(&v) {
            return Ok(Some("shape"));
        }
        let used = booked.all.iter().any(|e| e.system == s.id && ms_of(&e.updated_at) >= ms_of(&last.from));
        if last.from_day == v.from_day && !used && now - ms_of(&last.from) < SETTLING_MS {
            s.versions.pop();
        }
        if s.versions.len() >= MAX_VERSIONS {
            return Ok(Some("full"));
        }
        s.versions.push(v);
        Ok(None)
    })
}

fn set_reward(cx: &Context, ask: &mut Ask, scope: &str, me: &str, id: Option<&str>, name: &str, price: i64, now: f64) -> Run<Value> {
    change(cx, ask, scope, me, now, &mut |s, ask| {
        let r = Reward { id: match id { Some(i) => i.into(), None => fresh(ask, "rew-")? }, name: name.trim().into(), price };
        if !reward_ok(&r) {
            return Ok(Some("shape"));
        }
        match (s.rewards.iter().position(|x| x.id == r.id), id) {
            (Some(at), _) => s.rewards[at] = r,
            (None, Some(_)) => return Ok(Some("none")),
            (None, None) if s.rewards.len() >= MAX_REWARDS => return Ok(Some("full")),
            (None, None) => s.rewards.push(r),
        }
        Ok(None)
    })
}

/// The manager left the group or house and I follow (`heir`, the web's answer
/// from the member list): the same system goes on under me.
fn take_over(cx: &Context, ask: &mut Ask, scope: &str, me: &str, heir: &str, now: f64) -> Run<Value> {
    let mut all = systems(cx);
    let Some(s) = all.all.iter_mut().find(|s| s.scope == scope && !s.deleted) else { return Ok(no("none")) };
    if scope == OWN || !same(ask, me, heir) {
        return Ok(no("manager"));
    }
    if same(ask, me, &s.manager) {
        return Ok(no("known"));
    }
    s.updated_at = stamp_after(now, Some(&s.updated_at));
    s.pass_to(me, s.updated_at.clone());
    s.relayed = false;
    let s = s.clone();
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("system", &s)?]))
}

/// Freely give or take points — the manager alone (Regel 161). Taking stops at
/// what was COLLECTED: what is left is the person's own business, so the
/// person's balance may fall below zero.
#[allow(clippy::too_many_arguments)]
fn give(cx: &Context, ask: &mut Ask, scope: &str, me: &str, member: &str, points: i64, note: &str, today: &str, now: f64) -> Run<Value> {
    let Some(s) = live(cx, scope) else { return Ok(no("none")) };
    if scope == OWN || !same(ask, me, &s.manager) {
        return Ok(no("manager"));
    }
    let mut all = entries(cx);
    if points < 0 && collected(&all.all, &s, member) < -points {
        return Ok(no("collected"));
    }
    let kind = if points < 0 { "taken" } else { "given" };
    let e = Entry {
        id: fresh(ask, "gift-")?,
        scope: scope.into(),
        system: s.id,
        kind: kind.into(),
        member: member.into(),
        points: points.abs(),
        day: today.into(),
        booked: today.into(),
        note: Some(note.trim().into()),
        quiet: false,
        by: me.into(),
        updated_at: iso(now as i64),
        undone: false,
        relayed: false,
        here: None,
    };
    let Some(t) = day_no(today) else { return Ok(no("shape")) };
    if !entry_ok(&e, now, t) || !text_ok(note) {
        return Ok(no("shape"));
    }
    if all.all.iter().filter(|x| x.system == e.system).count() >= MAX_ENTRIES {
        return Ok(no("full"));
    }
    all.all.push(e.clone());
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("entry", &e)?]))
}

/// The manager's yes or no. The record keeps only its id and state from here
/// on: what was redeemed is the person's own business.
fn decide(cx: &Context, ask: &mut Ask, scope: &str, me: &str, id: &str, yes: bool, today: &str, now: f64) -> Run<Value> {
    let Some(s) = live(cx, scope) else { return Ok(no("none")) };
    if !same(ask, me, &s.manager) {
        return Ok(no("manager"));
    }
    if day_no(today).is_none() {
        return Ok(no("shape"));
    }
    let mut all = redemptions(cx);
    let Some(r) = all.all.iter_mut().find(|r| r.id == id && r.system == s.id) else { return Ok(no("none")) };
    if r.status != "asked" {
        return Ok(no("decided"));
    }
    let own = same(ask, me, &r.member);
    r.status = if yes { "confirmed" } else { "declined" }.into();
    r.decided_at = Some(iso(now as i64));
    r.decided_day = Some(today.into());
    if !own {
        (r.reward, r.name, r.price) = (None, None, None);
    }
    let r = r.clone();
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("redemption", &r)?]))
}

// ── What a person does ──────────────────────────────────────────────────────

/// Everything a member collected: the ranking, and the bound for taking.
fn collected(all: &[Entry], s: &System, member: &str) -> i64 {
    all.iter().filter(|e| e.system == s.id && e.member == member).map(Entry::signed).sum()
}

/// The days of the week around `day` on which the member finished a task.
fn active_days(all: &[Entry], system: &str, member: &str, day: i64) -> i64 {
    let from = monday(day);
    let mut days: Vec<i64> = all
        .iter()
        .filter(|e| e.system == system && e.member == member && e.kind == "task" && !e.undone)
        .filter_map(|e| day_no(&e.day))
        .filter(|d| (from..from + 7).contains(d))
        .collect();
    days.sort_unstable();
    days.dedup();
    days.len() as i64
}

/// A finished task as the web hands it in.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub task: String,
    #[serde(default)]
    pub occurrence: Option<String>,
    pub day: String,
    /// The task's own points field; without it the setting counts. 0 = none.
    #[serde(default)]
    pub points: Option<i64>,
    #[serde(default)]
    pub note: Option<String>,
    /// The task is not everybody's to see: its title stays here.
    #[serde(default)]
    pub quiet: bool,
}

/// My finished task gives its points, once, and the week its bonus as soon as
/// the goal is reached. `me` is my member id in the group or house.
fn book(cx: &Context, ask: &mut Ask, scope: &str, me: &str, f: &Finished, today: &str, now: f64) -> Run<Value> {
    // My own system counts the done tasks themselves (card 5).
    let Some(s) = live(cx, scope).filter(|_| scope != OWN) else { return Ok(no("none")) };
    let (set, Some(t), Some(day)) = (s.now().clone(), day_no(today), day_no(&f.day)) else { return Ok(no("shape")) };
    let points = f.points.unwrap_or(set.task);
    if points <= 0 {
        return Ok(done(Vec::new()));
    }
    let mut all = entries(cx);
    let note = f.note.as_ref().map(|n| crate::jsv::jv::lossy(&u16s(n.trim()).into_iter().take(TEXT_MAX).collect::<Vec<u16>>())).filter(|n| !n.is_empty());
    let entry = |id: String, kind: &str, points: i64, note: Option<String>, prev: Option<&Entry>| Entry {
        id,
        scope: scope.into(),
        system: s.id.clone(),
        kind: kind.into(),
        member: me.into(),
        points,
        day: f.day.clone(),
        booked: today.into(),
        note,
        quiet: f.quiet && kind == "task",
        by: me.into(),
        updated_at: stamp_after(now, prev.map(|p| p.updated_at.as_str())),
        undone: false,
        relayed: false,
        here: None,
    };
    let mut out = Vec::new();
    let mut lay = |all: &mut Vec<Entry>, id: String, kind: &str, points: i64, note: Option<String>| -> Result<Option<&'static str>, CoreError> {
        let at = all.iter().position(|e| e.id == id);
        if at.is_some_and(|i| !all[i].undone) {
            return Ok(None);
        }
        let e = entry(id, kind, points, note, at.map(|i| &all[i]));
        if !entry_ok(&e, now, t) {
            return Ok(Some("shape"));
        }
        out.push(item("entry", &e)?);
        match at {
            Some(i) => all[i] = e,
            None if all.iter().filter(|x| x.system == e.system).count() >= MAX_ENTRIES => return Ok(Some("full")),
            None => all.push(e),
        }
        Ok(None)
    };
    if let Some(why) = lay(&mut all.all, task_entry_id(&s.id, &f.task, f.occurrence.as_deref(), me), "task", points, note)? {
        return Ok(no(why));
    }
    if set.bonus > 0 && active_days(&all.all, &s.id, me, day) >= set.goal {
        if let Some(why) = lay(&mut all.all, week_entry_id(&s.id, me, day), "week", set.bonus, None)? {
            return Ok(no(why));
        }
    }
    if out.is_empty() {
        return Ok(done(out));
    }
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(out))
}

/// The task was opened again: its points go, and the week's bonus with them
/// when the goal is no longer reached.
fn undo(cx: &Context, ask: &mut Ask, scope: &str, me: &str, task: &str, occurrence: Option<&str>, now: f64) -> Run<Value> {
    let Some(s) = live(cx, scope) else { return Ok(no("none")) };
    let mut all = entries(cx);
    let id = task_entry_id(&s.id, task, occurrence, me);
    let mut out = Vec::new();
    let mut strike = |all: &mut Vec<Entry>, id: &str| -> Result<Option<String>, CoreError> {
        let Some(e) = all.iter_mut().find(|e| e.id == id && !e.undone) else { return Ok(None) };
        e.undone = true;
        e.updated_at = stamp_after(now, Some(&e.updated_at));
        out.push(item("entry", e)?);
        Ok(Some(e.day.clone()))
    };
    if let Some(day) = strike(&mut all.all, &id)?.and_then(|d| day_no(&d)) {
        if active_days(&all.all, &s.id, me, day) < s.now().goal {
            strike(&mut all.all, &week_entry_id(&s.id, me, day))?;
        }
    }
    if !out.is_empty() && !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(out))
}

/// A finished task of the group as card 5 hands it in, and who has the task.
#[derive(Debug, Clone, Deserialize)]
pub struct Settled {
    #[serde(flatten)]
    finished: Finished,
    #[serde(default)]
    people: Vec<String>,
}

/// A task that stands here, and when my part of it last changed.
#[derive(Debug, Clone, Deserialize)]
pub struct Standing {
    task: String,
    #[serde(default)]
    at: Option<String>,
    /// Of a series whose old days were deleted (7048): the first day it still speaks for.
    #[serde(default)]
    from: Option<String>,
}

/// My points follow my finished tasks: what is finished and not booked gives
/// its points, what was opened again since loses them. A task that is gone
/// keeps what it gave; one from before the points gives none.
#[allow(clippy::too_many_arguments)]
fn settle(cx: &Context, ask: &mut Ask, scope: &str, me: &str, finished: &[Settled], standing: &[Standing], today: &str, now: f64) -> Run<Value> {
    let Some(s) = live(cx, scope).filter(|_| scope != OWN) else { return Ok(no("none")) };
    let Some(first) = s.versions.first().map(|v| v.from_day.clone()) else { return Ok(no("none")) };
    let mut out: Vec<Value> = Vec::new();
    let mut add = |v: Value| -> bool {
        let ok = v["ok"] == true;
        if let Some(l) = v["items"].as_array() {
            out.extend(l.iter().cloned());
        }
        ok
    };
    let id = |f: &Finished| task_entry_id(&s.id, &f.task, f.occurrence.as_deref(), me);
    let done_now: std::collections::HashSet<String> = finished.iter().map(|f| id(&f.finished)).collect();
    let had = entries(cx).all;
    let mine: std::collections::HashMap<&str, &Entry> = had.iter().filter(|e| e.system == s.id && e.kind == "task" && e.member == me).map(|e| (e.id.as_str(), e)).collect();
    let mut to_book: Vec<Finished> = Vec::new();
    for f in finished {
        let day = f.finished.day.as_str();
        if day < first.as_str() || day > today || mine.get(id(&f.finished).as_str()).is_some_and(|e| !e.undone) {
            continue;
        }
        let quiet = !f.people.iter().any(|p| same(ask, p, &s.manager));
        to_book.push(Finished { quiet, ..f.finished.clone() });
    }
    // Every question before the first write: a run that starts over would find
    // what it had already booked and not name it any more.
    ask.check()?;
    for t in standing {
        let start = format!("task:{}:{}:", s.id, t.task);
        for e in mine.values().filter(|e| !e.undone && e.id.starts_with(&start) && !done_now.contains(&e.id)) {
            // My other device booked it and the task itself is still on its way.
            if !t.at.as_ref().is_some_and(|at| ms_of(at) > ms_of(&e.updated_at)) {
                continue;
            }
            let occurrence = e.id[start.len()..].strip_suffix(&format!(":{me}"));
            if occurrence.zip(t.from.as_deref()).is_some_and(|(day, from)| day < from) {
                continue;
            }
            if !add(undo(cx, ask, scope, me, &t.task, occurrence, now)?) {
                return Ok(no("storage"));
            }
        }
    }
    for f in &to_book {
        // One that cannot be booked holds none of the others up.
        add(book(cx, ask, scope, me, f, today, now)?);
    }
    Ok(done(out))
}

/// What I send a member who asks for what is here already, each record in the
/// form the asker may have: `[{kind, item, relay}]`. `members`: the member
/// list, the asker in it.
///
/// In a HOUSE only who may switch areas and the manager are asked (a club has
/// too many members to ask each): the manager passes on everybody's entries,
/// and the others stand for the system — a manager who may no longer switch
/// areas would be believed by no new member.
fn owed(cx: &Context, ask: &mut Ask, scope: &str, me: &str, asker: &str, members: &[String]) -> Run<Value> {
    let Some(s) = live(cx, scope).filter(|_| scope != OWN) else { return Ok(json!([])) };
    let manages = same(ask, me, &s.manager);
    let asker_manages = same(ask, asker, &s.manager);
    ask.check()?;
    let house = scope.starts_with("house:");
    let mut out: Vec<Value> = Vec::new();
    if manages || (house && !asker_manages) {
        out.push(json!({ "kind": "system", "item": value(&system_form(s.clone()))?, "relay": !manages }));
    }
    for e in entries(cx).all.into_iter().filter(|e| e.system == s.id && !e.undone) {
        let earned = matches!(e.kind.as_str(), "task" | "week");
        let my_own = earned && e.member == me;
        let theirs = same(ask, &e.member, asker);
        let passed = manages && members.contains(&e.member) && (house || !earned || theirs);
        if my_own || passed {
            let relay = !my_own && !same(ask, me, &e.by);
            out.push(json!({ "kind": "entry", "item": value(&entry_form(e, theirs || asker_manages))?, "relay": relay }));
        }
    }
    ask.check()?;
    Ok(Value::Array(out))
}

/// Everything about MY points in one system.
struct Mine {
    balance: Balance,
    lines: Vec<Line>,
    redemptions: Vec<Redemption>,
}

fn mine(cx: &Context, s: &System, all: &[Entry], me: &str, earned: &[Earned], today: i64) -> Mine {
    let mut lines: Vec<Line> = Vec::new();
    let mut items: Vec<(i64, i64)> = Vec::new();
    if s.scope == OWN {
        for e in earned {
            if let Some(d) = day_no(&e.day) {
                items.push((d, e.points));
                lines.push(Line { count: e.count, ..Line::new(d, e.points, &e.kind, e.note.clone()) });
            }
        }
    } else {
        for e in all.iter().filter(|e| e.system == s.id && e.member == me && !e.undone) {
            if let (Some(d), Some(from)) = (day_no(&e.day), day_no(e.counts_from())) {
                items.push((from, e.signed()));
                lines.push(Line::new(d, e.signed(), &e.kind, e.note.clone()));
            }
        }
    }
    // My own system belongs to no member: any device of mine redeemed.
    let own: Vec<Redemption> = redemptions(cx).all.into_iter().filter(|r| r.system == s.id && (s.scope == OWN || r.member == me)).collect();
    let b = balance(&s.versions, &items, &own.iter().collect::<Vec<_>>(), today);
    for r in own.iter().filter(|r| r.status == "confirmed") {
        if let Some(d) = r.decided_day.as_deref().and_then(day_no) {
            lines.push(Line::new(d, -r.price.unwrap_or(0), "redeemed", r.name.clone()));
        }
    }
    for (d, p) in &b.expired {
        lines.push(Line::new(*d, -p, "expired", None));
    }
    // The newest first; on one day in the order they were booked, turned round.
    lines.reverse();
    lines.sort_by_key(|l| std::cmp::Reverse(l.day));
    Mine { balance: b, lines, redemptions: own }
}

/// Ask to redeem a reward. The price is set aside until the manager decides,
/// so two requests can never cost more than there is. The manager's own
/// redemption, and every one in my own system, holds at once.
#[allow(clippy::too_many_arguments)]
fn redeem(cx: &Context, ask: &mut Ask, scope: &str, me: &str, reward: &str, earned: &[Earned], today: &str, now: f64) -> Run<Value> {
    let Some(s) = live_or_own(cx, scope, me, now) else { return Ok(no("none")) };
    let Some(t) = day_no(today) else { return Ok(no("shape")) };
    let Some(r) = s.rewards.iter().find(|r| r.id == reward) else { return Ok(no("none")) };
    let my = mine(cx, &s, &entries(cx).all, me, earned, t);
    if my.redemptions.iter().any(|x| x.status == "asked" && x.reward.as_deref() == Some(reward)) {
        return Ok(no("waiting"));
    }
    if my.balance.free() < r.price {
        return Ok(json!({ "ok": false, "why": "missing", "missing": r.price - my.balance.free() }));
    }
    let at_once = scope == OWN || same(ask, me, &s.manager);
    let at = iso(now as i64);
    let x = Redemption {
        id: fresh(ask, "red-")?,
        scope: scope.into(),
        system: s.id.clone(),
        member: me.into(),
        status: if at_once { "confirmed" } else { "asked" }.into(),
        asked_at: at.clone(),
        asked_day: today.into(),
        reward: Some(r.id.clone()),
        name: Some(r.name.clone()),
        price: Some(r.price),
        decided_at: at_once.then_some(at),
        decided_day: at_once.then(|| today.into()),
        here: None,
    };
    let mut all = redemptions(cx);
    all.all.push(x.clone());
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("redemption", &x)?]))
}

// ── Receiving ───────────────────────────────────────────────────────────────

/// What came in, and what the web knows about it.
#[derive(Debug, Clone)]
pub struct Incoming {
    kind: String,
    item: Value,
    sender: String,
    /// My member id in this group or house.
    me: String,
    today: String,
    /// Passed on by somebody else, for a new member who asked.
    relay: bool,
    /// May the named manager set points up here (a house: who may switch areas)?
    may_create: bool,
    /// Who follows the manager when they are no member any more.
    heir: Option<String>,
}

/// `why` of a refusal that a later packet can heal — the caller asks again:
/// `early` (its system is not here yet), `contest` (another system runs here,
/// its end may be on the way).
fn receive(cx: &Context, ask: &mut Ask, i: &Incoming, now: f64) -> Run<Value> {
    let Some(today) = day_no(&i.today) else { return Ok(no("shape")) };
    match i.kind.as_str() {
        "system" => match System::deserialize(&i.item) {
            Ok(s) if system_ok(&s, now) && s.scope != OWN => receive_system(cx, ask, s, i, now),
            _ => Ok(no("shape")),
        },
        "entry" => match Entry::deserialize(&i.item) {
            Ok(e) if entry_ok(&e, now, today) => receive_entry(cx, ask, e, i, now),
            _ => Ok(no("shape")),
        },
        "redemption" => match Redemption::deserialize(&i.item) {
            Ok(r) if redemption_ok(&r, now, today) => receive_redemption(cx, ask, r, i, now),
            _ => Ok(no("shape")),
        },
        _ => Ok(no("shape")),
    }
}

/// Which of two systems of one scope stands: `true` = the incoming one.
fn wins(new: &System, old: &System, now: f64) -> Result<bool, &'static str> {
    if old.ended.contains(&new.id) {
        return Err("known");
    }
    if old.deleted {
        // Set up again after the end; an older one stays ended.
        return if ms_of(&new.created_at) > ms_of(&old.updated_at) { Ok(true) } else { Err("known") };
    }
    let (a, b) = (ms_of(&new.created_at), ms_of(&old.created_at));
    if new.deleted {
        return Err("known");
    }
    if a < b || (a == b && new.id < old.id) {
        return if now - a <= CONTEST_DAYS * DAY_MS { Ok(true) } else { Err("contest") };
    }
    Err("contest")
}

fn receive_system(cx: &Context, ask: &mut Ask, mut s: System, i: &Incoming, now: f64) -> Run<Value> {
    let first_hand = !i.relay && same(ask, &i.sender, &s.manager);
    if !first_hand && !i.relay {
        // The manager who hands over names somebody else: allowed below.
        let hands_over = systems(cx).all.iter().any(|o| o.id == s.id && o.scope == s.scope && o.manager != s.manager && !o.deleted);
        if !hands_over {
            return Ok(no("sender"));
        }
    }
    s.relayed = i.relay;
    s.here = Some(iso(now as i64));
    s.gave_way = None;
    let all = systems(cx);
    let at = all.all.iter().position(|o| o.scope == s.scope);
    match at.map(|k| all.all[k].clone()) {
        None if !i.may_create => return Ok(no("manager")),
        None => {}
        Some(old) if old.id == s.id => {
            if old.deleted {
                return Ok(no("known"));
            }
            s.gave_way = old.gave_way;
            let newer = ms_of(&s.updated_at) > ms_of(&old.updated_at);
            if i.relay {
                if !old.relayed || !newer {
                    return Ok(no("known"));
                }
            } else if same(ask, &i.sender, &old.manager) {
                // First-hand beats hearsay, whatever its stamp says.
                if !newer && !old.relayed {
                    return Ok(no("known"));
                }
            } else {
                let heir = i.heir.clone().unwrap_or_default();
                // Hearsay may name a manager who has changed since.
                if !(first_hand && (old.relayed && i.may_create || same(ask, &i.sender, &heir))) {
                    return Ok(no("sender"));
                }
                if !newer && !old.relayed {
                    return Ok(no("known"));
                }
            }
        }
        Some(old) => {
            if i.relay && !old.relayed && !old.deleted {
                return Ok(no("known"));
            }
            if !i.may_create {
                return Ok(no("manager"));
            }
            // Its manager ended the one that stands here and set up this one; the word of the end was overtaken.
            let ends = !i.relay && s.ended.contains(&old.id) && same(ask, &i.sender, &old.manager);
            if !ends {
                if let Err(why) = wins(&s, &old, now) {
                    return Ok(no(why));
                }
            }
            if !old.deleted && same(ask, &i.me, &old.manager) && !same(ask, &i.me, &s.manager) {
                s.gave_way = Some(true);
            }
            ask.check()?;
        }
    }
    lay_system(cx, ask, all, at, s)
}

/// Store a system, and drop what belonged to another one of its scope.
fn lay_system(cx: &Context, ask: &mut Ask, mut all: Store<System>, at: Option<usize>, mut s: System) -> Run<Value> {
    match at {
        Some(k) => {
            s.follow(&all.all[k]);
            all.all[k] = s.clone();
        }
        None => all.all.push(s.clone()),
    }
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    clear(cx, ask, &s.scope, (!s.deleted).then_some(s.id.as_str()))?;
    Ok(done(vec![item("system", &s)?]))
}

/// What two copies know about my having read it: read once is read.
fn read_of(a: Option<bool>, b: Option<bool>) -> Option<bool> {
    if a == Some(false) || b == Some(false) { Some(false) } else { a.or(b) }
}

/// I read that my system gave way.
fn seen(cx: &Context, ask: &mut Ask, scope: &str, now: f64) -> Run<Value> {
    let mut all = systems(cx);
    let Some(s) = all.all.iter_mut().find(|s| s.scope == scope && s.gave_way == Some(true)) else { return Ok(no("none")) };
    s.gave_way = Some(false);
    s.here = Some(iso(now as i64));
    let s = s.clone();
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("system", &s)?]))
}

/// Drop the entries and redemptions of a scope, but those of the system `keep`.
fn clear(cx: &Context, ask: &mut Ask, scope: &str, keep: Option<&str>) -> Run<bool> {
    let stays = |of: &str, system: &str| of != scope || Some(system) == keep;
    let mut ok = true;
    let mut e = entries(cx);
    let n = e.all.len();
    e.all.retain(|x| stays(&x.scope, &x.system));
    if e.all.len() != n {
        ok &= e.save(cx, ask)?;
    }
    let mut r = redemptions(cx);
    let n = r.all.len();
    r.all.retain(|x| stays(&x.scope, &x.system));
    if r.all.len() != n {
        ok &= r.save(cx, ask)?;
    }
    Ok(ok)
}

/// The later change of one entry stands; at one instant the smaller text, so
/// every device keeps the same. A note that reached only one copy stays.
fn merge_entry(old: &Entry, new: Entry, first_hand: bool) -> Option<Entry> {
    if (&old.system, &old.member, &old.kind) != (&new.system, &new.member, &new.kind) {
        return None;
    }
    let (a, b) = (ms_of(&new.updated_at), ms_of(&old.updated_at));
    let tie = |e: &Entry| (e.undone, e.points, e.day.clone(), e.booked.clone());
    let wins = (first_hand && old.relayed) || a > b || (a == b && tie(&new) < tie(old));
    let note = new.note.clone().or_else(|| old.note.clone());
    let here = new.here.clone();
    let out = if wins { Entry { note, ..new } } else { Entry { note: old.note.clone().or(note), ..old.clone() } };
    // When it came in is no change of its own.
    (Entry { here: old.here.clone(), ..out.clone() } != *old).then_some(Entry { here, ..out })
}

fn receive_entry(cx: &Context, ask: &mut Ask, e: Entry, i: &Incoming, now: f64) -> Run<Value> {
    let s = systems(cx).all.into_iter().find(|s| s.scope == e.scope);
    match entry_taken(ask, s.as_ref(), e, &i.sender, i.relay, now) {
        Ok(e) => lay_entry(cx, ask, &mut entries(cx), e, !i.relay),
        Err(why) => Ok(no(why)),
    }
}

/// One entry of a bundle, and whether it is passed on by somebody else.
#[derive(Debug, Clone, Deserialize)]
pub struct Bundled {
    item: Value,
    #[serde(default)]
    relay: bool,
}

/// Many entries at once — what a new member is given: one read and one write.
/// `refused` names those not taken, by their place, that a later try can heal.
fn receive_many(cx: &Context, ask: &mut Ask, bundle: &[Bundled], sender: &str, today: &str, now: f64) -> Run<Value> {
    let Some(today) = day_no(today) else { return Ok(no("shape")) };
    let known = systems(cx).all;
    let (mut taken, mut refused) = (Vec::new(), Vec::new());
    for (k, b) in bundle.iter().enumerate() {
        let Some(e) = Entry::deserialize(&b.item).ok().filter(|e| entry_ok(e, now, today)) else { continue };
        let s = known.iter().find(|s| s.scope == e.scope);
        match entry_taken(ask, s, e, sender, b.relay, now) {
            Ok(e) => taken.push((e, !b.relay)),
            Err("known") => {}
            Err(why) => refused.push(json!({ "at": k, "why": why })),
        }
    }
    ask.check()?;
    let mut all = entries(cx);
    let mut items = Vec::new();
    for (e, first_hand) in taken {
        if let Ok(e) = merge_in(&mut all.all, e, first_hand) {
            items.push(item("entry", &e)?);
        }
    }
    if !items.is_empty() && !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(json!({ "ok": true, "items": items, "refused": refused }))
}

/// May `sender` write this entry? As it is to be stored, or why not.
fn entry_taken(ask: &mut Ask, s: Option<&System>, mut e: Entry, sender: &str, relay: bool, now: f64) -> Result<Entry, &'static str> {
    let Some(s) = s else { return Err("early") };
    if s.deleted || s.id != e.system {
        return Err(if s.deleted && s.id == e.system { "known" } else { "early" });
    }
    let by_manager = same(ask, sender, &s.manager);
    let may = if relay {
        by_manager
    } else if !same(ask, sender, &e.by) {
        false
    } else if matches!(e.kind.as_str(), "given" | "taken") {
        // On its way while the points were handed over: still theirs.
        by_manager || s.past.iter().any(|p| ms_of(&e.updated_at) <= ms_of(&p.until) && same(ask, sender, &p.manager))
    } else {
        same(ask, sender, &e.member)
    };
    if !may {
        return Err("sender");
    }
    // Earned by the settings, or in a house by the task's own points field.
    let by_setting = |p: i64, f: fn(&Version) -> i64| s.versions.iter().any(|v| f(v) == p);
    let fits = match e.kind.as_str() {
        "task" => e.scope.starts_with("house:") || by_setting(e.points, |v| v.task),
        "week" => by_setting(e.points, |v| v.bonus),
        _ => true,
    };
    if !fits {
        // The new setting may still be on its way.
        return Err("early");
    }
    e.relayed = relay;
    e.here = Some(iso(now as i64));
    Ok(e)
}

fn lay_entry(cx: &Context, ask: &mut Ask, all: &mut Store<Entry>, e: Entry, first_hand: bool) -> Run<Value> {
    let e = match merge_in(&mut all.all, e, first_hand) {
        Ok(e) => e,
        Err(why) => return Ok(no(why)),
    };
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("entry", &e)?]))
}

/// Put an entry among the others; answers it as it now stands.
fn merge_in(all: &mut Vec<Entry>, e: Entry, first_hand: bool) -> Result<Entry, &'static str> {
    match all.iter().position(|x| x.id == e.id) {
        // Passed on: only where nothing first-hand lies.
        Some(k) if !first_hand && !all[k].relayed => Err("known"),
        Some(k) => {
            let m = merge_entry(&all[k], e, first_hand).ok_or("known")?;
            all[k] = m.clone();
            Ok(m)
        }
        None if all.iter().filter(|x| x.system == e.system).count() >= MAX_ENTRIES => Err("full"),
        None => {
            all.push(e.clone());
            Ok(e)
        }
    }
}

fn redemption_ok(r: &Redemption, now: f64, today: i64) -> bool {
    let decided = r.decided_at.as_ref().is_some_and(|d| stamp_ok(d, now)) && r.decided_day.as_ref().is_some_and(|d| day_ok(d, today));
    let about = r.reward.as_ref().is_some_and(|x| id_ok(x)) && r.name.as_ref().is_some_and(|n| text_ok(n)) && r.price.is_some_and(|p| (1..=MAX_POINTS).contains(&p));
    let nothing = r.reward.is_none() && r.name.is_none() && r.price.is_none();
    [&r.id, &r.scope, &r.system, &r.member].into_iter().all(|x| id_ok(x))
        && stamp_ok(&r.asked_at, now)
        && day_ok(&r.asked_day, today)
        && match r.status.as_str() {
            "asked" => about && r.decided_at.is_none(),
            "confirmed" | "declined" => decided && (about || nothing),
            _ => false,
        }
}

fn receive_redemption(cx: &Context, ask: &mut Ask, r: Redemption, i: &Incoming, now: f64) -> Run<Value> {
    // Private: nobody passes one on.
    if i.relay {
        return Ok(no("sender"));
    }
    let Some(s) = live(cx, &r.scope).filter(|s| s.id == r.system) else { return Ok(no("early")) };
    let mut all = redemptions(cx);
    let at = all.all.iter().position(|x| x.id == r.id);
    let i_manage = same(ask, &i.me, &s.manager);
    let mine = same(ask, &i.me, &r.member);
    let out = if r.status == "asked" {
        if !i_manage || mine || !same(ask, &i.sender, &r.member) {
            return Ok(no("sender"));
        }
        if at.is_some() {
            return Ok(no("known"));
        }
        // The price is the one the person saw; a change of it may still have
        // been on its way to them. The manager reads it on the request.
        if all.all.iter().filter(|x| x.system == s.id && x.member == r.member && x.status == "asked").count() >= MAX_WAITING {
            return Ok(no("full"));
        }
        r
    } else {
        if !mine || !same(ask, &i.sender, &s.manager) {
            return Ok(no("sender"));
        }
        let Some(old) = at.map(|k| &all.all[k]).filter(|o| o.member == r.member) else { return Ok(no("none")) };
        if old.status != "asked" {
            return Ok(no("known"));
        }
        Redemption { status: r.status, decided_at: r.decided_at, decided_day: r.decided_day, ..old.clone() }
    };
    let out = Redemption { here: Some(iso(now as i64)), ..out };
    match at {
        Some(k) => all.all[k] = out.clone(),
        None => all.all.push(out.clone()),
    }
    if !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    Ok(done(vec![item("redemption", &out)?]))
}

/// Another system runs in this scope, or this one has ended. Not known at all
/// is no reason: my devices hand over record by record, the system may follow.
fn elsewhere(cx: &Context, scope: &str, system: &str) -> bool {
    systems(cx).all.iter().any(|s| s.scope == scope && (s.deleted || s.id != system))
}

/// A record from another device of mine: no question who sent it, the same
/// question which one stands.
fn synced(cx: &Context, ask: &mut Ask, kind: &str, v: &Value, now: f64) -> Run<Value> {
    match kind {
        "system" => {
            let Ok(mut s) = System::deserialize(v) else { return Ok(no("shape")) };
            if !system_ok(&s, now) {
                return Ok(no("shape"));
            }
            let all = systems(cx);
            let at = all.all.iter().position(|o| o.scope == s.scope);
            if let Some(old) = at.map(|k| &all.all[k]) {
                let read = read_of(old.gave_way, s.gave_way);
                let takes = if old.id == s.id {
                    !old.deleted && if old.relayed == s.relayed { ms_of(&s.updated_at) > ms_of(&old.updated_at) } else { old.relayed }
                } else {
                    s.ended.contains(&old.id) || wins(&s, old, now).is_ok()
                };
                if old.id == s.id {
                    if !takes && read == old.gave_way {
                        return Ok(no("known"));
                    }
                    s = System { gave_way: read, ..if takes { s } else { old.clone() } };
                } else if !takes {
                    return Ok(no("known"));
                }
            }
            lay_system(cx, ask, all, at, s)
        }
        "entry" => {
            let Ok(e) = Entry::deserialize(v) else { return Ok(no("shape")) };
            // My other device may live a day ahead.
            if !entry_ok(&e, now, (now / DAY_MS) as i64 + 1) {
                return Ok(no("shape"));
            }
            if elsewhere(cx, &e.scope, &e.system) {
                return Ok(no("known"));
            }
            let first = !e.relayed;
            lay_entry(cx, ask, &mut entries(cx), e, first)
        }
        "redemption" => {
            let Ok(r) = Redemption::deserialize(v) else { return Ok(no("shape")) };
            if !redemption_ok(&r, now, (now / DAY_MS) as i64 + 1) {
                return Ok(no("shape"));
            }
            if elsewhere(cx, &r.scope, &r.system) {
                return Ok(no("known"));
            }
            let mut all = redemptions(cx);
            match all.all.iter().position(|x| x.id == r.id) {
                None => all.all.push(r.clone()),
                Some(k) => {
                    // Decided beats waiting; of two decisions the earlier, then the yes.
                    let rank = |x: &Redemption| (x.status == "asked", ms_of(x.decided_at.as_deref().unwrap_or("")) as i64, x.status != "confirmed");
                    if rank(&r) >= rank(&all.all[k]) {
                        return Ok(no("known"));
                    }
                    all.all[k] = r.clone();
                }
            }
            if !all.save(cx, ask)? {
                return Ok(no("storage"));
            }
            Ok(done(vec![item("redemption", &r)?]))
        }
        _ => Ok(no("shape")),
    }
}

/// After the manager changed or a member left: requests of others stay only
/// with the manager, and only of who is still a member. `members` absent = all.
fn tidy(cx: &Context, ask: &mut Ask, scope: &str, me: &str, members: Option<&[String]>) -> Run<Value> {
    let Some(s) = live(cx, scope) else { return Ok(done(Vec::new())) };
    let i_manage = same(ask, me, &s.manager);
    let mut all = redemptions(cx);
    let mut gone = Vec::new();
    let mut rest = Vec::new();
    for r in std::mem::take(&mut all.all) {
        let stays = r.scope != scope || r.member == me || (i_manage && members.is_none_or(|m| m.contains(&r.member)));
        if stays {
            rest.push(r);
        } else {
            gone.push(json!({ "kind": "redemption", "id": r.id }));
        }
    }
    all.all = rest;
    if !gone.is_empty() && !all.save(cx, ask)? {
        return Ok(no("storage"));
    }
    ask.check()?;
    Ok(json!({ "ok": true, "items": [], "gone": gone }))
}

/// A removal note from my own device, or a scope that is gone here (`id`
/// absent). Answers the ids that went.
fn drop_scope(cx: &Context, ask: &mut Ask, scope: &str) -> Run<Value> {
    let gone: Vec<Value> = systems(cx).all.iter().filter(|s| s.scope == scope).map(|s| json!({ "kind": "system", "id": s.scope }))
        .chain(entries(cx).all.iter().filter(|e| e.scope == scope).map(|e| json!({ "kind": "entry", "id": e.id })))
        .chain(redemptions(cx).all.iter().filter(|r| r.scope == scope).map(|r| json!({ "kind": "redemption", "id": r.id })))
        .collect();
    if gone.is_empty() {
        return Ok(json!({ "ok": true, "items": [], "gone": gone }));
    }
    let mut s = systems(cx);
    s.all.retain(|x| x.scope != scope);
    if !s.save(cx, ask)? || !clear(cx, ask, scope, None)? {
        return Ok(no("storage"));
    }
    Ok(json!({ "ok": true, "items": [], "gone": gone }))
}

fn drop_one(cx: &Context, ask: &mut Ask, kind: &str, id: &str) -> Run<Value> {
    fn go<T: Serialize + for<'a> Deserialize<'a>>(cx: &Context, ask: &Ask, mut s: Store<T>, is: &dyn Fn(&T) -> bool) -> Run<bool> {
        let n = s.all.len();
        s.all.retain(|x| !is(x));
        Ok(s.all.len() == n || s.save(cx, ask)?)
    }
    let ok = match kind {
        "system" => go(cx, ask, systems(cx), &|s| s.scope == id)?,
        "entry" => go(cx, ask, entries(cx), &|e| e.id == id)?,
        "redemption" => go(cx, ask, redemptions(cx), &|r| r.id == id)?,
        _ => return Ok(no("shape")),
    };
    Ok(if ok { done(Vec::new()) } else { no("storage") })
}

/// A group got another id (11.36): its points move along under the new scope.
fn move_scope(cx: &Context, ask: &mut Ask, from: &str, to: &str) -> Run<Value> {
    if !id_ok(to) || to == OWN || from == OWN {
        return Ok(no("shape"));
    }
    let mut s = systems(cx);
    if s.all.iter().any(|x| x.scope == to) {
        return Ok(no("exists"));
    }
    let (mut e, mut r) = (entries(cx), redemptions(cx));
    let mut out = Vec::new();
    for x in s.all.iter_mut().filter(|x| x.scope == from) {
        x.scope = to.into();
        out.push(item("system", x)?);
    }
    for x in e.all.iter_mut().filter(|x| x.scope == from) {
        x.scope = to.into();
        out.push(item("entry", x)?);
    }
    for x in r.all.iter_mut().filter(|x| x.scope == from) {
        x.scope = to.into();
        out.push(item("redemption", x)?);
    }
    if !out.is_empty() && !(e.save(cx, ask)? && r.save(cx, ask)? && s.save(cx, ask)?) {
        return Ok(no("storage"));
    }
    Ok(done(out))
}

// ── Reading ─────────────────────────────────────────────────────────────────

/// The usual values to choose from (those of the own points, card 5); one that
/// is set and none of them stands among them.
fn choices(v: &Settings) -> Value {
    let with = |usual: &[i64], set: i64| {
        let mut l = usual.to_vec();
        if !l.contains(&set) {
            l.push(set);
            l.sort_unstable();
        }
        l
    };
    json!({ "task": with(&[1, 2, 3, 5, 10], v.task), "goal": with(&[4, 5, 6, 7], v.goal), "bonus": with(&[0, 5, 10, 20, 40], v.bonus) })
}

/// What the page that sets points up starts with.
fn start() -> Value {
    let set = Settings { task: 1, goal: 6, bonus: 5, expire: "never".into() };
    json!({ "settings": { "task": set.task, "goal": set.goal, "bonus": set.bonus, "expire": set.expire }, "choices": choices(&set) })
}

fn line_values(lines: &[Line]) -> Vec<Value> {
    lines.iter().map(|l| json!({ "day": day_text(l.day), "points": l.points, "kind": l.kind, "note": l.note, "count": l.count })).collect()
}

/// Everything the points page shows. `members` = the members in the order of
/// their list (my own system has none).
fn page(cx: &Context, ask: &mut Ask, scope: &str, me: &str, members: &[String], earned: &[Earned], today: &str) -> Run<Value> {
    let Some(s) = live_or_own(cx, scope, me, cx.clock.now() as f64) else { return Ok(Value::Null) };
    let Some(t) = day_no(today) else { return Err(Halt::Err(CoreError::Format("points: today is no day".into()))) };
    let set = s.now().clone();
    let manages = scope == OWN || same(ask, me, &s.manager);
    // Asked before the ledger is read: a run that starts over costs nothing.
    ask.check()?;
    let all = entries(cx);
    let my = mine(cx, &s, &all.all, me, earned, t);
    let active = if scope == OWN {
        let mut d: Vec<i64> = earned.iter().filter(|e| e.kind == "task").filter_map(|e| day_no(&e.day)).filter(|d| (monday(t)..monday(t) + 7).contains(d)).collect();
        d.sort_unstable();
        d.dedup();
        d.len() as i64
    } else {
        active_days(&all.all, &s.id, me, t)
    };
    let rewards: Vec<Value> = s
        .rewards
        .iter()
        .map(|r| {
            let last = my.redemptions.iter().filter(|x| x.reward.as_deref() == Some(&r.id)).max_by(|a, b| ms_of(&a.asked_at).total_cmp(&ms_of(&b.asked_at)));
            let state = last.map(|x| x.status.as_str()).filter(|x| *x != "confirmed");
            json!({
                "id": r.id, "name": r.name, "price": r.price,
                "state": state,
                "declinedOn": last.filter(|x| x.status == "declined").and_then(|x| x.decided_day.clone()),
                "missing": (r.price - my.balance.free()).max(0),
            })
        })
        .collect();
    let requests: Vec<Value> = if manages {
        redemptions(cx).all.iter().filter(|r| r.system == s.id && r.status == "asked" && r.member != me).map(|r| json!({ "id": r.id, "member": r.member, "name": r.name, "price": r.price, "day": r.asked_day })).collect()
    } else {
        Vec::new()
    };
    let mut ranking: Vec<(&String, i64)> = if scope == OWN { Vec::new() } else { members.iter().map(|m| (m, collected(&all.all, &s, m).max(0))).collect() };
    ranking.sort_by_key(|r| std::cmp::Reverse(r.1));
    ask.check()?;
    Ok(json!({
        "manager": s.manager,
        "manages": manages,
        // My own system gave way to this one: who set this one up.
        "gaveWay": (s.gave_way == Some(true)).then(|| json!({ "to": s.created_by, "manages": s.created_by == s.manager })),
        "settings": { "task": set.task, "goal": set.goal, "bonus": set.bonus, "expire": set.expire },
        "choices": choices(&Settings { task: set.task, goal: set.goal, bonus: set.bonus, expire: String::new() }),
        "points": my.balance.rest,
        "setAside": my.balance.held,
        "expiresOn": my.balance.expires_on.map(day_text),
        "activeDays": active,
        "lines": line_values(&my.lines),
        "rewards": rewards,
        "requests": requests,
        "ranking": ranking.iter().map(|(m, p)| json!({ "member": m, "points": p })).collect::<Vec<_>>(),
    }))
}

/// A person's page at the manager: collected, and what for. No redemption and
/// no rest — the manager does not hold them.
fn person(cx: &Context, ask: &mut Ask, scope: &str, me: &str, member: &str) -> Run<Value> {
    let Some(s) = live(cx, scope) else { return Ok(Value::Null) };
    if scope == OWN || !same(ask, me, &s.manager) {
        ask.check()?;
        return Ok(Value::Null);
    }
    let all = entries(cx);
    let mut lines: Vec<Line> =
        all.all.iter().filter(|e| e.system == s.id && e.member == member && !e.undone).filter_map(|e| Some(Line::new(day_no(&e.day)?, e.signed(), &e.kind, e.note.clone()))).collect();
    lines.reverse();
    lines.sort_by_key(|l| std::cmp::Reverse(l.day));
    ask.check()?;
    Ok(json!({ "collected": collected(&all.all, &s, member).max(0), "lines": line_values(&lines) }))
}

/// A system as it leaves: what only my devices know stays.
fn system_form(s: System) -> System {
    System { relayed: false, here: None, gave_way: None, ..s }
}

/// An entry as it leaves; `told`: the reader is the person or the manager.
fn entry_form(e: Entry, told: bool) -> Entry {
    let note = e.note.clone().filter(|_| told && !e.quiet);
    Entry { note, quiet: false, relayed: false, here: None, ..e }
}

/// A record as each of `to` may have it; `null` = not at all.
fn outgoing(cx: &Context, ask: &mut Ask, kind: &str, id: &str, to: &[String]) -> Run<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(to.len());
    match kind {
        "system" => {
            let form = systems(cx).all.into_iter().find(|s| s.scope == id && s.scope != OWN).map(|s| value(&system_form(s))).transpose()?;
            out.extend(to.iter().map(|_| form.clone().unwrap_or(Value::Null)));
        }
        "entry" => {
            let e = entries(cx).all.into_iter().find(|e| e.id == id);
            let manager = e.as_ref().and_then(|e| live(cx, &e.scope)).map(|s| s.manager).unwrap_or_default();
            for t in to {
                out.push(match &e {
                    Some(e) => {
                        let told = same(ask, t, &e.member) || same(ask, t, &manager);
                        value(&entry_form(e.clone(), told))?
                    }
                    None => Value::Null,
                });
            }
        }
        "redemption" => {
            let r = redemptions(cx).all.into_iter().find(|r| r.id == id);
            let manager = r.as_ref().and_then(|r| live(cx, &r.scope)).map(|s| s.manager).unwrap_or_default();
            for t in to {
                out.push(match &r {
                    Some(r) if same(ask, t, if r.status == "asked" { &manager } else { &r.member }) => value(&Redemption { here: None, ..r.clone() })?,
                    _ => Value::Null,
                });
            }
        }
        _ => out.extend(to.iter().map(|_| Value::Null)),
    }
    ask.check()?;
    Ok(Value::Array(out))
}

// ── The part's door ─────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub enum PointsQuery {
    /// The running system of a scope, or `null`.
    System { scope: String },
    /// `{settings, choices}` of the page that sets points up.
    Start,
    Page { scope: String, me: String, members: Vec<String>, earned: Vec<Earned>, today: String, answers: Option<Value> },
    Person { scope: String, me: String, member: String, answers: Option<Value> },
    Outgoing { kind: String, id: String, to: Vec<String>, answers: Option<Value> },
    /// All records of a kind, of one scope or of all — my own devices' pot,
    /// and what a new member is given.
    List { kind: String, scope: Option<String> },
    /// What I send a member who asks for what is here already: `[{kind, item, relay}]`.
    Owed { scope: String, me: String, asker: String, members: Vec<String>, answers: Option<Value> },
    /// My requests that wait: sent again when the manager changed.
    Waiting { scope: String, me: String },
}

#[derive(Debug, Clone)]
pub enum PointsAction {
    Create { scope: String, me: String, settings: Settings, today: String, answers: Option<Value> },
    Settings { scope: String, me: String, settings: Settings, today: String, answers: Option<Value> },
    Reward { scope: String, me: String, id: Option<String>, name: String, price: i64, answers: Option<Value> },
    RemoveReward { scope: String, me: String, id: String, answers: Option<Value> },
    HandOver { scope: String, me: String, to: String, answers: Option<Value> },
    TakeOver { scope: String, me: String, heir: String, answers: Option<Value> },
    End { scope: String, me: String, answers: Option<Value> },
    Give { scope: String, me: String, member: String, points: i64, note: String, today: String, answers: Option<Value> },
    Decide { scope: String, me: String, id: String, yes: bool, today: String, answers: Option<Value> },
    Book { scope: String, me: String, finished: Finished, today: String, answers: Option<Value> },
    Undo { scope: String, me: String, task: String, occurrence: Option<String>, answers: Option<Value> },
    Settle { scope: String, me: String, finished: Vec<Settled>, standing: Vec<Standing>, today: String, answers: Option<Value> },
    Redeem { scope: String, me: String, reward: String, earned: Vec<Earned>, today: String, answers: Option<Value> },
    Receive { incoming: Box<Incoming>, answers: Option<Value> },
    /// What a new member is given: entries only, in one go.
    ReceiveMany { bundle: Vec<Bundled>, sender: String, today: String, answers: Option<Value> },
    Synced { kind: String, item: Value, answers: Option<Value> },
    Tidy { scope: String, me: String, members: Option<Vec<String>>, answers: Option<Value> },
    /// I read that my system gave way to another one.
    Seen { scope: String, answers: Option<Value> },
    DropScope { scope: String, answers: Option<Value> },
    Drop { kind: String, id: String, answers: Option<Value> },
    Move { from: String, to: String, answers: Option<Value> },
}

fn typed<T: for<'a> Deserialize<'a>>(v: Value, k: &str) -> Result<T, String> {
    T::deserialize(v).map_err(|e| format!("points: `{k}`: {e}"))
}

fn earned_of(m: &mut Members) -> Result<Vec<Earned>, String> {
    m.opt_value("earned")?.map_or(Ok(Vec::new()), |v| typed(v, "earned"))
}

fn whole(m: &mut Members, k: &str) -> Result<i64, String> {
    let n = m.number(k)?;
    if n.trunc() == n && n.abs() <= 1e9 { Ok(n as i64) } else { Err(format!("points: `{k}` is no whole number")) }
}

impl PointsQuery {
    pub fn parse(v: Value) -> Result<PointsQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "points question")?;
        let q = match q.as_str() {
            "system" => PointsQuery::System { scope: m.string("scope")? },
            "start" => PointsQuery::Start,
            "page" => PointsQuery::Page {
                scope: m.string("scope")?,
                me: m.string("me")?,
                members: m.opt_strings("members")?.unwrap_or_default(),
                earned: earned_of(&mut m)?,
                today: m.string("today")?,
                answers: m.value("answers"),
            },
            "person" => PointsQuery::Person { scope: m.string("scope")?, me: m.string("me")?, member: m.string("member")?, answers: m.value("answers") },
            "outgoing" => PointsQuery::Outgoing { kind: m.string("kind")?, id: m.string("id")?, to: m.strings("to")?, answers: m.value("answers") },
            "list" => PointsQuery::List { kind: m.string("kind")?, scope: m.opt_string("scope")? },
            "owed" => PointsQuery::Owed { scope: m.string("scope")?, me: m.string("me")?, asker: m.string("asker")?, members: m.strings("members")?, answers: m.value("answers") },
            "waiting" => PointsQuery::Waiting { scope: m.string("scope")?, me: m.string("me")? },
            other => return Err(format!("points question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl PointsAction {
    pub fn parse(v: Value) -> Result<PointsAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "points action")?;
        let answers = m.value("answers");
        let a = match op.as_str() {
            "create" => PointsAction::Create { scope: m.string("scope")?, me: m.string("me")?, settings: typed(m.required("settings")?, "settings")?, today: m.string("today")?, answers },
            "settings" => PointsAction::Settings { scope: m.string("scope")?, me: m.string("me")?, settings: typed(m.required("settings")?, "settings")?, today: m.string("today")?, answers },
            "reward" => PointsAction::Reward { scope: m.string("scope")?, me: m.string("me")?, id: m.opt_string("id")?, name: m.string("name")?, price: whole(&mut m, "price")?, answers },
            "removeReward" => PointsAction::RemoveReward { scope: m.string("scope")?, me: m.string("me")?, id: m.string("id")?, answers },
            "handOver" => PointsAction::HandOver { scope: m.string("scope")?, me: m.string("me")?, to: m.string("to")?, answers },
            "takeOver" => PointsAction::TakeOver { scope: m.string("scope")?, me: m.string("me")?, heir: m.string("heir")?, answers },
            "end" => PointsAction::End { scope: m.string("scope")?, me: m.string("me")?, answers },
            "give" => PointsAction::Give {
                scope: m.string("scope")?,
                me: m.string("me")?,
                member: m.string("member")?,
                points: whole(&mut m, "points")?,
                note: m.string("note")?,
                today: m.string("today")?,
                answers,
            },
            "decide" => PointsAction::Decide { scope: m.string("scope")?, me: m.string("me")?, id: m.string("id")?, yes: m.bool("yes")?, today: m.string("today")?, answers },
            "book" => PointsAction::Book { scope: m.string("scope")?, me: m.string("me")?, finished: typed(m.required("finished")?, "finished")?, today: m.string("today")?, answers },
            "undo" => PointsAction::Undo { scope: m.string("scope")?, me: m.string("me")?, task: m.string("task")?, occurrence: m.opt_string("occurrence")?, answers },
            "settle" => PointsAction::Settle {
                scope: m.string("scope")?,
                me: m.string("me")?,
                finished: typed(m.required("finished")?, "finished")?,
                standing: typed(m.required("standing")?, "standing")?,
                today: m.string("today")?,
                answers,
            },
            "redeem" => PointsAction::Redeem { scope: m.string("scope")?, me: m.string("me")?, reward: m.string("reward")?, earned: earned_of(&mut m)?, today: m.string("today")?, answers },
            "receive" => PointsAction::Receive {
                incoming: Box::new(Incoming {
                    kind: m.string("kind")?,
                    item: m.required("item")?,
                    sender: m.string("sender")?,
                    me: m.string("me")?,
                    today: m.string("today")?,
                    relay: m.bool("relay")?,
                    may_create: m.bool("mayCreate")?,
                    heir: m.opt_string("heir")?,
                }),
                answers,
            },
            "receiveMany" => PointsAction::ReceiveMany { bundle: typed(m.required("items")?, "items")?, sender: m.string("sender")?, today: m.string("today")?, answers },
            "synced" => PointsAction::Synced { kind: m.string("kind")?, item: m.required("item")?, answers },
            "tidy" => PointsAction::Tidy { scope: m.string("scope")?, me: m.string("me")?, members: m.opt_strings("members")?, answers },
            "seen" => PointsAction::Seen { scope: m.string("scope")?, answers },
            "dropScope" => PointsAction::DropScope { scope: m.string("scope")?, answers },
            "drop" => PointsAction::Drop { kind: m.string("kind")?, id: m.string("id")?, answers },
            "move" => PointsAction::Move { from: m.string("from")?, to: m.string("to")?, answers },
            other => return Err(format!("points action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn run(answers: Option<Value>, f: impl FnOnce(&mut Ask) -> Run<Value>) -> Result<Value, CoreError> {
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let r = f(&mut ask);
    ask.finish(r)
}

pub fn query(cx: &Context, q: PointsQuery) -> Result<Value, CoreError> {
    match q {
        PointsQuery::System { scope } => live(cx, &scope).map_or(Ok(Value::Null), |s| value(&s)),
        PointsQuery::Start => Ok(start()),
        PointsQuery::Page { scope, me, members, earned, today, answers } => run(answers, |ask| page(cx, ask, &scope, &me, &members, &earned, &today)),
        PointsQuery::Person { scope, me, member, answers } => run(answers, |ask| person(cx, ask, &scope, &me, &member)),
        PointsQuery::Outgoing { kind, id, to, answers } => run(answers, |ask| outgoing(cx, ask, &kind, &id, &to)),
        PointsQuery::Owed { scope, me, asker, members, answers } => run(answers, |ask| owed(cx, ask, &scope, &me, &asker, &members)),
        PointsQuery::List { kind, scope } => {
            let of = |s: &str| scope.as_deref().is_none_or(|x| x == s);
            match kind.as_str() {
                "system" => value(&systems(cx).all.into_iter().filter(|x| of(&x.scope)).collect::<Vec<_>>()),
                "entry" => value(&entries(cx).all.into_iter().filter(|x| of(&x.scope)).collect::<Vec<_>>()),
                "redemption" => value(&redemptions(cx).all.into_iter().filter(|x| of(&x.scope)).collect::<Vec<_>>()),
                other => Err(CoreError::Format(format!("points: no records `{other}`"))),
            }
        }
        PointsQuery::Waiting { scope, me } => value(&redemptions(cx).all.into_iter().filter(|r| r.scope == scope && r.member == me && r.status == "asked").collect::<Vec<_>>()),
    }
}

/// What runs after every change and mostly finds nothing to do.
pub fn only_looks(a: &PointsAction) -> bool {
    matches!(a, PointsAction::Settle { .. } | PointsAction::Tidy { .. })
}

/// The answer of an action that wrote nothing: it still asks, or names no record.
pub fn left_alone(done: &Value) -> bool {
    let none = |k: &str| done[k].as_array().is_none_or(Vec::is_empty);
    !done["need"].is_null() || (none("items") && none("gone"))
}

pub fn act(cx: &Context, a: PointsAction) -> Result<Value, CoreError> {
    let now = cx.clock.now() as f64;
    match a {
        PointsAction::Create { scope, me, settings: s, today, answers } => run(answers, |ask| create(cx, ask, &scope, &me, &s, &today, now)),
        PointsAction::Settings { scope, me, settings: s, today, answers } => run(answers, |ask| settings(cx, ask, &scope, &me, &s, &today, now)),
        PointsAction::Reward { scope, me, id, name, price, answers } => run(answers, |ask| set_reward(cx, ask, &scope, &me, id.as_deref(), &name, price, now)),
        PointsAction::RemoveReward { scope, me, id, answers } => run(answers, |ask| {
            change(cx, ask, &scope, &me, now, &mut |s, _| {
                let n = s.rewards.len();
                s.rewards.retain(|r| r.id != id);
                Ok((s.rewards.len() == n).then_some("none"))
            })
        }),
        PointsAction::HandOver { scope, me, to, answers } => run(answers, |ask| {
            change(cx, ask, &scope, &me, now, &mut |s, _| {
                if s.scope == OWN || !id_ok(&to) {
                    return Ok(Some("shape"));
                }
                s.pass_to(&to, stamp_after(now, Some(&s.updated_at)));
                Ok(None)
            })
        }),
        PointsAction::TakeOver { scope, me, heir, answers } => run(answers, |ask| take_over(cx, ask, &scope, &me, &heir, now)),
        PointsAction::End { scope, me, answers } => run(answers, |ask| {
            change(cx, ask, &scope, &me, now, &mut |s, _| {
                if s.scope == OWN {
                    return Ok(Some("shape"));
                }
                s.deleted = true;
                (s.versions, s.rewards) = (Vec::new(), Vec::new());
                Ok(None)
            })
        }),
        PointsAction::Give { scope, me, member, points, note, today, answers } => run(answers, |ask| give(cx, ask, &scope, &me, &member, points, &note, &today, now)),
        PointsAction::Decide { scope, me, id, yes, today, answers } => run(answers, |ask| decide(cx, ask, &scope, &me, &id, yes, &today, now)),
        PointsAction::Book { scope, me, finished, today, answers } => run(answers, |ask| book(cx, ask, &scope, &me, &finished, &today, now)),
        PointsAction::Undo { scope, me, task, occurrence, answers } => run(answers, |ask| undo(cx, ask, &scope, &me, &task, occurrence.as_deref(), now)),
        PointsAction::Settle { scope, me, finished, standing, today, answers } => run(answers, |ask| settle(cx, ask, &scope, &me, &finished, &standing, &today, now)),
        PointsAction::Redeem { scope, me, reward, earned, today, answers } => run(answers, |ask| redeem(cx, ask, &scope, &me, &reward, &earned, &today, now)),
        PointsAction::Receive { incoming, answers } => run(answers, |ask| receive(cx, ask, &incoming, now)),
        PointsAction::ReceiveMany { bundle, sender, today, answers } => run(answers, |ask| receive_many(cx, ask, &bundle, &sender, &today, now)),
        PointsAction::Synced { kind, item, answers } => run(answers, |ask| synced(cx, ask, &kind, &item, now)),
        PointsAction::Seen { scope, answers } => run(answers, |ask| seen(cx, ask, &scope, now)),
        PointsAction::Tidy { scope, me, members, answers } => run(answers, |ask| tidy(cx, ask, &scope, &me, members.as_deref())),
        PointsAction::DropScope { scope, answers } => run(answers, |ask| drop_scope(cx, ask, &scope)),
        PointsAction::Drop { kind, id, answers } => run(answers, |ask| drop_one(cx, ask, &kind, &id)),
        PointsAction::Move { from, to, answers } => run(answers, |ask| move_scope(cx, ask, &from, &to)),
    }
}
