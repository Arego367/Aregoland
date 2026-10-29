//! The credit schedule (11.14, 11.23), moved from the credit half of
//! `src/app/lib/pocket-money.ts` („Gutschrift-Rechnung, geteilt mit dem
//! Budget“): when a credit falls due under a rule (weekly on a weekday,
//! monthly on a day 1–28), the credits a schedule carries (carried credits
//! from before its history, the closed periods, the running period — a day
//! counts ONCE, the first hit wins), closing a schedule at a change (the cut
//! is today), where its history begins, lifting stored credit rows into
//! `carried`, the union of two `carried` lists, the merge of a received
//! schedule (LWW over `updatedAt`, `carried` united) and the shape a received
//! history must have.
//!
//! Written over JavaScript values ([`Jv`]) with JavaScript's coercions, as the
//! web code ran them on whatever lies in the store — so the budget
//! (`group_budget.rs`, 4004a) uses it now and pocket money can later. Until
//! pocket money's own port the web keeps its copy of these rules in
//! `pocket-money.ts`; `circle-budget.json` pins them through the budget.
//!
//! Date maths is UTC on whole days (no time zones, no DST). `Date.parse` of a
//! `YYYY-MM-DD` day is computed here (V8 takes day 29–31 of any month and
//! counts on into the next one); any other text is asked of the web
//! ([`Ask::date_parse`]).

use std::collections::HashMap;

use super::ask::Ask;
use super::stamp;
use crate::cards::cooking::jsx::{self, Lit};
use crate::js::js_number;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::viewmodel::CoreError;

const DAY_MS: f64 = 86_400_000.0;
/// Safety cap of one run of dates — no floor: a floor would let old credits vanish.
pub const MAX_CREDIT_DATES: usize = 5000;
/// Most entries per list (`history`, `carried`) on receipt.
pub const MAX_CREDIT_HISTORY: usize = 5000;
/// Most cents of one credit.
pub const MAX_CREDIT_CENTS: f64 = 100_000.0;
/// 2950f: the earliest day a period or a carried credit may begin.
pub const MIN_CREDIT_DATE: &str = "2026-01-01";
/// The largest time value (ECMAScript TimeClip).
const MAX_TIME: f64 = 8.64e15;

/// The `RangeError` of `toISOString()` on an invalid date — the adapter
/// rethrows it (`circle-core.ts`, the rule the moments' labels brought).
pub fn range_err() -> CoreError {
    CoreError::Refused("moment-range-error")
}

// ── JavaScript's values ─────────────────────────────────────────────────────

enum Prim {
    Num(f64),
    Str(U16),
}

/// ToPrimitive (number hint) of a parsed value.
fn prim(v: Option<&Jv>) -> Prim {
    match v {
        None => Prim::Num(f64::NAN),
        Some(Jv::Null) => Prim::Num(0.0),
        Some(Jv::Bool(b)) => Prim::Num(*b as u8 as f64),
        Some(Jv::Num(n)) => Prim::Num(*n),
        Some(Jv::Str(s)) => Prim::Str(s.clone()),
        Some(other) => Prim::Str(jsx::to_js_string(Some(other))),
    }
}

fn prim_num(p: &Prim) -> f64 {
    match p {
        Prim::Num(n) => *n,
        Prim::Str(s) => js_number(&serde_json::Value::String(lossy(s))),
    }
}

/// IsLessThan(a, b): two strings by UTF-16 code units, else as numbers
/// (`None` = undefined, a NaN).
fn less(a: Option<&Jv>, b: Option<&Jv>) -> Option<bool> {
    let (pa, pb) = (prim(a), prim(b));
    if let (Prim::Str(x), Prim::Str(y)) = (&pa, &pb) {
        return Some(x < y);
    }
    let (x, y) = (prim_num(&pa), prim_num(&pb));
    if x.is_nan() || y.is_nan() { None } else { Some(x < y) }
}

/// `a < b`.
pub fn lt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(a, b) == Some(true)
}

/// `a > b`.
pub fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(b, a) == Some(true)
}

/// `a <= b`.
pub fn le(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(b, a) == Some(false)
}

/// `Number(v)`.
pub fn to_number(v: Option<&Jv>) -> f64 {
    prim_num(&prim(v))
}

/// `a + b`: a string when either side is one after ToPrimitive, else a sum.
pub fn add(a: Option<&Jv>, b: Option<&Jv>) -> Jv {
    let (pa, pb) = (prim_keep(a), prim_keep(b));
    match (&pa, &pb) {
        (Some(Jv::Str(_)), _) | (_, Some(Jv::Str(_))) => {
            let mut s = jsx::to_js_string(pa.as_ref());
            s.extend(jsx::to_js_string(pb.as_ref()));
            Jv::Str(s)
        }
        _ => Jv::Num(to_number(pa.as_ref()) + to_number(pb.as_ref())),
    }
}

/// ToPrimitive keeping the type (`undefined` stays `None`).
fn prim_keep(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(o @ (Jv::Arr(_) | Jv::Obj(_))) => Some(Jv::Str(jsx::to_js_string(Some(o)))),
        other => other.cloned(),
    }
}

/// `Number.isInteger(v)`.
pub fn is_integer(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if n.is_finite() && n.trunc() == *n)
}

/// `Number.isSafeInteger(v)` of a number.
pub fn is_safe_integer(n: f64) -> bool {
    n.is_finite() && n.trunc() == n && n.abs() <= 9_007_199_254_740_991.0
}

/// `Math.round(n)`.
pub fn round(n: f64) -> f64 {
    if !n.is_finite() || n == 0.0 {
        return n;
    }
    if n > 0.0 && n < 0.5 {
        return 0.0;
    }
    if n < 0.0 && n >= -0.5 {
        return -0.0;
    }
    let f = n.floor();
    if n - f >= 0.5 { f + 1.0 } else { f }
}

/// `list.sort((a, b) => key(a).localeCompare(key(b)))` — or `key(b)` first
/// for `newest_first` — with the `TypeError` a receiver that is no string
/// throws. The order of texts beyond printable ASCII is the web's
/// ([`Ask::collation`]).
pub fn locale_sort(ask: &mut Ask, list: &mut [Jv], key: &dyn Fn(&Jv) -> Option<Jv>, newest_first: bool) -> Result<(), CoreError> {
    let texts: Vec<U16> = list.iter().map(|v| jsx::to_js_string(key(v).as_ref())).collect();
    let ranks = ask.collation(&texts);
    let mut err = false;
    jsx::v8_sort(list, &mut |a, b| {
        let (x, y) = if newest_first { (key(b), key(a)) } else { (key(a), key(b)) };
        match x {
            Some(Jv::Str(a)) => {
                let b = jsx::to_js_string(y.as_ref());
                match ranks.as_ref().and_then(|r| Some((r.get(&a)?, r.get(&b)?))) {
                    Some((ra, rb)) => ra < rb,
                    None => text::collate(&a, &b) == std::cmp::Ordering::Less,
                }
            }
            _ => {
                err = true;
                false
            }
        }
    });
    if err { Err(jsx::type_err()) } else { Ok(()) }
}

/// SameValueZero as a hash key (`Map` keys): parsed objects are never the
/// same, so each gets a key of its own.
#[derive(Hash, PartialEq, Eq)]
enum Key {
    Undefined,
    Null,
    Bool(bool),
    Num(u64),
    Str(U16),
    Unique(usize),
}

/// A `Map` keyed by SameValueZero, in insertion order.
#[derive(Default)]
pub struct ByKey {
    at: HashMap<Key, usize>,
    pub values: Vec<Jv>,
    unique: usize,
}

impl ByKey {
    fn key(&mut self, k: Option<&Jv>) -> Key {
        match k {
            None => Key::Undefined,
            Some(Jv::Null) => Key::Null,
            Some(Jv::Bool(b)) => Key::Bool(*b),
            Some(Jv::Num(n)) => Key::Num(if n.is_nan() { f64::NAN.to_bits() } else { (n + 0.0).to_bits() }),
            Some(Jv::Str(s)) => Key::Str(s.clone()),
            Some(_) => {
                self.unique += 1;
                Key::Unique(self.unique)
            }
        }
    }
    fn lookup(&self, k: Option<&Jv>) -> Option<usize> {
        let key = match k {
            None => Key::Undefined,
            Some(Jv::Null) => Key::Null,
            Some(Jv::Bool(b)) => Key::Bool(*b),
            Some(Jv::Num(n)) => Key::Num(if n.is_nan() { f64::NAN.to_bits() } else { (n + 0.0).to_bits() }),
            Some(Jv::Str(s)) => Key::Str(s.clone()),
            Some(_) => return None,
        };
        self.at.get(&key).copied()
    }
    pub fn has(&self, k: Option<&Jv>) -> bool {
        self.lookup(k).is_some()
    }
    pub fn get(&self, k: Option<&Jv>) -> Option<&Jv> {
        self.lookup(k).map(|i| &self.values[i])
    }
    pub fn set(&mut self, k: Option<&Jv>, v: Jv) {
        match self.lookup(k) {
            Some(i) => self.values[i] = v,
            None => {
                let key = self.key(k);
                self.at.insert(key, self.values.len());
                self.values.push(v);
            }
        }
    }
}

/// `[...v]` of a value the code spreads or iterates (`for … of`): an
/// array's elements, a string's code points, else the `TypeError`.
pub fn iterate(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        Some(v) => v.iterate().map_err(|_| jsx::type_err()),
        None => Err(jsx::type_err()),
    }
}

/// `v ?? []` iterated.
pub fn iterate_or_empty(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        some => iterate(some),
    }
}

// ── Dates ───────────────────────────────────────────────────────────────────

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// `new Date(ms).toISOString()` for every valid time value (`+YYYYYY` /
/// `-YYYYYY` outside 0000–9999); `None` where JavaScript throws.
pub fn iso_string(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms.abs() > MAX_TIME {
        return None;
    }
    let ms = ms.trunc() as i64;
    let (y, m, d) = civil_from_days(ms.div_euclid(86_400_000));
    let rest = ms.rem_euclid(86_400_000);
    let year = if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else if y < 0 {
        format!("-{:06}", -y)
    } else {
        format!("+{y:06}")
    };
    Some(format!("{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000))
}

/// `new Date(ms).toISOString().slice(0, 10)` (`dayString`).
pub fn day_string(ms: f64) -> Result<U16, CoreError> {
    let t = iso_string(ms).ok_or_else(range_err)?;
    Ok(u16s(&t[..10]))
}

/// `/^\d{4}-\d{2}-\d{2}$/.test(s)`.
pub fn date_shaped(s: &[u16]) -> bool {
    s.len() == 10 && s.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == b'-' as u16 } else { (b'0' as u16..=b'9' as u16).contains(&u) })
}

/// `Date.parse(v + "T00:00:00Z")` (NaN as NaN): a `YYYY-MM-DD` day here,
/// anything else asked.
pub fn day_ms(ask: &mut Ask, v: Option<&Jv>) -> f64 {
    let s = jsx::to_js_string(v);
    if date_shaped(&s) {
        let n = |a: usize, b: usize| s[a..b].iter().fold(0i64, |n, &u| n * 10 + (u - b'0' as u16) as i64);
        let (y, m, d) = (n(0, 4), n(5, 7), n(8, 10));
        if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
            return f64::NAN;
        }
        return (days_from_civil(y, m, 1) + d - 1) as f64 * DAY_MS;
    }
    let mut t = s;
    t.extend(u16s("T00:00:00Z"));
    ask.date_parse(&t).unwrap_or(f64::NAN)
}

/// `isCalendarDate(v)` (2950f): a string `YYYY-MM-DD` that is a real day.
pub fn is_calendar_date(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = v else { return false };
    if !date_shaped(s) {
        return false;
    }
    let mut ask = Ask::default();
    let ms = day_ms(&mut ask, v);
    ms.is_finite() && day_string(ms).is_ok_and(|d| &d == s)
}

/// The UTC (year, month 0–11, day of week 0–6) of a valid time value.
fn utc_parts(ms: f64) -> (f64, f64, f64) {
    let days = (ms / DAY_MS).floor() as i64;
    let (y, m, _) = civil_from_days(days);
    (y as f64, (m - 1) as f64, (days + 4).rem_euclid(7) as f64)
}

/// V8's year range of `MakeDay` (`DateCache::kMaxYear`).
const MAX_YEAR: f64 = 1_000_000.0;

/// `Date.UTC(year, month, day)` for whole numbers, as V8 computes it
/// (`MakeDay` refuses a year beyond ±1 000 000; TimeClip: NaN beyond range).
fn date_utc(year: f64, month: f64, day: f64) -> f64 {
    if !year.is_finite() || !month.is_finite() || !day.is_finite() || year.abs() > MAX_YEAR {
        return f64::NAN;
    }
    let ym = year + (month / 12.0).floor();
    let mn = month.rem_euclid(12.0);
    let first = days_from_civil(ym as i64, mn as i64 + 1, 1) as f64;
    let t = (first + day - 1.0) * DAY_MS;
    if !t.is_finite() || t.abs() > MAX_TIME { f64::NAN } else { t + 0.0 }
}

/// `creditDatesBetween(rule, from, until)`: every due day of a rule from
/// `from` to `until`, both included, at most [`MAX_CREDIT_DATES`].
pub fn dates_between(ask: &mut Ask, rule: &Jv, from: Option<&Jv>, until: Option<&Jv>) -> Result<Vec<U16>, CoreError> {
    let mut out = Vec::new();
    let from_ms = day_ms(ask, from);
    let until_ms = day_ms(ask, until);
    if !from_ms.is_finite() || !until_ms.is_finite() || from_ms > until_ms {
        return Ok(out);
    }
    let r = |k: &str| jsx::get(Some(rule), k);
    if r("rhythm").is_some_and(|v| v.is_str("weekly")) {
        let Some(Jv::Num(w)) = r("weekday").filter(|v| is_integer(Some(v))) else { return Ok(out) };
        let shift = ((w - utc_parts(from_ms).2) + 7.0) % 7.0;
        let mut t = from_ms + shift * DAY_MS;
        while t <= until_ms && out.len() < MAX_CREDIT_DATES {
            out.push(day_string(t)?);
            t += 7.0 * DAY_MS;
        }
        return Ok(out);
    }
    let Some(Jv::Num(day)) = r("dayOfMonth").filter(|v| is_integer(Some(v))) else { return Ok(out) };
    let (mut year, mut month, _) = utc_parts(from_ms);
    while out.len() < MAX_CREDIT_DATES {
        let t = date_utc(year, month, *day);
        if t.is_nan() && (*day > 0.0 || year > MAX_YEAR) {
            // JavaScript never leaves this loop: the day lies beyond every
            // time value and only grows (a day far ahead, or a year past
            // V8's range). The core stops — nothing was due.
            break;
        }
        if t > until_ms {
            break;
        }
        if t >= from_ms {
            out.push(day_string(t)?);
        }
        month += 1.0;
        if month == 12.0 {
            month = 0.0;
            year += 1.0;
        }
    }
    Ok(out)
}

/// `computeDueCreditDates(config, today)`: the due days of the RUNNING
/// period, from `startDate` to `today`.
pub fn due_dates(ask: &mut Ask, config: &Jv, today: Option<&Jv>) -> Result<Vec<U16>, CoreError> {
    if !jsx::truthy(jsx::prop(Some(config), "active")?) {
        return Ok(Vec::new());
    }
    dates_between(ask, config, jsx::get(Some(config), "startDate"), today)
}

/// `{id, date, amountCents}` (a member that is `undefined` left out).
pub fn credit(id: Option<&Jv>, date: Option<&Jv>, amount: Option<&Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("id", id.cloned());
    o.set("date", date.cloned());
    o.set("amountCents", amount.cloned());
    o.done()
}

/// `list.sort((a, b) => a.date.localeCompare(b.date))`.
fn sort_by_date(ask: &mut Ask, list: &mut [Jv]) -> Result<(), CoreError> {
    locale_sort(ask, list, &|v| jsx::get(Some(v), "date").cloned(), false)
}

/// `scheduledCredits(schedule, idFor, today)`: every credit a schedule
/// carries — carried credits, closed periods, the running period, in this
/// order; a day counts ONCE (the first hit wins), sorted by day.
pub fn scheduled(ask: &mut Ask, schedule: &Jv, id_for: &dyn Fn(&[u16]) -> Jv, today: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut by_date = ByKey::default();
    let take = |by_date: &mut ByKey, c: Jv| {
        let d = jsx::get(Some(&c), "date").cloned();
        if !by_date.has(d.as_ref()) {
            by_date.set(d.as_ref(), c);
        }
    };
    for c in iterate_or_empty(jsx::get(Some(schedule), "carried"))? {
        let f = |k: &str| jsx::prop(Some(&c), k);
        let made = credit(f("id")?, f("date")?, f("amountCents")?);
        // `take` keys by `credit.date`, the same value.
        let d = f("date")?.cloned();
        if !by_date.has(d.as_ref()) {
            by_date.set(d.as_ref(), made);
        }
    }
    for p in iterate_or_empty(jsx::get(Some(schedule), "history"))? {
        let p_until = jsx::prop(Some(&p), "until")?;
        let until = if lt(p_until, Some(today)) { p_until.cloned() } else { Some(today.clone()) };
        let p_from = jsx::get(Some(&p), "from").cloned();
        for date in dates_between(ask, &p, p_from.as_ref(), until.as_ref())? {
            let amount = jsx::get(Some(&p), "amountCents").cloned();
            take(&mut by_date, credit(Some(&id_for(&date)), Some(&Jv::Str(date)), amount.as_ref()));
        }
    }
    let amount = jsx::get(Some(schedule), "amountCents").cloned();
    for date in due_dates(ask, schedule, Some(today))? {
        take(&mut by_date, credit(Some(&id_for(&date)), Some(&Jv::Str(date)), amount.as_ref()));
    }
    let mut out = by_date.values;
    sort_by_date(ask, &mut out)?;
    Ok(out)
}

/// `mergeCarriedCredits(a, b)` over the elements of `[...a, ...b]`: one
/// credit per day — the smaller id, then the higher amount wins; sorted by day.
pub fn merge_carried(ask: &mut Ask, items: Vec<Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut by_date = ByKey::default();
    for c in &items {
        let f = |k: &str| jsx::prop(Some(c), k);
        let (id, date, amount) = (f("id")?, f("date")?, f("amountCents")?);
        let wins = match by_date.get(date) {
            None => true,
            Some(prev) => {
                let pf = |k: &str| jsx::get(Some(prev), k);
                lt(id, pf("id")) || (jsx::same(id, pf("id")) && gt(amount, pf("amountCents")))
            }
        };
        if wins {
            by_date.set(date, credit(id, date, amount));
        }
    }
    let mut out = by_date.values;
    sort_by_date(ask, &mut out)?;
    Ok(out)
}

/// `[...a, ...b]` for [`merge_carried`].
pub fn spread_two(a: Option<&Jv>, b: Vec<Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut all = iterate(a)?;
    all.extend(b);
    Ok(all)
}

/// `legacyCarriedCredits(stored, root)`: stored credit rows dated up to and
/// including `root` (where the history begins) as `carried`, one per day.
pub fn legacy_carried(ask: &mut Ask, stored: &[Jv], root: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut picked = Vec::new();
    for e in stored {
        let f = |k: &str| jsx::prop(Some(e), k);
        if f("kind")?.is_some_and(|k| k.is_str("credit")) && le(f("date")?, root) {
            picked.push(credit(f("id")?, f("date")?, f("amountCents")?));
        }
    }
    merge_carried(ask, picked)
}

/// `closeCreditSchedule(prev, today, legacy)`: the history of the NEXT
/// config — the previous one closed up to today; `legacy` united with its
/// `carried`, never replacing it.
pub fn close(ask: &mut Ask, prev: &Jv, today: &Jv, legacy: Vec<Jv>) -> Result<(Vec<Jv>, Vec<Jv>), CoreError> {
    let f = |k: &str| jsx::prop(Some(prev), k);
    let mut history = iterate_or_empty(f("history")?)?;
    if jsx::truthy(f("active")?) && le(f("startDate")?, Some(today)) {
        let mut p = Lit::new();
        p.set("from", f("startDate")?.cloned());
        p.set("until", Some(today.clone()));
        p.set("amountCents", f("amountCents")?.cloned());
        p.set("rhythm", f("rhythm")?.cloned());
        if f("rhythm")?.is_some_and(|r| r.is_str("weekly")) {
            p.set("weekday", f("weekday")?.cloned());
        } else {
            p.set("dayOfMonth", f("dayOfMonth")?.cloned());
        }
        history.push(p.done());
    }
    let carried = merge_carried(ask, spread_two(Some(&f("carried")?.cloned().filter(|c| !matches!(c, Jv::Null)).unwrap_or(Jv::Arr(Vec::new()))), legacy)?)?;
    Ok((history, carried))
}

/// `creditHistoryRoot(schedule)`: the earliest day the schedule can compute
/// itself; what lies before only `carried` can carry.
pub fn history_root(schedule: &Jv) -> Result<Option<Jv>, CoreError> {
    let mut root = jsx::prop(Some(schedule), "startDate")?.cloned();
    for p in iterate_or_empty(jsx::get(Some(schedule), "history"))? {
        let from = jsx::prop(Some(&p), "from")?;
        if lt(from, root.as_ref()) {
            root = from.cloned();
        }
    }
    Ok(root)
}

/// `startAfterHistory(history, today)`: today — but never before the end of
/// the history (a clock set back would make a config its own check refuses).
pub fn start_after_history(history: &[Jv], today: &Jv) -> Jv {
    match history.last() {
        Some(last) if last.truthy() => {
            let until = jsx::get(Some(last), "until");
            if gt(until, Some(today)) { until.cloned().unwrap_or(Jv::Null) } else { today.clone() }
        }
        _ => today.clone(),
    }
}

/// `${c.date}|${c.id}|${c.amountCents}` (`sameCarried`'s key).
fn key_text(c: &Jv) -> U16 {
    let f = |k: &str| jsx::get(Some(c), k);
    let mut s = jsx::to_js_string(f("date"));
    s.push(b'|' as u16);
    s.extend(jsx::to_js_string(f("id")));
    s.push(b'|' as u16);
    s.extend(jsx::to_js_string(f("amountCents")));
    s
}

/// `sameCarried(a, b)` with `b` = `local.carried ?? []` as it lies.
fn same_carried(a: &[Jv], b: &Jv) -> Result<bool, CoreError> {
    let len = match b {
        Jv::Arr(x) => x.len(),
        Jv::Str(s) => s.len(),
        _ => return Ok(false),
    };
    if a.len() != len {
        return Ok(false);
    }
    let Jv::Arr(bs) = b else { return Err(jsx::type_err()) }; // `b.map` of a string
    let mut keys = std::collections::HashSet::new();
    for c in bs {
        if matches!(c, Jv::Null) {
            return Err(jsx::type_err());
        }
        keys.insert(key_text(c));
    }
    Ok(a.iter().all(|c| keys.contains(&key_text(c))))
}

/// `mergeIncomingSchedule(local, remote)`: the config by LWW over
/// `updatedAt` (read as milliseconds, `area-stamp.ts`), `carried` united.
/// `None` = nothing changes here.
pub fn merge_incoming(ask: &mut Ask, local: Option<&Jv>, remote: &Jv, now: f64) -> Result<Option<Jv>, CoreError> {
    let Some(local) = local.filter(|l| l.truthy()) else { return Ok(Some(remote.clone())) };
    let lf = |k: &str| jsx::get(Some(local), k);
    let rf = |k: &str| jsx::get(Some(remote), k);
    let remote_newer = stamp::ms(ask, lf("updatedAt"), now) < stamp::ms(ask, rf("updatedAt"), now);
    let winner = if remote_newer { remote } else { local };
    if jsx::get(Some(winner), "history").is_none() {
        return Ok(remote_newer.then(|| remote.clone()));
    }
    let empty = Jv::Arr(Vec::new());
    let or_empty = |v: Option<&Jv>| v.filter(|x| !matches!(x, Jv::Null)).cloned().unwrap_or_else(|| empty.clone());
    let local_carried = or_empty(lf("carried"));
    let carried = merge_carried(ask, spread_two(Some(&local_carried), iterate(Some(&or_empty(rf("carried"))))?)?)?;
    if carried.len() > MAX_CREDIT_HISTORY {
        return Ok(remote_newer.then(|| remote.clone()));
    }
    if !remote_newer && same_carried(&carried, &local_carried)? {
        return Ok(None);
    }
    let mut o = Lit::new();
    o.spread(Some(winner));
    o.set("carried", Some(Jv::Arr(carried)));
    Ok(Some(o.done()))
}

/// `isValidRule(r)`.
fn valid_rule(r: &Jv) -> bool {
    let f = |k: &str| jsx::get(Some(r), k);
    let int_in = |v: Option<&Jv>, lo: f64, hi: f64| is_integer(v) && matches!(v, Some(Jv::Num(n)) if *n >= lo && *n <= hi);
    match f("rhythm") {
        Some(r) if r.is_str("weekly") => int_in(f("weekday"), 0.0, 6.0),
        Some(r) if r.is_str("monthly") => int_in(f("dayOfMonth"), 1.0, 28.0),
        _ => false,
    }
}

/// `isValidCents(n)`.
pub fn valid_cents(v: Option<&Jv>) -> bool {
    is_integer(v) && matches!(v, Some(Jv::Num(n)) if *n >= 0.0 && *n <= MAX_CREDIT_CENTS)
}

/// `upperDateCount(p)` of a period whose days are `YYYY-MM-DD`-shaped.
fn upper_date_count(p: &Jv) -> f64 {
    let mut ask = Ask::default();
    let from = day_ms(&mut ask, jsx::get(Some(p), "from"));
    let until = day_ms(&mut ask, jsx::get(Some(p), "until"));
    if !from.is_finite() || !until.is_finite() {
        return f64::INFINITY;
    }
    if jsx::get(Some(p), "rhythm").is_some_and(|r| r.is_str("weekly")) {
        return ((until - from) / (7.0 * DAY_MS)).floor() + 1.0;
    }
    let (a, b) = (utc_parts(from), utc_parts(until));
    (b.0 - a.0) * 12.0 + (b.1 - a.1) + 1.0
}

/// `isValidCreditHistory(c, carriedPrefix)`: the shape of a received history
/// — periods that FOLLOW each other (as `closeCreditSchedule` makes them),
/// at most [`MAX_CREDIT_DATES`] days in all, nothing before
/// [`MIN_CREDIT_DATE`], carried ids in the credits' band.
pub fn valid_history(c: &Jv, carried_prefix: &str) -> bool {
    let f = |k: &str| jsx::get(Some(c), k);
    let min = Jv::s(MIN_CREDIT_DATE);
    if !is_calendar_date(f("startDate")) || lt(f("startDate"), Some(&min)) {
        return false;
    }
    if let Some(h) = f("history") {
        let Jv::Arr(h) = h else { return false };
        if h.len() > MAX_CREDIT_HISTORY {
            return false;
        }
        let mut last_until = Jv::s("");
        let mut dates = 0.0;
        for p in h {
            if !p.truthy() {
                return false;
            }
            let g = |k: &str| jsx::get(Some(p), k);
            let (Some(from @ Jv::Str(fs)), Some(until @ Jv::Str(us))) = (g("from"), g("until")) else { return false };
            if !date_shaped(fs) || !date_shaped(us) || fs > us {
                return false;
            }
            if lt(Some(from), Some(&min)) || lt(Some(from), Some(&last_until)) {
                return false;
            }
            if !valid_cents(g("amountCents")) || !valid_rule(p) {
                return false;
            }
            dates += upper_date_count(p);
            if dates > MAX_CREDIT_DATES as f64 {
                return false;
            }
            last_until = until.clone();
        }
        if last_until.truthy() && (!matches!(f("startDate"), Some(Jv::Str(_))) || lt(f("startDate"), Some(&last_until))) {
            return false;
        }
    }
    if let Some(k) = f("carried") {
        let Jv::Arr(k) = k else { return false };
        if k.len() > MAX_CREDIT_HISTORY {
            return false;
        }
        let prefix = u16s(carried_prefix);
        for e in k {
            if !e.truthy() {
                return false;
            }
            let g = |n: &str| jsx::get(Some(e), n);
            let Some(Jv::Str(id)) = g("id") else { return false };
            if !id.starts_with(&prefix) {
                return false;
            }
            let Some(d @ Jv::Str(ds)) = g("date") else { return false };
            if !date_shaped(ds) || !valid_cents(g("amountCents")) {
                return false;
            }
            if lt(Some(d), Some(&min)) {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(s: &str) -> f64 {
        day_ms(&mut Ask::default(), Some(&Jv::s(s)))
    }

    #[test]
    fn days_and_their_text() {
        assert_eq!(day("2026-10-21"), 1_792_540_800_000.0);
        // V8 counts day 31 of February on into March.
        assert_eq!(day("2026-02-31"), 1_772_496_000_000.0);
        assert!(day("2026-13-01").is_nan() && day("2026-01-00").is_nan() && day("2026-01-32").is_nan());
        assert!(is_calendar_date(Some(&Jv::s("2028-02-29"))));
        assert!(!is_calendar_date(Some(&Jv::s("2026-02-29"))));
        assert_eq!(iso_string(8.64e15).as_deref(), Some("+275760-09-13T00:00:00.000Z"));
        assert_eq!(iso_string(-62_198_755_200_000.0).as_deref(), Some("-000001-01-01T00:00:00.000Z"));
        assert_eq!(iso_string(8.64e15 + 1.0), None);
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(0.49999999999999994), 0.0);
    }

    #[test]
    fn month_days_roll_like_date_utc() {
        assert_eq!(date_utc(2026.0, 1.0, 31.0), day("2026-03-03"));
        assert_eq!(date_utc(2026.0, 0.0, 0.0), day("2025-12-31"));
        assert_eq!(date_utc(2026.0, 12.0, 1.0), day("2027-01-01"));
        assert!(date_utc(2026.0, 0.0, 1e300).is_nan());
    }
}
