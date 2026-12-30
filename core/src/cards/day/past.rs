//! „Vergangenes" (card 5 5.89, 7048): what is over — past appointments, done
//! tasks, ticked-off lists — as rows by month, and the deletion of what is
//! older than the person's period.
//!
//! **The setting** `aregoland_past` is one value of the person and travels
//! between their own devices (pot `setting_past`): `on` (default yes),
//! `months` (6, 12 or 24, default 12), `setAt` (when a person last set those
//! two; none = never) and `seen` („Verstanden"). Two values meet field by
//! field ([`merged`]): the later `setAt` gives `on` and `months`, `seen` once
//! is seen — so a „Verstanden" on a new device never switches the deletion on
//! again that another device has off.
//!
//! **What goes** ([`Session::past_plan`]), with the cutoff = today less the
//! period:
//! * An appointment, own or received, whose last day lies before the cutoff —
//!   and which was entered before it (`enteredAt`, else the last change), so
//!   an import of old appointments does not vanish at once.
//! * A series loses only the times before the cutoff: the record keeps its
//!   start, rule, end, count and exceptions and gets `pastCut`, the first day
//!   that still stands ([`super::span::instance_starts`],
//!   [`super::tasks::expand`] leave out what ended before it). One that ended
//!   before the cutoff goes whole.
//! * A done task whose completion lies before the cutoff, with its sub-tasks;
//!   of a repeated one the days before it. A task another open one still
//!   waits for stays, and so do the days that one still counts and the marks
//!   the turns of a group are read from.
//! * A list with entries, all of them ticked, that was not used since the
//!   cutoff — an entry added, ticked, opened again or changed — with its
//!   entries. The shopping list is a store of its own and stays.
//!
//! **Only for oneself:** the effects are the own devices' removals and the
//! reminders, never a message to others. `pastCut` never travels to others
//! ([`super::task_invitations`]) and is never taken from them. Every own
//! device trims its series itself by the same setting, so a trim is no change
//! and is not announced; when two replicas meet the later `pastCut` counts
//! ([`later_cut`]).
//!
//! **Points stay:** before a task goes, the weeks it counts in are settled
//! into the reward's ledger, also while the reward is switched off; a group's
//! points name the first day the task still speaks for (`from`).
//!
//! **A new device waits:** until somebody set the period, the first deletion
//! comes a week after the app first looked ([`GRACE_DAYS`]) — a freshly
//! linked device must not delete by the default what the person keeps longer.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{Jv, U16};
use crate::viewmodel::CoreError;

use super::day_rows::Me;
use super::js::{self, def, get, or_undef, same, truthy};
use super::members::{member_list, turn_order};
use super::store;
use super::tasks::{self, entries, key_text, obj, position, Session};
use super::{events, invitations, rrule, span};

type R<T> = Result<T, CoreError>;

pub const PERIODS: [f64; 3] = [6.0, 12.0, 24.0];
const PERIOD_DEFAULT: f64 = 12.0;
/// Days a device waits before it deletes by a period nobody has set.
pub const GRACE_DAYS: f64 = 7.0;
/// How far ahead a bounded series is looked through for a time still to come.
const AHEAD: [f64; 3] = [40.0, 400.0, 4000.0];
/// The per-day records of a repeated task.
const DAY_MAPS: [&str; 5] = ["completedDates", "snoozedDates", "cancelledDates", "occStamps", "cancelMarks"];
const MEMBER_MAPS: [&str; 3] = ["occurrences", "approvedDates", "pendingApprovals"];

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

/// The calendar day a stamp or a date names; `None` for anything else.
fn day_of(v: Option<&Jv>) -> Option<Jv> {
    match def(v) {
        Some(Jv::Str(s)) if s.len() >= 10 && tasks::is_ymd_shape(&s[..10]) => Some(Jv::Str(s[..10].to_vec())),
        _ => None,
    }
}

fn later(a: Option<Jv>, b: Option<Jv>) -> Option<Jv> {
    match (a, b) {
        (Some(x), Some(y)) => Some(if js::gt(Some(&y), Some(&x)) { y } else { x }),
        (x, y) => x.or(y),
    }
}

fn before(day: Option<&Jv>, cutoff: &Jv) -> bool {
    js::lt(day, Some(cutoff))
}

/// `pastCut` of a record: the first day of a series that still stands.
pub(super) fn cut_of(rec: Option<&Jv>) -> Option<Jv> {
    let v = match def(rec) {
        Some(Jv::Obj(o)) => def(o.get("pastCut")),
        _ => None,
    };
    day_of(v)
}

/// Does a time of the series that ends on `last` still stand?
pub(super) fn stands(rec: Option<&Jv>, last: Option<&Jv>) -> bool {
    cut_of(rec).is_none_or(|cut| js::ge(last, Some(&cut)))
}

/// `next` with the later `pastCut` of itself and `other`: a replica that was
/// not trimmed yet brings no deleted time back.
pub(super) fn later_cut(next: Jv, other: Option<&Jv>) -> Jv {
    let cut = later(cut_of(Some(&next)), cut_of(other));
    match (next, cut) {
        (Jv::Obj(mut o), Some(cut)) => {
            o.set("pastCut", cut);
            Jv::Obj(o)
        }
        (x, _) => x,
    }
}

/// What a saved appointment keeps of the one it replaces: when it was entered
/// and from which day its series still stands. A new one was entered `now`.
pub(super) fn carry_entered(o: &mut JsObject<Jv>, prev: Option<&Jv>, now: &str) {
    let of = |k: &str| match def(prev) {
        Some(Jv::Obj(p)) => def(p.get(k)).filter(|v| truthy(Some(v))).cloned(),
        _ => None,
    };
    let entered = match prev {
        Some(_) => of("enteredAt").or_else(|| of("updatedAt")),
        None => None,
    };
    o.set("enteredAt", entered.unwrap_or_else(|| Jv::s(now)));
    match of("pastCut") {
        Some(cut) => o.set("pastCut", cut),
        None => {
            o.remove("pastCut");
        }
    }
}

/// `day` less `months` calendar months, on the month's last day where it has
/// no such day (31.08. less 6 = 28.02.).
pub fn months_before(day: &Jv, months: f64) -> R<Jv> {
    let at = tasks::parse_midnight(&js::to_str(Some(day)));
    if !at.is_finite() {
        return Err(CoreError::Format("RangeError: Invalid time value".into()));
    }
    let (y, m, d) = js::civil((at / tasks::DAY_MS).floor());
    let first = js::make_day(y, m - months, 1.0);
    let length = js::make_day(y, m - months + 1.0, 1.0) - first;
    tasks::iso_day((first + d.min(length) - 1.0) * tasks::DAY_MS)
}

// ── the setting ─────────────────────────────────────────────────────────────

fn normalize(raw: Option<&Jv>) -> Jv {
    let m = |k: &str| match def(raw) {
        Some(Jv::Obj(o)) => def(o.get(k)).cloned(),
        _ => None,
    };
    let months = match m("months") {
        Some(Jv::Num(n)) if PERIODS.contains(&n) => n,
        _ => PERIOD_DEFAULT,
    };
    let mut out = vec![
        ("on", Jv::Bool(!matches!(m("on"), Some(Jv::Bool(false))))),
        ("months", Jv::Num(months)),
        ("seen", Jv::Bool(matches!(m("seen"), Some(Jv::Bool(true))))),
    ];
    if let Some(at) = m("setAt").filter(|v| day_of(Some(v)).is_some()) {
        out.push(("setAt", at));
    }
    obj(out)
}

/// Two devices' values as one (module head).
fn merged(mine: &Jv, theirs: &Jv) -> Jv {
    let at = |v: &Jv| def(v.get("setAt")).cloned();
    let newer = match (at(mine), at(theirs)) {
        (Some(a), Some(b)) => js::gt(Some(&b), Some(&a)),
        (None, Some(_)) => true,
        _ => false,
    };
    let mut o = if newer { theirs.spread() } else { mine.spread() };
    let seen = truthy(mine.get("seen")) || truthy(theirs.get("seen"));
    o.set("seen", Jv::Bool(seen));
    Jv::Obj(o)
}

/// What the plan of a deletion names: the stores as they are after it.
#[derive(Default)]
struct Plan {
    events: Option<Vec<Jv>>,
    events_gone: Vec<Jv>,
    invites: Option<Vec<Jv>>,
    invites_gone: Vec<Jv>,
    /// Without the declined ones: nobody sees those in their calendar.
    invites_shown: usize,
    tasks: Option<Vec<Jv>>,
    tasks_gone: Vec<Jv>,
    /// Done tasks that go by themselves (no sub-task, no list entry).
    tasks_counted: usize,
    lists: Option<Vec<Jv>>,
    lists_gone: Vec<Jv>,
}

impl Plan {
    fn counts(&self) -> Jv {
        obj(vec![
            ("events", Jv::Num((self.events_gone.len() + self.invites_shown) as f64)),
            ("tasks", Jv::Num(self.tasks_counted as f64)),
            ("lists", Jv::Num(self.lists_gone.len() as f64)),
        ])
    }
}

/// What becomes of one record.
enum Fate {
    Stays,
    Goes,
    /// A series: only the times from this day on still stand.
    From(Jv),
}

/// The appointment's fate at `cutoff` (`entered` = the day it was entered).
fn event_fate(ev: &Jv, entered: Option<&Jv>, cutoff: &Jv) -> R<Fate> {
    let ev_ = Some(ev);
    // One whose day cannot be read is nobody's past.
    if day_of(get(ev_, "date")?).is_none() || entered.is_some_and(|d| !before(Some(d), cutoff)) {
        return Ok(Fate::Stays);
    }
    let rule = get(ev_, "rrule")?;
    if !truthy(rule) {
        let last = span::segments(ev_, None)?.into_iter().filter_map(|s| s.date).max_by(|a, b| js::to_str(Some(a)).cmp(&js::to_str(Some(b))));
        return Ok(if before(last.as_ref(), cutoff) { Fate::Goes } else { Fate::Stays });
    }
    if ended(rule)? && !ahead(cutoff, |to| Ok(!span::expand_segments(ev_, Some(cutoff), Some(to))?.is_empty()))? {
        return Ok(Fate::Goes);
    }
    let to = Jv::Str(span::shift_by(Some(cutoff), -1.0)?);
    // Only when a time goes that still stood: nothing is written otherwise.
    let from = later(day_of(get(ev_, "date")?), cut_of(ev_)).unwrap_or_else(|| to.clone());
    let look = Jv::Str(span::shift_by(Some(cutoff), -1.0 - look_back(ev_)?)?);
    for start in span::instance_starts(ev_, Some(&from), Some(&look))? {
        if js::le(Some(&start), Some(&look)) {
            return Ok(Fate::From(cutoff.clone()));
        }
    }
    Ok(Fate::Stays)
}

/// Days the last piece of a time lies behind its start.
fn look_back(ev: Option<&Jv>) -> R<f64> {
    let s = span::resolve(ev, None)?;
    Ok(s.day_count - 1.0 + if s.overnight { 1.0 } else { 0.0 })
}

/// Can the rule end at all?
fn ended(rule: Option<&Jv>) -> R<bool> {
    Ok(rrule::parse(rule)?.is_none_or(|p| p.count.is_some() || p.until.is_some()))
}

fn ahead(cutoff: &Jv, mut any: impl FnMut(&Jv) -> R<bool>) -> R<bool> {
    for days in AHEAD {
        if any(&Jv::Str(span::shift_by(Some(cutoff), days)?))? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `map` without its days before `cut`; what is no day stays.
fn clip(map: Option<&Jv>, cut: &Jv) -> Option<(Jv, bool)> {
    let Some(Jv::Obj(o)) = def(map) else { return None };
    let mut out = JsObject::new();
    let mut moved = false;
    for (k, v) in o.iter() {
        let day = Jv::s(k);
        if day_of(Some(&day)).is_some_and(|d| same(Some(&d), Some(&day)) && before(Some(&day), cut)) {
            moved = true;
        } else {
            out.set(k, v.clone());
        }
    }
    Some((Jv::Obj(out), moved))
}

/// A repeated task without its days before `cut`; the marks of its people only
/// where no turns are read from them. `None` = nothing to take out.
fn trimmed(t: &Jv, cut: &Jv, days_from: Option<&Jv>) -> R<Option<Jv>> {
    let mut o = t.spread();
    let mut moved = false;
    if let Some(from) = days_from {
        for k in DAY_MAPS {
            if let Some((m, true)) = clip(get(Some(t), k)?, from) {
                o.set(k, m);
                moved = true;
            }
        }
        if turn_order(Some(t))?.is_empty() {
            let mut members = member_list(get(Some(t), "invitedMembers")?)?;
            let mut any = false;
            for m in members.iter_mut() {
                let mut e = m.spread();
                for k in MEMBER_MAPS {
                    if let Some((map, true)) = clip(get(Some(m), k)?, from) {
                        e.set(k, map);
                        any = true;
                    }
                }
                *m = Jv::Obj(e);
            }
            if any {
                o.set("invitedMembers", Jv::Arr(members));
                moved = true;
            }
        }
    }
    let due = get(Some(t), "dueDate")?;
    let from = later(day_of(due), cut_of(Some(t)));
    let to = Jv::Str(span::shift_by(Some(cut), -1.0)?);
    if !moved && rrule::expand(due, get(Some(t), "recurrence")?, from.as_ref(), Some(&to), None)?.is_empty() {
        return Ok(None);
    }
    o.set("pastCut", cut.clone());
    Ok(Some(later_cut(Jv::Obj(o), Some(t))))
}

/// The day of a stored one-off task's completion as a stamp, `None` while it
/// is open for me ([`Me::status`]: of one I only set, once all are done).
fn done_stamp(t: &Jv, me: &Me) -> R<Option<Jv>> {
    let called_off = get(Some(t), "cancelledAt")?.filter(|v| truthy(Some(v)));
    if let Some(at) = called_off {
        return Ok(Some(at.clone()));
    }
    if !is(me.status(t)?.as_ref(), "done") {
        return Ok(None);
    }
    let members = member_list(get(Some(t), "invitedMembers")?)?;
    if me.only_set(Some(t), &members)? && !super::task_together::one_enough(Some(t))? {
        let mut last = None;
        for m in &members {
            last = later(last, get(Some(m), "updatedAt")?.cloned());
        }
        return Ok(last);
    }
    Ok(tasks::stamp_of(Some(t))?.or(get(Some(t), "dueDate")?.cloned()))
}

/// Who asks, and the lists something open of a house stands in: those tasks
/// are not in the person's store, so the caller names them.
struct Asker<'a> {
    me: Me<'a>,
    held: &'a [Jv],
}

impl Session<'_> {
    fn past_setting(&self) -> Jv {
        let raw = self.read(&keys::AREGOLAND_PAST).and_then(|t| Jv::parse(&t));
        normalize(raw.as_ref())
    }

    fn write_past(&mut self, next: &Jv) {
        self.write(&keys::AREGOLAND_PAST, store::stringify(next).unwrap_or_default());
        self.effect("pastChanged", vec![]);
    }

    fn past_set(&mut self, change: Option<&Jv>) -> Jv {
        let mut o = self.past_setting().spread();
        let m = |k: &str| match def(change) {
            Some(Jv::Obj(c)) => def(c.get(k)).cloned(),
            _ => None,
        };
        let now = self.now_iso();
        if let Some(on @ Jv::Bool(_)) = m("on") {
            o.set("on", on);
            o.set("setAt", now.clone());
        }
        if let Some(Jv::Num(n)) = m("months") {
            if PERIODS.contains(&n) {
                o.set("months", Jv::Num(n));
                o.set("setAt", now);
            }
        }
        if let Some(Jv::Bool(true)) = m("seen") {
            o.set("seen", Jv::Bool(true));
        }
        let next = Jv::Obj(o);
        self.write_past(&next);
        next
    }

    fn past_apply(&mut self, value: Option<&Jv>) {
        if !matches!(def(value), Some(Jv::Obj(_))) {
            return;
        }
        let mine = self.past_setting();
        let next = merged(&mine, &normalize(value));
        self.write_past(&next);
    }

    // ── the rows ────────────────────────────────────────────────────────────

    /// `[{month: "YYYY-MM", rows}]`, the newest first. A row of `events`:
    /// `{id, date, endDate, startTime?, title, color, repeated}` (`date` = the
    /// start of the time it stands for); of `tasks`: `{id, day, title,
    /// repeated, calledOff, acts}` (`id` of a repeated one with its day); of
    /// `lists`: `{id, day, title, total}`.
    fn past_rows(&mut self, tab: Option<&Jv>, invited: Option<&Jv>, now: Option<&Jv>, who: &Asker) -> R<Jv> {
        let mut rows: Vec<(U16, Jv)> = Vec::new();
        let add = |rows: &mut Vec<(U16, Jv)>, day: &Jv, time: Option<&Jv>, row: Jv| {
            let mut key = js::to_str(Some(day));
            if let Some(t) = time {
                key.extend(js::to_str(Some(t)));
            }
            rows.push((key, row));
        };
        if is(tab, "events") {
            let mut all = Vec::new();
            for ev in events::load(self.cx) {
                if events::in_my_calendar(Some(&ev))? {
                    all.push(ev);
                }
            }
            all.extend(js::iterate_or_empty(invited)?);
            for ev in &all {
                if let Some(row) = self.past_event(ev, now)? {
                    let day = or_undef(get(Some(&row), "endDate")?.cloned());
                    let time = get(Some(&row), "startTime")?.cloned();
                    add(&mut rows, &day, time.as_ref(), row);
                }
            }
        } else if is(tab, "tasks") {
            for (stamp, row) in self.past_tasks(&who.me)? {
                let day = or_undef(get(Some(&row), "day")?.cloned());
                add(&mut rows, &day, Some(&stamp), row);
            }
        } else {
            let all = self.load()?;
            for list in self.load_lists() {
                let Some((total, last)) = ticked_off(&list, &all, who)? else { continue };
                let Some(day) = last.and_then(|s| self.clock.day(&js::to_str(Some(&s)))) else { continue };
                let row = obj(vec![
                    ("id", or_undef(get(Some(&list), "id")?.cloned())),
                    ("day", day.clone()),
                    ("title", or_undef(get(Some(&list), "title")?.cloned())),
                    ("total", Jv::Num(total as f64)),
                ]);
                add(&mut rows, &day, None, row);
            }
        }
        rows.sort_by(|a, b| b.0.cmp(&a.0));
        let mut months: Vec<(U16, Vec<Jv>)> = Vec::new();
        for (key, row) in rows {
            let month = key[..key.len().min(7)].to_vec();
            match months.last_mut() {
                Some((m, list)) if *m == month => list.push(row),
                _ => months.push((month, vec![row])),
            }
        }
        Ok(Jv::Arr(months.into_iter().map(|(m, list)| obj(vec![("month", Jv::Str(m)), ("rows", Jv::Arr(list))])).collect()))
    }

    /// The latest time of the appointment that is over at `now` (`HH:MM` of today).
    fn past_event(&self, ev: &Jv, now: Option<&Jv>) -> R<Option<Jv>> {
        let ev_ = Some(ev);
        let start = day_of(get(ev_, "date")?);
        let (Some(start), Some(today)) = (start, day_of(Some(&self.local_today()))) else { return Ok(None) };
        let minute = span::to_minutes(now)?;
        let over = |inst: Option<&Jv>| -> R<bool> {
            let gone = span::skipped(ev_)?;
            let mut standing = false;
            for seg in span::segments(ev_, inst)? {
                let day = seg.date.as_ref();
                if gone.iter().any(|d| same(Some(d), day)) {
                    continue;
                }
                standing = true;
                if js::gt(day, Some(&today)) || (same(day, Some(&today)) && seg.end_min > minute) {
                    return Ok(false);
                }
            }
            Ok(standing)
        };
        let repeated = truthy(get(ev_, "rrule")?);
        let mut found = None;
        if !repeated {
            if over(None)? {
                found = Some(start);
            }
        } else {
            // The last year first: only an ended series is looked through whole.
            let near = Jv::Str(span::shift_by(Some(&today), -400.0)?);
            for from in [&near, &start] {
                for inst in span::instance_starts(ev_, Some(from), Some(&today))?.into_iter().rev() {
                    if over(Some(&inst))? {
                        found = Some(inst);
                        break;
                    }
                }
                if found.is_some() || js::le(Some(&near), Some(&start)) {
                    break;
                }
            }
        }
        let Some(date) = found else { return Ok(None) };
        let s = span::resolve(ev_, Some(&date))?;
        let mut row = vec![
            ("id", or_undef(get(ev_, "id")?.cloned())),
            ("date", date),
            ("endDate", or_undef(s.end_date)),
            ("title", or_undef(get(ev_, "title")?.cloned())),
            ("color", or_undef(get(ev_, "color")?.cloned())),
            ("repeated", Jv::Bool(repeated)),
        ];
        if !s.all_day {
            row.push(("startTime", or_undef(get(ev_, "startTime")?.cloned())));
        }
        Ok(Some(obj(row)))
    }

    fn past_tasks(&mut self, me: &Me) -> R<Vec<(Jv, Jv)>> {
        let today = self.local_today();
        let mut out = Vec::new();
        for t in self.load()? {
            let t_ = Some(&t);
            if truthy(get(t_, "parentTaskId")?) || truthy(get(t_, "listId")?) {
                continue;
            }
            let (id, title) = (or_undef(get(t_, "id")?.cloned()), or_undef(get(t_, "title")?.cloned()));
            let row = |id: Jv, day: &Jv, repeated: bool, called_off: bool, acts: bool| {
                obj(vec![
                    ("id", id),
                    ("day", day.clone()),
                    ("title", title.clone()),
                    ("repeated", Jv::Bool(repeated)),
                    ("calledOff", Jv::Bool(called_off)),
                    ("acts", Jv::Bool(acts)),
                ])
            };
            if !truthy(get(t_, "recurrence")?) {
                let Some(stamp) = done_stamp(&t, me)? else { continue };
                let Some(day) = self.clock.day(&js::to_str(Some(&stamp))) else { continue };
                let off = truthy(get(t_, "cancelledAt")?);
                out.push((stamp, row(id, &day, false, off, me.acts(&t, None)?)));
                continue;
            }
            let mut days: Vec<Jv> = Vec::new();
            let mut said: Vec<String> = Vec::new();
            for k in ["completedDates", "cancelledDates"] {
                said.extend(entries(get(t_, k)?).into_iter().map(|(d, _)| d));
            }
            said.extend(super::task_together::said_days(&member_list(get(t_, "invitedMembers")?)?)?);
            for d in said {
                let d = Jv::s(&d);
                if day_of(Some(&d)).is_some_and(|x| same(Some(&x), Some(&d))) && js::le(Some(&d), Some(&today)) && stands(t_, Some(&d)) && !days.iter().any(|x| same(Some(x), Some(&d))) {
                    days.push(d);
                }
            }
            for day in js::default_sort(days).into_iter().rev() {
                let occ = tasks::build_occurrence(&t, &js::to_str(Some(&day)))?;
                let off = truthy(get(Some(&occ), "cancelledAt")?);
                if off || is(me.status(&occ)?.as_ref(), "done") {
                    let acts = me.acts(&t, Some(&day))?;
                    let stamp = tasks::opt_index(get(t_, "occStamps")?, &key_text(Some(&day)))?.unwrap_or_else(|| Jv::s(""));
                    out.push((stamp, row(or_undef(get(Some(&occ), "id")?.cloned()), &day, true, off, acts)));
                    break;
                }
            }
        }
        Ok(out)
    }

    // ── the deletion ────────────────────────────────────────────────────────

    fn past_plan(&mut self, months: f64, who: &Asker) -> R<Plan> {
        let cutoff = months_before(&self.local_today(), months)?;
        let mut plan = Plan::default();
        if let Some(all) = events::strict(self.cx) {
            let (kept, gone) = swept(&all, "id", &["enteredAt", "updatedAt"], &cutoff)?;
            plan.events = kept;
            plan.events_gone = gone.iter().map(|e| or_undef(e.get("id").cloned())).collect();
        }
        let (kept, gone) = swept(&invitations::load(self.cx), "eventId", &["enteredAt", "receivedAt", "updatedAt"], &cutoff)?;
        plan.invites = kept;
        plan.invites_shown = gone.iter().filter(|i| !is(def(i.get("myStatus")), "declined")).count();
        plan.invites_gone = gone.iter().map(|i| or_undef(i.get("eventId").cloned())).collect();
        self.plan_tasks(&cutoff, who, &mut plan)?;
        Ok(plan)
    }

    fn plan_tasks(&mut self, cutoff: &Jv, who: &Asker, plan: &mut Plan) -> R<()> {
        let all = self.load()?;
        let lists = self.load_lists();
        let old = |stamps: Vec<Option<Jv>>| stamps.into_iter().flatten().fold(None, |a, b| later(a, Some(b))).is_some_and(|d| before(Some(&d), cutoff));
        let mut gone: Vec<Jv> = Vec::new();
        let mut next: Vec<Jv> = all.clone();
        let mut moved = false;
        for (i, t) in all.iter().enumerate() {
            let t_ = Some(t);
            let list = get(t_, "listId")?;
            let parent = get(t_, "parentTaskId")?;
            let inside = (truthy(list) && position(&lists, list)?.is_some()) || (truthy(parent) && position(&all, parent)?.is_some());
            if inside {
                continue;
            }
            if truthy(get(t_, "recurrence")?) {
                match self.series_fate(t, &all, cutoff)? {
                    Fate::Stays => {}
                    Fate::Goes => gone.push(t.clone()),
                    Fate::From(cut) => {
                        let days_from = counted_from(t, &all, &cut)?;
                        if let Some(rec) = trimmed(t, &cut, days_from.as_ref())? {
                            next[i] = rec;
                            moved = true;
                        }
                    }
                }
                continue;
            }
            let Some(stamp) = done_stamp(t, &who.me)? else { continue };
            let entered = get(t_, "createdAt")?.cloned();
            if old(vec![day_of(Some(&stamp)), day_of(entered.as_ref())]) && !self.awaited(t, &all)? {
                gone.push(t.clone());
            }
        }
        plan.tasks_counted = gone.len();
        for list in &lists {
            let Some((_, last)) = ticked_off(list, &all, who)? else { continue };
            if !old(vec![day_of(last.as_ref())]) {
                continue;
            }
            let id = get(Some(list), "id")?;
            let mut items = Vec::new();
            let mut needed = false;
            for t in &all {
                if same(get(Some(t), "listId")?, id) {
                    needed = needed || self.awaited(t, &all)?;
                    items.push(t.clone());
                }
            }
            if !needed {
                plan.lists_gone.push(or_undef(id.cloned()));
                gone.extend(items);
            }
        }
        // The sub-tasks go with their task.
        let ids: Vec<Jv> = gone.iter().map(|t| or_undef(t.get("id").cloned())).collect();
        for t in &all {
            let parent = get(Some(t), "parentTaskId")?;
            if truthy(parent) && ids.iter().any(|g| same(Some(g), parent)) && !gone.iter().any(|g| same(g.get("id"), t.get("id"))) {
                gone.push(t.clone());
            }
        }
        if !gone.is_empty() || moved {
            next.retain(|t| !gone.iter().any(|g| same(g.get("id"), t.get("id"))));
            plan.tasks = Some(next);
        }
        if !plan.lists_gone.is_empty() {
            let ids = &plan.lists_gone;
            plan.lists = Some(lists.into_iter().filter(|l| !ids.iter().any(|g| same(Some(g), l.get("id")))).collect());
        }
        plan.tasks_gone = gone;
        Ok(())
    }

    /// A repeated task at `cutoff`. A day before it that was ticked or put off
    /// since stays, and with it every later one.
    fn series_fate(&mut self, t: &Jv, all: &[Jv], cutoff: &Jv) -> R<Fate> {
        let t_ = Some(t);
        let due = get(t_, "dueDate")?;
        if day_of(due).is_none() || day_of(get(t_, "createdAt")?).is_some_and(|d| !before(Some(&d), cutoff)) {
            return Ok(Fate::Stays);
        }
        let mut cut = cutoff.clone();
        let mut recent = |day: &str, at: Option<Jv>| {
            let d = Jv::s(day);
            if day_of(Some(&d)).is_some() && before(Some(&d), &cut) && at.is_some_and(|a| !before(Some(&a), cutoff)) {
                cut = d;
            }
        };
        for k in ["occStamps", "snoozedDates"] {
            for (day, at) in entries(get(t_, k)?) {
                recent(&day, day_of(Some(&at)));
            }
        }
        for m in member_list(get(t_, "invitedMembers")?)? {
            for (day, mark) in entries(get(Some(&m), "occurrences")?) {
                let at = match &mark {
                    Jv::Obj(o) => day_of(o.get("updatedAt")),
                    _ => None,
                };
                recent(&day, at);
            }
        }
        let rule = get(t_, "recurrence")?.cloned();
        if same(Some(&cut), Some(cutoff))
            && ended(rule.as_ref())?
            && !ahead(cutoff, |to| Ok(!rrule::expand(due, rule.as_ref(), Some(cutoff), Some(to), None)?.is_empty()))?
        {
            return Ok(if self.awaited(t, all)? { Fate::Stays } else { Fate::Goes });
        }
        Ok(Fate::From(cut))
    }

    /// Does an open task still wait for this one?
    fn awaited(&mut self, t: &Jv, all: &[Jv]) -> R<bool> {
        let today = self.local_today();
        for x in all {
            if is(get(Some(x), "status")?, "done") {
                continue;
            }
            for dep in tasks::dependencies(Some(x))? {
                if !truthy(get(Some(&dep), "sourceEventId")?) && same(get(Some(&dep), "sourceTaskId")?, t.get("id")) && !self.dep_met(&dep, all, &today, &[])? {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// Deletes what is due: nothing while the deletion is off, nor in the
    /// first week of a device while nobody has set the period.
    fn past_sweep(&mut self, who: &Asker) -> R<Jv> {
        let none = Plan::default().counts();
        let setting = self.past_setting();
        if !truthy(setting.get("on")) {
            return Ok(none);
        }
        let today = self.local_today();
        if def(setting.get("setAt")).is_none() {
            let since = self.read(&keys::AREGOLAND_PAST_SINCE).map(|t| Jv::s(&t));
            let Some(since) = day_of(since.as_ref()) else {
                self.write(&keys::AREGOLAND_PAST_SINCE, js::text(&js::to_str(Some(&today))));
                return Ok(none);
            };
            if js::gt(Some(&Jv::Str(span::shift_by(Some(&since), GRACE_DAYS)?)), Some(&today)) {
                return Ok(none);
            }
        }
        let months = js::to_num(setting.get("months"));
        let plan = self.past_plan(months, who)?;
        let said = plan.counts();
        self.past_write(plan, who)?;
        Ok(said)
    }

    fn past_write(&mut self, plan: Plan, who: &Asker) -> R<()> {
        if plan.tasks.is_some() {
            let all = Jv::Arr(self.load()?);
            self.freeze_points(&all, &who.me)?;
        }
        let list = |v: Vec<Jv>| store::stringify(&Jv::Arr(v)).unwrap_or_default();
        if let Some(kept) = plan.events {
            self.write(&keys::AREGOLAND_CALENDAR_EVENTS, list(kept));
            self.effect("eventsGone", vec![("ids", Jv::Arr(plan.events_gone))]);
        }
        if let Some(kept) = plan.invites {
            self.write(&keys::AREGOLAND_CALENDAR_INVITATIONS, list(kept));
            self.effect("invitesGone", vec![("ids", Jv::Arr(plan.invites_gone))]);
        }
        if let Some(kept) = plan.tasks {
            self.save(&kept);
            for t in &plan.tasks_gone {
                let id = or_undef(t.get("id").cloned());
                self.effect("remove", vec![("id", id.clone())]);
                self.effect("unschedule", vec![("id", id.clone())]);
                if truthy(get(Some(t), "requiresApproval")?) || tasks::is_invited(Some(t))? {
                    self.effect("photos", vec![("id", id)]);
                }
            }
        }
        if let Some(kept) = plan.lists {
            self.save_lists(&kept);
            for id in plan.lists_gone {
                self.effect("listRemove", vec![("id", id)]);
            }
        }
        Ok(())
    }

    /// The weeks my done tasks count in, settled before one of them goes.
    fn freeze_points(&mut self, all: &Jv, me: &Me) -> R<()> {
        let today = self.local_today();
        let done = self.reward_activity(Some(all), me.id, me.own)?;
        self.settle_weeks_always(Some(&done), Some(&today))
    }
}

/// The first day whose record a repeated task keeps: `cut`, or earlier where
/// an open task still counts its days (from its last start on); `None` = all.
fn counted_from(t: &Jv, all: &[Jv], cut: &Jv) -> R<Option<Jv>> {
    let mut from = cut.clone();
    for x in all {
        if is(get(Some(x), "status")?, "done") {
            continue;
        }
        for dep in tasks::dependencies(Some(x))? {
            if truthy(get(Some(&dep), "sourceEventId")?) || !same(get(Some(&dep), "sourceTaskId")?, t.get("id")) {
                continue;
            }
            match day_of(get(Some(&dep), "lastResolvedAt")?) {
                Some(d) if before(Some(&d), &from) => from = d,
                Some(_) => {}
                None => return Ok(None),
            }
        }
    }
    Ok(Some(from))
}

/// The records of a calendar store after the cutoff (`None` = as they were)
/// and those that go.
fn swept(all: &[Jv], id_key: &str, entered: &[&str], cutoff: &Jv) -> R<(Option<Vec<Jv>>, Vec<Jv>)> {
    let (mut kept, mut gone, mut moved) = (Vec::with_capacity(all.len()), Vec::new(), false);
    for rec in all {
        let mut at = None;
        for k in entered {
            at = at.or(day_of(get(Some(rec), k)?));
        }
        // A record without an id cannot be named to the other devices.
        let fate = if truthy(get(Some(rec), id_key)?) { event_fate(rec, at.as_ref(), cutoff)? } else { Fate::Stays };
        match fate {
            Fate::Stays => kept.push(rec.clone()),
            Fate::Goes => gone.push(rec.clone()),
            Fate::From(cut) => {
                let mut o = rec.spread();
                o.set("pastCut", cut);
                kept.push(Jv::Obj(o));
                moved = true;
            }
        }
    }
    let changed = moved || !gone.is_empty();
    Ok((changed.then_some(kept), gone))
}

/// How many entries a list has and when it was last used, when every one is
/// ticked; `None` for one with something open, none at all, or a repeated
/// entry (it opens again).
fn ticked_off(list: &Jv, all: &[Jv], who: &Asker) -> R<Option<(usize, Option<Jv>)>> {
    let id = get(Some(list), "id")?;
    if !truthy(id) || who.held.iter().any(|h| same(Some(h), id)) {
        return Ok(None);
    }
    let mut total = 0;
    let mut last = None;
    let stamp = |v: &Jv, last: Option<Jv>| -> R<Option<Jv>> {
        let mut last = last;
        for k in ["createdAt", "updatedAt", "completedAt", "cancelledAt"] {
            last = later(last, get(Some(v), k)?.filter(|x| day_of(Some(x)).is_some()).cloned());
        }
        for m in member_list(get(Some(v), "invitedMembers")?)? {
            last = later(last, get(Some(&m), "updatedAt")?.filter(|x| day_of(Some(x)).is_some()).cloned());
        }
        Ok(last)
    };
    last = stamp(list, last)?;
    for t in all {
        if !same(get(Some(t), "listId")?, id) {
            continue;
        }
        last = stamp(t, last)?;
        if truthy(get(Some(t), "parentTaskId")?) {
            continue;
        }
        let members = member_list(get(Some(t), "invitedMembers")?)?;
        if truthy(get(Some(t), "recurrence")?) || !is(super::day_rows::row_status(t, t, &members, &who.me)?.as_ref(), "done") {
            return Ok(None);
        }
        total += 1;
    }
    Ok((total > 0).then_some((total, last)))
}

// ── the questions and actions (part `tasks`, names with `past`) ─────────────

type Args<'a> = &'a dyn Fn(&str) -> Option<Jv>;

fn with_asker<T>(g: Args, f: impl FnOnce(&Asker) -> R<T>) -> R<T> {
    let own = super::members::own_of(g("own").as_ref());
    let held = js::iterate_or_empty(g("held").as_ref())?;
    let id = g("myDeviceId");
    f(&Asker { me: Me { id: id.as_ref(), own: &own }, held: &held })
}

pub fn query(s: &mut Session, q: &str, g: Args) -> R<Option<Option<Jv>>> {
    Ok(Some(Some(match q {
        "pastSettings" => {
            let mut o = s.past_setting().spread();
            o.set("choices", Jv::Arr(PERIODS.iter().map(|n| Jv::Num(*n)).collect()));
            Jv::Obj(o)
        }
        "pastValue" => s.past_setting(),
        "pastRows" => with_asker(g, |who| s.past_rows(g("tab").as_ref(), g("invited").as_ref(), g("now").as_ref(), who))?,
        // What a shorter period, or switching on again, would delete at once.
        "pastGoing" => with_asker(g, |who| Ok(s.past_plan(js::to_num(g("months").as_ref()), who)?.counts()))?,
        _ => return Ok(None),
    })))
}

pub fn act(s: &mut Session, q: &str, g: Args) -> R<Option<Option<Jv>>> {
    Ok(Some(match q {
        "pastSet" => Some(s.past_set(g("set").as_ref())),
        "pastApply" => {
            s.past_apply(g("value").as_ref());
            None
        }
        "pastSweep" => Some(with_asker(g, |who| s.past_sweep(who))?),
        _ => return Ok(None),
    }))
}
