//! The reminder plan's rules (card 5 5.7, 5.10.3, 5.36, 5.47, 5.66, 1108c,
//! 2944d, 3300f, 3412), moved from `src/app/lib/reminder-scheduler.ts`,
//! `reminder-store.ts`, `reminder-runner.ts`, `reminder-sync.ts` and
//! `reminder-units.ts` (cover 4021).
//!
//! **The planners** answer what a source puts into the plan: an appointment
//! (each occurrence and each day of a span in the 60-day horizon, all-day at
//! 09:00, „1 Tag vorher" at the same wall-clock time of the day before, only
//! what is still ahead, nothing for an organiser who does not attend), a
//! birthday (its next occurrence at 09:00 with the lead times of Settings →
//! Alltag, 29 February on the 28th in a common year), a time block (on each
//! of its weekdays the next day within 14 that really reminds — the block
//! standing in the window that day, a substitute with its own reminders),
//! a task's daily nudge (7 days at 11:00, only while MY state is open, not
//! before a snooze) and a task's reminders (each occurrence at its time,
//! done and snoozed days skipped). Each answers `{removeIds,
//! removePrefixes, put, keepDueAt}`: the set under the source's ids and
//! prefixes is replaced, and what is due by then stays (the runner has not
//! shown it yet). A `put` entry is `{eventId, fireAt, msg}` — the text's
//! structure; its words in the app's language are the web's (`reminder-text.ts`).
//!
//! **Local time.** A reminder lies at a wall-clock time; the platform hands in
//! its zone as a table (`zone`: `[utcMs, minutes east]` from an instant on,
//! `local-zone.ts`), and [`Zone`] does what the engine's `Date` does: the local
//! fields of an instant, and a wall-clock time back to an instant — a time the
//! clock skipped or repeated is read with the offset from before the change
//! (ECMA-262 LocalTZA, as V8 reads it). Outside the table the nearest row's
//! offset holds.
//!
//! **The plan's own rules**: which entries a change removes (ids, prefixes,
//! what is due by its original time stays), a deferral to the end of a quiet
//! period, what is pruned, what is due now, whose plan it is; and the forms
//! that leave the plan: the shell's entries (titles only when allowed, the
//! nearest first, at most 500), the server's times (an opaque hash and the
//! instant, only within the window, at most 500) and whether a set goes out.
//!
//! What stays on the web: the plan's IndexedDB (the service worker reads the
//! same database), the timers (the runner's 30 s round, the replan's check,
//! the sync's pacing), the words, the quiet periods' end (`reminder-quiet.ts`
//! — the service worker, which has no core, needs it too), where a tap leads
//! (`notification-target.ts`, the same), the signed request and its answers.

use crate::crypto::{b64url, sha256};
use crate::js::JsObject;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::viewmodel::{Context, CoreError};

use super::js::{self, def, get, gt, iterate_or_empty, le, lt, num_string, or_undef, same, string, str_to_num, to_num, to_str, truthy, upper};
use super::members::{member_on, own_member_index};
use super::task_together::{first_done, one_enough};
use super::rrule;
use super::span;
use super::tasks::{entries, index, js_add, obj, opt_index, spread_or_empty};

type R<T> = Result<T, CoreError>;

const MS_PER_DAY: f64 = 86_400_000.0;
const MS_PER_MIN: f64 = 60_000.0;

const EVENT_HORIZON_DAYS: f64 = 60.0;
const TASK_HORIZON_DAYS: f64 = 60.0;
const ALLDAY_ANCHOR_HOUR: f64 = 9.0;
const BIRTHDAY_HOUR: f64 = 9.0;
const NUDGE_HOUR: f64 = 11.0;
const NUDGE_DAYS: i32 = 7;
const BLOCK_DAYS: i32 = 14;
const TASK_ANCHOR_HOUR: f64 = 9.0;
/// The runner's catch-up: older than a day is taken out unshown.
const CATCH_UP_MS: f64 = MS_PER_DAY;
/// The sync's window: just past (tick latency) to 90 days ahead.
const PAST_GRACE_MS: f64 = 60_000.0;
const SYNC_HORIZON_MS: f64 = 90.0 * MS_PER_DAY;
const MAX_REMINDERS: usize = 500;
const RESEND_UNCHANGED_AFTER_MS: f64 = 6.0 * 3_600_000.0;
/// What a cancelled lesson's notice waits: half a second for the runner.
const CANCEL_LEAD_MS: f64 = 500.0;

const ACTIVE_PRESETS: [&str; 5] = ["10min", "30min", "1h", "1day", "custom"];

// ── the device's zone ───────────────────────────────────────────────────────

/// The offsets the platform measured: from which instant which offset holds.
pub struct Zone {
    rows: Vec<(f64, f64)>,
}

impl Zone {
    /// `[[utcMs, minutes east], …]`; rows that are no two finite numbers are
    /// left out; an empty table is UTC.
    pub fn read(v: Option<&Jv>) -> Zone {
        let mut rows = Vec::new();
        if let Some(Jv::Arr(a)) = def(v) {
            for r in a {
                if let Jv::Arr(p) = r {
                    if let (Some(Jv::Num(t)), Some(Jv::Num(o))) = (p.first(), p.get(1)) {
                        if t.is_finite() && o.is_finite() {
                            rows.push((*t, *o * MS_PER_MIN));
                        }
                    }
                }
            }
        }
        rows.sort_by(|a, b| a.0.total_cmp(&b.0));
        Zone { rows }
    }

    /// The offset (ms) at the instant `t` — LocalTZA(t, true).
    fn offset_at(&self, t: f64) -> f64 {
        let mut off = self.rows.first().map_or(0.0, |r| r.1);
        for &(from, o) in &self.rows {
            if from <= t {
                off = o;
            } else {
                break;
            }
        }
        off
    }

    /// LocalTime(t).
    fn local(&self, t: f64) -> f64 {
        t + self.offset_at(t)
    }

    /// LocalTime(t) for the other parts (the .ics reader's UTC times).
    pub(super) fn local_ms(&self, t: f64) -> f64 {
        self.local(t)
    }

    /// UTC(l): a local time back to an instant; a skipped or repeated local
    /// time takes the offset from before the change.
    fn utc(&self, l: f64) -> f64 {
        if !l.is_finite() {
            return f64::NAN;
        }
        let n = self.rows.len();
        if n == 0 {
            return l;
        }
        let start = |i: usize| if i == 0 { f64::NEG_INFINITY } else { self.rows[i].0 + self.rows[i].1 };
        let end = |i: usize| if i + 1 == n { f64::INFINITY } else { self.rows[i + 1].0 + self.rows[i].1 };
        for i in 0..n {
            if start(i) <= l && l < end(i) {
                return l - self.rows[i].1;
            }
        }
        // A skipped time: the segment it fell out of.
        for i in 0..n {
            if end(i) <= l && (i + 1 == n || l < start(i + 1)) {
                return l - self.rows[i].1;
            }
        }
        l - self.rows[n - 1].1
    }
}

fn time_clip(t: f64) -> f64 {
    if !t.is_finite() || t.abs() > 8.64e15 {
        f64::NAN
    } else {
        t + 0.0
    }
}

fn to_int(x: f64) -> f64 {
    if x.is_nan() {
        0.0
    } else {
        x.trunc()
    }
}

/// ECMA-262 MakeTime.
fn make_time(h: f64, m: f64, s: f64, ms: f64) -> f64 {
    if !h.is_finite() || !m.is_finite() || !s.is_finite() || !ms.is_finite() {
        return f64::NAN;
    }
    to_int(h) * 3_600_000.0 + to_int(m) * MS_PER_MIN + to_int(s) * 1000.0 + to_int(ms)
}

/// The local fields of an instant, as a `Date`'s getters read them.
#[derive(Clone, Copy)]
struct Fields {
    year: f64,
    month: f64,
    date: f64,
    /// Milliseconds into the local day.
    within: f64,
    /// `getDay()`: 0 = Sunday.
    weekday: f64,
}

/// A `Date` on the device's zone: its instant and the setters this code uses.
#[derive(Clone, Copy)]
struct LDate<'z> {
    zone: &'z Zone,
    t: f64,
}

impl<'z> LDate<'z> {
    fn at(zone: &'z Zone, t: f64) -> LDate<'z> {
        LDate { zone, t: time_clip(t) }
    }

    /// `new Date(y, m, d, h, min)` — local fields to an instant.
    fn local(zone: &'z Zone, y: f64, m: f64, d: f64, h: f64, min: f64) -> LDate<'z> {
        let day = js::make_day(y, m, d);
        let l = day * MS_PER_DAY + make_time(h, min, 0.0, 0.0);
        LDate::at(zone, zone.utc(l))
    }

    fn fields(&self) -> Option<Fields> {
        if self.t.is_nan() {
            return None;
        }
        let l = self.zone.local(self.t);
        let day = (l / MS_PER_DAY).floor();
        let (year, month, date) = js::civil(day);
        Some(Fields { year, month, date, within: l - day * MS_PER_DAY, weekday: (day + 4.0).rem_euclid(7.0) })
    }

    /// The instant of local `day` (a day number) at `within` ms.
    fn set_local(&mut self, day: f64, within: f64) {
        self.t = time_clip(self.zone.utc(day * MS_PER_DAY + within));
    }

    /// `setDate(n)`.
    fn set_date(&mut self, n: f64) {
        let Some(f) = self.fields() else { return };
        self.set_local(js::make_day(f.year, f.month, n), f.within);
    }

    /// `setMonth(m)`.
    fn set_month(&mut self, m: f64) {
        let Some(f) = self.fields() else { return };
        self.set_local(js::make_day(f.year, m, f.date), f.within);
    }

    /// `setHours(h, min, 0, 0)`.
    fn set_hours(&mut self, h: f64, min: f64) {
        let Some(f) = self.fields() else { return };
        self.set_local(js::make_day(f.year, f.month, f.date), make_time(h, min, 0.0, 0.0));
    }

    fn get_date(&self) -> f64 {
        self.fields().map_or(f64::NAN, |f| f.date)
    }

    fn get_day(&self) -> f64 {
        self.fields().map_or(f64::NAN, |f| f.weekday)
    }

    fn full_year(&self) -> f64 {
        self.fields().map_or(f64::NAN, |f| f.year)
    }

    /// `toDateStr(d)`: `${getFullYear()}-${pad2(month)}-${pad2(date)}`.
    fn date_str(&self) -> U16 {
        let (y, m, d) = self.fields().map_or((f64::NAN, f64::NAN, f64::NAN), |f| (f.year, f.month + 1.0, f.date));
        u16s(&format!("{}-{}-{}", num_string(y), pad2(m), pad2(d)))
    }
}

/// `birthdayReminderDate(birthday, rule)` (`calendar-birthdays.ts`) on the
/// device's zone: the birthday's local day and minute, then so many days,
/// weeks or calendar months back — a month back from the 31st is the last
/// day of the shorter month. Also part `birthdays` (4027).
pub(super) fn birthday_reminder_at(zone: &Zone, t: f64, rule: Option<&Jv>) -> R<f64> {
    let occ = LDate::at(zone, t);
    let f = occ.fields();
    let (y, mo, d, h, mi) = f.map_or((f64::NAN, f64::NAN, f64::NAN, f64::NAN, f64::NAN), |f| (f.year, f.month, f.date, (f.within / 3_600_000.0).floor(), ((f.within % 3_600_000.0) / MS_PER_MIN).floor()));
    let mut at = LDate::local(zone, y, mo, d, h, mi);
    let unit = get(rule, "unit")?;
    let count = get(rule, "count")?;
    if strict_is(unit, "days") {
        at.set_date(minus(at.get_date(), count));
    } else if strict_is(unit, "weeks") {
        at.set_date(at.get_date() - to_num(count) * 7.0);
    } else {
        let day = at.get_date();
        at.set_date(1.0);
        let month = at.fields().map_or(f64::NAN, |f| f.month);
        at.set_month(minus(month, count));
        let last = at.fields().map_or(f64::NAN, |f| {
            let end = LDate::local(zone, f.year, f.month + 1.0, 0.0, 0.0, 0.0);
            end.get_date()
        });
        at.set_date(js::min(day, last));
    }
    Ok(at.t)
}

/// `n < 10 ? `0${n}` : `${n}``.
fn pad2(n: f64) -> String {
    if n < 10.0 {
        format!("0{}", num_string(n))
    } else {
        num_string(n)
    }
}

/// `parseDate(s)`: `s.split("-").map(Number)` → `new Date(y, m - 1, d)`.
fn parse_date<'z>(zone: &'z Zone, s: Option<&Jv>) -> R<LDate<'z>> {
    let st = string(s, "split")?;
    let parts = js::split(st, b'-' as u16);
    let n = |i: usize| parts.get(i).map_or(f64::NAN, |p| str_to_num(p));
    Ok(LDate::local(zone, n(0), n(1) - 1.0, n(2), 0.0, 0.0))
}

/// `minToHHMM(min)`.
fn min_to_hhmm(min: f64) -> U16 {
    let m = ((js::round(min) % 1440.0) + 1440.0) % 1440.0;
    u16s(&format!("{}:{}", pad2((m / 60.0).floor()), pad2(m % 60.0)))
}

// ── values ──────────────────────────────────────────────────────────────────

fn s_of(parts: &[&[u16]]) -> Jv {
    Jv::Str(parts.concat())
}

fn text(v: Option<&Jv>) -> U16 {
    to_str(v)
}

fn strict_is(v: Option<&Jv>, lit: &str) -> bool {
    matches!(def(v), Some(Jv::Str(s)) if js::eq_str(s, lit))
}

fn is_num(v: Option<&Jv>) -> bool {
    matches!(def(v), Some(Jv::Num(_)))
}

fn num(v: Option<&Jv>) -> f64 {
    match def(v) {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

/// `v.length` of an array or a string; `undefined` of anything else.
fn length(v: Option<&Jv>) -> Option<Jv> {
    match def(v) {
        Some(Jv::Arr(a)) => Some(Jv::Num(a.len() as f64)),
        Some(Jv::Str(s)) => Some(Jv::Num(s.len() as f64)),
        Some(Jv::Obj(o)) => def(o.get("length")).cloned(),
        _ => None,
    }
}

/// An array this code iterates with `for … of` / `.some` / `.flatMap`.
fn list<'a>(v: Option<&'a Jv>, what: &str) -> R<&'a [Jv]> {
    match def(v) {
        Some(Jv::Arr(a)) => Ok(a),
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{what}')"))),
        Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{what}')"))),
        Some(_) => Err(type_error(&format!("value.{what} is not a function"))),
    }
}

fn is_active(preset: Option<&Jv>) -> bool {
    matches!(def(preset), Some(Jv::Str(s)) if ACTIVE_PRESETS.iter().any(|p| js::eq_str(s, p)))
}

/// `a - b` as numbers.
fn minus(a: f64, b: Option<&Jv>) -> f64 {
    a - to_num(b)
}

/// A plan entry: `{eventId, fireAt, msg}`.
fn entry(event_id: Jv, fire_at: f64, msg: Jv) -> Jv {
    obj(vec![("eventId", event_id), ("fireAt", Jv::Num(fire_at)), ("msg", msg)])
}

/// `{removeIds, removePrefixes, put, keepDueAt?}`.
fn change(remove_ids: Vec<Jv>, prefixes: Vec<Jv>, put: Vec<Jv>, keep_due_at: Option<f64>, extra: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    o.set("removeIds", Jv::Arr(remove_ids));
    o.set("removePrefixes", Jv::Arr(prefixes));
    o.set("put", Jv::Arr(put));
    if let Some(k) = keep_due_at {
        o.set("keepDueAt", Jv::Num(k));
    }
    for (k, v) in extra {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `fireAtBefore(start, days, minutes)`: days in calendar days at the same
/// wall-clock time, minutes in real time.
fn fire_before(start: LDate, days: f64, minutes: f64) -> f64 {
    let mut d = start;
    if days != 0.0 {
        d.set_date(d.get_date() - days);
    }
    d.t - minutes * MS_PER_MIN
}

/// `x || 15` of an „Eigene" lead time.
fn custom_minutes(v: Option<&Jv>) -> f64 {
    if truthy(v) {
        to_num(v)
    } else {
        15.0
    }
}

// ── the planners ────────────────────────────────────────────────────────────

/// `myTaskStatus(…) === null`: I do not take part, or my state is `null`.
fn taking_part(s: Option<Option<Jv>>) -> Option<Option<Jv>> {
    match s {
        None | Some(Some(Jv::Null)) => None,
        x => x,
    }
}

/// `reminderMinuteOfDay(r)`.
pub(crate) fn minute_of_day(r: Option<&Jv>) -> R<f64> {
    let at = get(r, "atMinutes")?;
    if let Some(Jv::Num(n)) = def(at) {
        if n.is_finite() {
            return Ok(js::max(0.0, js::min(1439.0, n.floor())));
        }
    }
    let off = match def(get(r, "offsetMinutes")?) {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(x) => x.clone(),
    };
    Ok(js::max(0.0, js::min(1439.0, TASK_ANCHOR_HOUR * 60.0 - to_num(Some(&off)))))
}

struct Planner<'a> {
    zone: Zone,
    now: f64,
    args: &'a Jv,
}

impl<'a> Planner<'a> {
    fn new(cx: &Context, a: &'a Jv) -> Planner<'a> {
        Planner { zone: Zone::read(a.get("zone")), now: cx.clock.now() as f64, args: a }
    }

    fn arg(&self, k: &str) -> Option<&'a Jv> {
        def(self.args.get(k))
    }

    fn now_date(&self) -> LDate<'_> {
        LDate::at(&self.zone, self.now)
    }

    /// `toDateStr(today)` and `toDateStr(today + n days)`.
    fn today_and(&self, days: f64) -> (U16, U16) {
        let today = self.now_date();
        let mut end = today;
        end.set_date(today.get_date() + days);
        (today.date_str(), end.date_str())
    }

    // ── appointments ────────────────────────────────────────────────────────

    /// `scheduleReminder(ev)`.
    fn event(&self) -> R<Jv> {
        let ev = self.arg("ev");
        let id = get(ev, "id")?.cloned();
        if reserved_event_id(&text(id.as_ref())) {
            return Ok(refused());
        }
        let remove_ids = vec![or_undef(id.clone())];
        let prefixes = vec![s_of(&[&text(id.as_ref()), &u16s(":")])];
        let keep = Some(self.now);
        if matches!(def(get(ev, "organizerAttending")?), Some(Jv::Bool(false))) {
            return Ok(change(remove_ids, prefixes, Vec::new(), keep, Vec::new()));
        }
        let own = get(ev, "reminders")?;
        let reminders: Vec<Jv> = if truthy(own) && gt(length(own).as_ref(), Some(&Jv::Num(0.0))) {
            list(own, "some")?.to_vec()
        } else if is_active(get(ev, "reminder")?) {
            vec![obj(vec![("preset", or_undef(get(ev, "reminder")?.cloned())), ("customMinutes", or_undef(get(ev, "customReminderMinutes")?.cloned()))])]
        } else {
            Vec::new()
        };
        let mut any = false;
        for r in &reminders {
            if is_active(get(Some(r), "preset")?) {
                any = true;
                break;
            }
        }
        let mut put = Vec::new();
        let mut extra = Vec::new();
        if any {
            let allday = strict_is(get(ev, "duration")?, "allday");
            let (from, to) = self.today_and(EVENT_HORIZON_DAYS);
            let segs = span::expand_segments(ev, Some(&Jv::Str(from)), Some(&Jv::Str(to)))?;
            let starts: Vec<&span::Seg> = segs.iter().filter(|s| allday || s.starts_here).collect();
            let multi = truthy(get(ev, "rrule")?) || starts.len() > 1;
            let title = or_undef(get(ev, "title")?.cloned());
            for seg in starts {
                let mut at = parse_date(&self.zone, seg.date.as_ref())?;
                if allday {
                    at.set_hours(ALLDAY_ANCHOR_HOUR, 0.0);
                } else {
                    at.set_hours(0.0, seg.start_min);
                }
                let msg = if allday {
                    obj(vec![("k", Jv::s("event")), ("title", title.clone()), ("allday", Jv::Bool(true))])
                } else {
                    obj(vec![("k", Jv::s("event")), ("title", title.clone()), ("allday", Jv::Bool(false)), ("time", Jv::Str(min_to_hhmm(seg.start_min)))])
                };
                for (i, r) in reminders.iter().enumerate() {
                    let preset = get(Some(r), "preset")?;
                    if !is_active(preset) {
                        continue;
                    }
                    let fire = if strict_is(preset, "1day") {
                        fire_before(at, 1.0, 0.0)
                    } else {
                        let minutes = match def(preset) {
                            Some(p) if p.is_str("10min") => 10.0,
                            Some(p) if p.is_str("30min") => 30.0,
                            Some(p) if p.is_str("1h") => 60.0,
                            Some(p) if p.is_str("custom") => custom_minutes(get(Some(r), "customMinutes")?),
                            _ => 0.0,
                        };
                        fire_before(at, 0.0, minutes)
                    };
                    if fire <= self.now {
                        continue;
                    }
                    let idx = u16s(&format!(":r{i}"));
                    let rid = if multi {
                        s_of(&[&text(id.as_ref()), &u16s(":"), &text(seg.date.as_ref()), &idx])
                    } else if reminders.len() == 1 {
                        or_undef(id.clone())
                    } else {
                        s_of(&[&text(id.as_ref()), &idx])
                    };
                    put.push(entry(rid, fire, msg.clone()));
                }
            }
            extra.push(("noted", Jv::Num(put.len() as f64)));
        }
        Ok(change(remove_ids, prefixes, put, keep, extra))
    }

    // ── birthdays ───────────────────────────────────────────────────────────

    /// `birthdayDateInYear(mmdd, year)` → the occurrence at 09:00, or none.
    fn birthday_at(&self, mmdd: Option<&Jv>, year: f64) -> R<Option<LDate<'_>>> {
        let st = string(mmdd, "split")?;
        let parts = js::split(st, b'-' as u16);
        let n = |i: usize| parts.get(i).map_or(f64::NAN, |p| js::parse_int(p));
        let (mm, dd) = (n(0), n(1));
        let int = |x: f64| x.is_finite() && x.trunc() == x;
        if !int(dd) || !int(mm) || !(1.0..=12.0).contains(&mm) || dd < 1.0 {
            return Ok(None);
        }
        let days_in = if mm == 2.0 { 29.0 } else if [4.0, 6.0, 9.0, 11.0].contains(&mm) { 30.0 } else { 31.0 };
        if dd > days_in {
            return Ok(None);
        }
        let leap = (year % 4.0 == 0.0 && year % 100.0 != 0.0) || year % 400.0 == 0.0;
        let day = if mm == 2.0 && dd == 29.0 && !leap { 28.0 } else { dd };
        // `${year padded}-${mm}-${day}` read back by parseDate.
        let mut at = LDate::local(&self.zone, year, mm - 1.0, day, 0.0, 0.0);
        at.set_hours(BIRTHDAY_HOUR, 0.0);
        Ok(Some(at))
    }

    /// `birthdayReminderDate(occ, rule)`.
    fn birthday_rule(&self, occ: LDate, rule: Option<&Jv>) -> R<f64> {
        birthday_reminder_at(&self.zone, occ.t, rule)
    }

    fn birthday_plan(&self, bd: Option<&Jv>, rules: &[Jv]) -> R<Vec<Jv>> {
        let mut put = Vec::new();
        let date = get(bd, "date")?;
        let mut year = self.now_date().full_year();
        let mut occ = self.birthday_at(date, year)?;
        if occ.is_some_and(|o| o.t <= self.now) {
            year += 1.0;
            occ = self.birthday_at(date, year)?;
        }
        let Some(occ) = occ else { return Ok(put) };
        if rules.is_empty() {
            return Ok(put);
        }
        let mut msg = JsObject::new();
        msg.set("k", Jv::s("birthday"));
        msg.set("name", or_undef(get(bd, "name")?.cloned()));
        msg.set("date", or_undef(date.cloned()));
        let born = get(bd, "year")?;
        if truthy(born) {
            msg.set("age", Jv::Num(minus(year, born)));
        }
        let msg = Jv::Obj(msg);
        let id = text(get(bd, "id")?);
        for (i, rule) in rules.iter().enumerate() {
            let fire = self.birthday_rule(occ, Some(rule))?;
            if fire <= self.now {
                continue;
            }
            put.push(entry(s_of(&[&u16s("birthday:"), &id, &u16s(&format!(":{}:r{i}", num_string(year)))]), fire, msg.clone()));
        }
        Ok(put)
    }

    fn rules(&self) -> R<&'a [Jv]> {
        list(self.arg("rules"), "length")
    }

    /// `replanAllBirthdayReminders(birthdays, rules)`.
    fn birthdays(&self) -> R<Jv> {
        let rules = self.rules()?;
        let mut put = Vec::new();
        for bd in list(self.arg("birthdays"), "flatMap")? {
            put.extend(self.birthday_plan(Some(bd), rules)?);
        }
        let n = put.len() as f64;
        Ok(change(Vec::new(), vec![Jv::s("birthday:")], put, Some(self.now), vec![("noted", Jv::Num(n))]))
    }

    /// `scheduleBirthdayReminder(bd, rules)`.
    fn birthday(&self) -> R<Jv> {
        let bd = self.arg("bd");
        let prefix = s_of(&[&u16s("birthday:"), &text(get(bd, "id")?), &u16s(":")]);
        let put = self.birthday_plan(bd, self.rules()?)?;
        Ok(change(Vec::new(), vec![prefix], put, Some(self.now), Vec::new()))
    }

    // ── time blocks ─────────────────────────────────────────────────────────

    /// `scheduleBlockReminder(block)`: `days` holds, per local day, the block
    /// standing in this block's window (`resolveBlockOnDate`, part 8's rule,
    /// on the web until then) — `{name, reminders}` or `null`.
    fn block(&self) -> R<Jv> {
        let block = self.arg("block");
        // 4460bq: the day's standing block is resolved here (part 8's rule)
        // over the stored `blocks` — the web's 16-day look-ahead loop moved
        // in; once per day.
        let blocks = self.arg("blocks");
        let mut resolved: std::collections::HashMap<String, Option<Jv>> = std::collections::HashMap::new();
        let id = text(get(block, "id")?);
        let prefix = s_of(&[&u16s("block:"), &id, &u16s(":")]);
        let own = get(block, "reminders")?;
        let own_len = match def(own) {
            None | Some(Jv::Null) => Some(Jv::Num(0.0)),
            x => length(x),
        };
        let mut has_sub = false;
        if let Some(ex) = def(get(block, "exceptions")?).filter(|x| !matches!(x, Jv::Null)) {
            for x in list(Some(ex), "some")? {
                if truthy(get(Some(x), "substituteBlockId")?) {
                    has_sub = true;
                    break;
                }
            }
        }
        let dows = get(block, "daysOfWeek")?;
        let mut put = Vec::new();
        let mut extra = Vec::new();
        if (gt(own_len.as_ref(), Some(&Jv::Num(0.0))) || has_sub) && truthy(dows) && gt(length(dows).as_ref(), Some(&Jv::Num(0.0))) {
            let start = get(block, "startTime")?;
            let st = string(start, "split")?;
            let hm = js::split(st, b':' as u16);
            let hh = hm.first().map_or(f64::NAN, |p| str_to_num(p));
            let mm = hm.get(1).map_or(f64::NAN, |p| str_to_num(p));
            for dow in js::iterate(dows)? {
                let target = to_num(Some(&js_add(Some(&dow), Some(&Jv::Num(1.0))))) % 7.0;
                let now = self.now_date();
                let mut found = None;
                for offset in 0..BLOCK_DAYS {
                    let mut cand = now;
                    cand.set_date(now.get_date() + offset as f64);
                    cand.set_hours(hh, mm);
                    if cand.get_day() != target {
                        continue;
                    }
                    if cand.t <= self.now {
                        continue;
                    }
                    let key = String::from_utf16_lossy(&cand.date_str());
                    let effective = match resolved.get(&key) {
                        Some(e) => e.clone(),
                        None => {
                            // `resolveBlockOnDate`: `true` is the block itself.
                            let e = match super::blocks::resolve(block, Some(&Jv::Str(cand.date_str())), blocks)? {
                                Jv::Bool(true) => block.cloned(),
                                other => Some(other),
                            };
                            resolved.insert(key.clone(), e.clone());
                            e
                        }
                    };
                    let Some(eff) = def(effective.as_ref()).filter(|x| !matches!(x, Jv::Null)).cloned() else { continue };
                    let rems = match def(get(Some(&eff), "reminders")?) {
                        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
                        Some(x) => x.clone(),
                    };
                    // `reminders.length === 0`
                    if same(length(Some(&rems)).as_ref(), Some(&Jv::Num(0.0))) {
                        continue;
                    }
                    found = Some((cand, eff, rems));
                    break;
                }
                let Some((at, eff, rems)) = found else { continue };
                let ds = at.date_str();
                let msg = obj(vec![("k", Jv::s("block")), ("name", or_undef(get(Some(&eff), "name")?.cloned())), ("time", or_undef(start.cloned()))]);
                // `for (i = 0; i < reminders.length; i++)` — an array's or a text's.
                let items: Vec<Jv> = match &rems {
                    Jv::Arr(_) | Jv::Str(_) => entries(Some(&rems)).into_iter().map(|(_, x)| x).collect(),
                    _ => Vec::new(),
                };
                for (i, r) in items.iter().enumerate() {
                    let preset = get(Some(r), "preset")?;
                    if strict_is(preset, "none") {
                        continue;
                    }
                    let minutes = match def(preset) {
                        Some(p) if p.is_str("5min") => 5.0,
                        Some(p) if p.is_str("10min") => 10.0,
                        Some(p) if p.is_str("30min") => 30.0,
                        Some(p) if p.is_str("1h") => 60.0,
                        Some(p) if p.is_str("custom") => custom_minutes(get(Some(r), "customMinutes")?),
                        _ => 0.0,
                    };
                    let fire = fire_before(at, 0.0, minutes);
                    if fire <= self.now {
                        continue;
                    }
                    put.push(entry(s_of(&[&u16s("block:"), &id, &u16s(":"), &ds, &u16s(&format!(":r{i}"))]), fire, msg.clone()));
                }
            }
            extra.push(("noted", Jv::Num(put.len() as f64)));
        }
        Ok(change(Vec::new(), vec![prefix], put, Some(self.now), extra))
    }

    // ── tasks ───────────────────────────────────────────────────────────────

    /// `new Date(v).getTime()` of a stored stamp: a text as the platform
    /// parsed it (`parses`), a number as it is.
    fn instant(&self, v: Option<&Jv>) -> f64 {
        match def(v) {
            None => f64::NAN,
            Some(Jv::Null) => 0.0,
            Some(Jv::Bool(b)) => *b as u8 as f64,
            Some(Jv::Num(n)) => time_clip(*n),
            Some(Jv::Obj(_)) => f64::NAN,
            Some(x) => {
                let key = String::from_utf16_lossy(&to_str(Some(x)));
                num(opt_index(self.arg("parses"), &key).ok().flatten().as_ref())
            }
        }
    }

    /// `myTaskStatus(task, date)`: MY state of a task (my member entry in a
    /// shared one); `None` = I do not take part.
    fn my_status(&self, task: Option<&Jv>, date: Option<&Jv>) -> R<Option<Option<Jv>>> {
        let members = match def(get(task, "invitedMembers")?) {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Arr(a)) => a.clone(),
            Some(_) => return Err(type_error("members.findIndex is not a function")),
        };
        if members.is_empty() {
            return Ok(Some(get(task, "status")?.cloned()));
        }
        // 6659l: one of us did it, so nobody is reminded of it any more.
        if let (Some(t), true) = (task, one_enough(task)?) {
            if first_done(t, date)?.is_some() {
                return Ok(Some(Some(Jv::s("done"))));
            }
        }
        let own = match self.arg("own") {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let me = Some(self.arg("me").cloned().unwrap_or_else(|| Jv::s("")));
        match own_member_index(&members, me.as_ref(), &own)? {
            None => Ok(None),
            Some(i) => Ok(Some(member_on(Some(&members[i]), date)?)),
        }
    }

    fn nudge_eligible(&self, task: Option<&Jv>, today: &[u16]) -> R<bool> {
        let Some(status) = taking_part(self.my_status(task, None)?) else { return Ok(false) };
        let today = Jv::Str(today.to_vec());
        if strict_is(status.as_ref(), "snoozed") {
            let until = get(task, "snoozedUntil")?;
            if !truthy(until) {
                return Ok(false);
            }
            let s = string(until, "slice")?;
            return Ok(le(Some(&Jv::Str(s.iter().take(10).copied().collect())), Some(&today)));
        }
        if !strict_is(status.as_ref(), "open") {
            return Ok(false);
        }
        let due = get(task, "dueDate")?;
        Ok(!(truthy(due) && gt(due, Some(&today))))
    }

    fn task_nudges(&self, task: Option<&Jv>) -> R<Vec<Jv>> {
        let now = self.now_date();
        let today = now.date_str();
        if !self.nudge_eligible(task, &today)? {
            return Ok(Vec::new());
        }
        let until = get(task, "snoozedUntil")?;
        let snooze = if truthy(until) { self.instant(until) } else { 0.0 };
        let id = get(task, "id")?;
        let mut out = Vec::new();
        for offset in 0..NUDGE_DAYS {
            let mut at = now;
            at.set_date(now.get_date() + offset as f64);
            at.set_hours(NUDGE_HOUR, 0.0);
            if at.t <= self.now || at.t < snooze {
                continue;
            }
            let day = at.date_str();
            let msg = obj(vec![
                ("k", Jv::s("nudge")),
                ("taskId", or_undef(id.cloned())),
                ("title", or_undef(get(task, "title")?.cloned())),
                ("createdAt", or_undef(get(task, "createdAt")?.cloned())),
                ("day", Jv::Str(day.clone())),
            ]);
            out.push(entry(s_of(&[&u16s("task:"), &text(id), &u16s(":"), &day]), at.t, msg));
        }
        Ok(out)
    }

    fn nudges_on(&self) -> bool {
        truthy(self.arg("on"))
    }

    /// `rescheduleAllTaskNudges(tasks)`.
    fn nudges(&self) -> R<Jv> {
        let tasks = list(self.arg("tasks"), "flatMap")?;
        let mut put = Vec::new();
        if self.nudges_on() {
            for t in tasks {
                put.extend(self.task_nudges(Some(t))?);
            }
        }
        let tally = obj(vec![("items", Jv::Num(tasks.len() as f64)), ("reminders", Jv::Num(put.len() as f64))]);
        Ok(change(Vec::new(), vec![Jv::s("task:")], put, Some(self.now), vec![("tally", tally)]))
    }

    /// `scheduleTaskNudge(task)`.
    fn nudge(&self) -> R<Jv> {
        let task = self.arg("task");
        let prefix = s_of(&[&u16s("task:"), &text(get(task, "id")?), &u16s(":")]);
        let put = if self.nudges_on() { self.task_nudges(task)? } else { Vec::new() };
        Ok(change(Vec::new(), vec![prefix], put, Some(self.now), Vec::new()))
    }

    fn task_entry(&self, task: Option<&Jv>, date: &Jv, fire: f64, row: usize) -> R<Jv> {
        let mut msg = JsObject::new();
        msg.set("k", Jv::s("task"));
        msg.set("title", or_undef(get(task, "title")?.cloned()));
        msg.set("date", date.clone());
        let desc = get(task, "description")?;
        if truthy(desc) {
            let s = string(desc, "slice")?;
            msg.set("description", Jv::Str(s.iter().take(120).copied().collect()));
        }
        // The first row keeps the key it always had; every further one (4894)
        // carries its number, so two rows on one day are two entries.
        let suffix = if row == 0 { Vec::new() } else { u16s(&format!(":r{row}")) };
        Ok(entry(s_of(&[&u16s("task-rem:"), &text(get(task, "id")?), &u16s(":"), &text(Some(date)), &suffix]), fire, Jv::Obj(msg)))
    }

    /// The task's reminder rows (4894, card 0.1.119): `reminders` when it
    /// holds any, else the one `reminder` of before.
    fn reminder_rows(task: Option<&Jv>) -> R<Vec<Jv>> {
        if let Some(Jv::Arr(rows)) = def(get(task, "reminders")?) {
            if !rows.is_empty() {
                return Ok(rows.iter().filter(|r| truthy(Some(r))).cloned().collect());
            }
        }
        let one = get(task, "reminder")?;
        Ok(if truthy(one) { vec![one.cloned().unwrap_or(Jv::Null)] } else { Vec::new() })
    }

    /// A row's days before the date it counts from: whole, 0..=3660.
    fn lead_days(r: Option<&Jv>) -> R<f64> {
        match def(get(r, "leadDays")?) {
            Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => Ok(js::min(3660.0, n.floor())),
            _ => Ok(0.0),
        }
    }

    /// `buildTaskReminders(task)`: every row, each occurrence at its time —
    /// and, since 5267w, the creator's „not done in time" notice.
    fn task_reminders(&self, task: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out = self.task_deadline(task)?;
        let rows = Self::reminder_rows(task)?;
        // Without a due date only a row on its own day can remind (as before:
        // nothing else is read of such a task).
        let own_day = |r: &Jv| matches!(def(r.get("onDate")), Some(Jv::Str(t)) if !t.is_empty());
        if rows.is_empty() || (!truthy(get(task, "dueDate")?) && !rows.iter().any(own_day)) {
            return Ok(out);
        }
        let Some(mine) = taking_part(self.my_status(task, None)?) else { return Ok(out) };
        for (i, row) in rows.iter().enumerate() {
            out.extend(self.task_row(task, Some(row), i, &mine)?);
        }
        Ok(out)
    }

    /// 5267w (card 5 5.36): did I make this task? An own task carries no
    /// `invitedBy`; a shared one names its creator's device — this one or
    /// one of my own (`own`).
    fn i_created(&self, task: Option<&Jv>) -> R<bool> {
        let by = get(task, "invitedBy")?;
        if !truthy(by) {
            return Ok(true);
        }
        if same(by, self.arg("me")) {
            return Ok(true);
        }
        if let Some(Jv::Arr(own)) = self.arg("own") {
            for o in own {
                if same(by, Some(o)) {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// 5267w: is the task (or its occurrence on `date`) done by the people
    /// who do it? An own task by its own state; a shared one once every
    /// member who does it is done (a creator who only hands it out is no
    /// member, 5.65).
    fn done_by_doers(&self, task: Option<&Jv>, date: Option<&Jv>) -> R<bool> {
        let members = match def(get(task, "invitedMembers")?) {
            Some(Jv::Arr(a)) if !a.is_empty() => a.clone(),
            _ => {
                if let Some(d) = date {
                    let count = opt_index(get(task, "completedDates")?, &String::from_utf16_lossy(&text(Some(d))))?;
                    return super::tasks::day_done(task, count.as_ref());
                }
                return Ok(strict_is(get(task, "status")?, "done"));
            }
        };
        if let (Some(t), true) = (task, one_enough(task)?) {
            return Ok(first_done(t, date)?.is_some());
        }
        for m in &members {
            let st = member_on(Some(m), date)?;
            if !strict_is(st.as_ref(), "done") {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// 5267w „Muss bis zu einer Uhrzeit erledigt sein" (card 0.1.119, Aras
    /// 5267ai/am): the creator's one notice at the due day + „Bis“ while
    /// the task is not done by then — „„{Titel}“ wurde bis {Uhrzeit} nicht
    /// erledigt.“. Nothing ends by itself: the task stays open for everybody.
    /// A moved task (snoozed to a later day) counts from that day; a series
    /// notices each occurrence on its own day (Q1111: notice only). Its key
    /// stays under the task's `task-rem:` prefix, so every replan of the task
    /// replaces or clears it with the reminders.
    fn task_deadline(&self, task: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        let Some(Jv::Str(bis)) = def(get(task, "dueTime")?).cloned() else { return Ok(out) };
        let hhmm = String::from_utf16_lossy(&bis);
        let minute = match (hhmm.len(), hhmm.split_once(':')) {
            (5, Some((h, m))) => match (h.parse::<u32>(), m.parse::<u32>()) {
                (Ok(h), Ok(m)) if h < 24 && m < 60 => f64::from(h * 60 + m),
                _ => return Ok(out),
            },
            _ => return Ok(out),
        };
        let due = get(task, "dueDate")?;
        if !truthy(due) || truthy(get(task, "cancelledAt")?) || !self.i_created(task)? {
            return Ok(out);
        }
        let (from, to) = self.today_and(TASK_HORIZON_DAYS);
        let at = |date: Option<&Jv>| -> R<f64> {
            let mut d = parse_date(&self.zone, date)?;
            d.set_hours(0.0, minute);
            Ok(d.t)
        };
        let recurrence = get(task, "recurrence")?;
        if truthy(recurrence) {
            if strict_is(get(task, "status")?, "done") {
                return Ok(out);
            }
            let cancelled = get(task, "cancelledDates")?;
            let snoozed = get(task, "snoozedDates")?;
            for date in rrule::expand(due, recurrence, Some(&Jv::Str(from)), Some(&Jv::Str(to)), None)? {
                let key = String::from_utf16_lossy(&text(Some(&date)));
                if truthy(opt_index(cancelled, &key)?.as_ref()) || truthy(opt_index(snoozed, &key)?.as_ref()) {
                    continue;
                }
                if self.done_by_doers(task, Some(&date))? {
                    continue;
                }
                let fire = at(Some(&date))?;
                if fire.is_finite() && fire > self.now {
                    out.push(self.deadline_entry(task, &date, &bis, fire)?);
                }
            }
            return Ok(out);
        }
        if self.done_by_doers(task, None)? {
            return Ok(out);
        }
        // Moved with „Verschieben“: the deadline is the new day + „Bis“.
        let mut day = due.cloned().unwrap_or(Jv::Null);
        let until = get(task, "snoozedUntil")?;
        if strict_is(get(task, "status")?, "snoozed") && truthy(until) {
            let u = text(until);
            let d = Jv::Str(u.iter().take(10).copied().collect());
            if gt(Some(&d), Some(&day)) {
                day = d;
            }
        }
        if gt(Some(&day), Some(&Jv::Str(to))) {
            return Ok(out);
        }
        let fire = at(Some(&day))?;
        if fire.is_finite() && fire > self.now {
            out.push(self.deadline_entry(task, &day, &bis, fire)?);
        }
        Ok(out)
    }

    fn deadline_entry(&self, task: Option<&Jv>, date: &Jv, bis: &[u16], fire: f64) -> R<Jv> {
        let msg = obj(vec![
            ("k", Jv::s("taskDue")),
            ("title", or_undef(get(task, "title")?.cloned())),
            ("time", Jv::Str(bis.to_vec())),
            ("date", date.clone()),
        ]);
        Ok(entry(s_of(&[&u16s("task-rem:"), &text(get(task, "id")?), &u16s(":"), &text(Some(date)), &u16s(":due")]), fire, msg))
    }

    /// One reminder row of a task.
    fn task_row(&self, task: Option<&Jv>, reminder: Option<&Jv>, row: usize, mine: &Option<Jv>) -> R<Vec<Jv>> {
        let minute = minute_of_day(reminder)?;
        let mut out = Vec::new();
        // „An einem bestimmten Tag" (4894): once, needs no due date.
        let on = get(reminder, "onDate")?;
        if matches!(def(on), Some(Jv::Str(t)) if !t.is_empty()) {
            if strict_is(mine.as_ref(), "done") || strict_is(get(task, "status")?, "done") {
                return Ok(out);
            }
            let (_, to) = self.today_and(TASK_HORIZON_DAYS);
            if gt(on, Some(&Jv::Str(to))) {
                return Ok(out);
            }
            let mut d = parse_date(&self.zone, on)?;
            d.set_hours(0.0, minute);
            if d.t.is_finite() && d.t > self.now {
                out.push(self.task_entry(task, on.unwrap_or(&Jv::Null), d.t, row)?);
            }
            return Ok(out);
        }
        let due = get(task, "dueDate")?;
        if !truthy(due) {
            return Ok(out);
        }
        let lead = Self::lead_days(reminder)?;
        // An occurrence just beyond the horizon whose reminder falls inside it
        // counts too: the window reaches `lead` days further.
        let (from, to) = self.today_and(TASK_HORIZON_DAYS + lead);
        let fire_on = |date: Option<&Jv>| -> R<f64> {
            let mut d = parse_date(&self.zone, date)?;
            if lead > 0.0 {
                d.set_date(d.get_date() - lead);
            }
            d.set_hours(0.0, minute);
            Ok(d.t)
        };
        let recurrence = get(task, "recurrence")?;
        if truthy(recurrence) {
            if strict_is(get(task, "status")?, "done") {
                return Ok(out);
            }
            let dates = rrule::expand(due, recurrence, Some(&Jv::Str(from)), Some(&Jv::Str(to)), None)?;
            let completed = match def(get(task, "completedDates")?) {
                None | Some(Jv::Null) => Jv::Obj(JsObject::new()),
                Some(x) => x.clone(),
            };
            let snoozed = get(task, "snoozedDates")?;
            for date in &dates {
                let key = String::from_utf16_lossy(&text(Some(date)));
                let count = match def(index(Some(&completed), &key)?.as_ref()) {
                    None | Some(Jv::Null) => Jv::Num(0.0),
                    Some(x) => x.clone(),
                };
                // 5267: a day short of its „Wie oft am Tag" still reminds.
                if super::tasks::day_done(task, Some(&count))? {
                    continue;
                }
                if matches!(taking_part(self.my_status(task, Some(date))?), Some(Some(s)) if s.is_str("done")) {
                    continue;
                }
                let fire = fire_on(Some(date))?;
                let until = opt_index(snoozed, &key)?;
                if truthy(until.as_ref()) && self.instant(until.as_ref()) > fire {
                    continue;
                }
                if fire <= self.now {
                    continue;
                }
                out.push(self.task_entry(task, date, fire, row)?);
            }
            return Ok(out);
        }
        if strict_is(mine.as_ref(), "done") {
            return Ok(out);
        }
        if gt(due, Some(&Jv::Str(to))) {
            return Ok(out);
        }
        let fire = fire_on(due)?;
        let until = get(task, "snoozedUntil")?;
        if strict_is(mine.as_ref(), "snoozed") && truthy(until) && fire < self.instant(until) {
            return Ok(out);
        }
        if fire <= self.now {
            return Ok(out);
        }
        out.push(self.task_entry(task, due.unwrap_or(&Jv::Null), fire, row)?);
        Ok(out)
    }

    /// `rescheduleAllTaskReminders(tasks)`.
    fn all_task_reminders(&self) -> R<Jv> {
        let tasks = list(self.arg("tasks"), "flatMap")?;
        let mut put = Vec::new();
        for t in tasks {
            put.extend(self.task_reminders(Some(t))?);
        }
        let tally = obj(vec![("items", Jv::Num(tasks.len() as f64)), ("reminders", Jv::Num(put.len() as f64))]);
        Ok(change(Vec::new(), vec![Jv::s("task-rem:")], put, Some(self.now), vec![("tally", tally)]))
    }

    /// `scheduleTaskReminder(task)`.
    fn task_reminder(&self) -> R<Jv> {
        let task = self.arg("task");
        let prefix = s_of(&[&u16s("task-rem:"), &text(get(task, "id")?), &u16s(":")]);
        let put = self.task_reminders(task)?;
        Ok(change(Vec::new(), vec![prefix], put, Some(self.now), Vec::new()))
    }

    /// `notifyCancellation(info)`: due at once.
    fn cancellation(&self) -> R<Jv> {
        let info = self.arg("info");
        let mut msg = JsObject::new();
        msg.set("k", Jv::s("cancel"));
        msg.set("subject", or_undef(get(info, "subject")?.cloned()));
        msg.set("time", or_undef(get(info, "startTime")?.cloned()));
        msg.set("status", or_undef(get(info, "newStatus")?.cloned()));
        let teacher = get(info, "substituteTeacherName")?;
        if truthy(teacher) {
            msg.set("teacher", teacher.cloned().unwrap());
        }
        let id = s_of(&[&u16s("cancel:"), &text(get(info, "entryId")?)]);
        Ok(change(Vec::new(), Vec::new(), vec![entry(id, self.now + CANCEL_LEAD_MS, Jv::Obj(msg))], None, Vec::new()))
    }
}

/// A cancel: everything under the source's id and prefix goes, due or not.
fn cancel(ids: Vec<Jv>, prefix: U16) -> Jv {
    change(ids, vec![Jv::Str(prefix)], Vec::new(), None, Vec::new())
}

/// The plan's own namespaces. An appointment's entries live under `<id>:`, so
/// an appointment whose id is one of these or starts with one and a colon
/// would replace or cancel another source's entries (4021e): such an id is
/// refused — its change touches nothing.
const RESERVED_NAMESPACES: [&str; 5] = ["task", "task-rem", "birthday", "block", "cancel"];

fn reserved_event_id(id: &U16) -> bool {
    RESERVED_NAMESPACES.iter().any(|ns| {
        let ns = u16s(ns);
        id.starts_with(&ns) && (id.len() == ns.len() || id[ns.len()] == u16::from(b':'))
    })
}

/// The answer to a refused appointment id: nothing removed, nothing put.
fn refused() -> Jv {
    change(Vec::new(), Vec::new(), Vec::new(), None, vec![("refused", Jv::Bool(true))])
}

// ── the plan's own rules ────────────────────────────────────────────────────

/// `applyReminderChanges`' choice: the stored keys a change removes — under
/// an id or a prefix, unless due by `keepDueAt` (a deferred entry by its
/// original time).
pub fn removed(all: Option<&Jv>, a: &Jv) -> R<Vec<Jv>> {
    let ids = iterate_or_empty(a.get("removeIds"))?;
    let prefixes: Vec<U16> = iterate_or_empty(a.get("removePrefixes"))?.iter().map(|p| to_str(Some(p))).collect();
    let keep = def(a.get("keepDueAt"));
    let mut out = Vec::new();
    for r in iterate_or_empty(all)? {
        let Some(Jv::Str(key)) = opt_index(Some(&r), "eventId")? else { continue };
        let k = Jv::Str(key.clone());
        if !ids.iter().any(|i| js::same_value_zero(i, &k)) && !prefixes.iter().any(|p| key.starts_with(p)) {
            continue;
        }
        let from = get(Some(&r), "deferredFrom")?;
        let due = if is_num(from) { from } else { get(Some(&r), "fireAt")? };
        if keep.is_some() && is_num(due) && le(due, keep) {
            continue;
        }
        out.push(k);
    }
    Ok(out)
}

/// `deferReminders(entries, until)`: the same entries at `until`, the original
/// time kept in `deferredFrom`.
pub fn defer(entries: Option<&Jv>, until: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for r in list(entries, "map")? {
        let mut o = spread_or_empty(Some(r));
        let from = get(Some(r), "deferredFrom")?;
        let orig = if is_num(from) { from.cloned() } else { get(Some(r), "fireAt")?.cloned() };
        o.set("fireAt", or_undef(until.cloned()));
        o.set("deferredFrom", or_undef(orig));
        out.push(Jv::Obj(o));
    }
    Ok(out)
}

/// `prunePastReminders(cutoff)`: the keys of entries without a time or
/// older than `cutoff`.
pub fn pruned(all: Option<&Jv>, cutoff: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for r in list(all, "filter")? {
        let fire = get(Some(r), "fireAt")?;
        if !is_num(fire) || lt(fire, cutoff) {
            out.push(or_undef(get(Some(r), "eventId")?.cloned()));
        }
    }
    Ok(out)
}

/// `selectDueReminders(all, now)`: what is due — shown if within the day's
/// catch-up, taken out either way; shown in time order.
pub fn due(all: Option<&Jv>, now: f64) -> R<Jv> {
    let mut show: Vec<Jv> = Vec::new();
    let mut drop = Vec::new();
    for r in list(all, "length")? {
        if matches!(r, Jv::Null) || js::is_undef(r) {
            continue;
        }
        let fire = get(Some(r), "fireAt")?;
        if !is_num(fire) || !truthy(get(Some(r), "eventId")?) {
            continue;
        }
        let f = num(fire);
        if f > now {
            continue;
        }
        drop.push(r.clone());
        if f >= now - CATCH_UP_MS {
            show.push(r.clone());
        }
    }
    show.sort_by(|a, b| num(a.get("fireAt")).total_cmp(&num(b.get("fireAt"))));
    Ok(obj(vec![("show", Jv::Arr(show)), ("drop", Jv::Arr(drop))]))
}

/// What a sync pass hands on: entries with a time from just past to 90 days
/// ahead.
pub fn upcoming(all: Option<&Jv>, now: f64) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for r in list(all, "filter")? {
        let fire = get(Some(r), "fireAt")?;
        if is_num(fire) && num(fire) >= now - PAST_GRACE_MS && num(fire) <= now + SYNC_HORIZON_MS {
            out.push(r.clone());
        }
    }
    Ok(out)
}

/// `[...list].sort((a, b) => a.fireAt - b.fireAt)` (stable).
fn by_time(list: &[Jv]) -> Vec<Jv> {
    let mut v = list.to_vec();
    v.sort_by(|a, b| {
        let d = to_num(a.get("fireAt")) - to_num(b.get("fireAt"));
        if d < 0.0 {
            std::cmp::Ordering::Less
        } else if d > 0.0 {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    v
}

/// `buildNativeReminderPayload(upcoming, showTitles)` without the tap's
/// target (the web adds it): the nearest 500, words only when allowed.
pub fn native_payload(upcoming: Option<&Jv>, show_titles: bool) -> R<Vec<Jv>> {
    let all = list(upcoming, "sort")?;
    let mut out = Vec::new();
    for r in by_time(all).into_iter().take(MAX_REMINDERS) {
        let words = |k: &str| -> R<Jv> { Ok(if show_titles { or_undef(get(Some(&r), k)?.cloned()) } else { Jv::s("") }) };
        out.push(obj(vec![("id", or_undef(get(Some(&r), "eventId")?.cloned())), ("title", words("title")?), ("body", words("body")?), ("fireAt", or_undef(get(Some(&r), "fireAt")?.cloned()))]));
    }
    Ok(out)
}

/// `SHA-256(eventId)` → base64url, 22 characters — the opaque id the server
/// sees.
pub fn hashed_id(event_id: &[u16]) -> String {
    let text = String::from_utf16_lossy(event_id);
    let mut h = b64url(&sha256(&[text.as_bytes()]));
    h.truncate(22);
    h
}

/// The times the server gets: `{id, fireAt}` per entry, each id once, at
/// most 500.
pub fn server_set(upcoming: Option<&Jv>) -> R<Vec<Jv>> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for r in list(upcoming, "length")? {
        let id = hashed_id(&to_str(get(Some(r), "eventId")?));
        if seen.contains(&id) {
            continue;
        }
        seen.push(id.clone());
        out.push(obj(vec![("id", Jv::s(&id)), ("fireAt", or_undef(get(Some(r), "fireAt")?.cloned()))]));
        if out.len() >= MAX_REMINDERS {
            break;
        }
    }
    Ok(out)
}

/// `needsServerSchedule`: only a device that cannot wake itself.
pub fn server_needed(a: &Jv) -> bool {
    if truthy(a.get("nativeLocal")) {
        return false;
    }
    if truthy(a.get("androidShell")) {
        return true;
    }
    truthy(a.get("webPush"))
}

/// `shouldPostReminders`: the first set always, a change at once, the same
/// set again only after six hours.
pub fn post_needed(a: &Jv) -> bool {
    let last = def(a.get("lastSent"));
    if last.is_none() || matches!(last, Some(Jv::Null)) {
        return true;
    }
    if !same(last, def(a.get("next"))) {
        return true;
    }
    to_num(a.get("now")) - to_num(a.get("lastSentAt")) >= RESEND_UNCHANGED_AFTER_MS
}

/// `nextReminderStamp(now, last)`: strictly rising.
pub fn stamp(now: f64, last: f64) -> f64 {
    if now > last {
        now
    } else {
        last + 1.0
    }
}

/// Whose plan it is (`claimReminderPlan`): `none` (no identity), `same`,
/// `take` (no owner noted yet — taken without clearing) or `clear` (another
/// profile's plan — cleared, then taken).
pub fn claim(owner: Option<&Jv>, owner_id: Option<&Jv>) -> &'static str {
    if !truthy(owner_id) {
        "none"
    } else if same(def(owner), def(owner_id)) {
        "same"
    } else if matches!(def(owner), None | Some(Jv::Null)) {
        "take"
    } else {
        "clear"
    }
}

// ── the custom lead time's units (reminder-units.ts) ────────────────────────

fn unit_key(unit: Option<&Jv>) -> R<Jv> {
    let s = string(unit, "charAt")?;
    let first: U16 = s.iter().take(1).copied().collect();
    let rest: U16 = s.iter().skip(1).copied().collect();
    Ok(s_of(&[&u16s("calendar.unit"), &upper(&first), &rest]))
}

fn to_minutes(value: Option<&Jv>, unit: Option<&Jv>) -> Option<Jv> {
    let factor = match def(unit) {
        Some(u) if u.is_str("minutes") => return Some(or_undef(value.cloned())),
        Some(u) if u.is_str("hours") => 60.0,
        Some(u) if u.is_str("days") => 1440.0,
        Some(u) if u.is_str("weeks") => 10080.0,
        _ => return None,
    };
    Some(Jv::Num(to_num(value) * factor))
}

fn from_minutes(minutes: Option<&Jv>) -> Jv {
    let m = to_num(minutes);
    let (value, unit) = if m >= 10080.0 && m % 10080.0 == 0.0 {
        (Jv::Num(m / 10080.0), "weeks")
    } else if m >= 1440.0 && m % 1440.0 == 0.0 {
        (Jv::Num(m / 1440.0), "days")
    } else if m >= 60.0 && m % 60.0 == 0.0 {
        (Jv::Num(m / 60.0), "hours")
    } else {
        (or_undef(minutes.cloned()), "minutes")
    };
    obj(vec![("value", value), ("unit", Jv::s(unit))])
}

/// `eventHasActiveReminder(ev)`.
fn active(ev: Option<&Jv>) -> R<bool> {
    let own = get(ev, "reminders")?;
    if truthy(own) && gt(length(own).as_ref(), Some(&Jv::Num(0.0))) {
        for r in list(own, "some")? {
            if is_active(get(Some(r), "preset")?) {
                return Ok(true);
            }
        }
        return Ok(false);
    }
    Ok(is_active(get(ev, "reminder")?))
}

// ── the questions ───────────────────────────────────────────────────────────

/// The questions of part `reminders` (none of them writes: the plan's
/// database is the web's).
pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| def(a.get(n));
    let plan = || Planner::new(cx, a);
    let arr = |v: Vec<Jv>| Some(Jv::Arr(v));
    let id_prefix = |head: &str| -> U16 { [u16s(head), text(g("id")), u16s(":")].concat() };
    Ok(match q {
        "planEvent" => Some(plan().event()?),
        "planBirthdays" => Some(plan().birthdays()?),
        "planBirthday" => Some(plan().birthday()?),
        "planBlock" => Some(plan().block()?),
        "planNudges" => Some(plan().nudges()?),
        "planNudge" => Some(plan().nudge()?),
        "planTaskReminders" => Some(plan().all_task_reminders()?),
        "planTaskReminder" => Some(plan().task_reminder()?),
        "planCancellation" => Some(plan().cancellation()?),
        "cancelEvent" if reserved_event_id(&text(g("id"))) => Some(refused()),
        "cancelEvent" => Some(cancel(vec![or_undef(g("id").cloned())], id_prefix(""))),
        "cancelBirthday" => Some(cancel(Vec::new(), id_prefix("birthday:"))),
        "cancelBlock" => Some(cancel(Vec::new(), id_prefix("block:"))),
        "cancelNudge" => Some(cancel(Vec::new(), id_prefix("task:"))),
        "cancelNudges" => Some(cancel(Vec::new(), u16s("task:"))),
        "cancelTaskReminder" => Some(cancel(Vec::new(), id_prefix("task-rem:"))),
        "change" => arr(removed(g("all"), a)?),
        "defer" => arr(defer(g("entries"), g("until"))?),
        "prune" => arr(pruned(g("all"), g("cutoff"))?),
        "due" => Some(due(g("all"), to_num(g("now")))?),
        "upcoming" => arr(upcoming(g("all"), to_num(g("now")))?),
        "nativePayload" => arr(native_payload(g("upcoming"), truthy(g("showTitles")))?),
        "serverSet" => arr(server_set(g("upcoming"))?),
        "serverNeeded" => Some(Jv::Bool(server_needed(a))),
        "postNeeded" => Some(Jv::Bool(post_needed(a))),
        "stamp" => Some(Jv::Num(stamp(to_num(g("now")), to_num(g("last"))))),
        "claim" => Some(Jv::s(claim(g("owner"), g("ownerId")))),
        "active" => Some(Jv::Bool(active(g("ev"))?)),
        "unitKey" => Some(unit_key(g("unit"))?),
        "unitsToMinutes" => to_minutes(g("value"), g("unit")),
        "unitsFromMinutes" => Some(from_minutes(g("minutes"))),
        // 4460bq: the local runner's round the web still decided.
        "tickPlan" => Some(super::reminder_tick::tick_plan(a)?),
        "shownText" => Some(super::reminder_tick::shown_text(a)?),
        // 4460br: the sync (`reminder_sync.rs`).
        "immediateSync" => Some(super::reminder_sync::immediate_sync(a)),
        "quietDeferrals" => Some(super::reminder_sync::quiet_deferrals(a)?),
        "retryStep" => Some(super::reminder_sync::retry_step(a)?),
        "passPlan" => Some(super::reminder_sync::pass_plan(a)),
        "serverWay" => Some(super::reminder_sync::server_way(a)),
        "lastStamp" => Some(super::reminder_sync::last_stamp(a)),
        _ => return Err(CoreError::Format(format!("day reminders: unknown question `{q}`"))),
    })
}

/// Only for the vectors and attack tests: the entries' text without the
/// web's words.
pub fn key_of(r: &Jv) -> Option<U16> {
    r.get("eventId").and_then(Jv::as_str).map(<[u16]>::to_vec)
}

