//! The personal tasks and lists (card 5 5.34–5.59, 1086a, 1108c, 1155a, 805,
//! 803, 3300c, 3300n), moved from `src/app/lib/tasks.ts`, `day-task-cap.ts`
//! and `calendar-done-tasks-bridge.ts` (3897b).
//!
//! **The store.** `aregoland_tasks` is a flat list of every task (a task with
//! `listId` belongs to that list); `aregoland_task_lists` holds the lists'
//! own fields — their items are never stored twice, they are the tasks that
//! name the list. Both are read through `readLocal` (a write the browser
//! refused is read back from the web's shelf); a text that is no list is put
//! aside under `…_corrupt` before the store reads as empty (2944 e15). The
//! loader lifts the old completion list (`string[]` → `{date: count}`) and the
//! old single trigger (an object, or the numbered members an old device's
//! spread left behind → a list).
//!
//! **A series** keeps the state of each occurrence in its master:
//! `completedDates` (a counter per date — multi-tap), `snoozedDates`,
//! `cancelledDates`, each date's change stamped in `occStamps` (the own
//! devices merge those maps per date). An occurrence is addressed as
//! `master@YYYY-MM-DD`.
//!
//! **What an action answers.** `{ret, fx}`: the web function's return value
//! and, in order, what the web does around the store — `saved` (the change
//! event of a store), `upsert`/`remove` (the hand-over to the own devices),
//! `schedule`/`unschedule` (reminder and nudge), `photos` (an approval task's
//! proof photos go), `inviteRemoval` and `listRevoke` (the messages to the
//! other members — built on the web, they need the identity), `push` (a
//! notice: a threshold reached, a parent done by its sub-tasks), `unreadable`
//! (a store put aside, for the diagnostics). The adapter replays them; the
//! order is the web's.
//!
//! **What only the platform knows** is handed in or asked for: the new id
//! (`newId`), today and the local today, and through `{need}` — answered in
//! `clock` — the local instant of an appointment's wall-clock start
//! (`wall`), the local day of a stamp (`day`), `Date.parse` of a stored
//! stamp (`parse`). An action runs on an overlay of the store and writes
//! nothing until every answer it needs is there, so a `{need}` never leaves
//! half a change behind.
//!
//! What stays on the web: the messages to other members and their outbox,
//! the reminder plan, the notices' words, the change events, the device sync
//! (`tasks-sync.ts`, part 6 — its merge keeps `task-cancel.ts` and
//! `readTaskStore` until then), and the occurrence-id twin
//! (`parseTaskOccurrenceId`/`buildTaskOccurrenceId`, asked per task in the
//! views' render loops: change both together).

use crate::doors::{keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::viewmodel::{Context, CoreError};

use super::js::{self, def, get, or_undef, same, to_num, to_str, truthy, undef};
use super::rrule;
use super::store;

type R<T> = Result<T, CoreError>;

pub const PRIORITY_MIN: f64 = 1.0;
pub const PRIORITY_MAX: f64 = 10.0;
pub const PRIORITY_DEFAULT: f64 = 5.0;
pub const OCC_SEP: u16 = b'@' as u16;
pub const DONE_TASK_PREFIX: &str = "done-task:";
pub const CANCEL_MARK_ONE_OFF: &str = "*";
pub(crate) const DAY_MS: f64 = 86_400_000.0;

pub(crate) fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

pub(crate) fn key_text(k: Option<&Jv>) -> String {
    String::from_utf16_lossy(&to_str(k))
}

/// `a + b` as JavaScript adds: a string on either side joins.
pub(crate) fn js_add(a: Option<&Jv>, b: Option<&Jv>) -> Jv {
    let is_str = |v: Option<&Jv>| matches!(def(v), Some(Jv::Str(_)) | Some(Jv::Arr(_)) | Some(Jv::Obj(_)));
    if is_str(a) || is_str(b) {
        let mut s = to_str(a);
        s.extend(to_str(b));
        Jv::Str(s)
    } else {
        Jv::Num(to_num(a) + to_num(b))
    }
}

/// `Object.entries(v)` (a marker member is `undefined`).
pub(crate) fn entries(v: Option<&Jv>) -> Vec<(String, Jv)> {
    match def(v) {
        Some(Jv::Obj(o)) => o.iter().map(|(k, x)| (k.to_string(), x.clone())).collect(),
        Some(Jv::Arr(a)) => a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect(),
        Some(Jv::Str(s)) => s.iter().enumerate().map(|(i, c)| (i.to_string(), Jv::Str(vec![*c]))).collect(),
        _ => Vec::new(),
    }
}

fn keys_len(v: Option<&Jv>) -> usize {
    entries(v).len()
}

/// `v[k]` of a stored value (a member of an object, an index of an array or
/// a string, nothing of anything else; `undefined` and `null` throw).
pub(crate) fn index<'a>(v: Option<&'a Jv>, k: &str) -> R<Option<Jv>> {
    match def(v) {
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{k}')"))),
        Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{k}')"))),
        Some(Jv::Obj(o)) => Ok(def(o.get(k)).cloned()),
        Some(Jv::Arr(a)) => Ok(k.parse::<usize>().ok().filter(|i| i.to_string() == k).and_then(|i| a.get(i)).and_then(|x| def(Some(x)).cloned())),
        Some(Jv::Str(s)) => Ok(k.parse::<usize>().ok().filter(|i| i.to_string() == k).and_then(|i| s.get(i)).map(|c| Jv::Str(vec![*c]))),
        Some(_) => Ok(None),
    }
}

/// `v?.[k]` — `undefined` and `null` give `undefined`.
pub(crate) fn opt_index(v: Option<&Jv>, k: &str) -> R<Option<Jv>> {
    match def(v) {
        None | Some(Jv::Null) => Ok(None),
        _ => index(v, k),
    }
}

/// `{...(v ?? {})}`.
pub(crate) fn spread_or_empty(v: Option<&Jv>) -> JsObject<Jv> {
    match def(v) {
        None | Some(Jv::Null) => JsObject::new(),
        Some(x) => x.spread(),
    }
}

pub(crate) fn set(o: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    o.set(k, or_undef(v));
}

/// `/^\d{4}-\d{2}-\d{2}$/` on a string.
pub fn is_ymd_shape(s: &[u16]) -> bool {
    let d = |u: u16| (b'0' as u16..=b'9' as u16).contains(&u);
    s.len() == 10 && s[..4].iter().all(|u| d(*u)) && s[4] == b'-' as u16 && d(s[5]) && d(s[6]) && s[7] == b'-' as u16 && d(s[8]) && d(s[9])
}

/// `Date.parse(`${s}T00:00:00Z`)` as V8 reads it: four (or signed six) year
/// digits, month 01–12, day 01–31 (a day past the month's end rolls over).
pub fn parse_midnight(s: &[u16]) -> f64 {
    let t = String::from_utf16_lossy(s);
    let (year, rest) = if let Some(r) = t.strip_prefix('+').or_else(|| t.strip_prefix('-')) {
        // 6399: the six digits are checked as bytes before the text is cut —
        // a byte cut through a character („12345ä“) panics, and a panic left
        // the page's core unusable (5285av).
        if r.len() < 6 || !r.as_bytes()[..6].iter().all(u8::is_ascii_digit) {
            return f64::NAN;
        }
        let y: f64 = r[..6].parse().unwrap();
        if t.starts_with('-') && y == 0.0 {
            return f64::NAN;
        }
        (if t.starts_with('-') { -y } else { y }, &r[6..])
    } else {
        if t.len() < 4 || !t.as_bytes()[..4].iter().all(u8::is_ascii_digit) {
            return f64::NAN;
        }
        (t[..4].parse().unwrap(), &t[4..])
    };
    let b = rest.as_bytes();
    if b.len() != 6 || b[0] != b'-' || b[3] != b'-' || !b[1..3].iter().all(u8::is_ascii_digit) || !b[4..6].iter().all(u8::is_ascii_digit) {
        return f64::NAN;
    }
    let m: f64 = rest[1..3].parse().unwrap();
    let d: f64 = rest[4..6].parse().unwrap();
    if !(1.0..=12.0).contains(&m) || !(1.0..=31.0).contains(&d) {
        return f64::NAN;
    }
    let day = js::clip_day(js::make_day(year, m - 1.0, d));
    day * DAY_MS
}

/// `new Date(ms).toISOString().slice(0, 10)` for a day the store holds.
pub(crate) fn iso_day(ms: f64) -> R<Jv> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(CoreError::Format("RangeError: Invalid time value".into()));
    }
    let (y, m, d) = js::civil((ms / DAY_MS).floor());
    let year = if (0.0..=9999.0).contains(&y) { js::pad0(&js::num_string(y), 4) } else { format!("{}{}", if y < 0.0 { '-' } else { '+' }, js::pad0(&js::num_string(y.abs()), 6)) };
    let text = format!("{year}-{}-{}", js::pad0(&js::num_string(m + 1.0), 2), js::pad0(&js::num_string(d), 2));
    Ok(Jv::Str(u16s(&text).into_iter().take(10).collect()))
}

// ── the session: an overlay of the store, the effects, the platform's answers ─

/// What the platform answered (`clock`), and what is still to be asked.
#[derive(Default)]
pub struct Clock {
    walls: Vec<(U16, Option<f64>)>,
    days: Vec<(U16, Option<Jv>)>,
    parses: Vec<(U16, Option<f64>)>,
    provens: Vec<(U16, bool)>,
    orders: Vec<(U16, f64)>,
    pub need: Vec<(&'static str, U16)>,
}

impl Clock {
    pub fn read(v: Option<&Jv>) -> Clock {
        let mut c = Clock::default();
        let Some(Jv::Obj(o)) = def(v) else { return c };
        let num = |x: &Jv| match x {
            Jv::Num(n) if n.is_finite() => Some(*n),
            _ => None,
        };
        for (k, x) in entries(o.get("walls")) {
            c.walls.push((u16s(&k), num(&x)));
        }
        for (k, x) in entries(o.get("days")) {
            c.days.push((u16s(&k), if matches!(x, Jv::Str(_)) { Some(x) } else { None }));
        }
        for (k, x) in entries(o.get("parses")) {
            c.parses.push((u16s(&k), num(&x)));
        }
        for (k, x) in entries(o.get("provens")) {
            c.provens.push((u16s(&k), matches!(x, Jv::Bool(true))));
        }
        for (k, x) in entries(o.get("orders")) {
            if let Some(n) = num(&x) {
                c.orders.push((u16s(&k), n));
            }
        }
        c
    }

    /// `isSenderAccountProven(id, line)` (card 4's person index); `false`
    /// until answered.
    pub(crate) fn proven(&mut self, t: &[u16]) -> bool {
        match self.provens.iter().find(|(k, _)| k.as_slice() == t) {
            Some((_, v)) => *v,
            None => {
                self.ask("proven", t);
                false
            }
        }
    }

    /// A store name's place in the platform's collation (4460ay), asked back
    /// as `order` until handed in.
    pub(crate) fn order(&mut self, t: &[u16]) -> Option<f64> {
        match self.orders.iter().find(|(k, _)| k.as_slice() == t) {
            Some((_, v)) => Some(*v),
            None => {
                self.ask("order", t);
                None
            }
        }
    }

    fn ask(&mut self, kind: &'static str, t: &[u16]) {
        if !self.need.iter().any(|(k, x)| *k == kind && x.as_slice() == t) {
            self.need.push((kind, t.to_vec()));
        }
    }

    /// `Date.parse(wall)` of a local wall-clock time; NaN until answered.
    fn wall(&mut self, t: &[u16]) -> f64 {
        match self.walls.iter().find(|(k, _)| k.as_slice() == t) {
            Some((_, v)) => v.unwrap_or(f64::NAN),
            None => {
                self.ask("wall", t);
                f64::NAN
            }
        }
    }

    /// `toDateStr(new Date(stamp))`, `null` for an invalid date.
    pub(crate) fn day(&mut self, t: &[u16]) -> Option<Jv> {
        match self.days.iter().find(|(k, _)| k.as_slice() == t) {
            Some((_, v)) => v.clone(),
            None => {
                self.ask("day", t);
                None
            }
        }
    }

    /// `Date.parse(text)`; NaN until answered.
    pub(crate) fn parse(&mut self, t: &[u16]) -> f64 {
        match self.parses.iter().find(|(k, _)| k.as_slice() == t) {
            Some((_, v)) => v.unwrap_or(f64::NAN),
            None => {
                self.ask("parse", t);
                f64::NAN
            }
        }
    }
}

pub struct Session<'a> {
    pub(crate) cx: &'a Context,
    overlay: Vec<(LocalKey, String)>,
    writes: Vec<(LocalKey, String)>,
    pub fx: Vec<Jv>,
    pub clock: Clock,
    pub today: Option<Jv>,
    pub local_today: Option<Jv>,
}

impl<'a> Session<'a> {
    pub fn new(cx: &'a Context, clock: Clock) -> Session<'a> {
        Session { cx, overlay: Vec::new(), writes: Vec::new(), fx: Vec::new(), clock, today: None, local_today: None }
    }

    pub(crate) fn now_iso(&self) -> Jv {
        Jv::s(&crate::js::iso(self.cx.clock.now()))
    }

    pub(crate) fn now_ms(&self) -> f64 {
        self.cx.clock.now() as f64
    }

    pub(crate) fn read(&self, key: &LocalKey) -> Option<String> {
        match self.overlay.iter().find(|(k, _)| k == key) {
            Some((_, v)) => Some(v.clone()),
            None => store::read(self.cx, key),
        }
    }

    pub(crate) fn write(&mut self, key: &LocalKey, text: String) {
        self.overlay.retain(|(k, _)| k != key);
        self.overlay.push((key.clone(), text.clone()));
        self.writes.push((key.clone(), text));
    }

    /// The commit of an action: the card tells that it changed only when
    /// something was written. An action that found nothing to do (the settling
    /// of weeks with every read of the day) or still asks is no change — a
    /// listener that reads on every change would never stop (4477yp, as 4477vi).
    /// Nor would it on a full device (4477aeq): the settling is tried again at
    /// each look there, so a refused one is no change either.
    fn commit_told(&self) -> bool {
        self.commit_as(true)
    }

    fn commit_as(&self, tells_refused: bool) -> bool {
        let before = self.cx.store.refusals();
        let ok = self.commit();
        if !self.writes.is_empty() && (tells_refused || self.cx.store.refusals() == before) {
            self.cx.changes.changed(crate::viewmodel::Card::Day);
        }
        ok
    }

    /// The writes, in order; `true` when the store took the last one.
    pub fn commit(&self) -> bool {
        let mut ok = true;
        for (k, t) in &self.writes {
            ok = store::write(self.cx, k, t);
        }
        ok
    }

    pub(crate) fn effect(&mut self, kind: &str, members: Vec<(&str, Jv)>) {
        let mut all = vec![("e", Jv::s(kind))];
        all.extend(members);
        self.fx.push(obj(all));
    }

    // ── the two stores ──────────────────────────────────────────────────────

    /// `readTaskStore(key)`: a list, or `[]` with the unreadable text put aside.
    fn read_store(&mut self, key: &LocalKey, aside: &LocalKey) -> Vec<Jv> {
        let raw = match self.read(key) {
            Some(t) if !t.is_empty() => t,
            _ => return Vec::new(),
        };
        if let Some(Jv::Arr(a)) = Jv::parse(&raw) {
            return a;
        }
        if self.read(aside).as_deref() != Some(raw.as_str()) {
            self.write(aside, raw.clone());
            let chars = raw.encode_utf16().count() as f64;
            self.effect("unreadable", vec![("key", Jv::s(key.name())), ("chars", Jv::Num(chars))]);
        }
        Vec::new()
    }

    /// `loadTasks()`.
    pub fn load(&mut self) -> R<Vec<Jv>> {
        let raw = self.read_store(&keys::AREGOLAND_TASKS, &keys::AREGOLAND_TASKS_CORRUPT);
        raw.iter().map(|t| migrate_depends_on(&migrate_completed(t)?)).collect()
    }

    /// `saveTasks(tasks)`.
    pub fn save(&mut self, tasks: &[Jv]) {
        self.save_value(&Jv::Arr(tasks.to_vec()));
    }

    fn save_value(&mut self, tasks: &Jv) {
        self.write(&keys::AREGOLAND_TASKS, store::stringify(tasks).unwrap_or_default());
        self.effect("saved", vec![("store", Jv::s("tasks"))]);
    }

    pub(crate) fn load_lists(&mut self) -> Vec<Jv> {
        self.read_store(&keys::AREGOLAND_TASK_LISTS, &keys::AREGOLAND_TASK_LISTS_CORRUPT)
    }

    pub(crate) fn save_lists(&mut self, lists: &[Jv]) {
        self.write(&keys::AREGOLAND_TASK_LISTS, store::stringify(&Jv::Arr(lists.to_vec())).unwrap_or_default());
        self.effect("saved", vec![("store", Jv::s("lists"))]);
    }

    pub(crate) fn upsert(&mut self, task: &Jv, mode: &str) {
        self.effect("upsert", vec![("task", task.clone()), ("mode", Jv::s(mode))]);
    }

    pub(crate) fn schedule(&mut self, task: &Jv) {
        self.effect("schedule", vec![("task", task.clone())]);
    }
}

/// `t.id === id` over a list; `null` members throw as JavaScript's did.
pub(crate) fn position(all: &[Jv], id: Option<&Jv>) -> R<Option<usize>> {
    for (i, t) in all.iter().enumerate() {
        if same(get(Some(t), "id")?, id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

// ── the loader's lifts ──────────────────────────────────────────────────────

/// `migrateCompletedDates`.
fn migrate_completed(t: &Jv) -> R<Jv> {
    let cd = get(Some(t), "completedDates")?;
    let Some(Jv::Arr(list)) = cd else { return Ok(t.clone()) };
    let mut map = JsObject::new();
    for d in list {
        if let Jv::Str(s) = d {
            let k = String::from_utf16_lossy(s);
            let cur = def(map.get(&k)).cloned().unwrap_or(Jv::Num(0.0));
            map.set(&k, js_add(Some(&cur), Some(&Jv::Num(1.0))));
        }
    }
    let mut o = t.spread();
    o.set("completedDates", Jv::Obj(map));
    Ok(Jv::Obj(o))
}

/// `migrateDependsOn`.
fn migrate_depends_on(t: &Jv) -> R<Jv> {
    let dep = get(Some(t), "dependsOn")?;
    match def(dep) {
        None | Some(Jv::Null) => Ok(t.clone()),
        Some(Jv::Arr(a)) => {
            if !a.is_empty() {
                return Ok(t.clone());
            }
            let mut o = t.spread();
            o.set("dependsOn", undef());
            Ok(Jv::Obj(o))
        }
        Some(_) => {
            let deps = dependencies(Some(t))?;
            let mut o = t.spread();
            o.set("dependsOn", if deps.is_empty() { undef() } else { Jv::Arr(deps) });
            Ok(Jv::Obj(o))
        }
    }
}

/// `taskDependencies(task)`.
pub fn dependencies(task: Option<&Jv>) -> R<Vec<Jv>> {
    let dep = get(task, "dependsOn")?;
    let dep = match def(dep) {
        None | Some(Jv::Null) => return Ok(Vec::new()),
        Some(Jv::Arr(a)) => return Ok(a.clone()),
        Some(d) => d.clone(),
    };
    let all = entries(Some(&dep));
    let mut num: Vec<(String, Jv)> = all.into_iter().filter(|(k, _)| !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit())).collect();
    if num.is_empty() {
        return Ok(vec![dep]);
    }
    let stamp = match get(Some(&dep), "lastResolvedAt")? {
        Some(Jv::Str(s)) => Some(s.clone()),
        _ => None,
    };
    num.sort_by(|a, b| a.0.parse::<f64>().unwrap_or(f64::NAN).partial_cmp(&b.0.parse::<f64>().unwrap_or(f64::NAN)).unwrap_or(std::cmp::Ordering::Equal));
    Ok(num
        .into_iter()
        .map(|(_, d)| d)
        .filter(|d| matches!(d, Jv::Obj(_) | Jv::Arr(_)))
        .map(|d| match &stamp {
            Some(s) if !s.is_empty() => {
                let mut o = d.spread();
                o.set("lastResolvedAt", Jv::Str(s.clone()));
                Jv::Obj(o)
            }
            _ => d,
        })
        .collect())
}

// ── occurrences ─────────────────────────────────────────────────────────────

/// The three days „Verschieben" offers from the shown `day` (4477qy):
/// tomorrow, the coming Saturday (on a Saturday the Sunday) and a week later.
pub fn put_off_days(day: Option<&Jv>) -> R<Jv> {
    let at = parse_midnight(&to_str(day));
    if !at.is_finite() {
        return Err(CoreError::Format("RangeError: Invalid time value".into()));
    }
    // 1970-01-01 was a Thursday; 0 = Sunday.
    let dow = ((at / DAY_MS).floor() + 4.0).rem_euclid(7.0);
    let weekend = if dow == 6.0 { 1.0 } else { 6.0 - dow };
    let on = |days: f64| iso_day(at + days * DAY_MS);
    Ok(obj(vec![("tomorrow", on(1.0)?), ("weekend", on(weekend)?), ("nextWeek", on(7.0)?)]))
}

/// `parseTaskOccurrenceId(id)`.
pub fn parse_occ(id: Option<&Jv>) -> R<Option<(U16, U16)>> {
    let s = js::string(id, "indexOf")?;
    let Some(at) = s.iter().position(|u| *u == OCC_SEP) else { return Ok(None) };
    let date = &s[at + 1..];
    if !is_ymd_shape(date) {
        return Ok(None);
    }
    Ok(Some((s[..at].to_vec(), date.to_vec())))
}

fn occ_id(master: Option<&Jv>, date: &[u16]) -> Jv {
    let mut s = to_str(master);
    s.push(OCC_SEP);
    s.extend_from_slice(date);
    Jv::Str(s)
}

/// `buildOccurrence(master, date)`.
pub(super) fn build_occurrence(master: &Jv, date: &[u16]) -> R<Jv> {
    let d = String::from_utf16_lossy(date);
    let cancelled = opt_index(get(Some(master), "cancelledDates")?, &d)?;
    let (status, snoozed, cancelled_at) = if truthy(cancelled.as_ref()) {
        ("done", None, cancelled)
    } else if day_done(Some(master), opt_index(get(Some(master), "completedDates")?, &d)?.as_ref())? {
        ("done", None, None)
    } else {
        let s = opt_index(get(Some(master), "snoozedDates")?, &d)?;
        if truthy(s.as_ref()) {
            ("snoozed", s, None)
        } else {
            ("open", None, None)
        }
    };
    let mut o = master.spread();
    o.set("id", occ_id(get(Some(master), "id")?, date));
    o.set("dueDate", Jv::Str(date.to_vec()));
    o.set("status", Jv::s(status));
    set(&mut o, "snoozedUntil", snoozed);
    set(&mut o, "cancelledAt", cancelled_at);
    for k in ["cancelledDates", "recurrence", "completedDates", "snoozedDates", "occStamps"] {
        o.set(k, undef());
    }
    Ok(Jv::Obj(o))
}

/// 5267 „Wie oft am Tag": how many ticks make a day's occurrence done —
/// `timesPerDay` (≥ 2) while `allowMultiTap` is on, else 1 (a multi-tap task
/// without a count stays done from its first tick, as before 5267).
pub(crate) fn ticks_needed(t: Option<&Jv>) -> R<f64> {
    if !matches!(get(t, "allowMultiTap")?, Some(Jv::Bool(true))) {
        return Ok(1.0);
    }
    Ok(match get(t, "timesPerDay")? {
        Some(Jv::Num(n)) if n.is_finite() && *n >= 2.0 => n.floor(),
        _ => 1.0,
    })
}

/// 5267: does a day's tick count make that day done for `t`? With one tick
/// needed this is the old „more than 0".
pub(crate) fn day_done(t: Option<&Jv>, count: Option<&Jv>) -> R<bool> {
    let need = ticks_needed(t)?;
    let zero = Jv::Num(0.0);
    let count = count.filter(|c| !matches!(c, Jv::Null)).unwrap_or(&zero);
    Ok(if need <= 1.0 { js::gt(Some(count), Some(&zero)) } else { js::ge(Some(count), Some(&Jv::Num(need))) })
}

/// `withoutCancelled(master, date)`.
fn without_cancelled(master: &Jv, date: &str) -> R<Option<Jv>> {
    let cd = get(Some(master), "cancelledDates")?;
    if !truthy(opt_index(cd, date)?.as_ref()) {
        return Ok(cd.cloned());
    }
    let mut next = spread_or_empty(cd);
    next.remove(date);
    Ok(if next.is_empty() { None } else { Some(Jv::Obj(next)) })
}

/// `expandRecurrence(start, rule, from, to)` of the occurrence model.
fn expand_rule(start: Option<&Jv>, rule: Option<&Jv>, from: &Jv, to: &Jv) -> R<Vec<Jv>> {
    rrule::expand(start, rule, Some(from), Some(to), None)
}

/// `expandTaskOccurrences(tasks, rangeStart, rangeEnd)`.
pub fn expand(tasks: Option<&Jv>, from: Option<&Jv>, to: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for t in js::iterate(tasks)? {
        let (rule, due) = (get(Some(&t), "recurrence")?.cloned(), get(Some(&t), "dueDate")?.cloned());
        if !truthy(rule.as_ref()) || !truthy(due.as_ref()) {
            continue;
        }
        for d in rrule::expand(due.as_ref(), rule.as_ref(), from, to, None)? {
            // 7048: a day deleted by age.
            if !super::past::stands(Some(&t), Some(&d)) {
                continue;
            }
            out.push(build_occurrence(&t, &to_str(Some(&d)))?);
        }
    }
    Ok(out)
}

#[derive(Clone, Copy, PartialEq)]
enum OccMove {
    Done,
    Unmark,
    Clear,
    Snooze,
    Cancel,
}

impl<'a> Session<'a> {
    /// The five occurrence writers of a series (`markTaskOccurrenceDone`, …).
    fn occurrence(&mut self, master_id: Option<&Jv>, date: Option<&Jv>, mv: OccMove, until: Option<&Jv>) -> R<Option<Jv>> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, master_id)? else { return Ok(None) };
        let master = all[idx].clone();
        let d = key_text(date);
        let date16 = to_str(date);
        let mut completed = spread_or_empty(get(Some(&master), "completedDates")?);
        match mv {
            OccMove::Done => {
                let cur = def(completed.get(&d)).cloned().filter(|v| !matches!(v, Jv::Null));
                completed.set(&d, js_add(Some(&cur.unwrap_or(Jv::Num(0.0))), Some(&Jv::Num(1.0))));
            }
            OccMove::Unmark => {
                let cur = def(completed.get(&d)).cloned().filter(|v| !matches!(v, Jv::Null)).unwrap_or(Jv::Num(0.0));
                if js::le(Some(&cur), Some(&Jv::Num(1.0))) {
                    completed.remove(&d);
                } else {
                    completed.set(&d, Jv::Num(to_num(Some(&cur)) - 1.0));
                }
            }
            _ => {
                completed.remove(&d);
            }
        }
        let mut snoozed = spread_or_empty(get(Some(&master), "snoozedDates")?);
        if mv == OccMove::Snooze {
            snoozed.set(&d, or_undef(until.cloned()));
        } else {
            snoozed.remove(&d);
        }
        let stamp = self.now_iso();
        let cancelled = if mv == OccMove::Cancel {
            let mut c = spread_or_empty(get(Some(&master), "cancelledDates")?);
            c.set(&d, stamp.clone());
            Some(Jv::Obj(c))
        } else {
            without_cancelled(&master, &d)?
        };
        let mut stamps = spread_or_empty(get(Some(&master), "occStamps")?);
        stamps.set(&d, stamp.clone());
        let mut next = master.spread();
        next.set("completedDates", if mv == OccMove::Done || !completed.is_empty() { Jv::Obj(completed) } else { undef() });
        next.set("snoozedDates", if mv == OccMove::Snooze || !snoozed.is_empty() { Jv::Obj(snoozed) } else { undef() });
        set(&mut next, "cancelledDates", cancelled);
        next.set("occStamps", Jv::Obj(stamps));
        next.set("updatedAt", stamp);
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.schedule(&next);
        Ok(Some(build_occurrence(&next, &date16)?))
    }

    /// `validateAndCleanParent(parentTaskId, all, selfId)`: the id to keep, or
    /// the error the web threw.
    fn clean_parent(&self, parent_id: Option<&Jv>, all: &[Jv], self_id: Option<&Jv>) -> R<Result<Option<Jv>, &'static str>> {
        if !truthy(parent_id) {
            return Ok(Ok(None));
        }
        if truthy(self_id) && same(parent_id, self_id) {
            return Ok(Err("Task kann nicht eigene Sub-Aufgabe sein"));
        }
        let Some(p) = position(all, parent_id)? else { return Ok(Ok(None)) };
        if truthy(get(Some(&all[p]), "parentTaskId")?) {
            return Ok(Err("Sub-Aufgaben max 1 Ebene — Parent hat selbst einen Parent"));
        }
        if truthy(self_id) {
            for t in all {
                if same(get(Some(t), "parentTaskId")?, self_id) {
                    return Ok(Err("Sub-Aufgaben max 1 Ebene — Aufgabe hat selbst Kinder"));
                }
            }
        }
        Ok(Ok(parent_id.cloned()))
    }

    /// `addTask(input)`: first without the id (the rule may refuse before the
    /// web drew one), then with it.
    pub fn add(&mut self, input: Option<&Jv>, new_id: Option<&Jv>) -> R<Answer> {
        let mut all = self.load()?;
        let parent = match self.clean_parent(get(input, "parentTaskId")?, &all, None)? {
            Err(msg) => return Ok(Answer::Error(msg)),
            Ok(p) => p,
        };
        let Some(id) = def(new_id).cloned() else { return Ok(Answer::NeedId) };
        let now = self.now_iso();
        let mut task = def(input).map(Jv::spread).unwrap_or_default();
        set(&mut task, "parentTaskId", parent);
        task.set("id", id);
        task.set("createdAt", now.clone());
        let status = get(input, "status")?.filter(|s| !matches!(s, Jv::Null)).cloned().unwrap_or(Jv::s("open"));
        task.set("status", status);
        task.set("updatedAt", now);
        let task = Jv::Obj(task);
        all.push(task.clone());
        self.save(&all);
        self.upsert(&task, "add");
        self.schedule(&task);
        Ok(Answer::Ret(Some(task)))
    }

    /// `updateTask(id, patch)`.
    pub fn update(&mut self, id: Option<&Jv>, patch: Option<&Jv>) -> R<Answer> {
        if let Some((master, date)) = parse_occ(id)? {
            let m = Jv::Str(master);
            let dj = Jv::Str(date.clone());
            let status = get(patch, "status")?.cloned();
            if status.as_ref().is_some_and(|s| s.is_str("done")) {
                let all = self.load()?;
                if let Some(i) = position(&all, Some(&m))? {
                    let count = opt_index(get(Some(&all[i]), "completedDates")?, &String::from_utf16_lossy(&date))?;
                    if day_done(Some(&all[i]), count.as_ref())? {
                        return Ok(Answer::Ret(Some(build_occurrence(&all[i], &date)?)));
                    }
                }
                return Ok(Answer::Ret(self.occurrence(Some(&m), Some(&dj), OccMove::Done, None)?));
            }
            if status.as_ref().is_some_and(|s| s.is_str("open")) {
                return Ok(Answer::Ret(self.occurrence(Some(&m), Some(&dj), OccMove::Unmark, None)?));
            }
            let until = get(patch, "snoozedUntil")?.cloned();
            if status.as_ref().is_some_and(|s| s.is_str("snoozed")) && truthy(until.as_ref()) {
                return Ok(Answer::Ret(self.occurrence(Some(&m), Some(&dj), OccMove::Snooze, until.as_ref())?));
            }
            return self.update(Some(&m), patch);
        }
        let mut all = self.load()?;
        let Some(idx) = position(&all, id)? else { return Ok(Answer::Ret(None)) };
        let mut next_patch = def(patch).map(Jv::spread).unwrap_or_default();
        let has_parent = match def(patch) {
            Some(Jv::Obj(o)) => o.contains("parentTaskId"),
            Some(Jv::Null) | None => return Err(type_error("Cannot use 'in' operator to search for 'parentTaskId'")),
            _ => false,
        };
        if has_parent {
            match self.clean_parent(get(patch, "parentTaskId")?, &all, id)? {
                Err(msg) => return Ok(Answer::Error(msg)),
                Ok(p) => set(&mut next_patch, "parentTaskId", p),
            }
        }
        let mut next = all[idx].spread();
        for (k, v) in next_patch.iter() {
            next.set(k, v.clone());
        }
        next.set("updatedAt", self.now_iso());
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.schedule(&next);
        Ok(Answer::Ret(Some(next)))
    }

    /// `updateTask` from the rules inside (a refusal cannot happen there: no
    /// patch of theirs names a parent).
    fn update_plain(&mut self, id: Option<&Jv>, patch: Vec<(&str, Option<Jv>)>) -> R<Option<Jv>> {
        let mut o = JsObject::new();
        for (k, v) in patch {
            set(&mut o, k, v);
        }
        match self.update(id, Some(&Jv::Obj(o)))? {
            Answer::Ret(v) => Ok(v),
            _ => Err(CoreError::Format("day tasks: an inner update was refused".into())),
        }
    }

    /// `removeTaskInternal(id, notifyInvitees)` (`removeTask` notifies).
    pub fn remove(&mut self, id: Option<&Jv>, notify: bool) -> R<()> {
        if let Some((master, date)) = parse_occ(id)? {
            self.occurrence(Some(&Jv::Str(master)), Some(&Jv::Str(date)), OccMove::Done, None)?;
            return Ok(());
        }
        let before = self.load()?;
        if position(&before, id)?.is_none() {
            return Ok(());
        }
        let mut gone = Vec::new();
        for t in &before {
            if same(get(Some(t), "id")?, id) || same(get(Some(t), "parentTaskId")?, id) {
                gone.push(t.clone());
            }
        }
        let gone_ids: Vec<Option<Jv>> = gone.iter().map(|t| get(Some(t), "id").ok().flatten().cloned()).collect();
        let mut rest = Vec::new();
        for t in &before {
            let tid = get(Some(t), "id")?.cloned();
            if !gone_ids.iter().any(|g| js::same_value_zero(&or_undef(g.clone()), &or_undef(tid.clone()))) {
                rest.push(t.clone());
            }
        }
        self.save(&rest);
        for t in &gone {
            let tid = or_undef(get(Some(t), "id")?.cloned());
            self.effect("remove", vec![("id", tid.clone())]);
            self.effect("unschedule", vec![("id", tid)]);
            if truthy(get(Some(t), "requiresApproval")?) || is_invited(Some(t))? {
                self.effect("photos", vec![("id", or_undef(get(Some(t), "id")?.cloned()))]);
            }
            if notify {
                self.effect("inviteRemoval", vec![("task", t.clone())]);
            }
        }
        Ok(())
    }
}

/// `isInvitedTask(task)`.
pub fn is_invited(task: Option<&Jv>) -> R<bool> {
    Ok(matches!(get(task, "invitedMembers")?, Some(Jv::Arr(a)) if !a.is_empty()))
}

/// What a writer answers before the adapter turns it into the web's return.
pub enum Answer {
    Ret(Option<Jv>),
    Error(&'static str),
    NeedId,
}

// ── lists ───────────────────────────────────────────────────────────────────

impl<'a> Session<'a> {
    /// `loadTaskLists()`: the lists with their items.
    pub fn lists_full(&mut self) -> R<Vec<Jv>> {
        let lists = self.load_lists();
        let tasks = self.load()?;
        let mut out = Vec::new();
        for meta in &lists {
            let id = get(Some(meta), "id")?.cloned();
            let mut items = Vec::new();
            for t in &tasks {
                if same(get(Some(t), "listId")?, id.as_ref()) {
                    items.push(t.clone());
                }
            }
            let mut o = meta.spread();
            o.set("items", Jv::Arr(items));
            out.push(Jv::Obj(o));
        }
        Ok(out)
    }

    /// `addTaskList(input)`.
    pub fn add_list(&mut self, input: Option<&Jv>, new_id: Option<&Jv>) -> R<Answer> {
        let Some(id) = def(new_id).cloned() else { return Ok(Answer::NeedId) };
        let now = self.now_iso();
        let mut list = def(input).map(Jv::spread).unwrap_or_default();
        list.set("id", id.clone());
        list.set("createdAt", now.clone());
        list.set("items", Jv::Arr(Vec::new()));
        list.set("updatedAt", now.clone());
        let mut stored = self.load_lists();
        let meta = obj(vec![("id", id), ("title", or_undef(def(list.get("title")).cloned())), ("createdAt", now.clone()), ("updatedAt", now)]);
        stored.push(meta.clone());
        self.save_lists(&stored);
        self.effect("listUpsert", vec![("list", meta), ("mode", Jv::s("add"))]);
        Ok(Answer::Ret(Some(Jv::Obj(list))))
    }

    /// `updateTaskList(id, patch)`.
    pub fn update_list(&mut self, id: Option<&Jv>, patch: Option<&Jv>) -> R<Option<Jv>> {
        let mut stored = self.load_lists();
        let Some(idx) = position(&stored, id)? else { return Ok(None) };
        let mut meta = stored[idx].spread();
        for (k, v) in def(patch).map(Jv::spread).unwrap_or_default().iter() {
            meta.set(k, v.clone());
        }
        meta.set("updatedAt", self.now_iso());
        let meta = Jv::Obj(meta);
        stored[idx] = meta.clone();
        self.save_lists(&stored);
        self.effect("listUpsert", vec![("list", meta.clone()), ("mode", Jv::s("update"))]);
        let mut items = Vec::new();
        for t in self.load()? {
            if same(get(Some(&t), "listId")?, id) {
                items.push(t);
            }
        }
        let mut o = meta.spread();
        o.set("items", Jv::Arr(items));
        Ok(Some(Jv::Obj(o)))
    }

    /// `removeTaskList(id)`.
    pub fn remove_list(&mut self, id: Option<&Jv>) -> R<()> {
        let before = self.load_lists();
        let target = position(&before, id)?.map(|i| before[i].clone());
        let mut stored = Vec::new();
        for l in &before {
            if !same(get(Some(l), "id")?, id) {
                stored.push(l.clone());
            }
        }
        let existed = stored.len() != before.len();
        if existed {
            self.save_lists(&stored);
        }
        let members = match &target {
            Some(t) => get(Some(t), "invitedMembers")?.cloned(),
            None => None,
        };
        let shared = match def(members.as_ref()) {
            None | Some(Jv::Null) => false,
            Some(m) => js::gt(Some(&length_of(m)), Some(&Jv::Num(0.0))),
        };
        let mut tasks = self.load()?;
        let mut updated = Vec::new();
        let stamp = self.now_iso();
        for t in tasks.iter_mut() {
            if !same(get(Some(t), "listId")?, id) {
                continue;
            }
            if let Jv::Obj(o) = t {
                o.remove("listId");
                if shared {
                    o.remove("invitedMembers");
                    o.remove("invitedBy");
                }
                o.set("updatedAt", stamp.clone());
            }
            updated.push(t.clone());
        }
        if !updated.is_empty() {
            self.save(&tasks);
        }
        if existed {
            self.effect("listRemove", vec![("id", or_undef(id.cloned()))]);
        }
        for t in &updated {
            self.upsert(t, "update");
        }
        // 4115t: the viewers of a group list hear of the deletion too.
        let viewers: Vec<Jv> = match target.as_ref().and_then(|t| match t {
            Jv::Obj(o) => def(o.get("viewers")).cloned(),
            _ => None,
        }) {
            Some(Jv::Arr(l)) => l.into_iter().filter(|v| matches!(v, Jv::Str(s) if !s.is_empty())).collect(),
            _ => Vec::new(),
        };
        if let Some(t) = target.as_ref().filter(|_| shared || !viewers.is_empty()) {
            let mut ids = Vec::new();
            if shared {
                for m in js::iterate_or_empty(members.as_ref())? {
                    ids.push(or_undef(get(Some(&m), "deviceId")?.cloned()));
                }
            }
            for v in viewers {
                if !ids.iter().any(|i| same(Some(i), Some(&v))) {
                    ids.push(v);
                }
            }
            self.effect("listRevoke", vec![("list", t.clone()), ("origin", Jv::s("deleted")), ("ids", Jv::Arr(ids))]);
        }
        Ok(())
    }
}

/// `v.length` (an array's or a string's; `undefined` for anything else).
fn length_of(v: &Jv) -> Jv {
    match v {
        Jv::Arr(a) => Jv::Num(a.len() as f64),
        Jv::Str(s) => Jv::Num(s.len() as f64),
        Jv::Obj(o) => def(o.get("length")).cloned().unwrap_or_else(undef),
        _ => undef(),
    }
}

// ── status moves ────────────────────────────────────────────────────────────

impl<'a> Session<'a> {
    fn today(&self) -> Jv {
        or_undef(self.today.clone())
    }

    /// `markTaskDone(id, date)`.
    pub fn done(&mut self, id: Option<&Jv>, date: Option<&Jv>) -> R<Option<Jv>> {
        let occ = parse_occ(id)?;
        let master_id = match &occ {
            Some((m, _)) => Jv::Str(m.clone()),
            None => or_undef(id.cloned()),
        };
        let all = self.load()?;
        let Some(mi) = position(&all, Some(&master_id))? else { return Ok(None) };
        let master = all[mi].clone();
        let today = self.today();
        let mut dependents = Vec::new();
        for t in &all {
            let mut hit = false;
            for dep in dependencies(Some(t))? {
                if same(get(Some(&dep), "sourceTaskId")?, Some(&master_id)) {
                    hit = true;
                    break;
                }
            }
            if hit {
                dependents.push(t.clone());
            }
        }
        let mut before: Vec<(Jv, bool)> = Vec::new();
        for d in &dependents {
            let vis = self.visible(Some(d), &all, &today, None)?;
            let did = or_undef(get(Some(d), "id")?.cloned());
            match before.iter_mut().find(|(k, _)| js::same_value_zero(k, &did)) {
                Some(slot) => slot.1 = vis,
                None => before.push((did, vis)),
            }
        }
        let rule = get(Some(&master), "recurrence")?.cloned();
        let result = if truthy(rule.as_ref()) || occ.is_some() {
            let target = match &occ {
                Some((_, d)) => Jv::Str(d.clone()),
                None => def(date).filter(|d| !matches!(d, Jv::Null)).cloned().unwrap_or_else(|| today.clone()),
            };
            let due = get(Some(&master), "dueDate")?.cloned();
            if occ.is_none() && truthy(rule.as_ref()) && truthy(due.as_ref()) {
                let valid = expand_rule(due.as_ref(), rule.as_ref(), &target, &target)?;
                if !valid.iter().any(|v| js::same_value_zero(v, &target)) {
                    return Ok(None);
                }
            }
            let r = self.occurrence(Some(&master_id), Some(&target), OccMove::Done, None)?;
            if !dependencies(Some(&master))?.is_empty() {
                self.stamp_resolve(Some(&master_id))?;
            }
            r
        } else if let Some(counted) = self.count_one_off(&master, date, 1.0)? {
            // 5267: a one-off task to do several times a day counts its ticks
            // per day; it is done at the last one, and only then does
            // everything below a done task follow.
            let (r, reached) = counted;
            if reached {
                if !dependencies(Some(&master))?.is_empty() {
                    self.stamp_resolve(Some(&master_id))?;
                }
                self.cascade_down(&master_id, "done")?;
                self.cascade_up(Some(&master_id))?;
            }
            r
        } else {
            let now = self.now_iso();
            let r = self.update_plain(Some(&master_id), vec![("status", Some(Jv::s("done"))), ("snoozedUntil", None), ("completedAt", Some(now)), ("cancelledAt", None)])?;
            if !dependencies(Some(&master))?.is_empty() {
                self.stamp_resolve(Some(&master_id))?;
            }
            self.cascade_down(&master_id, "done")?;
            self.cascade_up(Some(&master_id))?;
            r
        };
        if !dependents.is_empty() {
            let after_all = self.load()?;
            for d in &dependents {
                let did = or_undef(get(Some(d), "id")?.cloned());
                if before.iter().find(|(k, _)| js::same_value_zero(k, &did)).is_some_and(|(_, v)| *v) {
                    continue;
                }
                let Some(ai) = position(&after_all, Some(&did))? else { continue };
                let after = after_all[ai].clone();
                if !self.visible(Some(&after), &after_all, &today, None)? {
                    continue;
                }
                self.effect("push", vec![("kind", Jv::s("threshold")), ("title", or_undef(get(Some(&after), "title")?.cloned())), ("id", or_undef(get(Some(&after), "id")?.cloned()))]);
            }
        }
        Ok(result)
    }

    /// 5267: a one-off task with „Wie oft am Tag" (≥ 2 ticks needed) — one
    /// tick more (`step` 1) or less (−1) on the day (`date`, else today) in
    /// `completedDates`; done once the day reaches the count, open below it.
    /// `None` for every other task (it goes the plain way). The answer is the
    /// task and whether this tick made it done.
    fn count_one_off(&mut self, master: &Jv, date: Option<&Jv>, step: f64) -> R<Option<(Option<Jv>, bool)>> {
        let need = ticks_needed(Some(master))?;
        if need <= 1.0 || truthy(get(Some(master), "recurrence")?) {
            return Ok(None);
        }
        // The day the person sees: the local day, as the task card counts it.
        let target = def(date).filter(|d| !matches!(d, Jv::Null)).cloned().unwrap_or_else(|| {
            let local = self.local_today();
            if truthy(Some(&local)) { local } else { self.today() }
        });
        let key = key_text(Some(&target));
        let mut completed = spread_or_empty(get(Some(master), "completedDates")?);
        let cur = to_num(def(completed.get(&key)).filter(|v| !matches!(v, Jv::Null)));
        let cur = if cur.is_finite() { cur } else { 0.0 };
        let next = (cur + step).max(0.0);
        if next <= 0.0 {
            completed.remove(&key);
        } else {
            completed.set(&key, Jv::Num(next));
        }
        let was_done = get(Some(master), "status")?.is_some_and(|s| s.is_str("done"));
        let reached = next >= need;
        let id = get(Some(master), "id")?.cloned();
        let cd = if completed.is_empty() { None } else { Some(Jv::Obj(completed)) };
        let r = if reached {
            let at = if was_done { get(Some(master), "completedAt")?.cloned() } else { Some(self.now_iso()) };
            self.update_plain(id.as_ref(), vec![("completedDates", cd), ("status", Some(Jv::s("done"))), ("snoozedUntil", None), ("completedAt", at), ("cancelledAt", None)])?
        } else {
            self.update_plain(id.as_ref(), vec![("completedDates", cd), ("status", Some(Jv::s("open"))), ("snoozedUntil", None), ("completedAt", None), ("cancelledAt", None)])?
        };
        Ok(Some((r, reached && !was_done)))
    }

    /// `stampDependencyResolve(taskId)`.
    fn stamp_resolve(&mut self, id: Option<&Jv>) -> R<()> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, id)? else { return Ok(()) };
        let deps = dependencies(Some(&all[idx]))?;
        if deps.is_empty() {
            return Ok(());
        }
        let stamp = self.now_iso();
        let mut next = all[idx].spread();
        next.set(
            "dependsOn",
            Jv::Arr(
                deps.iter()
                    .map(|d| {
                        let mut o = d.spread();
                        o.set("lastResolvedAt", stamp.clone());
                        Jv::Obj(o)
                    })
                    .collect(),
            ),
        );
        next.set("updatedAt", stamp);
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        Ok(())
    }

    /// `cascadeDown(parentId, status)`.
    fn cascade_down(&mut self, parent: &Jv, status: &str) -> R<()> {
        let all = self.load()?;
        for sub in &all {
            if !same(get(Some(sub), "parentTaskId")?, Some(parent)) {
                continue;
            }
            if truthy(get(Some(sub), "recurrence")?) {
                continue;
            }
            if get(Some(sub), "status")?.is_some_and(|s| s.is_str(status)) {
                continue;
            }
            let at = if status == "done" { Some(self.now_iso()) } else { None };
            let sid = get(Some(sub), "id")?.cloned();
            self.update_plain(sid.as_ref(), vec![("status", Some(Jv::s(status))), ("snoozedUntil", None), ("completedAt", at)])?;
        }
        Ok(())
    }

    /// `resolveCascadeUp(taskId)`.
    pub fn cascade_up(&mut self, id: Option<&Jv>) -> R<Option<Jv>> {
        let all = self.load()?;
        let Some(ci) = position(&all, id)? else { return Ok(None) };
        let parent_id = get(Some(&all[ci]), "parentTaskId")?.cloned();
        if !truthy(parent_id.as_ref()) {
            return Ok(None);
        }
        let Some(pi) = position(&all, parent_id.as_ref())? else { return Ok(None) };
        if get(Some(&all[pi]), "status")?.is_some_and(|s| s.is_str("done")) {
            return Ok(None);
        }
        let mut siblings = Vec::new();
        for t in &all {
            if same(get(Some(t), "parentTaskId")?, parent_id.as_ref()) && !truthy(get(Some(t), "recurrence")?) {
                siblings.push(t.clone());
            }
        }
        if siblings.is_empty() {
            return Ok(None);
        }
        for s in &siblings {
            if !get(Some(s), "status")?.is_some_and(|x| x.is_str("done")) {
                return Ok(None);
            }
        }
        let now = self.now_iso();
        let updated = self.update_plain(parent_id.as_ref(), vec![("status", Some(Jv::s("done"))), ("snoozedUntil", None), ("completedAt", Some(now))])?;
        if let Some(u) = &updated {
            self.effect("push", vec![("kind", Jv::s("parentDone")), ("title", or_undef(get(Some(u), "title")?.cloned())), ("id", or_undef(get(Some(u), "id")?.cloned()))]);
        }
        Ok(updated)
    }

    /// `unmarkTaskDone(id, date)`.
    pub fn unmark(&mut self, id: Option<&Jv>, date: Option<&Jv>) -> R<Option<Jv>> {
        let occ = parse_occ(id)?;
        let master_id = match &occ {
            Some((m, _)) => Jv::Str(m.clone()),
            None => or_undef(id.cloned()),
        };
        let all = self.load()?;
        let Some(mi) = position(&all, Some(&master_id))? else { return Ok(None) };
        if truthy(get(Some(&all[mi]), "recurrence")?) || occ.is_some() {
            let target = match &occ {
                Some((_, d)) => Jv::Str(d.clone()),
                None => def(date).filter(|d| !matches!(d, Jv::Null)).cloned().unwrap_or_else(|| self.today()),
            };
            return self.occurrence(Some(&master_id), Some(&target), OccMove::Unmark, None);
        }
        let master = all[mi].clone();
        if let Some((r, _)) = self.count_one_off(&master, date, -1.0)? {
            self.cascade_down(&master_id, "open")?;
            return Ok(r);
        }
        let r = self.update_plain(Some(&master_id), vec![("status", Some(Jv::s("open"))), ("snoozedUntil", None), ("completedAt", None), ("cancelledAt", None)])?;
        self.cascade_down(&master_id, "open")?;
        Ok(r)
    }

    /// `snoozeTask(id, until)`.
    pub fn snooze(&mut self, id: Option<&Jv>, until: Option<&Jv>) -> R<Option<Jv>> {
        if let Some((m, d)) = parse_occ(id)? {
            return self.occurrence(Some(&Jv::Str(m)), Some(&Jv::Str(d)), OccMove::Snooze, until);
        }
        self.update_plain(id, vec![("status", Some(Jv::s("snoozed"))), ("snoozedUntil", until.cloned())])
    }

    /// `cancelTask(id)`.
    pub fn cancel(&mut self, id: Option<&Jv>) -> R<Option<Jv>> {
        if let Some((m, d)) = parse_occ(id)? {
            return self.occurrence(Some(&Jv::Str(m)), Some(&Jv::Str(d)), OccMove::Cancel, None);
        }
        let now = self.now_iso();
        self.update_plain(id, vec![("status", Some(Jv::s("done"))), ("snoozedUntil", None), ("completedAt", None), ("cancelledAt", Some(now))])
    }

    /// `reopenTask(id)`.
    pub fn reopen(&mut self, id: Option<&Jv>) -> R<Option<Jv>> {
        if let Some((m, d)) = parse_occ(id)? {
            return self.occurrence(Some(&Jv::Str(m)), Some(&Jv::Str(d)), OccMove::Clear, None);
        }
        let all = self.load()?;
        let Some(i) = position(&all, id)? else { return Ok(None) };
        if truthy(get(Some(&all[i]), "cancelledAt")?) {
            return self.update_plain(id, vec![("status", Some(Jv::s("open"))), ("snoozedUntil", None), ("completedAt", None), ("cancelledAt", None)]);
        }
        self.unmark(id, None)
    }

    /// The tick of a task (4477qy, 5.50): the box of a list entry and
    /// „Erledigt" on a card — done when it is open, open again when it is
    /// done. A counted series clears its day, a one-off with „Wie oft am Tag"
    /// takes one tick back. Answers `done` or `open` (what the tap asked for);
    /// `shared` (my own entry's state has to travel, the caller's way),
    /// `viewer` and `gone` write nothing.
    pub fn tick(&mut self, id: Option<&Jv>) -> R<&'static str> {
        let occ = parse_occ(id)?;
        let master_id = match &occ {
            Some((m, _)) => Jv::Str(m.clone()),
            None => or_undef(id.cloned()),
        };
        let all = self.load()?;
        let Some(i) = position(&all, Some(&master_id))? else { return Ok("gone") };
        let master = Some(&all[i]);
        if is_invited(master)? {
            return Ok("shared");
        }
        if super::task_invitations::view_only(master) {
            return Ok("viewer");
        }
        let series = truthy(get(master, "recurrence")?);
        let done = match &occ {
            Some((_, d)) if series => day_done(master, opt_index(get(master, "completedDates")?, &String::from_utf16_lossy(d))?.as_ref())?,
            _ => get(master, "status")?.is_some_and(|s| s.is_str("done")),
        };
        if !done {
            self.done(id, None)?;
            return Ok("done");
        }
        let counted = matches!(get(master, "allowMultiTap")?, Some(Jv::Bool(true))) && (series || ticks_needed(master)? > 1.0);
        if counted && series {
            let day = occ.map_or_else(|| self.local_today(), |(_, d)| Jv::Str(d));
            self.occurrence(Some(&master_id), Some(&day), OccMove::Clear, None)?;
        } else if counted {
            self.unmark(id, None)?;
        } else {
            self.update_plain(id, vec![("status", Some(Jv::s("open"))), ("snoozedUntil", None)])?;
        }
        Ok("open")
    }

    /// „Verschieben" (4477qy): `{state, task?}`. A one-off „Muss bis …" its
    /// creator moves gets the new day as its due day, open again (`moved` with
    /// the task, Aras 5267am — for everybody, so the caller sends the edit);
    /// any other own task sleeps until then (`snoozed`). `shared`, `viewer`
    /// and `gone` write nothing.
    pub fn put_off(&mut self, id: Option<&Jv>, until: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Jv> {
        let say = |state: &str| obj(vec![("state", Jv::s(state))]);
        let occ = parse_occ(id)?;
        let master_id = match &occ {
            Some((m, _)) => Jv::Str(m.clone()),
            None => or_undef(id.cloned()),
        };
        let all = self.load()?;
        let Some(i) = position(&all, Some(&master_id))? else { return Ok(say("gone")) };
        let master = Some(&all[i]);
        let must = truthy(get(master, "dueTime")?) && truthy(get(master, "dueDate")?);
        if occ.is_none() && !truthy(get(master, "recurrence")?) && must && !super::members::locked(master, me, own)? {
            let moved = self.update_plain(id, vec![("dueDate", until.cloned()), ("status", Some(Jv::s("open"))), ("snoozedUntil", None)])?;
            return Ok(obj(vec![("state", Jv::s("moved")), ("task", or_undef(moved))]));
        }
        if super::task_invitations::view_only(master) {
            return Ok(say("viewer"));
        }
        if is_invited(master)? {
            return Ok(say("shared"));
        }
        self.snooze(id, until)?;
        Ok(say("snoozed"))
    }

    /// The five occurrence writers by name.
    pub fn occ_move(&mut self, q: &str, master: Option<&Jv>, date: Option<&Jv>, until: Option<&Jv>) -> R<Option<Jv>> {
        let mv = match q {
            "occDone" => OccMove::Done,
            "occUnmark" => OccMove::Unmark,
            "occClear" => OccMove::Clear,
            "occSnooze" => OccMove::Snooze,
            _ => OccMove::Cancel,
        };
        self.occurrence(master, date, mv, until)
    }

    /// `applyTaskCancelMark(taskId, key, mark)`.
    pub fn cancel_mark(&mut self, task_id: Option<&Jv>, key: Option<&Jv>, mark: Option<&Jv>) -> R<Option<Jv>> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(None) };
        let master = all[idx].clone();
        let k = to_str(key);
        let kt = String::from_utf16_lossy(&k);
        let one_off = key.is_some_and(|x| x.is_str(CANCEL_MARK_ONE_OFF));
        let series = truthy(get(Some(&master), "recurrence")?);
        let refused = if one_off { series } else { !(series && is_ymd_shape(&k)) };
        if refused {
            return Ok(None);
        }
        let at = to_str(get(mark, "at")?);
        let at_ms = self.clock.parse(&at);
        if !at_ms.is_finite() {
            return Ok(None);
        }
        let prev = opt_index(get(Some(&master), "cancelMarks")?, &kt)?;
        if truthy(prev.as_ref()) {
            let prev_at = to_str(get(prev.as_ref(), "at")?);
            let p = self.clock.parse(&prev_at);
            if p >= at_ms {
                return Ok(None);
            }
        }
        let mut marks = spread_or_empty(get(Some(&master), "cancelMarks")?);
        marks.set(&kt, or_undef(mark.cloned()));
        let mut t = master.spread();
        t.set("cancelMarks", Jv::Obj(marks));
        let next = cancel_mark_applied(&Jv::Obj(t), &kt, mark)?;
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        self.schedule(&next);
        Ok(Some(next))
    }
}

/// `withCancelMarkApplied(task, key, mark)` (`task-cancel.ts`).
pub fn cancel_mark_applied(task: &Jv, key: &str, mark: Option<&Jv>) -> R<Jv> {
    let lifted = truthy(get(mark, "lifted")?);
    let mut o = task.spread();
    if key == CANCEL_MARK_ONE_OFF {
        if lifted {
            o.remove("cancelledAt");
        } else {
            o.set("cancelledAt", or_undef(get(mark, "at")?.cloned()));
        }
        return Ok(Jv::Obj(o));
    }
    let mut dates = spread_or_empty(get(Some(task), "cancelledDates")?);
    if lifted {
        dates.remove(key);
    } else {
        dates.set(key, or_undef(get(mark, "at")?.cloned()));
    }
    o.set("cancelledDates", if dates.is_empty() { undef() } else { Jv::Obj(dates) });
    Ok(Jv::Obj(o))
}

// ── the rules the views read ────────────────────────────────────────────────

/// `clampTaskPriority(p)`.
pub fn clamp_priority(p: Option<&Jv>) -> f64 {
    match def(p) {
        Some(Jv::Num(n)) if n.is_finite() => js::max(PRIORITY_MIN, js::min(PRIORITY_MAX, js::round(*n))),
        _ => PRIORITY_DEFAULT,
    }
}

/// `effectiveTaskPriority(task, today)`.
pub fn priority(task: Option<&Jv>, today: Option<&Jv>) -> R<f64> {
    let base = clamp_priority(get(task, "priority")?);
    let (esc, rule, due) = (get(task, "priorityEscalation")?, get(task, "recurrence")?, get(task, "dueDate")?);
    if !truthy(esc) || !truthy(rule) || !truthy(due) {
        return Ok(base);
    }
    if base >= PRIORITY_MAX {
        return Ok(base);
    }
    let mut reached = rrule::expand(due, rule, due, today, None)?;
    reached.retain(|d| super::past::stands(task, Some(d)));
    if reached.len() < 2 {
        return Ok(base);
    }
    let cd = get(task, "completedDates")?;
    let mut last: Option<Jv> = None;
    for (date, count) in entries(cd) {
        let d = Jv::s(&date);
        if day_done(task, Some(&count))? && (last.is_none() || js::gt(Some(&d), last.as_ref())) {
            last = Some(d);
        }
    }
    let mut missed = 0.0;
    for i in 0..reached.len() - 1 {
        let occ = &reached[i];
        if last.is_some() && js::le(Some(occ), last.as_ref()) {
            continue;
        }
        let c = opt_index(cd, &key_text(Some(occ)))?.filter(|v| !matches!(v, Jv::Null)).unwrap_or(Jv::Num(0.0));
        // 5267: a day short of its count is missed too.
        if matches!(c, Jv::Num(n) if n == 0.0) || (ticks_needed(task)? > 1.0 && !day_done(task, Some(&c))?) {
            missed += 1.0;
        }
    }
    Ok(PRIORITY_MAX.min(base + missed))
}

pub(crate) fn slice10(v: Option<&Jv>) -> R<Jv> {
    let s = js::string(v, "slice")?;
    Ok(Jv::Str(s[..s.len().min(10)].to_vec()))
}

/// `getTotalCompletionCount(task, sinceDate)`.
pub fn completions(task: Option<&Jv>, since: Option<&Jv>) -> R<Jv> {
    let anchor = if truthy(since) { Some(slice10(since)?) } else { None };
    let cd = get(task, "completedDates")?;
    if truthy(cd) && keys_len(cd) > 0 {
        let mut total = Jv::Num(0.0);
        for (date, count) in entries(cd) {
            if anchor.as_ref().is_some_and(|a| truthy(Some(a)) && js::le(Some(&Jv::s(&date)), Some(a))) {
                continue;
            }
            total = js_add(Some(&total), Some(&count));
        }
        return Ok(total);
    }
    if !get(task, "status")?.is_some_and(|s| s.is_str("done")) {
        return Ok(Jv::Num(0.0));
    }
    let stamp = stamp_of(task)?;
    if let (Some(a), Some(s)) = (&anchor, &stamp) {
        if truthy(Some(a)) && truthy(Some(s)) && js::le(Some(&slice10(Some(s))?), Some(a)) {
            return Ok(Jv::Num(0.0));
        }
    }
    Ok(Jv::Num(1.0))
}

/// `task.completedAt ?? task.updatedAt`.
pub(crate) fn stamp_of(task: Option<&Jv>) -> R<Option<Jv>> {
    Ok(match get(task, "completedAt")? {
        Some(Jv::Null) | None => get(task, "updatedAt")?.cloned(),
        Some(x) => Some(x.clone()),
    })
}

/// `firstCompletionDate(task)`.
fn first_completion(task: &Jv) -> R<Option<Jv>> {
    let cd = get(Some(task), "completedDates")?;
    if truthy(cd) && keys_len(cd) > 0 {
        let keys: Vec<Jv> = entries(cd).into_iter().map(|(k, _)| Jv::s(&k)).collect();
        return Ok(js::default_sort(keys).into_iter().next());
    }
    if get(Some(task), "status")?.is_some_and(|s| s.is_str("done")) {
        if let Some(s) = stamp_of(Some(task))? {
            if truthy(Some(&s)) {
                return Ok(Some(slice10(Some(&s))?));
            }
        }
    }
    Ok(None)
}

/// `daysBetween(a, b)`.
fn days_between(a: &Jv, b: Option<&Jv>) -> f64 {
    let (x, y) = (parse_midnight(&to_str(Some(a))), parse_midnight(&to_str(b)));
    if x.is_nan() || y.is_nan() {
        return 0.0;
    }
    ((y - x) / DAY_MS).floor()
}

/// `eventDurationMinutes(ev)`.
fn event_minutes(ev: &Jv) -> R<f64> {
    let d = get(Some(ev), "duration")?;
    let is = |s: &str| d.is_some_and(|x| x.is_str(s));
    Ok(if is("15min") {
        15.0
    } else if is("30min") {
        30.0
    } else if is("1h") {
        60.0
    } else if is("2h") {
        120.0
    } else if is("custom") {
        let c = match get(Some(ev), "customDurationMinutes")? {
            None | Some(Jv::Null) => Jv::Num(60.0),
            Some(x) => x.clone(),
        };
        js::max(1.0, to_num(Some(&c)))
    } else {
        0.0
    })
}

/// `nextDayIso(date)`.
fn next_day(date: &Jv) -> R<Jv> {
    let ms = parse_midnight(&to_str(Some(date)));
    if ms.is_nan() {
        return Ok(date.clone());
    }
    iso_day(ms + DAY_MS)
}

impl<'a> Session<'a> {
    pub(crate) fn local_today(&self) -> Jv {
        or_undef(self.local_today.clone())
    }

    /// `isEventPast(ev, occurrenceDate, today)`.
    fn event_past(&mut self, ev: &Jv, occ: Option<&Jv>, today: &Jv) -> R<bool> {
        let date = match def(occ) {
            None | Some(Jv::Null) => get(Some(ev), "date")?.cloned(),
            Some(o) => Some(o.clone()),
        };
        if js::lt(date.as_ref(), Some(today)) {
            return Ok(true);
        }
        if js::gt(date.as_ref(), Some(today)) {
            return Ok(false);
        }
        if !same(date.as_ref(), Some(&self.local_today())) {
            return Ok(false);
        }
        if get(Some(ev), "duration")?.is_some_and(|d| d.is_str("allday")) {
            return Ok(false);
        }
        let start = get(Some(ev), "startTime")?;
        let mut wall = to_str(date.as_ref());
        wall.push(b'T' as u16);
        wall.extend(if truthy(start) { to_str(start) } else { u16s("00:00") });
        wall.extend(u16s(":00"));
        let start_ms = self.clock.wall(&wall);
        if start_ms.is_nan() {
            return Ok(false);
        }
        Ok(self.now_ms() >= start_ms + event_minutes(ev)? * 60_000.0)
    }

    /// `isCalendarEventPast(ev, occurrenceDate)`.
    pub fn calendar_event_past(&mut self, ev: Option<&Jv>, occ: Option<&Jv>) -> R<bool> {
        let t = self.local_today();
        let ev = def(ev).cloned().ok_or_else(|| type_error("Cannot read properties of undefined (reading 'date')"))?;
        self.event_past(&ev, occ, &t)
    }

    /// The tasks the caller handed in, else the stored ones: a house's tasks
    /// stand only with its page (card 6), never in the person's store.
    pub(crate) fn tasks_or_stored(&mut self, all: Option<&Jv>) -> R<Vec<Jv>> {
        match def(all) {
            None => self.load(),
            given => all_of(given),
        }
    }

    /// The appointments the caller handed in, else the stored ones.
    pub(crate) fn events_or_stored(&self, events: Option<&Jv>) -> R<Vec<Jv>> {
        if truthy(events) {
            return js::iterate(events);
        }
        Ok(super::events::load(self.cx))
    }

    /// `resolveEvents(deps, events)`.
    fn events_for(&mut self, deps: &[Jv], events: Option<&Jv>) -> R<Vec<Jv>> {
        if truthy(events) {
            return js::iterate(events);
        }
        for d in deps {
            if truthy(get(Some(d), "sourceEventId")?) {
                return Ok(super::events::load(self.cx));
            }
        }
        Ok(Vec::new())
    }

    /// `isTaskDependencyMet(dep, allTasks, today, events)`.
    pub fn dep_met(&mut self, dep: &Jv, all: &[Jv], today: &Jv, events: &[Jv]) -> R<bool> {
        let ev_id = get(Some(dep), "sourceEventId")?.cloned();
        if truthy(ev_id.as_ref()) {
            let Some(i) = position(events, ev_id.as_ref())? else { return Ok(true) };
            let ev = events[i].clone();
            return self.event_past(&ev, get(Some(dep), "sourceEventDate")?.cloned().as_ref(), today);
        }
        let Some(si) = position(all, get(Some(dep), "sourceTaskId")?)? else { return Ok(true) };
        let source = &all[si];
        let interval = get(Some(dep), "intervalDays")?.cloned();
        if !matches!(def(interval.as_ref()), None | Some(Jv::Null)) && js::gt(interval.as_ref(), Some(&Jv::Num(0.0))) {
            let lr = get(Some(dep), "lastResolvedAt")?;
            let anchor = if truthy(lr) { Some(slice10(lr)?) } else { first_completion(source)? };
            let Some(anchor) = anchor.filter(|a| truthy(Some(a))) else { return Ok(false) };
            return Ok(js::ge(Some(&Jv::Num(days_between(&anchor, Some(today)))), interval.as_ref()));
        }
        let th = get(Some(dep), "threshold")?.cloned();
        let wanted = if !matches!(def(th.as_ref()), None | Some(Jv::Null)) && js::gt(th.as_ref(), Some(&Jv::Num(0.0))) { th.unwrap() } else { Jv::Num(1.0) };
        let count = completions(Some(source), get(Some(dep), "lastResolvedAt")?)?;
        Ok(js::ge(Some(&count), Some(&wanted)))
    }

    /// `isTaskVisible(task, allTasks, today, events)`.
    pub fn visible(&mut self, task: Option<&Jv>, all: &[Jv], today: &Jv, events: Option<&Jv>) -> R<bool> {
        let deps = dependencies(task)?;
        if deps.is_empty() {
            return Ok(true);
        }
        let evs = self.events_for(&deps, events)?;
        for d in &deps {
            if !self.dep_met(d, all, today, &evs)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// `getTaskBecameVisibleDate(task, allTasks, events)`.
    pub fn became_visible(&mut self, task: Option<&Jv>, all: &[Jv], events: Option<&Jv>) -> R<Option<Jv>> {
        let deps = dependencies(task)?;
        if deps.is_empty() {
            return Ok(None);
        }
        let evs = self.events_for(&deps, events)?;
        let mut latest: Option<Jv> = None;
        let later = |x: &Jv, latest: &Option<Jv>| !truthy(latest.as_ref()) || js::gt(Some(x), latest.as_ref());
        for dep in &deps {
            let ev_id = get(Some(dep), "sourceEventId")?.cloned();
            if truthy(ev_id.as_ref()) {
                let Some(i) = position(&evs, ev_id.as_ref())? else { continue };
                let ev = &evs[i];
                let date = match get(Some(dep), "sourceEventDate")? {
                    None | Some(Jv::Null) => or_undef(get(Some(ev), "date")?.cloned()),
                    Some(d) => d.clone(),
                };
                let from = if get(Some(ev), "duration")?.is_some_and(|d| d.is_str("allday")) { next_day(&date)? } else { date };
                if later(&from, &latest) {
                    latest = Some(from);
                }
                continue;
            }
            let Some(si) = position(all, get(Some(dep), "sourceTaskId")?)? else { continue };
            let Some(date) = dep_visible_date(dep, &all[si])? else { return Ok(None) };
            if later(&date, &latest) {
                latest = Some(date);
            }
        }
        Ok(latest)
    }

    /// `buildDoneTaskCalendarEvents(rangeStart, rangeEnd)`.
    pub fn done_events(&mut self, from: Option<&Jv>, to: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        for t in self.load()? {
            if truthy(get(Some(&t), "parentTaskId")?) || truthy(get(Some(&t), "listId")?) {
                continue;
            }
            if truthy(get(Some(&t), "recurrence")?) {
                for (date, count) in entries(get(Some(&t), "completedDates")?.filter(|v| !matches!(v, Jv::Null))) {
                    let d = Jv::s(&date);
                    if day_done(Some(&t), Some(&count))? && js::ge(Some(&d), from) && js::le(Some(&d), to) {
                        out.push(virtual_event(&t, &d)?);
                    }
                }
                continue;
            }
            if !get(Some(&t), "status")?.is_some_and(|s| s.is_str("done")) {
                continue;
            }
            let Some(stamp) = stamp_of(Some(&t))?.filter(|s| truthy(Some(s))) else { continue };
            let Some(day) = self.clock.day(&to_str(Some(&stamp))) else { continue };
            if truthy(Some(&day)) && js::ge(Some(&day), from) && js::le(Some(&day), to) {
                out.push(virtual_event(&t, &day)?);
            }
        }
        Ok(out)
    }
}

/// `taskDependencyBecameVisibleDate(dep, source)`.
pub(crate) fn dep_visible_date(dep: &Jv, source: &Jv) -> R<Option<Jv>> {
    let interval = get(Some(dep), "intervalDays")?.cloned();
    let lr = get(Some(dep), "lastResolvedAt")?;
    if !matches!(def(interval.as_ref()), None | Some(Jv::Null)) && js::gt(interval.as_ref(), Some(&Jv::Num(0.0))) {
        let anchor = if truthy(lr) { Some(slice10(lr)?) } else { first_completion(source)? };
        let Some(anchor) = anchor.filter(|a| truthy(Some(a))) else { return Ok(None) };
        let ms = parse_midnight(&to_str(Some(&anchor)));
        if ms.is_nan() {
            return Ok(None);
        }
        return Ok(Some(iso_day(ms + to_num(interval.as_ref()) * DAY_MS)?));
    }
    let th = get(Some(dep), "threshold")?.cloned();
    let wanted = if !matches!(def(th.as_ref()), None | Some(Jv::Null)) && js::gt(th.as_ref(), Some(&Jv::Num(0.0))) { th.unwrap() } else { Jv::Num(1.0) };
    let anchor = if truthy(lr) { Some(slice10(lr)?) } else { None };
    let cd = get(Some(source), "completedDates")?.filter(|v| !matches!(v, Jv::Null));
    let pairs: Vec<Jv> = entries(cd).into_iter().map(|(k, v)| Jv::Arr(vec![Jv::s(&k), v])).collect();
    let sorted = js::default_sort(pairs);
    let mut cumulative = Jv::Num(0.0);
    for p in &sorted {
        let Jv::Arr(kv) = p else { continue };
        let (date, count) = (&kv[0], &kv[1]);
        if anchor.as_ref().is_some_and(|a| truthy(Some(a)) && js::le(Some(date), Some(a))) {
            continue;
        }
        cumulative = js_add(Some(&cumulative), Some(count));
        if js::ge(Some(&cumulative), Some(&wanted)) {
            return Ok(Some(date.clone()));
        }
    }
    if sorted.is_empty() && get(Some(source), "status")?.is_some_and(|s| s.is_str("done")) {
        if let Some(stamp) = stamp_of(Some(source))?.filter(|s| truthy(Some(s))) {
            let date = slice10(Some(&stamp))?;
            if !truthy(anchor.as_ref()) || js::gt(Some(&date), anchor.as_ref()) {
                return Ok(if js::le(Some(&wanted), Some(&Jv::Num(1.0))) { Some(date) } else { None });
            }
        }
    }
    Ok(None)
}

/// `toVirtualEvent(task, date)`.
fn virtual_event(task: &Jv, date: &Jv) -> R<Jv> {
    let mut id = u16s(DONE_TASK_PREFIX);
    id.extend(to_str(Some(date)));
    id.push(b':' as u16);
    id.extend(to_str(get(Some(task), "id")?));
    let color = match get(Some(task), "color")? {
        None | Some(Jv::Null) => Jv::s("green"),
        Some(c) => c.clone(),
    };
    Ok(obj(vec![
        ("id", Jv::Str(id)),
        ("title", or_undef(get(Some(task), "title")?.cloned())),
        ("date", date.clone()),
        ("startTime", Jv::s("00:00")),
        ("duration", Jv::s("allday")),
        ("reminder", Jv::s("none")),
        ("color", color),
    ]))
}

// ── the „Aufgaben" card's cap ───────────────────────────────────────────────

/// `Array.prototype.slice(start[, end])`'s index for `x` on `len`.
fn slice_at(x: f64, len: usize) -> usize {
    let len = len as f64;
    let rel = if x.is_nan() { 0.0 } else { x.trunc() };
    (if rel < 0.0 { (len + rel).max(0.0) } else { rel.min(len) }) as usize
}

/// `splitAtCap(open, max)`.
pub fn split_at_cap(open: Option<&Jv>, max: Option<&Jv>) -> R<Jv> {
    let Some(Jv::Arr(items)) = def(open) else { return Err(type_error("open.slice is not a function")) };
    let at = slice_at(to_num(max), items.len());
    Ok(obj(vec![("shown", Jv::Arr(items[..at].to_vec())), ("behind", Jv::Arr(items[at..].to_vec()))]))
}

/// `includesTask(items, taskId)`.
pub fn includes(items: Option<&Jv>, task_id: Option<&Jv>) -> R<bool> {
    let Some(Jv::Arr(items)) = def(items) else { return Err(type_error("items.some is not a function")) };
    for it in items {
        let id = get(Some(it), "id")?.cloned();
        let master = match parse_occ(id.as_ref())? {
            Some((m, _)) => Some(Jv::Str(m)),
            None => id,
        };
        if same(master.as_ref(), task_id) {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── the questions and actions of the part ───────────────────────────────────

fn list(v: Vec<Jv>) -> Jv {
    Jv::Arr(v)
}

fn arg<'b>(a: &'b Jv, n: &str) -> Option<&'b Jv> {
    def(a.get(n))
}

/// The answer text's value: `{need}` when the platform must answer first,
/// else `{ret, fx}` (`fx` only for an action).
pub(crate) fn finish(s: &Session, ret: Result<Option<Jv>, &'static str>, act: bool) -> Jv {
    if !s.clock.need.is_empty() {
        let need = s.clock.need.iter().map(|(k, t)| obj(vec![("k", Jv::s(k)), ("t", Jv::Str(t.clone()))])).collect();
        return obj(vec![("need", Jv::Arr(need))]);
    }
    let mut members = match ret {
        Ok(v) => vec![("ret", or_undef(v))],
        Err(msg) => vec![("error", Jv::s(msg))],
    };
    if act || !s.fx.is_empty() {
        members.push(("fx", Jv::Arr(s.fx.clone())));
    }
    obj(members)
}

fn ret_of(a: Answer) -> (Result<Option<Jv>, &'static str>, bool) {
    match a {
        Answer::Ret(v) => (Ok(v), false),
        Answer::Error(m) => (Err(m), false),
        Answer::NeedId => (Ok(Some(obj(vec![("needId", Jv::Bool(true))]))), true),
    }
}

fn all_of(v: Option<&Jv>) -> R<Vec<Jv>> {
    js::iterate(v)
}

/// A question of the part `tasks`.
pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    let mut s = Session::new(cx, Clock::read(g("clock")));
    s.today = g("today").cloned();
    s.local_today = g("localToday").cloned();
    let ret: Option<Jv> = match q {
        "load" => Some(list(s.load()?)),
        "listsFull" => Some(list(s.lists_full()?)),
        "lists" => Some(list(s.load_lists())),
        "deps" => Some(list(dependencies(g("task"))?)),
        "expand" => Some(list(expand(g("tasks"), g("rangeStart"), g("rangeEnd"))?)),
        "priority" => Some(Jv::Num(priority(g("task"), g("today"))?)),
        "completions" => Some(completions(g("task"), g("sinceDate"))?),
        "eventPast" => Some(Jv::Bool(s.calendar_event_past(g("ev"), g("occurrenceDate"))?)),
        "depMet" => {
            let all = all_of(g("allTasks"))?;
            let evs = all_of(g("events"))?;
            let today = or_undef(g("today").cloned());
            let dep = def(g("dep")).cloned().ok_or_else(|| type_error("Cannot read properties of undefined (reading 'sourceEventId')"))?;
            Some(Jv::Bool(s.dep_met(&dep, &all, &today, &evs)?))
        }
        "visible" => {
            let all = all_of(g("allTasks"))?;
            let today = or_undef(g("today").cloned());
            Some(Jv::Bool(s.visible(g("task"), &all, &today, g("events"))?))
        }
        "becameVisible" => {
            let all = all_of(g("allTasks"))?;
            s.became_visible(g("task"), &all, g("events"))?
        }
        // 4477rk: what the cards „Aufgaben" and „Listen" of a day list (day_rows.rs).
        "dayRows" => {
            let all = match def(g("allTasks")) {
                None => s.load()?,
                given => all_of(given)?,
            };
            let own = super::members::own_of(g("own"));
            let me = super::day_rows::Me { id: g("myDeviceId"), own: &own };
            let (day, today) = (or_undef(g("day").cloned()), or_undef(g("today").cloned()));
            Some(list(s.day_rows(&all, &day, &today, g("listId"), g("events"), &me)?))
        }
        // 4477rd: where the tasks of my houses stand in Alltag (day_rows.rs).
        "houseRows" => {
            let all = match def(g("allTasks")) {
                None => s.load()?,
                given => all_of(given)?,
            };
            let lists = match def(g("lists")) {
                None => s.load_lists(),
                given => all_of(given)?,
            };
            let day = or_undef(g("day").cloned());
            Some(list(s.house_rows(&all_of(g("houses"))?, &all, &lists, &day, g("events"))?))
        }
        // 4477vi: whether a task's or list's sendings are mine to follow (day_rows.rs).
        "sends" => {
            let own = super::members::own_of(g("own"));
            Some(super::day_rows::shared_by_me(g("item"), &super::day_rows::Me { id: g("myDeviceId"), own: &own })?)
        }
        // 4477wx: the reports its creator has to check (own_answer.rs).
        "reports" => {
            let own = super::members::own_of(g("own"));
            Some(list(super::own_answer::waiting_reports(g("task"), g("day"), &super::day_rows::Me { id: g("myDeviceId"), own: &own })?))
        }
        // 4477qx: what a task's card says beside its title (day_rows.rs).
        "cardFacts" => {
            let all = match def(g("allTasks")) {
                None => s.load()?,
                given => all_of(given)?,
            };
            let own = super::members::own_of(g("own"));
            let me = super::day_rows::Me { id: g("myDeviceId"), own: &own };
            let v = |n: &str| or_undef(g(n).cloned());
            Some(s.card_facts(&v("item"), &all, &v("day"), &v("today"), &v("now"), g("events"), &me)?)
        }
        // 4477rl: a list, its entries and sub-entries with what each row says.
        "listRows" => {
            let all = match def(g("allTasks")) {
                None => s.load()?,
                given => all_of(given)?,
            };
            let own = super::members::own_of(g("own"));
            let me = super::day_rows::Me { id: g("myDeviceId"), own: &own };
            let v = |n: &str| or_undef(g(n).cloned());
            Some(list(s.list_rows(&all, &v("day"), &v("today"), &v("now"), g("listId"), g("events"), &me)?))
        }
        // 4477qz: the page „Neue Aufgabe" / „Aufgabe bearbeiten" (task_editor.rs).
        "editing" => s.editing(g("id"), g("allTasks"), g("myDeviceId"), &super::members::own_of(g("own")))?,
        "reminderRow" => Some(match def(g("rule")) {
            None => super::task_editor::new_row(),
            rule => super::task_editor::rule_row(rule)?,
        }),
        "reminderRule" => Some(super::task_editor::row_rule(g("row").unwrap_or(&Jv::Null))?),
        "reminderRules" => Some(super::task_editor::saved_rules(g("rows"), matches!(g("hasDue"), Some(Jv::Bool(true))))?),
        // 4477sp: the switches of „Weitere Angaben".
        "switches" => Some(super::task_editor::switches(g("task"), g("listId"), g("today"))?),
        "switchFields" => {
            let yes = |n: &str| matches!(g(n), Some(Jv::Bool(true)));
            Some(super::task_editor::switch_fields(g("switches"), yes("hasDue"), yes("repeats"))?)
        }
        // 4477vv: what the page of a group's task has more of.
        "visibleStart" => Some(Jv::Bool({
            let own = super::own_list::Own { me: None, name: None, ids: &[] };
            let setter = match g("task") {
                Some(t @ Jv::Obj(_)) => s.setter_of(Some(t), &own)?,
                _ => None,
            };
            super::task_group::visible_start(g("task"), g("left"), setter.as_ref())?
        })),
        "turnsFor" => {
            let takes_part = matches!(g("includeSelf"), Some(Jv::Bool(true)));
            Some(super::task_group::turns_for(g("myDeviceId"), takes_part, g("people"), g("first"))?)
        }
        // 4477sq: „Wartet auf …" — the stored rows, what can be added, and what they save.
        "waitRows" => Some(list(s.wait_rows(g("task"), g("allTasks"), g("events"))?)),
        "waitChoices" => Some(list(s.wait_choices(g("id"), g("allTasks"), &super::members::own_of(g("own")), g("events"))?)),
        "waitDeps" => Some(list(super::task_editor::wait_deps(g("rows"))?)),
        // 4477sr: the stored pictures of a task, and those no task carries (task_photos.rs).
        "photosOf" => Some(list(s.photos_of(g("id"))?)),
        "loosePhotos" => Some(list(s.loose_photos(g("ids"))?)),
        // 4477vh: whose pictures a shared task takes in.
        "photoSenders" => Some(s.photo_senders(g("id"))?.map_or(Jv::Null, list)),
        // 4477qy: the days „Verschieben" offers.
        "putOffDays" => Some(put_off_days(g("day"))?),
        "waitingOn" => {
            let all = match def(g("allTasks")) {
                None => s.load()?,
                given => all_of(given)?,
            };
            let evs = all_of(g("events"))?;
            Some(list(s.waiting_on(g("task"), &all, &or_undef(g("today").cloned()), &evs)?))
        }
        "cap" => Some(split_at_cap(g("open"), g("max"))?),
        "ownMember" => {
            let members = match def(g("members")) {
                None | Some(Jv::Null) => Vec::new(),
                Some(Jv::Arr(a)) => a.clone(),
                Some(_) => return Err(type_error("members.findIndex is not a function")),
            };
            Some(Jv::Num(super::members::own_member_index(&members, g("myDeviceId"), &super::members::own_of(g("own")))?.map_or(-1.0, |i| i as f64)))
        }
        // 6659l: who else of the group did the task, or its series' day `date`.
        "doneBy" => Some(match def(g("task")) {
            Some(t) => list(super::task_together::done_by(t, g("date"), g("myDeviceId"), &super::members::own_of(g("own")))?),
            None => list(Vec::new()),
        }),
        "memberOn" => super::members::member_on(g("member"), g("date"))?,
        "turn" => super::members::turn(g("task"), g("date"))?,
        "locked" => Some(Jv::Bool(super::members::locked(g("item"), g("myDeviceId"), &super::members::own_of(g("own")))?)),
        "includes" => Some(Jv::Bool(includes(g("items"), g("taskId"))?)),
        "doneEvents" => Some(list(s.done_events(g("rangeStart"), g("rangeEnd"))?)),
        "sanitizeMarks" => super::received::sanitize_marks(g("raw"))?,
        "establishedOwner" => s.established_owner(g("taskId"), g("claimedOwner"), g("myDeviceId"))?,
        "listOwner" => s.list_owner(g("listId"))?,
        other if other.starts_with("shop") => match super::shopping::query(&mut s, other, &|n| g(n).cloned())? {
            Some(v) => v,
            None => return Err(CoreError::Format(format!("day tasks question: unknown variant `{other}`"))),
        },
        other if other.starts_with("past") => match super::past::query(&mut s, other, &|n| g(n).cloned())? {
            Some(v) => v,
            None => return Err(CoreError::Format(format!("day tasks question: unknown variant `{other}`"))),
        },
        other if other.starts_with("rw") => match super::rewards::query(&mut s, other, &|n| g(n).cloned())? {
            Some(v) => v,
            None => return Err(CoreError::Format(format!("day tasks question: unknown variant `{other}`"))),
        },
        other => return Err(CoreError::Format(format!("day tasks question: unknown variant `{other}`"))),
    };
    // A question writes nothing but the put-aside text of an unreadable store.
    if s.clock.need.is_empty() {
        s.commit();
    }
    Ok(Some(finish(&s, Ok(ret), false)))
}

/// An action of the part `tasks`.
pub fn act(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    let mut s = Session::new(cx, Clock::read(g("clock")));
    s.today = g("today").cloned();
    s.local_today = g("localToday").cloned();
    let (ret, need_id): (Result<Option<Jv>, &'static str>, bool) = match q {
        "save" => {
            s.save_value(g("tasks").unwrap_or(&Jv::Null));
            let ok = s.commit_told();
            return Ok(Some(finish(&s, Ok(Some(Jv::Bool(ok))), true)));
        }
        "saveLists" => {
            let lists = all_of(g("lists"))?;
            s.save_lists(&lists);
            (Ok(None), false)
        }
        "add" => ret_of(s.add(g("input"), g("newId"))?),
        "update" => ret_of(s.update(g("id"), g("patch"))?),
        "make" => ret_of(s.make(g("patch"), g("newId"))?),
        "change" => (Ok(Some(s.change(g("id"), g("patch"), g("myDeviceId"), &super::members::own_of(g("own")))?)), false),
        "remove" => {
            s.remove(g("id"), !matches!(g("notify"), Some(Jv::Bool(false))))?;
            (Ok(None), false)
        }
        "occDone" | "occUnmark" | "occClear" | "occSnooze" | "occCancel" => (Ok(s.occ_move(q, g("masterId"), g("date"), g("until"))?), false),
        "done" => (Ok(s.done(g("id"), g("date"))?), false),
        "unmark" => (Ok(s.unmark(g("id"), g("date"))?), false),
        "snooze" => (Ok(s.snooze(g("id"), g("until"))?), false),
        // 4477uq: a person's own tap — tick, put off, call off, open again, report — and who hears of it (own_answer.rs).
        "answer" => {
            let what = g("what").map(|w| String::from_utf16_lossy(&to_str(Some(w)))).unwrap_or_default();
            let own = super::members::own_of(g("own"));
            let act = super::own_answer::Act { what: &what, id: g("id"), until: g("until"), me: g("myDeviceId"), name: g("name"), at: g("at"), photo: g("photo"), member: g("member"), own: &own };
            (Ok(Some(s.answer(&act)?)), false)
        }
        "cancelMark" => (Ok(s.cancel_mark(g("taskId"), g("key"), g("mark"))?), false),
        "cascadeUp" => (Ok(s.cascade_up(g("taskId"))?), false),
        "remoteStatus" => (Ok(Some(Jv::Bool(s.remote_status(g("taskId"), g("member"), g("occDate"), g("snoozedUntil"), matches!(g("everyone"), Some(Jv::Bool(true))))?))), false),
        "remoteReport" => (Ok(Some(Jv::Bool(s.remote_report(g("taskId"), g("member"), g("report"), g("occDate"), &super::members::own_of(g("own")))?))), false),
        "remoteDecision" => (Ok(Some(Jv::Bool(s.remote_decision(g("taskId"), g("memberDeviceId"), g("decision"), g("updatedAt"), g("occDate"), &super::members::own_of(g("own")))?))), false),
        "addList" => ret_of(s.add_list(g("input"), g("newId"))?),
        "updateList" => (Ok(s.update_list(g("id"), g("patch"))?), false),
        // 4477vg, 4477sw: what a person writes at a list or a task, and who hears of it (own_list.rs, own_task.rs).
        "saveList" | "addEntry" | "saveTask" => {
            let ids = super::members::own_of(g("own"));
            let own = super::own_list::Own { me: g("myDeviceId"), name: g("name"), ids: &ids };
            if q == "addEntry" {
                ret_of(s.add_entry(g("listId"), g("title"), g("newId"), &own)?)
            } else if q == "saveTask" {
                let page = super::own_task::TaskPage {
                    id: g("id"),
                    new_id: g("newId"),
                    patch: g("patch"),
                    viewers: g("viewers"),
                    members: g("members"),
                    takes_part: match g("includeSelf") {
                        Some(Jv::Bool(b)) => Some(*b),
                        _ => None,
                    },
                };
                ret_of(s.save_task(&page, &own)?)
            } else {
                let page = super::own_list::Page {
                    id: g("id"),
                    new_id: g("newId"),
                    title: g("title"),
                    group: g("groupId"),
                    viewers: g("viewers"),
                    members: g("members"),
                    alone: matches!(g("includeSelf"), Some(Jv::Bool(false))),
                };
                ret_of(s.save_page(&page, &own)?)
            }
        }
        "removeList" => {
            s.remove_list(g("id"))?;
            (Ok(None), false)
        }
        "receivedInvite" => {
            let own = super::members::own_of(g("own"));
            let sio = matches!(g("senderIsOwner"), Some(Jv::Bool(true)));
            // 4115t: only to look at (`viewer`, set by part `taskinvites`).
            let viewer = matches!(g("viewer"), Some(Jv::Bool(true)));
            (Ok(s.received_invite(g("incoming"), g("myDeviceId"), g("myName"), g("senderDeviceId"), sio, &own, to_num(g("tomb")), viewer)?.0), false)
        }
        "receivedListInvite" => {
            let own = super::members::own_of(g("own"));
            let viewer = matches!(g("viewer"), Some(Jv::Bool(true)));
            (Ok(s.received_list_invite(g("incoming"), g("myDeviceId"), g("myName"), g("senderDeviceId"), &own, to_num(g("tomb")), g("tombs"), viewer)?), false)
        }
        "inviteRevoke" => (Ok(Some(Jv::Bool(s.invite_revoke(g("taskId"), g("origin"), g("deletedAtMs"))?))), false),
        "keepRevoked" => (Ok(s.keep_revoked(g("taskId")).map(|_| None)?), false),
        "deleteRevoked" => (Ok(s.delete_revoked(g("taskId")).map(|_| None)?), false),
        "inviteDecline" => (Ok(Some(Jv::s(s.invite_decline(g("taskId"), g("deviceId"), g("updatedAt"), g("me"), &super::members::own_of(g("own")), to_num(g("tomb")))?))), false),
        "listInviteRevoke" => (Ok(Some(Jv::Bool(s.list_invite_revoke(g("listId"), g("origin"), g("deletedAtMs"))?))), false),
        "keepRevokedList" => (Ok(s.keep_revoked_list(g("listId")).map(|_| None)?), false),
        "deleteRevokedList" => (Ok(s.delete_revoked_list(g("listId")).map(|_| None)?), false),
        "setListMembers" => (Ok(s.set_list_members(g("listId"), g("members"), g("me"), &super::members::own_of(g("own")))?), false),
        "householdTake" => (Ok(Some(Jv::Bool(s.household_take(&String::from_utf16_lossy(&to_str(g("kind"))), g("entry"))?))), false),
        "householdDrop" => (Ok(Some(Jv::Bool(s.household_drop(&String::from_utf16_lossy(&to_str(g("kind"))), g("id"))?))), false),
        other if other.starts_with("shop") => match super::shopping::act(&mut s, other, &|n| g(n).cloned())? {
            Some(w) => {
                if !s.clock.need.is_empty() {
                    s.fx.clear();
                    return Ok(Some(finish(&s, Ok(w.ret), false)));
                }
                if !s.commit_told() {
                    // The store refused: nothing travels, the change event stays (1409e).
                    s.fx.retain(|e| e.get("e").is_some_and(|k| k.is_str("shopChanged")));
                    return Ok(Some(finish(&s, Ok(w.refused), true)));
                }
                return Ok(Some(finish(&s, Ok(w.ret), true)));
            }
            None => return Err(CoreError::Format(format!("day tasks action: unknown variant `{other}`"))),
        },
        other if other.starts_with("past") => match super::past::act(&mut s, other, &|n| g(n).cloned())? {
            Some(v) => (Ok(v), false),
            None => return Err(CoreError::Format(format!("day tasks action: unknown variant `{other}`"))),
        },
        other if other.starts_with("rw") => match super::rewards::act(&mut s, other, &|n| g(n).cloned())? {
            Some(v) => (Ok(v), false),
            None => return Err(CoreError::Format(format!("day tasks action: unknown variant `{other}`"))),
        },
        other => return Err(CoreError::Format(format!("day tasks action: unknown variant `{other}`"))),
    };
    if need_id || !s.clock.need.is_empty() {
        // Nothing is written: the rule asks first.
        s.fx.clear();
        return Ok(Some(finish(&s, ret, false)));
    }
    s.commit_as(q != SETTLE_WEEKS);
    Ok(Some(finish(&s, ret, true)))
}

/// The settling of past weeks, tried with every look at „Tag".
const SETTLE_WEEKS: &str = "rwSettleWeeks";

/// Actions whose refused write is no failure of the call: the shopping list's
/// answer it themselves (`refused`), the settling is tried again by itself.
pub(super) fn answers_refusal(q: &str) -> bool {
    q == SETTLE_WEEKS || q.starts_with("shop")
}
