//! Card 5's task rewards (N2, 3897ad, part 2 fourth piece; card 5 5.60,
//! 2944d #22, 2944q/z, 1979f, 3300c): the points for done tasks, on the tasks
//! part's session.
//!
//! * The settings `aregoland_reward_config`: a named example always carries its
//!   canonical values, only „custom" its own (clamped); saving and a value from
//!   an own device merge the frozen weeks, so no device loses one.
//! * The frozen weeks: only Mondays, counts bounded, the same week from two
//!   devices merged (the larger state, the first scheme), past 520 weeks folded
//!   into one sum.
//! * Points per task (Vision#124, 6791e): `taskPoints` of the scheme, `points`
//!   of a frozen week, `taskPoints` of the folded sum; absent = 1, as every
//!   record before it. A child sets its own like everybody (Regel 330).
//! * What was earned, line by line (`rwEarned`), for the points' history,
//!   expiry and balance (`circle/points.rs`); its sum is the total here.
//! * The activity per day from my own done tasks (my entry account-wide; a
//!   sub-task, a shared series and a called-off task give none), the week maths
//!   over plain dates (`Date.UTC`, two-digit years included), the points, the
//!   bonus, the streak and settling the past weeks.
//!
//! What only the web holds comes in with the call: the own devices (`own`),
//! today; the local day of a stamp is asked with `{need}`. The change event is
//! answered as `rewardChanged`.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv, U16};
use crate::viewmodel::CoreError;

use super::js::{array_or_empty, def, ge, get, gt, iterate, iterate_or_empty, lt, or_undef, same, same_value_zero, str_to_num, to_num, to_str, truthy};
use super::tasks::{entries, js_add, obj, set, Session};

type R<T> = Result<T, CoreError>;

/// The most points one task gives (four digits, as every entry of the points).
const MAX_TASK_POINTS: f64 = 9_999.0;
pub const LEDGER_MAX_WEEKS: usize = 520;
pub const MAX_WEEKLY_BONUS: f64 = 500.0;
const DAY_MS: f64 = 86_400_000.0;
/// What the settings offer (Aras Q858, 4947): active days a week, bonus points.
const GOALS: [f64; 4] = [4.0, 5.0, 6.0, 7.0];
/// Points per task (Vision#124, 6791e).
const TASKS: [f64; 5] = [1.0, 2.0, 3.0, 5.0, 10.0];
const BONUSES: [f64; 5] = [0.0, 5.0, 10.0, 20.0, 40.0];

/// `base` with `now` in its place where it is none of them, so a value from
/// another version still shows and stays to choose.
fn choices(base: &[f64], now: f64) -> Jv {
    let mut all = base.to_vec();
    if !all.contains(&now) {
        all.push(now);
        all.sort_by(f64::total_cmp);
    }
    Jv::Arr(all.into_iter().map(Jv::Num).collect())
}

fn entries_owned(v: Option<&Jv>) -> Vec<(String, Jv)> {
    entries(v)
}

/// `v?.k` — `undefined` and `null` give `undefined`, a primitive has no member here.
fn opt(v: Option<&Jv>, k: &str) -> Option<Jv> {
    match def(v) {
        Some(Jv::Obj(o)) => def(o.get(k)).cloned(),
        _ => None,
    }
}

fn preset_of(v: Option<&Jv>) -> Option<&'static str> {
    match def(v) {
        Some(Jv::Str(s)) => ["gentle", "push", "pointsOnly", "custom"].into_iter().find(|p| s.iter().copied().eq(p.encode_utf16())),
        _ => None,
    }
}

fn scheme(bonus: f64, goal: f64) -> Jv {
    obj(vec![("weeklyBonus", Jv::Num(bonus)), ("weeklyGoalDays", Jv::Num(goal))])
}

/// The points one task gives under `s`: absent = 1, as before 6791e.
fn task_points(s: Option<&Jv>) -> f64 {
    clamp_int(opt(s, "taskPoints").as_ref(), 1.0, MAX_TASK_POINTS, 1.0)
}

/// `s` with its points per task; 1 is not written.
fn with_task_points(s: Jv, points: f64) -> Jv {
    let mut o = s.spread();
    if points != 1.0 {
        o.set("taskPoints", Jv::Num(points));
    }
    Jv::Obj(o)
}

/// `REWARD_PRESETS[p]`, a fresh object.
fn preset_scheme(p: &str) -> Jv {
    match p {
        "push" => scheme(20.0, 6.0),
        "pointsOnly" => scheme(0.0, 6.0),
        _ => scheme(5.0, 6.0),
    }
}

/// `Math.round(x)`: halves go towards +∞.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

fn finite(v: Option<&Jv>) -> Option<f64> {
    match def(v) {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

/// `Math.min(hi, Math.max(lo, x))`.
fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    let a = if x.is_nan() { x } else if x > lo { x } else { lo };
    if a.is_nan() { a } else if a < hi { a } else { hi }
}

/// `Math.max(a, b)` of two values (ToNumber; NaN wins).
fn js_max(a: Option<&Jv>, b: Option<&Jv>) -> f64 {
    let (x, y) = (to_num(a), to_num(b));
    if x.is_nan() || y.is_nan() { f64::NAN } else if x > y { x } else if y > x { y } else if x == 0.0 && y == 0.0 && (x.is_sign_positive() || y.is_sign_positive()) { 0.0 } else { x }
}

fn clamp_int(n: Option<&Jv>, lo: f64, hi: f64, fallback: f64) -> f64 {
    clamp(finite(n).map(js_round).unwrap_or(fallback), lo, hi)
}

fn clamp_scheme(s: Option<&Jv>) -> Jv {
    with_task_points(
        scheme(
            clamp_int(opt(s, "weeklyBonus").as_ref(), 0.0, MAX_WEEKLY_BONUS, 5.0),
            clamp_int(opt(s, "weeklyGoalDays").as_ref(), 1.0, 7.0, 6.0),
        ),
        task_points(s),
    )
}

/// `normalizeRewardConfig(c)`.
pub fn normalize_config(c: Option<&Jv>) -> R<Jv> {
    let preset = preset_of(opt(c, "preset").as_ref()).unwrap_or("gentle");
    let sch = if preset == "custom" { clamp_scheme(opt(c, "scheme").as_ref()) } else { preset_scheme(preset) };
    let enabled = match opt(c, "enabled") {
        Some(Jv::Bool(b)) => b,
        _ => true,
    };
    let ledger = normalize_ledger(opt(c, "ledger").as_ref())?;
    let mut o = vec![("enabled", Jv::Bool(enabled)), ("preset", Jv::s(preset)), ("scheme", sch)];
    if let Some(l) = ledger {
        o.push(("ledger", l));
    }
    Ok(obj(o))
}

fn default_config() -> Jv {
    obj(vec![("enabled", Jv::Bool(true)), ("preset", Jv::s("gentle")), ("scheme", scheme(5.0, 6.0))])
}

/// `/^\d{4}-\d{2}-\d{2}$/`.
fn is_day(v: Option<&Jv>) -> bool {
    match def(v) {
        Some(Jv::Str(s)) => s.len() == 10 && s[4] == b'-' as u16 && s[7] == b'-' as u16 && s.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || (b'0' as u16..=b'9' as u16).contains(c)),
        _ => false,
    }
}

/// `count(n, hi)`: a finite number floored into `0..hi`, else 0.
fn count(n: Option<&Jv>, hi: f64) -> f64 {
    match finite(n) {
        Some(x) => {
            let f = x.floor();
            let a = if f > 0.0 { f } else { 0.0 };
            if a < hi { a } else { hi }
        }
        None => 0.0,
    }
}

#[derive(Clone)]
struct Week {
    w: U16,
    tasks: f64,
    days: f64,
    bonus: f64,
    goal: f64,
    /// Points per task when it was frozen (`points`, absent = 1).
    per: f64,
}

#[derive(Clone)]
struct Carry {
    until: U16,
    tasks: f64,
    /// What those tasks gave (`taskPoints`, absent = one each).
    task_points: f64,
    bonus_points: f64,
    weeks_met: f64,
}

fn week_jv(e: &Week) -> Jv {
    let mut o = vec![("w", Jv::Str(e.w.clone())), ("tasks", Jv::Num(e.tasks)), ("days", Jv::Num(e.days)), ("bonus", Jv::Num(e.bonus)), ("goal", Jv::Num(e.goal))];
    if e.per != 1.0 {
        o.push(("points", Jv::Num(e.per)));
    }
    obj(o)
}

fn carry_jv(c: &Carry) -> Jv {
    let mut o = vec![("until", Jv::Str(c.until.clone())), ("tasks", Jv::Num(c.tasks)), ("bonusPoints", Jv::Num(c.bonus_points)), ("weeksMet", Jv::Num(c.weeks_met))];
    if c.task_points != c.tasks {
        o.push(("taskPoints", Jv::Num(c.task_points)));
    }
    obj(o)
}

/// `mergeWeek(a, b)`: the larger state, the scheme first frozen (on a tie the
/// smaller bonus, then the fewer points per task).
fn merge_week(a: &Week, b: &Week) -> Week {
    let from = if a.bonus < b.bonus || (a.bonus == b.bonus && (a.goal > b.goal || (a.goal == b.goal && a.per <= b.per))) { a } else { b };
    Week { w: a.w.clone(), tasks: a.tasks.max(b.tasks), days: a.days.max(b.days), bonus: from.bonus, goal: from.goal, per: from.per }
}

fn week_met(e: &Week) -> bool {
    e.bonus > 0.0 && e.days >= e.goal
}

/// `foldLedger(ledger)`: the oldest weeks over 520 into the sum.
fn fold(weeks: Vec<Week>, carry: Option<Carry>) -> Jv {
    let extra = weeks.len() as i64 - LEDGER_MAX_WEEKS as i64;
    if extra <= 0 {
        let mut o = vec![("weeks", Jv::Arr(weeks.iter().map(week_jv).collect()))];
        if let Some(c) = &carry {
            o.push(("carry", carry_jv(c)));
        }
        return obj(o);
    }
    let (folded, rest) = weeks.split_at(extra as usize);
    let mut c = carry.unwrap_or(Carry { until: folded[0].w.clone(), tasks: 0.0, task_points: 0.0, bonus_points: 0.0, weeks_met: 0.0 });
    for e in folded {
        c.tasks += e.tasks;
        c.task_points += e.tasks * e.per;
        if week_met(e) {
            c.bonus_points += e.bonus;
            c.weeks_met += 1.0;
        }
        if e.w > c.until {
            c.until = e.w.clone();
        }
    }
    obj(vec![("weeks", Jv::Arr(rest.iter().map(week_jv).collect())), ("carry", carry_jv(&c))])
}

/// The points per task a frozen week was closed with.
fn week_per(e: Option<&Jv>) -> f64 {
    count(opt(e, "points").as_ref(), MAX_TASK_POINTS).max(1.0)
}

/// What the tasks of the folded weeks gave.
fn carry_points(c: Option<&Jv>) -> f64 {
    match finite(opt(c, "taskPoints").as_ref()) {
        Some(_) => count(opt(c, "taskPoints").as_ref(), 1e11),
        None => count(opt(c, "tasks").as_ref(), 10_000_000.0),
    }
}

/// `normalizeLedger(raw)`: the frozen weeks put to their form.
pub fn normalize_ledger(raw: Option<&Jv>) -> R<Option<Jv>> {
    if !truthy(raw) || !matches!(def(raw), Some(Jv::Obj(_)) | Some(Jv::Arr(_))) {
        return Ok(None);
    }
    let mut by_week: Vec<Week> = Vec::new();
    if let Some(Jv::Arr(list)) = opt(raw, "weeks") {
        for e in &list {
            if !matches!(e, Jv::Obj(_)) {
                continue;
            }
            let w = opt(Some(e), "w");
            if !is_day(w.as_ref()) {
                continue;
            }
            let w = to_str(w.as_ref());
            if monday_of(&w) != w {
                continue;
            }
            let week = Week {
                w,
                tasks: count(opt(Some(e), "tasks").as_ref(), 100_000.0),
                days: count(opt(Some(e), "days").as_ref(), 7.0),
                bonus: count(opt(Some(e), "bonus").as_ref(), MAX_WEEKLY_BONUS),
                goal: count(opt(Some(e), "goal").as_ref(), 7.0).max(1.0),
                per: week_per(Some(e)),
            };
            match by_week.iter_mut().find(|x| x.w == week.w) {
                Some(prev) => *prev = merge_week(prev, &week),
                None => by_week.push(week),
            }
        }
    }
    let c = opt(raw, "carry");
    let carry = match &c {
        Some(Jv::Obj(_)) if is_day(opt(c.as_ref(), "until").as_ref()) => Some(Carry {
            until: monday_of(&to_str(opt(c.as_ref(), "until").as_ref())),
            tasks: count(opt(c.as_ref(), "tasks").as_ref(), 10_000_000.0),
            task_points: carry_points(c.as_ref()),
            bonus_points: count(opt(c.as_ref(), "bonusPoints").as_ref(), 10_000_000.0),
            weeks_met: count(opt(c.as_ref(), "weeksMet").as_ref(), 100_000.0),
        }),
        _ => None,
    };
    let mut weeks: Vec<Week> = by_week.into_iter().filter(|e| carry.as_ref().map_or(true, |c| e.w > c.until)).collect();
    weeks.sort_by(|a, b| a.w.cmp(&b.w));
    if weeks.is_empty() && carry.is_none() {
        return Ok(None);
    }
    Ok(Some(fold(weeks, carry)))
}

/// `mergeRewardLedgers(a, b)`.
pub fn merge_ledgers(a: Option<&Jv>, b: Option<&Jv>) -> R<Option<Jv>> {
    if !truthy(a) {
        return Ok(def(b).cloned());
    }
    if !truthy(b) {
        return Ok(def(a).cloned());
    }
    let (ca, cb) = (get(a, "carry")?.cloned(), get(b, "carry")?.cloned());
    let carry = if !truthy(ca.as_ref()) {
        cb
    } else if !truthy(cb.as_ref()) {
        ca
    } else {
        let (ua, ub) = (get(ca.as_ref(), "until")?.cloned(), get(cb.as_ref(), "until")?.cloned());
        let a_wins = gt(ua.as_ref(), ub.as_ref())
            || (same(ua.as_ref(), ub.as_ref()) && ge(get(ca.as_ref(), "tasks")?, get(cb.as_ref(), "tasks")?));
        if a_wins { ca } else { cb }
    };
    let mut weeks = iterate(get(a, "weeks")?)?;
    weeks.extend(iterate(get(b, "weeks")?)?);
    let mut o = JsObject::new();
    o.set("weeks", Jv::Arr(weeks));
    set(&mut o, "carry", carry);
    normalize_ledger(Some(&Jv::Obj(o)))
}

// ── dates as `Date.UTC` reads them ──────────────────────────────────────────

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `Date.UTC(y, m, d)` in whole days, `None` for NaN.
fn utc_days(y: f64, m: f64, d: f64) -> Option<i64> {
    if !y.is_finite() || !m.is_finite() || !d.is_finite() {
        return None;
    }
    let (mut y, m, d) = (y.trunc(), m.trunc(), d.trunc());
    if (0.0..=99.0).contains(&y) {
        y += 1900.0;
    }
    let ym = y + (m / 12.0).floor();
    let mn = m.rem_euclid(12.0);
    if ym.abs() > 400_000.0 {
        return None;
    }
    let days = days_from_civil(ym as i64, mn as i64 + 1, 1) as f64 + d - 1.0;
    if (days * DAY_MS).abs() > 8.64e15 {
        return None;
    }
    Some(days as i64)
}

fn iso_from_days(days: Option<i64>) -> U16 {
    let Some(days) = days.filter(|d| ((*d as f64) * DAY_MS).abs() <= 8.64e15) else { return "NaN-NaN-NaN".encode_utf16().collect() };
    let (y, m, d) = crate::transport::sync::json::civil_from_days(days);
    format!("{y}-{m:02}-{d:02}").encode_utf16().collect()
}

/// `day.split("-").map(Number)` → `Date.UTC(y, (m ?? 1) - 1, d ?? 1)`.
fn parse_day(day: &[u16]) -> Option<i64> {
    let parts: Vec<&[u16]> = day.split(|c| *c == b'-' as u16).collect();
    let num = |i: usize| parts.get(i).map(|p| str_to_num(p));
    utc_days(num(0).unwrap_or(f64::NAN), num(1).unwrap_or(1.0) - 1.0, num(2).unwrap_or(1.0))
}

/// `mondayOf(day)`.
pub fn monday_of(day: &[u16]) -> U16 {
    iso_from_days(parse_day(day).map(|days| {
        let dow = (days + 4).rem_euclid(7);
        let back = if dow == 0 { 6 } else { dow - 1 };
        days - back
    }))
}

fn add_weeks(monday: &[u16], weeks: i64) -> U16 {
    iso_from_days(parse_day(monday).map(|d| d + weeks * 7))
}

fn monday_jv(day: Option<&Jv>) -> R<U16> {
    match def(day) {
        Some(Jv::Str(s)) => Ok(monday_of(s)),
        _ => Err(type_error("day.split is not a function")),
    }
}

// ── the parts that only read ────────────────────────────────────────────────

/// `members.length > 0` as JavaScript reads it.
fn has_entries(v: Option<&Jv>) -> R<bool> {
    Ok(match def(v) {
        None | Some(Jv::Null) => false,
        Some(Jv::Arr(a)) => !a.is_empty(),
        Some(Jv::Str(s)) => !s.is_empty(),
        Some(x @ Jv::Obj(_)) => gt(get(Some(x), "length")?, Some(&Jv::Num(0.0))),
        Some(_) => false,
    })
}

/// One week's live state: tasks (as JavaScript adds them) and active days.
struct Live {
    tasks: Jv,
    days: f64,
}

/// `liveWeeks(activityByDay, today, carryUntil)`, in insertion order.
fn live_weeks(activity: Option<&Jv>, today: Option<&Jv>, carry_until: Option<&Jv>) -> Vec<(U16, Live)> {
    let mut out: Vec<(U16, Live)> = Vec::new();
    for (d, n) in entries_owned(activity) {
        let dj = Jv::s(&d);
        if !gt(Some(&n), Some(&Jv::Num(0.0))) || gt(Some(&dj), today) || !is_day(Some(&dj)) {
            continue;
        }
        let wk = monday_of(&to_str(Some(&dj)));
        if truthy(carry_until) && super::js::le(Some(&Jv::Str(wk.clone())), carry_until) {
            continue;
        }
        match out.iter_mut().find(|(k, _)| *k == wk) {
            Some((_, cur)) => {
                cur.tasks = js_add(Some(&cur.tasks), Some(&n));
                cur.days += 1.0;
            }
            None => out.push((wk, Live { tasks: js_add(Some(&Jv::Num(0.0)), Some(&n)), days: 1.0 })),
        }
    }
    out
}

struct WeekState {
    tasks: Jv,
    per: f64,
    met: bool,
    bonus: Jv,
}

impl<'a> Session<'a> {
    /// The local day of a stamp, `YYYY-MM-DD` with the year unpadded
    /// (`localDayFromStamp`), `None` for an invalid date.
    fn local_day(&mut self, stamp: &Jv) -> Option<Jv> {
        let t = to_str(Some(stamp));
        let day = self.clock.day(&t)?;
        let Jv::Str(s) = day else { return None };
        // `toDateStr` pads the year to four digits; this reader never did.
        let dash = s.iter().position(|c| *c == b'-' as u16).unwrap_or(0);
        let lead = s[..dash.saturating_sub(1)].iter().take_while(|c| **c == b'0' as u16).count();
        Some(Jv::Str(s[lead..].to_vec()))
    }

    /// `rewardActivityByDay(tasks, myDeviceId, own)`: my own done tasks per day.
    pub fn reward_activity(&mut self, tasks: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Jv> {
        let mut by_day = JsObject::new();
        for (k, n, _) in self.reward_done(tasks, me, own)? {
            let prev = def(by_day.get(&k)).filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::Num(0.0));
            by_day.set(&k, js_add(Some(&prev), Some(&n)));
        }
        Ok(Jv::Obj(by_day))
    }

    /// My own done tasks one by one: the day, how often, the title.
    fn reward_done(&mut self, tasks: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Vec<(String, Jv, Option<Jv>)>> {
        let mut out: Vec<(String, Jv, Option<Jv>)> = Vec::new();
        let add = |out: &mut Vec<(String, Jv, Option<Jv>)>, day: Option<Jv>, n: Jv, title: &Option<Jv>| {
            if !truthy(day.as_ref()) || super::js::le(Some(&n), Some(&Jv::Num(0.0))) {
                return;
            }
            out.push((String::from_utf16_lossy(&to_str(day.as_ref())), n, title.clone()));
        };
        for t in iterate(tasks)? {
            if truthy(get(Some(&t), "parentTaskId")?) {
                continue;
            }
            let title = get(Some(&t), "title")?.filter(|x| matches!(x, Jv::Str(_))).cloned();
            if truthy(get(Some(&t), "recurrence")?) {
                let members = get(Some(&t), "invitedMembers")?.cloned();
                if truthy(members.as_ref()) && has_entries(members.as_ref())? {
                    continue;
                }
                let cd = get(Some(&t), "completedDates")?.cloned();
                if truthy(cd.as_ref()) {
                    for (day, n) in entries_owned(cd.as_ref()) {
                        add(&mut out, Some(Jv::s(&day)), n, &title);
                    }
                }
                continue;
            }
            if truthy(get(Some(&t), "cancelledAt")?) {
                continue;
            }
            let members = get(Some(&t), "invitedMembers")?.cloned();
            let status = if truthy(members.as_ref()) && has_entries(members.as_ref())? {
                let list = match &members {
                    Some(Jv::Arr(a)) => a.clone(),
                    _ => return Err(type_error("members.findIndex is not a function")),
                };
                match super::members::own_member_index(&list, me, own)? {
                    Some(i) => get(Some(&list[i]), "status")?.cloned(),
                    None => Some(Jv::s("open")),
                }
            } else {
                get(Some(&t), "status")?.cloned()
            };
            if !status.as_ref().is_some_and(|s| s.is_str("done")) {
                continue;
            }
            let stamp = match get(Some(&t), "completedAt")? {
                None | Some(Jv::Null) => get(Some(&t), "updatedAt")?.cloned(),
                Some(x) => Some(x.clone()),
            };
            let day = match &stamp {
                Some(s) if truthy(Some(s)) => self.local_day(s),
                _ => None,
            };
            let day = match day {
                Some(d) => Some(d),
                None => get(Some(&t), "dueDate")?.cloned(),
            };
            add(&mut out, day, Jv::Num(1.0), &title);
        }
        Ok(out)
    }
}

impl Session<'_> {
    /// Which tasks of a group I finished, one by one, and which stand here
    /// (6791f): `{ finished: [{task, occurrence?, day, note, people}],
    /// standing: [{task, at, from?}] }`, as the points' `settle` takes them. Of a task
    /// several people have, my own mark counts; a series gives once a day.
    fn finished_in(&mut self, tasks: Option<&Jv>, group: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Jv> {
        let (mut finished, mut standing) = (Vec::new(), Vec::new());
        for t in iterate(tasks)? {
            let id = get(Some(&t), "id")?.cloned();
            if !super::js::same(get(Some(&t), "groupId")?, group) || truthy(get(Some(&t), "parentTaskId")?) || !truthy(id.as_ref()) {
                continue;
            }
            let members = match get(Some(&t), "invitedMembers")? {
                Some(Jv::Arr(a)) => a.clone(),
                _ => Vec::new(),
            };
            let mine = super::members::own_member_index(&members, me, own)?.map(|i| members[i].clone());
            let mut people: Vec<Jv> = Vec::new();
            for m in &members {
                people.extend(get(Some(m), "deviceId")?.cloned());
            }
            people.extend(get(Some(&t), "invitedBy")?.cloned());
            // The latest change of my part: the task's own stamp, and my marks'.
            let mut at = get(Some(&t), "updatedAt")?.cloned();
            let mut later = |v: Option<&Jv>| {
                if truthy(v) && (!truthy(at.as_ref()) || super::js::gt(v, at.as_ref())) {
                    at = v.cloned();
                }
            };
            if let Some(m) = &mine {
                later(get(Some(m), "updatedAt")?);
                for (_, mark) in entries_owned(get(Some(m), "occurrences")?) {
                    later(get(Some(&mark), "updatedAt")?);
                }
            }
            let mut here = vec![("task", or_undef(id.clone())), ("at", or_undef(at))];
            // 7048: of the days before it the task says nothing any more.
            here.extend(super::past::cut_of(Some(&t)).map(|cut| ("from", cut)));
            standing.push(obj(here));
            let title = get(Some(&t), "title")?.filter(|x| matches!(x, Jv::Str(_))).cloned();
            let mut add = |occurrence: Option<Jv>, day: Option<Jv>| {
                if let Some(day) = day.filter(|d| truthy(Some(d))) {
                    let mut row = vec![("task", or_undef(id.clone())), ("day", day), ("note", or_undef(title.clone())), ("people", Jv::Arr(people.clone()))];
                    row.extend(occurrence.map(|o| ("occurrence", o)));
                    finished.push(obj(row));
                }
            };
            if truthy(get(Some(&t), "recurrence")?) {
                if members.is_empty() {
                    for (day, n) in entries_owned(get(Some(&t), "completedDates")?) {
                        if super::js::gt(Some(&n), Some(&Jv::Num(0.0))) {
                            add(Some(Jv::s(&day)), Some(Jv::s(&day)));
                        }
                    }
                } else if let Some(m) = &mine {
                    for day in super::task_together::said_days(std::slice::from_ref(m))? {
                        let d = Jv::s(&day);
                        if super::task_together::done_at(&t, m, Some(&d))?.is_some() {
                            add(Some(d.clone()), Some(d));
                        }
                    }
                }
                continue;
            }
            if truthy(get(Some(&t), "cancelledAt")?) {
                continue;
            }
            let stamp = match &mine {
                Some(m) => super::task_together::done_at(&t, m, None)?,
                None if members.is_empty() && get(Some(&t), "status")?.is_some_and(|s| s.is_str("done")) => {
                    get(Some(&t), "completedAt")?.filter(|x| truthy(Some(x))).or(get(Some(&t), "updatedAt")?).cloned()
                }
                None => None,
            };
            if let Some(s) = stamp {
                let day = self.local_day(&s);
                add(None, day);
            }
        }
        Ok(obj(vec![("finished", Jv::Arr(finished)), ("standing", Jv::Arr(standing))]))
    }
}

/// `computeReward(activityByDay, scheme, today, ledger)`.
pub fn compute(activity: Option<&Jv>, sch: Option<&Jv>, today: Option<&Jv>, ledger: Option<&Jv>) -> R<Jv> {
    let this_week = Jv::Str(monday_jv(today)?);
    let lc = opt(ledger, "carry");
    let carry = if truthy(lc.as_ref()) && lt(get(lc.as_ref(), "until")?, Some(&this_week)) { lc } else { None };
    let carry_until = match &carry { Some(c) => get(Some(c), "until")?.cloned(), None => None };
    let live = live_weeks(activity, today, carry_until.as_ref());
    let mut frozen: Vec<(Jv, Jv)> = Vec::new();
    for e in iterate_or_empty(opt(ledger, "weeks").as_ref())? {
        let w = or_undef(get(Some(&e), "w")?.cloned());
        if lt(Some(&w), Some(&this_week)) && (carry.is_none() || gt(Some(&w), carry_until.as_ref())) {
            match frozen.iter_mut().find(|(k, _)| same_value_zero(k, &w)) {
                Some(slot) => slot.1 = e.clone(),
                None => frozen.push((w, e.clone())),
            }
        }
    }
    let goal = get(sch, "weeklyGoalDays")?.cloned();
    let sbonus = get(sch, "weeklyBonus")?.cloned();
    let sper = task_points(sch);
    let week_of = |wk: &Jv| -> R<WeekState> {
        let wk16 = to_str(Some(wk));
        let (lt_, ld) = match live.iter().find(|(k, _)| *k == wk16 && matches!(wk, Jv::Str(_))) {
            Some((_, l)) => (l.tasks.clone(), l.days),
            None => (Jv::Num(0.0), 0.0),
        };
        if let Some((_, f)) = frozen.iter().find(|(k, _)| same_value_zero(k, wk)) {
            let days = js_max(get(Some(f), "days")?, Some(&Jv::Num(ld)));
            let fb = get(Some(f), "bonus")?.cloned();
            let met = gt(fb.as_ref(), Some(&Jv::Num(0.0))) && ge(Some(&Jv::Num(days)), get(Some(f), "goal")?);
            return Ok(WeekState { tasks: Jv::Num(js_max(get(Some(f), "tasks")?, Some(&lt_))), per: week_per(Some(f)), met, bonus: or_undef(fb) });
        }
        let met = gt(sbonus.as_ref(), Some(&Jv::Num(0.0))) && ge(Some(&Jv::Num(ld)), goal.as_ref());
        Ok(WeekState { tasks: lt_, per: sper, met, bonus: or_undef(sbonus.clone()) })
    };
    let pick = |k: &str| -> R<Jv> {
        Ok(match &carry {
            Some(c) => match get(Some(c), k)? {
                None | Some(Jv::Null) => Jv::Num(0.0),
                Some(x) => x.clone(),
            },
            None => Jv::Num(0.0),
        })
    };
    let mut total = pick("tasks")?;
    let mut task_points = carry_points(carry.as_ref());
    let mut bonus_points = pick("bonusPoints")?;
    let mut weeks_met = pick("weeksMet")?;
    let mut keys: Vec<Jv> = live.iter().map(|(k, _)| Jv::Str(k.clone())).collect();
    for (k, _) in &frozen {
        if !keys.iter().any(|x| same_value_zero(x, k)) {
            keys.push(k.clone());
        }
    }
    for wk in &keys {
        let w = week_of(wk)?;
        total = js_add(Some(&total), Some(&w.tasks));
        task_points += to_num(Some(&w.tasks)) * w.per;
        if w.met {
            weeks_met = js_add(Some(&weeks_met), Some(&Jv::Num(1.0)));
            bonus_points = js_add(Some(&bonus_points), Some(&w.bonus));
        }
    }
    let current = week_of(&this_week)?;
    let mut streak = 0.0;
    let mut cursor = if current.met { this_week.clone() } else { Jv::Str(add_weeks(&to_str(Some(&this_week)), -1)) };
    let mut i = 0;
    while i < LEDGER_MAX_WEEKS && (carry.is_none() || gt(Some(&cursor), carry_until.as_ref())) && week_of(&cursor)?.met {
        streak += 1.0;
        cursor = Jv::Str(add_weeks(&to_str(Some(&cursor)), -1));
        i += 1;
    }
    let this_days = live.iter().find(|(k, _)| Jv::Str(k.clone()).strict_eq(&this_week)).map(|(_, l)| l.days).unwrap_or(0.0);
    let today_count = match def(activity) {
        Some(Jv::Obj(o)) => match def(o.get(&String::from_utf16_lossy(&to_str(today)))) {
            None | Some(Jv::Null) => Jv::Num(0.0),
            Some(x) => x.clone(),
        },
        _ => Jv::Num(0.0),
    };
    Ok(obj(vec![
        ("totalPoints", js_add(Some(&Jv::Num(task_points)), Some(&bonus_points))),
        ("taskPoints", Jv::Num(task_points)),
        ("bonusPoints", bonus_points),
        ("totalTasks", total),
        ("weeksMet", weeks_met),
        ("weekStreak", Jv::Num(streak)),
        ("thisWeekActiveDays", Jv::Num(this_days)),
        ("thisWeekGoalDays", or_undef(goal)),
        ("thisWeekMet", Jv::Bool(current.met)),
        ("todayCount", today_count),
    ]))
}

/// What I earned, line by line: `{day, points, kind, note?, count?}`, the
/// oldest first. `task` = a done task with its title, `week` = a bonus on the
/// day the goal was reached, `older` = what of a finished week (or of the
/// folded ones) is only left as a number, on its last day. The sum is always
/// [`compute`]'s total.
fn earned(done: &[(String, Jv, Option<Jv>)], sch: Option<&Jv>, today: Option<&Jv>, ledger: Option<&Jv>) -> R<Jv> {
    let this_week = monday_jv(today)?;
    let now = to_str(today);
    let ledger = normalize_ledger(ledger)?;
    let carry = opt(ledger.as_ref(), "carry").filter(|c| to_str(opt(Some(c), "until").as_ref()) < this_week);
    let until = carry.as_ref().map(|c| to_str(opt(Some(c), "until").as_ref()));
    let mut weeks: Vec<(U16, Option<Jv>, Vec<(String, f64, Option<Jv>)>)> = Vec::new();
    for f in array_or_empty(opt(ledger.as_ref(), "weeks").as_ref(), "weeks.map")?.iter() {
        let w = to_str(opt(Some(f), "w").as_ref());
        if w < this_week {
            weeks.push((w, Some(f.clone()), Vec::new()));
        }
    }
    for (day, n, title) in done {
        let d: U16 = day.encode_utf16().collect();
        let n = to_num(Some(n));
        if !is_day(Some(&Jv::Str(d.clone()))) || d > now || !n.is_finite() {
            continue;
        }
        let w = monday_of(&d);
        if until.as_ref().is_some_and(|u| w <= *u) {
            continue;
        }
        let at = weeks.iter().position(|x| x.0 == w).unwrap_or_else(|| {
            weeks.push((w, None, Vec::new()));
            weeks.len() - 1
        });
        weeks[at].2.push((day.clone(), n, title.clone()));
    }
    weeks.sort_by(|a, b| a.0.cmp(&b.0));
    let sunday = |w: &[u16]| String::from_utf16_lossy(&iso_from_days(parse_day(w).map(|d| d + 6)));
    let line = |day: &str, points: f64, kind: &str, note: Option<Jv>, count: Option<f64>| {
        let mut o = vec![("day", Jv::s(day)), ("points", Jv::Num(points)), ("kind", Jv::s(kind))];
        if let Some(t) = note {
            o.push(("note", t));
        }
        if let Some(c) = count {
            o.push(("count", Jv::Num(c)));
        }
        obj(o)
    };
    let mut out = Vec::new();
    if let Some(c) = &carry {
        let day = sunday(&to_str(opt(Some(c), "until").as_ref()));
        let (tasks, points) = (count(opt(Some(c), "tasks").as_ref(), 10_000_000.0), carry_points(Some(c)));
        if points > 0.0 {
            out.push(line(&day, points, "older", None, Some(tasks)));
        }
        let bonus = count(opt(Some(c), "bonusPoints").as_ref(), 10_000_000.0);
        if bonus > 0.0 {
            out.push(line(&day, bonus, "week", None, None));
        }
    }
    for (w, frozen, mut items) in weeks {
        items.sort_by(|a, b| a.0.cmp(&b.0));
        let f = frozen.as_ref();
        let per = f.map_or_else(|| task_points(sch), |f| week_per(Some(f)));
        let held = |k: &str| f.map_or(0.0, |f| finite(opt(Some(f), k).as_ref()).unwrap_or(0.0));
        let of = |k: &str, live: &str| f.map_or_else(|| finite(opt(sch, live).as_ref()).unwrap_or(0.0), |_| held(k));
        let (bonus, goal) = (of("bonus", "weeklyBonus"), of("goal", "weeklyGoalDays"));
        let mut days: Vec<&str> = items.iter().map(|i| i.0.as_str()).collect();
        days.dedup();
        let live: f64 = items.iter().map(|i| i.1).sum();
        let last = sunday(&w);
        for (day, n, title) in &items {
            out.push(line(day, n * per, "task", title.clone(), None));
        }
        let left = held("tasks") - live;
        if left > 0.0 {
            out.push(line(&last, left * per, "older", None, Some(left)));
        }
        if bonus > 0.0 && held("days").max(days.len() as f64) >= goal {
            let day = days.get((goal as usize).max(1) - 1).copied().unwrap_or(&last);
            out.push(line(day, bonus, "week", None, None));
        }
    }
    Ok(Jv::Arr(out))
}

/// What the reward card says under the points (4477wy), in its order: each
/// `say` is the text's key under `reward.` with what stands in it. Nothing
/// done yet: how it starts. With a weekly bonus the week and, from one on,
/// the weeks in a row; without one what was done today.
pub fn said(stats: Option<&Jv>, sch: Option<&Jv>) -> R<Jv> {
    let zero = Jv::Num(0.0);
    let n = |k: &str| -> R<Jv> { Ok(or_undef(get(stats, k)?.cloned())) };
    let (active, streak, today) = (n("thisWeekActiveDays")?, n("weekStreak")?, n("todayCount")?);
    let mut out = Vec::new();
    if same(Some(&n("totalPoints")?), Some(&zero)) && same(Some(&active), Some(&zero)) {
        out.push(obj(vec![("say", Jv::s("emptyHint"))]));
        return Ok(Jv::Arr(out));
    }
    if gt(get(sch, "weeklyBonus")?, Some(&zero)) {
        out.push(obj(vec![("say", Jv::s("weekProgress")), ("active", active), ("goal", n("thisWeekGoalDays")?)]));
        if gt(Some(&streak), Some(&zero)) {
            out.push(obj(vec![("say", Jv::s("streak")), ("count", streak)]));
        }
    } else if gt(Some(&today), Some(&zero)) {
        out.push(obj(vec![("say", Jv::s("todayCount")), ("count", today)]));
    }
    Ok(Jv::Arr(out))
}

/// `settleRewardLedger(activityByDay, scheme, today, ledger)`: `null` when nothing changes.
pub fn settle_ledger(activity: Option<&Jv>, sch: Option<&Jv>, today: Option<&Jv>, ledger: Option<&Jv>) -> R<Jv> {
    let this_week = Jv::Str(monday_jv(today)?);
    let carry = opt(ledger, "carry");
    let until = opt(carry.as_ref(), "until");
    let live = live_weeks(activity, today, until.as_ref());
    let mut by_week: Vec<(Jv, Jv)> = Vec::new();
    for e in array_or_empty(opt(ledger, "weeks").as_ref(), "(ledger?.weeks ?? []).map")?.iter() {
        let w = or_undef(get(Some(e), "w")?.cloned());
        match by_week.iter_mut().find(|(k, _)| same_value_zero(k, &w)) {
            Some(slot) => slot.1 = e.clone(),
            None => by_week.push((w, e.clone())),
        }
    }
    let mut changed = false;
    for (wk, l) in &live {
        let wkj = Jv::Str(wk.clone());
        if ge(Some(&wkj), Some(&this_week)) {
            continue;
        }
        let slot = by_week.iter().position(|(k, _)| same_value_zero(k, &wkj));
        match slot {
            None => {
                let mut week = vec![
                    ("w", wkj.clone()),
                    ("tasks", l.tasks.clone()),
                    ("days", Jv::Num(l.days)),
                    ("bonus", or_undef(get(sch, "weeklyBonus")?.cloned())),
                    ("goal", or_undef(get(sch, "weeklyGoalDays")?.cloned())),
                ];
                if task_points(sch) != 1.0 {
                    week.push(("points", Jv::Num(task_points(sch))));
                }
                by_week.push((wkj.clone(), obj(week)));
                changed = true;
            }
            Some(i) => {
                let f = by_week[i].1.clone();
                if gt(Some(&l.tasks), get(Some(&f), "tasks")?) || gt(Some(&Jv::Num(l.days)), get(Some(&f), "days")?) {
                    let mut o = f.spread();
                    o.set("tasks", Jv::Num(js_max(get(Some(&f), "tasks")?, Some(&l.tasks))));
                    o.set("days", Jv::Num(js_max(get(Some(&f), "days")?, Some(&Jv::Num(l.days)))));
                    by_week[i].1 = Jv::Obj(o);
                    changed = true;
                }
            }
        }
    }
    if !changed {
        return Ok(Jv::Null);
    }
    let mut o = JsObject::new();
    o.set("weeks", Jv::Arr(by_week.into_iter().map(|(_, e)| e).collect()));
    set(&mut o, "carry", carry);
    Ok(normalize_ledger(Some(&Jv::Obj(o)))?.unwrap_or(Jv::Null))
}

// ── the settings store ──────────────────────────────────────────────────────

impl<'a> Session<'a> {
    /// `loadRewardConfig()`.
    pub fn reward_config(&mut self) -> R<Jv> {
        let Some(raw) = self.read(&keys::AREGOLAND_REWARD_CONFIG) else { return Ok(default_config()) };
        if raw.is_empty() {
            return Ok(default_config());
        }
        match Jv::parse(&raw) {
            Some(v) => normalize_config(Some(&v)),
            None => Ok(default_config()),
        }
    }

    fn write_reward_config(&mut self, cfg: &Jv) {
        self.write(&keys::AREGOLAND_REWARD_CONFIG, super::store::stringify(cfg).unwrap_or_default());
        self.effect("rewardChanged", vec![]);
    }

    /// The config with the frozen weeks merged into `next`.
    fn write_merged(&mut self, next: Jv) -> R<()> {
        let mine = self.reward_config()?;
        let ledger = merge_ledgers(opt(Some(&mine), "ledger").as_ref(), opt(Some(&next), "ledger").as_ref())?;
        let cfg = match ledger {
            Some(l) if truthy(Some(&l)) => {
                let mut o = next.spread();
                o.set("ledger", l);
                Jv::Obj(o)
            }
            _ => next,
        };
        self.write_reward_config(&cfg);
        Ok(())
    }

    /// `saveRewardConfig(config)`.
    pub fn save_reward_config(&mut self, config: Option<&Jv>) -> R<()> {
        let next = normalize_config(config)?;
        self.write_merged(next)
    }

    /// What the settings show (4477ahg): `{ enabled, goal, goals, bonus,
    /// bonuses, task, tasks }`. A named example shows as its values („Nur Punkte" = bonus 0).
    pub fn reward_settings(&mut self) -> R<Jv> {
        let c = self.reward_config()?;
        let sch = opt(Some(&c), "scheme");
        let goal = to_num(opt(sch.as_ref(), "weeklyGoalDays").as_ref());
        let bonus = to_num(opt(sch.as_ref(), "weeklyBonus").as_ref());
        let task = task_points(sch.as_ref());
        Ok(obj(vec![
            ("enabled", or_undef(opt(Some(&c), "enabled"))),
            ("goal", Jv::Num(goal)),
            ("goals", choices(&GOALS, goal)),
            ("bonus", Jv::Num(bonus)),
            ("bonuses", choices(&BONUSES, bonus)),
            ("task", Jv::Num(task)),
            ("tasks", choices(&TASKS, task)),
        ]))
    }

    /// One change of the settings (4477ahg), only what changed: `enabled`,
    /// `goal`, `bonus`, `task`. A goal, a bonus or points per task make the values the person's own
    /// („custom"); the frozen weeks stay.
    pub fn set_reward(&mut self, change: Option<&Jv>) -> R<()> {
        let c = self.reward_config()?;
        let mut next = c.spread();
        if let Some(Jv::Bool(on)) = opt(change, "enabled") {
            next.set("enabled", Jv::Bool(on));
        }
        let (goal, bonus) = (finite(opt(change, "goal").as_ref()), finite(opt(change, "bonus").as_ref()));
        let task = finite(opt(change, "task").as_ref());
        if goal.is_some() || bonus.is_some() || task.is_some() {
            let mut sch = opt(Some(&c), "scheme").map(|s| s.spread()).unwrap_or_default();
            if let Some(n) = goal {
                sch.set("weeklyGoalDays", Jv::Num(n));
            }
            if let Some(n) = bonus {
                sch.set("weeklyBonus", Jv::Num(n));
            }
            if let Some(n) = task {
                sch.set("taskPoints", Jv::Num(n));
            }
            next.set("preset", Jv::s("custom"));
            next.set("scheme", Jv::Obj(sch));
        }
        self.save_reward_config(Some(&Jv::Obj(next)))
    }

    /// `applyIncomingRewardConfig(value)`: an own device's value, its weeks merged.
    pub fn apply_incoming_reward(&mut self, value: Option<&Jv>) -> R<()> {
        if !truthy(value) || !matches!(def(value), Some(Jv::Obj(_)) | Some(Jv::Arr(_))) {
            return Ok(());
        }
        let next = normalize_config(value)?;
        self.write_merged(next)
    }

    /// `settleRewardWeeks(activityByDay, today)`.
    pub fn settle_reward_weeks(&mut self, activity: Option<&Jv>, today: Option<&Jv>) -> R<()> {
        let cfg = self.reward_config()?;
        if !matches!(opt(Some(&cfg), "enabled"), Some(Jv::Bool(true))) {
            return Ok(());
        }
        self.settle_weeks_always(activity, today)
    }

    /// The same while the reward is off: tasks are about to be deleted, and
    /// what they gave must be there when it is switched on (7048).
    pub(super) fn settle_weeks_always(&mut self, activity: Option<&Jv>, today: Option<&Jv>) -> R<()> {
        let cfg = self.reward_config()?;
        let next = settle_ledger(activity, opt(Some(&cfg), "scheme").as_ref(), today, opt(Some(&cfg), "ledger").as_ref())?;
        if truthy(Some(&next)) {
            let mut o = cfg.spread();
            o.set("ledger", next);
            self.write_reward_config(&Jv::Obj(o));
        }
        Ok(())
    }
}

/// The question names of this piece, for the part's dispatch.
pub fn query(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Option<Jv>>> {
    Ok(Some(match q {
        "rwNormalize" => Some(normalize_config(g("c").as_ref())?),
        "rwNormalizeLedger" => normalize_ledger(g("raw").as_ref())?,
        "rwMerge" => merge_ledgers(g("a").as_ref(), g("b").as_ref())?,
        "rwLoad" => Some(s.reward_config()?),
        "rwSettings" => Some(s.reward_settings()?),
        // `REWARD_PRESETS` (4456g): the named examples, fresh objects.
        "rwPresets" => Some(obj(vec![("gentle", preset_scheme("gentle")), ("push", preset_scheme("push")), ("pointsOnly", preset_scheme("pointsOnly"))])),
        "rwActivity" => {
            let own = super::members::own_of(g("own").as_ref());
            Some(s.reward_activity(g("tasks").as_ref(), g("myDeviceId").as_ref(), &own)?)
        }
        "rwEarned" => {
            let own = super::members::own_of(g("own").as_ref());
            let done = s.reward_done(g("tasks").as_ref(), g("myDeviceId").as_ref(), &own)?;
            Some(earned(&done, g("scheme").as_ref(), g("today").as_ref(), g("ledger").as_ref())?)
        }
        "rwFinished" => {
            let own = super::members::own_of(g("own").as_ref());
            Some(s.finished_in(g("tasks").as_ref(), g("group").as_ref(), g("me").as_ref(), &own)?)
        }
        "rwMonday" => Some(Jv::Str(monday_jv(g("day").as_ref())?)),
        "rwCompute" => Some(compute(g("activity").as_ref(), g("scheme").as_ref(), g("today").as_ref(), g("ledger").as_ref())?),
        "rwSaid" => Some(said(g("stats").as_ref(), g("scheme").as_ref())?),
        "rwSettleLedger" => Some(settle_ledger(g("activity").as_ref(), g("scheme").as_ref(), g("today").as_ref(), g("ledger").as_ref())?),
        _ => return Ok(None),
    }))
}

/// The action names of this piece.
pub fn act(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Option<Jv>>> {
    Ok(Some(match q {
        "rwSave" => {
            s.save_reward_config(g("config").as_ref())?;
            None
        }
        "rwSet" => {
            s.set_reward(g("set").as_ref())?;
            None
        }
        "rwApplyIncoming" => {
            s.apply_incoming_reward(g("value").as_ref())?;
            None
        }
        "rwSettleWeeks" => {
            s.settle_reward_weeks(g("activity").as_ref(), g("today").as_ref())?;
            None
        }
        _ => return Ok(None),
    }))
}

