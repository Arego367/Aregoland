//! The Alltag home screen widgets' days and month grids (5.56, 697, 2944d,
//! 2944s, Forgejo #58/#63), moved from `src/app/lib/day-widget.ts` (cover
//! 4027, card 5 part 10).
//!
//! Two native Android widgets („Heute", „Monat") cannot read the app's
//! store; the app mirrors a snapshot to them. This part computes what the
//! snapshot says of the days: the rolling days (the „Tage" count of
//! `aregoland_calendar_days_config` cut to 1..7 and one day more than shown,
//! so the widget can roll past midnight without the app), per day in
//! sections like the app's day view (5.37) — the appointments (series and
//! spans per day, today's ended ones out, all-day first, then by start)
//! with the day's birthdays, the free-standing tasks (today the open ones
//! due by today or without a date and the woken snoozes, other days what is
//! due there; a series only its occurrence of that very day; sub-tasks and
//! trigger-locked ones out), one section per list in list order and one for
//! tasks whose list is gone — and the month grids of this month and the
//! next (per cell the first entry's mark and title: appointment, then task,
//! then birthday; titles trimmed and cut to 40, none without names). The
//! widget filter of Settings → Alltag leaves kinds out; without „Namen im
//! Alltag-Widget zeigen" every title is the neutral word (2944d #13).
//!
//! It runs as a question of the tasks' session: the task store, its lists
//! and whether a task is visible are the tasks part's, and what that asks
//! of the platform — the local instant of an appointment's start, the local
//! day of a stamp — comes back as `{need}` as there; the answer is `{ret}`
//! (`fx` when a store was put aside).
//!
//! What stays on the web: the local day and minute of now, the month (the
//! adapter hands them in), whether names may show (the notification switch,
//! a guardian's lock, card 0/2), the section titles and neutral words in the
//! app language, the birthdays Alltag shows (part `birthdays` over card 4's
//! contacts), the theme's colours (the page's CSS), the day and month
//! labels, the weekday names and every start time written in the app
//! language (`Intl`), the widget's sentences, the time stamp, a locked
//! device's empty snapshot and the bridge to the shell.

use crate::doors::keys;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::viewmodel::{Context, CoreError};

use super::js::{self, def, ge, get, gt, le, same, same_value_zero, string, to_num, truthy, undef, R};
use super::tasks::{self, obj, opt_index, Clock, Session};
use super::{arg, events, frame, rrule, span, store};

/// Most days the widget shows (the rolling view itself goes to 31).
const MAX_SHOWN: f64 = 7.0;
const TITLE_CAP: usize = 40;

fn unknown(q: &str) -> CoreError {
    CoreError::Format(format!("day widget question: unknown variant `{q}`"))
}

/// The texts the adapter hands in, in the app language.
struct Texts {
    events: Jv,
    tasks: Jv,
    lists: Jv,
    event: Jv,
    birthday: Jv,
    task: Jv,
    list: Jv,
}

struct W<'s, 'a> {
    s: &'s mut Session<'a>,
    named: bool,
    texts: Texts,
}

/// `x.k` as a value (`undefined` stays `undefined`).
fn val(x: &Jv, k: &str) -> R<Jv> {
    Ok(get(Some(x), k)?.cloned().unwrap_or_else(undef))
}

fn is_str(v: Option<&Jv>, lit: &str) -> bool {
    matches!(def(v), Some(Jv::Str(s)) if js::eq_str(s, lit))
}

/// A day number to `toDateStr`.
fn ymd(day: f64) -> U16 {
    let (y, m, d) = js::civil(day);
    u16s(&format!("{}-{}-{}", js::pad0(&js::num_string(y), 4), js::pad0(&js::num_string(m + 1.0), 2), js::pad0(&js::num_string(d), 2)))
}

/// `s.slice(5)`.
fn mmdd(iso: &[u16]) -> Jv {
    Jv::Str(iso.get(5..).unwrap_or(&[]).to_vec())
}

/// `x.slice(0, 10)` of a stamp (a text or a list; anything else throws).
fn slice10(v: &Jv) -> R<Jv> {
    match v {
        Jv::Str(s) => Ok(Jv::Str(s[..s.len().min(10)].to_vec())),
        Jv::Arr(a) => Ok(Jv::Arr(a[..a.len().min(10)].to_vec())),
        _ => Err(type_error("value.slice is not a function")),
    }
}

/// A `Map` keyed by SameValueZero, in insertion order.
struct Map<V> {
    rows: Vec<(Jv, V)>,
}

impl<V> Map<V> {
    fn new() -> Map<V> {
        Map { rows: Vec::new() }
    }
    fn at(&self, k: &Jv) -> Option<usize> {
        self.rows.iter().position(|(x, _)| same_value_zero(x, k))
    }
    fn get(&self, k: &Jv) -> Option<&V> {
        self.at(k).map(|i| &self.rows[i].1)
    }
}

impl<'s, 'a> W<'s, 'a> {
    /// `nameOr(title, neutral)`.
    fn name_or(&self, title: Jv, neutral: &Jv) -> Jv {
        if self.named {
            title
        } else {
            neutral.clone()
        }
    }

    /// `keepFirst(map, key, title)`.
    fn keep_first(&self, map: &mut Map<Jv>, key: Jv, title: Option<&Jv>) -> R<()> {
        if map.at(&key).is_none() {
            let t = if self.named {
                let s = crate::jsv::text::trim(string(title, "trim")?);
                Jv::Str(s[..s.len().min(TITLE_CAP)].to_vec())
            } else {
                Jv::s("")
            };
            map.rows.push((key, t));
        }
        Ok(())
    }

    // ── the appointments of a day ──────────────────────────────────────────

    /// `eventsForDay(events, iso, hidePastBeforeMin)`: the display copies'
    /// start, duration and title, sorted.
    fn events_for_day(&self, events: &[Jv], iso: &Jv, hide_before: Option<f64>) -> R<Vec<(Jv, Jv, Jv)>> {
        let mut out = Vec::new();
        for ev in events {
            for piece in span::display(Some(ev), Some(iso), Some(iso))? {
                let (start, dur, custom) = display_copy(ev, &piece)?;
                if let Some(now_min) = hide_before {
                    if let Some(d) = duration_minutes(&dur, &custom) {
                        let end = hhmm_minutes(&start)? + d;
                        if end <= now_min {
                            continue;
                        }
                    }
                }
                out.push((start, dur, val(ev, "title")?));
            }
        }
        // `out.sort((a, b) => …)`: all-day first, then `a.startTime.localeCompare(b.startTime)`.
        let mut err: Option<CoreError> = None;
        out.sort_by(|a, b| {
            let (aa, ba) = (is_str(Some(&a.1), "allday"), is_str(Some(&b.1), "allday"));
            if aa && !ba {
                return std::cmp::Ordering::Less;
            }
            if ba && !aa {
                return std::cmp::Ordering::Greater;
            }
            match string(def(Some(&a.0)), "localeCompare") {
                Ok(x) => crate::jsv::text::collate(x, &js::to_str(def(Some(&b.0)))),
                Err(e) => {
                    err.get_or_insert(e);
                    std::cmp::Ordering::Equal
                }
            }
        });
        match err {
            Some(e) => Err(e),
            None => Ok(out),
        }
    }

    // ── the tasks of a day ─────────────────────────────────────────────────

    /// `tasksForDay(iso, todayIso, allTasks, events)`.
    fn tasks_for_day(&mut self, iso: &Jv, today: &Jv, all: &[Jv], events: &Jv) -> R<Vec<Jv>> {
        let is_today = same(Some(iso), Some(today));
        let mut out = Vec::new();
        for t in all {
            if truthy(get(Some(t), "parentTaskId")?) || truthy(get(Some(t), "recurrence")?) {
                continue;
            }
            let status = get(Some(t), "status")?;
            if is_today {
                if is_str(status, "open") {
                    let due = get(Some(t), "dueDate")?;
                    if !truthy(due) || le(due, Some(iso)) {
                        out.push(t.clone());
                    }
                } else if is_str(status, "snoozed") && self.woken(t, iso)? {
                    out.push(t.clone());
                }
            } else if same(get(Some(t), "dueDate")?, Some(iso)) && !is_str(status, "done") {
                out.push(t.clone());
            }
        }
        let masters: Vec<Jv> = super::bookings::filter(all, |t| Ok(!truthy(get(Some(t), "parentTaskId")?)))?;
        for occ in tasks::expand(Some(&Jv::Arr(masters)), Some(iso), Some(iso))? {
            let status = get(Some(&occ), "status")?;
            if is_str(status, "done") {
                continue;
            }
            if is_today && is_str(status, "snoozed") && !self.woken(&occ, iso)? {
                continue;
            }
            out.push(occ);
        }
        let mut kept = Vec::new();
        for t in out {
            let id = get(Some(&t), "id")?;
            let master_id = match tasks::parse_occ(id)? {
                Some((m, _)) => Jv::Str(m),
                None => id.cloned().unwrap_or_else(undef),
            };
            let mut master = t.clone();
            for m in all {
                if same(get(Some(m), "id")?, def(Some(&master_id))) {
                    master = m.clone();
                    break;
                }
            }
            // `isTaskVisible`: without `dependsOn` it is not asked.
            let visible = match get(Some(&master), "dependsOn")? {
                None | Some(Jv::Null) => true,
                Some(_) => self.s.visible(Some(&master), all, iso, Some(events))?,
            };
            if visible {
                kept.push(t);
            }
        }
        Ok(kept)
    }

    /// `t.snoozedUntil && t.snoozedUntil.slice(0, 10) <= iso`.
    fn woken(&self, t: &Jv, iso: &Jv) -> R<bool> {
        let until = get(Some(t), "snoozedUntil")?;
        Ok(match def(until) {
            Some(u) if u.truthy() => le(Some(&slice10(u)?), Some(iso)),
            _ => false,
        })
    }

    // ── one day ────────────────────────────────────────────────────────────

    #[allow(clippy::too_many_arguments)]
    fn day(&mut self, iso: &Jv, today: &Jv, now_min: f64, filter: &Jv, mine: &[Jv], events: &Jv, birthdays: &[Jv], all: &[Jv], lists: &[Jv]) -> R<Jv> {
        let hide_before = if same(Some(iso), Some(today)) { Some(now_min) } else { None };
        let mut items = Vec::new();
        let header = |title: Jv, role: &str| obj(vec![("kind", Jv::s("header")), ("title", title), ("role", Jv::s(role))]);
        if truthy(get(Some(filter), "events")?) {
            let evs = self.events_for_day(mine, iso, hide_before)?;
            let key = mmdd(iso.as_str().unwrap_or(&[]));
            let bdays = super::bookings::filter(birthdays, |b| Ok(same(get(Some(b), "date")?, Some(&key))))?;
            if !evs.is_empty() || !bdays.is_empty() {
                items.push(header(self.texts.events.clone(), "event"));
                for (start, dur, title) in evs {
                    let lead = if is_str(Some(&dur), "allday") { Jv::s("") } else { start };
                    items.push(obj(vec![("kind", Jv::s("event")), ("lead", lead), ("title", self.name_or(title, &self.texts.event))]));
                }
                for b in &bdays {
                    items.push(obj(vec![("kind", Jv::s("birthday")), ("title", self.name_or(val(b, "name")?, &self.texts.birthday))]));
                }
            }
        }
        let day_tasks = self.tasks_for_day(iso, today, all, events)?;
        if truthy(get(Some(filter), "tasks")?) {
            let free = super::bookings::filter(&day_tasks, |t| Ok(!truthy(get(Some(t), "listId")?)))?;
            if !free.is_empty() {
                items.push(header(self.texts.tasks.clone(), "task"));
                for t in &free {
                    items.push(obj(vec![("kind", Jv::s("task")), ("title", self.name_or(val(t, "title")?, &self.texts.task))]));
                }
            }
        }
        if truthy(get(Some(filter), "lists")?) {
            let mut by_list: Map<Vec<Jv>> = Map::new();
            for t in &day_tasks {
                let lid = get(Some(t), "listId")?;
                if !truthy(lid) {
                    continue;
                }
                let lid = lid.cloned().unwrap();
                match by_list.at(&lid) {
                    Some(i) => by_list.rows[i].1.push(t.clone()),
                    None => by_list.rows.push((lid, vec![t.clone()])),
                }
            }
            let mut covered: Vec<Jv> = Vec::new();
            for l in lists {
                let id = val(l, "id")?;
                let Some(ts) = by_list.get(&id).filter(|ts| !ts.is_empty()) else { continue };
                covered.push(id);
                items.push(header(self.name_or(val(l, "title")?, &self.texts.list), "list"));
                for t in ts {
                    items.push(obj(vec![("kind", Jv::s("list")), ("title", self.name_or(val(t, "title")?, &self.texts.task))]));
                }
            }
            let mut orphaned = Vec::new();
            for (lid, ts) in &by_list.rows {
                if !covered.iter().any(|c| same_value_zero(c, lid)) {
                    orphaned.extend(ts.iter().cloned());
                }
            }
            if !orphaned.is_empty() {
                items.push(header(self.texts.lists.clone(), "list"));
                for t in &orphaned {
                    items.push(obj(vec![("kind", Jv::s("list")), ("title", self.name_or(val(t, "title")?, &self.texts.task))]));
                }
            }
        }
        Ok(obj(vec![("date", iso.clone()), ("items", Jv::Arr(items))]))
    }

    // ── a month grid ───────────────────────────────────────────────────────

    #[allow(clippy::too_many_arguments)]
    fn month(&mut self, year: f64, month: f64, filter: &Jv, mine: &[Jv], birthdays: &[Jv], all: &[Jv]) -> R<Jv> {
        let first = js::make_day(year, month, 1.0);
        let last = js::make_day(year, month + 1.0, 0.0);
        let (start, end) = (Jv::Str(ymd(first)), Jv::Str(ymd(last)));
        let mut event_titles: Map<Jv> = Map::new();
        if truthy(get(Some(filter), "events")?) {
            for ev in mine {
                for d in span::dates_in_range(Some(ev), Some(&start), Some(&end))? {
                    self.keep_first(&mut event_titles, d, get(Some(ev), "title")?)?;
                }
            }
        }
        let (want_tasks, want_lists) = (truthy(get(Some(filter), "tasks")?), truthy(get(Some(filter), "lists")?));
        let mut task_titles: Map<Jv> = Map::new();
        if want_tasks || want_lists {
            for t in all {
                if is_str(get(Some(t), "status")?, "done") {
                    continue;
                }
                if if truthy(get(Some(t), "listId")?) { !want_lists } else { !want_tasks } {
                    continue;
                }
                let (rule, due) = (get(Some(t), "recurrence")?, get(Some(t), "dueDate")?);
                if truthy(rule) && truthy(due) {
                    for d in rrule::expand(due, rule, Some(&start), Some(&end), None)? {
                        // A ticked occurrence is done — no mark (Forgejo #63).
                        let done = opt_index(get(Some(t), "completedDates")?, &js::text(d.as_str().unwrap_or(&[])))?;
                        let done = match done {
                            None | Some(Jv::Null) => Jv::Num(0.0),
                            Some(v) => v,
                        };
                        if gt(Some(&done), Some(&Jv::Num(0.0))) {
                            continue;
                        }
                        self.keep_first(&mut task_titles, d, get(Some(t), "title")?)?;
                    }
                } else if truthy(due) && ge(due, Some(&start)) && le(due, Some(&end)) {
                    self.keep_first(&mut task_titles, due.cloned().unwrap(), get(Some(t), "title")?)?;
                }
            }
        }
        let mut birthday_titles: Map<Jv> = Map::new();
        if truthy(get(Some(filter), "events")?) {
            for b in birthdays {
                let key = val(b, "date")?;
                self.keep_first(&mut birthday_titles, key, get(Some(b), "name")?)?;
            }
        }
        let pad = (first + 3.0).rem_euclid(7.0) as usize;
        let count = js::civil(last).2 as usize;
        let mut cells = Vec::new();
        for _ in 0..pad {
            cells.push(obj(vec![("day", Jv::Num(0.0))]));
        }
        for i in 0..count {
            let n = first + i as f64;
            let iso = ymd(n);
            let key = Jv::Str(iso.clone());
            let (mut mark, mut title) = ("", Jv::s(""));
            if let Some(t) = event_titles.get(&key) {
                (mark, title) = ("event", t.clone());
            } else if let Some(t) = task_titles.get(&key) {
                (mark, title) = ("task", t.clone());
            } else if let Some(t) = birthday_titles.get(&mmdd(&iso)) {
                (mark, title) = ("birthday", t.clone());
            }
            cells.push(obj(vec![("day", Jv::Num(js::civil(n).2)), ("iso", Jv::Str(iso)), ("mark", Jv::s(mark)), ("title", title)]));
        }
        while cells.len() % 7 != 0 {
            cells.push(obj(vec![("day", Jv::Num(0.0))]));
        }
        Ok(obj(vec![("year", Jv::Num(year)), ("month", Jv::Num(month)), ("cells", Jv::Arr(cells))]))
    }
}

/// `displayCopy(ev, seg, patch)` of one piece: the copy's startTime,
/// duration and customDurationMinutes.
fn display_copy(ev: &Jv, piece: &Jv) -> R<(Jv, Jv, Jv)> {
    let patch = match piece {
        Jv::Arr(p) => p.get(1).cloned().unwrap_or(Jv::Null),
        _ => Jv::Null,
    };
    let (mut start, mut dur, mut custom) = (val(ev, "startTime")?, val(ev, "duration")?, val(ev, "customDurationMinutes")?);
    if let Jv::Obj(p) = &patch {
        if p.get("allDay").is_none() {
            start = def(p.get("startTime")).cloned().unwrap_or_else(undef);
            // `...patch.dur`: its own members replace the appointment's.
            if let Some(Jv::Obj(d)) = def(p.get("dur")) {
                if let Some(x) = d.get("duration") {
                    dur = x.clone();
                }
                if let Some(x) = d.get("customDurationMinutes") {
                    custom = x.clone();
                }
            }
        }
    }
    Ok((start, dur, custom))
}

/// `eventDurationMinutes(ev)`: `None` = current all day.
fn duration_minutes(dur: &Jv, custom: &Jv) -> Option<f64> {
    let d = def(Some(dur));
    if is_str(d, "allday") {
        return None;
    }
    for (lit, n) in [("15min", 15.0), ("30min", 30.0), ("1h", 60.0), ("2h", 120.0)] {
        if is_str(d, lit) {
            return Some(n);
        }
    }
    if is_str(d, "custom") {
        // Without the minutes rather not hidden (it may still run).
        return match def(Some(custom)) {
            None | Some(Jv::Null) => None,
            Some(c) => Some(js::max(0.0, to_num(Some(c)))),
        };
    }
    Some(0.0)
}

/// `hhmmToMinutes(hhmm)`: `[h, m] = split(':').map(parseInt)`; a NaN hour
/// or minute is 0, a missing minute makes NaN.
fn hhmm_minutes(start: &Jv) -> R<f64> {
    let parts: Vec<f64> = js::split(string(def(Some(start)), "split")?, b':' as u16).iter().map(|p| js::parse_int(p)).collect();
    let h = parts.first().copied().unwrap_or(f64::NAN);
    let m = parts.get(1).copied();
    if h.is_nan() || m.is_some_and(f64::is_nan) {
        return Ok(0.0);
    }
    Ok(match m {
        Some(m) => h * 60.0 + m,
        None => f64::NAN,
    })
}

/// `loadDaysConfig()` of the widget: `{...DEFAULT, ...JSON.parse(raw)}` past
/// the shelf — the count and the weekdays as stored.
fn days_config(cx: &Context) -> (Jv, Jv) {
    let default = || (Jv::Num(3.0), Jv::Arr((0..7).map(|d| Jv::Num(d as f64)).collect()));
    let Some(raw) = store::committed(cx, &keys::AREGOLAND_CALENDAR_DAYS_CONFIG).filter(|t| !t.is_empty()) else { return default() };
    let (mut count, mut days) = default();
    if let Some(Jv::Obj(o)) = Jv::parse(&raw) {
        if let Some(c) = o.get("count") {
            count = c.clone();
        }
        if let Some(d) = o.get("selectedDays") {
            days = d.clone();
        }
    }
    (count, days)
}

/// The snapshot's days and month grids (`buildSnapshot()` without what only
/// the web makes).
fn snapshot(w: &mut W, cx: &Context, a: &Jv) -> R<Jv> {
    let g = |n: &str| arg(a, n);
    let events = events::load(cx);
    // Only for others (5.66, 3336): not my time, no row in the widget.
    let mine = super::bookings::filter(&events, |ev| events::in_my_calendar(Some(ev)))?;
    let birthdays = js::iterate_or_empty(g("birthdays"))?;
    let all = w.s.load()?;
    let lists = w.s.lists_full()?;
    let (count, selected) = days_config(cx);
    let filter = frame::widget_filter(cx);
    let today = g("today").cloned().unwrap_or_else(undef);
    let now_min = to_num(g("nowMin"));
    // `Math.max(1, Math.min(7, config.count || 1))`.
    let count = js::max(1.0, js::min(MAX_SHOWN, to_num(Some(if truthy(Some(&count)) { &count } else { &Jv::Num(1.0) }))));
    let rolling = frame::rolling(Some(&today), Some(&Jv::Num(count + 1.0)), Some(&selected), false);
    let events_jv = Jv::Arr(events.clone());
    let mut days = Vec::new();
    for iso in &rolling {
        days.push(w.day(iso, &today, now_min, &filter, &mine, &events_jv, &birthdays, &all, &lists)?);
    }
    let (year, month) = (to_num(g("year")), to_num(g("month")));
    let this_month = w.month(year, month, &filter, &mine, &birthdays, &all)?;
    let (ny, nm, _) = js::civil(js::make_day(year, month + 1.0, 1.0));
    let next_month = w.month(ny, nm, &filter, &mine, &birthdays, &all)?;
    Ok(obj(vec![("showDays", Jv::Num(count)), ("days", Jv::Arr(days)), ("month", this_month), ("nextMonth", next_month)]))
}

/// The question of part `widget`: `snapshot` — `{ret}`, or `{need}` while
/// the tasks' session asks the platform.
pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    if q != "snapshot" {
        return Err(unknown(q));
    }
    let g = |n: &str| arg(a, n);
    let mut s = Session::new(cx, Clock::read(g("clock")));
    s.today = g("today").cloned();
    s.local_today = g("today").cloned();
    let t = |k: &str| -> R<Jv> { Ok(get(g("texts"), k)?.cloned().unwrap_or_else(undef)) };
    let texts = Texts { events: t("events")?, tasks: t("tasks")?, lists: t("lists")?, event: t("neutralEvent")?, birthday: t("neutralBirthday")?, task: t("neutralTask")?, list: t("neutralList")? };
    let named = truthy(g("named"));
    let mut w = W { s: &mut s, named, texts };
    let ret = snapshot(&mut w, cx, a)?;
    // What the snapshot carries is JSON: a member holding `undefined` is left
    // out, a number JSON has no word for is `null` (the shell reads the text).
    let ret = store::stringify(&ret).and_then(|t| Jv::parse(&t));
    if s.clock.need.is_empty() {
        s.commit();
    }
    Ok(Some(tasks::finish(&s, Ok(ret), false)))
}
