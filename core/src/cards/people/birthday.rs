//! The birthday in a profile (card 4, Support #74/#87, 2943; 4458c), moved
//! into the core from `src/app/lib/birthday.ts`. The birthday lies on the
//! device as an ISO date; only the reduced form travels to contacts — a part
//! that is switched off never leaves the device.
//!
//! * **Which parts are shared:** the free choice `birthdayParts` (each part
//!   only when it is `true`), else the old fixed level `birthdayPrecision`
//!   translated (`full`, `monthday`, `month`, `day`, and `none` — the value
//!   an older own device sends back), else all on. A level that names a
//!   member of every object's prototype (`toString`, `__proto__`, …) is in
//!   the table as JavaScript's `in` answers it, and its parts are none of the
//!   three — an empty object, as before.
//! * **The old level for an older own device:** the level that shows at most
//!   the parts switched on and as many of them as it can; `none` where no
//!   level fits (an old device then shares nothing — the safe direction).
//! * **The age units** (years … seconds, in that fixed order): from the
//!   profile, all when none were chosen; an empty list is a choice (no age).
//! * **The ISO date** `YYYY-MM-DD` (ASCII digits only), month 1–12, day 1–31.
//! * **The shared form:** the parts switched on; none = no birthday at all;
//!   the age units travel only with a full date, in the fixed order.
//! * **The receive check:** whole numbers only — year 1–9999, month 1–12,
//!   day 1–31 —, the units only beside a full date; nothing usable = none.
//! * **Which dates exist:** a calendar date as JavaScript's `Date` holds it
//!   (proleptic Gregorian, no 31 February, years below 100 as they are).
//! * **The age at a moment:** none before the birth; the totals floored from
//!   the difference, years and months from the two local calendar dates.
//!
//! The answers that are objects (`consts`, `parse`, `reduce`, `sanitize`,
//! `age`) cross as JSON text in the order JavaScript built them.
//!
//! What stays on the web: the device's zone — the adapter builds the local
//! `Date` of a date that exists and hands in the local calendar fields of
//! the two moments — and the formatting through `Intl`.

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::jsv::jv::Jv;
use crate::js::JsObject;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The units, coarse to fine — the display order and the valid values.
pub const AGE_UNITS: [&str; 6] = ["years", "months", "days", "hours", "minutes", "seconds"];

/// The old fixed levels, in their table's order: (name, day, month, year).
const LEGACY: [(&str, bool, bool, bool); 5] = [
    ("full", true, true, true),
    ("monthday", true, true, false),
    ("month", false, true, false),
    ("day", true, false, false),
    ("none", false, false, false),
];

#[derive(Debug, Clone)]
pub enum Query {
    /// `AGE_UNITS`, `ALL_BIRTHDAY_PARTS`.
    Consts {},
    /// `readBirthdayParts(profile)` — its `birthdayParts` and `birthdayPrecision`, JSON text each.
    Parts { parts: String, precision: String },
    /// `legacyPrecisionFor(parts)`.
    Legacy { parts: String },
    /// `readAgeUnits(profile)` — its `birthdayAgeUnits`.
    Units { raw: String },
    /// `parseBirthday(iso)`.
    Parse { iso: String },
    /// `reduceBirthday(iso, parts, ageUnits)`.
    Reduce { iso: String, parts: String, units: String },
    /// `hasAge(sb)`.
    HasAge { sb: String },
    /// `partsAllowAge(parts)` — the value `&&` gives.
    AllowAge { parts: String },
    /// `visibleAgeUnits(sb)`.
    Visible { sb: String },
    /// `sanitizeSharedBirthday(value)`.
    Sanitize { value: String },
    /// Does the calendar date exist (`calendarDate`)? JSON text each.
    Valid { year: String, month: String, day: String },
    /// `computeAge` — the difference in ms and the two local calendar dates
    /// (`getFullYear`, `getMonth`, `getDate`).
    Age { diff: f64, birth: [f64; 3], now: [f64; 3] },
}

fn fields(m: &mut Members, k: &str) -> Result<[f64; 3], String> {
    let l = m.list(k)?;
    let n: Vec<f64> = l.iter().map(|x| x.as_f64().ok_or_else(|| format!("`{k}` holds a non-number"))).collect::<Result<_, _>>()?;
    n.try_into().map_err(|_| format!("`{k}` is no triple"))
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "consts" => Query::Consts {},
        "parts" => Query::Parts { parts: m.string("parts")?, precision: m.string("precision")? },
        "legacy" => Query::Legacy { parts: m.string("parts")? },
        "units" => Query::Units { raw: m.string("raw")? },
        "parse" => Query::Parse { iso: m.string("iso")? },
        "reduce" => Query::Reduce { iso: m.string("iso")?, parts: m.string("parts")?, units: m.string("units")? },
        "hasAge" => Query::HasAge { sb: m.string("sb")? },
        "allowAge" => Query::AllowAge { parts: m.string("parts")? },
        "visible" => Query::Visible { sb: m.string("sb")? },
        "sanitize" => Query::Sanitize { value: m.string("value")? },
        "valid" => Query::Valid { year: m.string("year")?, month: m.string("month")?, day: m.string("day")? },
        "age" => Query::Age { diff: m.number("diff")?, birth: fields(m, "birth")?, now: fields(m, "now")? },
        other => return Err(format!("people query: unknown variant `birthday.{other}`")),
    })
}

fn units_in(list: &Jv) -> Result<Vec<&'static str>, CoreError> {
    let mut out = Vec::new();
    for u in AGE_UNITS {
        if js::includes(list, Some(&Jv::s(u)))? {
            out.push(u);
        }
    }
    Ok(out)
}

fn all_units() -> Vec<&'static str> {
    AGE_UNITS.to_vec()
}

/// An object in the order JavaScript built it (serde's map sorts its keys).
fn ordered(members: Vec<(&str, Jv)>) -> Jv {
    let mut o: JsObject<Jv> = Jv::obj();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn units_jv(u: Vec<&'static str>) -> Jv {
    Jv::Arr(u.into_iter().map(Jv::s).collect())
}

/// `x != null`.
fn present(v: Option<&Jv>) -> bool {
    !matches!(v, None | Some(Jv::Null))
}

pub fn parts(parts: &Jv, precision: &Jv) -> Value {
    if parts.truthy() && matches!(parts, Jv::Obj(_) | Jv::Arr(_)) {
        let is = |k: &str| matches!(parts.get(k), Some(Jv::Bool(true)));
        return json!({ "day": is("day"), "month": is("month"), "year": is("year") });
    }
    if let Jv::Str(s) = precision {
        let name = String::from_utf16_lossy(s);
        if let Some((_, d, m, y)) = LEGACY.iter().find(|(n, ..)| *n == name) {
            return json!({ "day": d, "month": m, "year": y });
        }
        // `name in table` through the prototype: its spread has no parts.
        if js::has_in(&Jv::Obj(Jv::obj()), &name).unwrap_or(false) {
            return json!({});
        }
    }
    json!({ "day": true, "month": true, "year": true })
}

pub fn legacy(parts: &Jv) -> Result<&'static str, CoreError> {
    let on = |k: &str| -> Result<bool, CoreError> { Ok(js::truthy(prop(Some(parts), k)?)) };
    let (pd, pm, py) = (on("day")?, on("month")?, on("year")?);
    let mut best = "none";
    let mut best_count = -1i32;
    for (name, d, m, y) in LEGACY {
        if (d && !pd) || (m && !pm) || (y && !py) {
            continue;
        }
        let count = d as i32 + m as i32 + y as i32;
        if count > best_count {
            best = name;
            best_count = count;
        }
    }
    Ok(best)
}

pub fn units(raw: &Jv) -> Result<Vec<&'static str>, CoreError> {
    match raw {
        Jv::Arr(_) => units_in(raw),
        _ => Ok(all_units()),
    }
}

/// `/^(\d{4})-(\d{2})-(\d{2})$/` and the month/day range.
pub fn parse(iso: &Jv) -> Option<(f64, f64, f64)> {
    let s: Vec<u16> = match iso {
        Jv::Str(s) => s.clone(),
        other => crate::jsv::jv::u16s(&js::key_of(Some(other))),
    };
    let digit = |u: u16| (b'0' as u16..=b'9' as u16).contains(&u);
    let dash = b'-' as u16;
    if s.len() != 10 || s[4] != dash || s[7] != dash || ![0, 1, 2, 3, 5, 6, 8, 9].iter().all(|&i| digit(s[i])) {
        return None;
    }
    let n = |a: usize, b: usize| s[a..b].iter().fold(0f64, |acc, &u| acc * 10.0 + (u - b'0' as u16) as f64);
    let (year, month, day) = (n(0, 4), n(5, 7), n(8, 10));
    if !(1.0..=12.0).contains(&month) || !(1.0..=31.0).contains(&day) {
        return None;
    }
    Some((year, month, day))
}

/// `hasAge` over a built form.
fn full(year: bool, month: bool, day: bool) -> bool {
    year && month && day
}

pub fn reduce(iso: &Jv, parts: &Jv, units: &Jv) -> Result<Jv, CoreError> {
    let Some((y, m, d)) = parse(iso) else { return Ok(Jv::Null) };
    let on = |k: &str| -> Result<bool, CoreError> { Ok(js::truthy(prop(Some(parts), k)?)) };
    let (py, pm, pd) = (on("year")?, on("month")?, on("day")?);
    if !py && !pm && !pd {
        return Ok(Jv::Null);
    }
    let mut out = Vec::new();
    if py {
        out.push(("year", Jv::Num(y)));
    }
    if pm {
        out.push(("month", Jv::Num(m)));
    }
    if pd {
        out.push(("day", Jv::Num(d)));
    }
    if full(py, pm, pd) {
        out.push(("ageUnits", units_jv(units_in(units)?)));
    }
    Ok(ordered(out))
}

pub fn has_age(sb: &Jv) -> Result<bool, CoreError> {
    let p = |k: &str| -> Result<bool, CoreError> { Ok(present(prop(Some(sb), k)?)) };
    Ok(p("year")? && p("month")? && p("day")?)
}

/// `parts.day && parts.month && parts.year`.
pub fn allow_age(parts: &Jv) -> Result<Value, CoreError> {
    for k in ["day", "month"] {
        let v = prop(Some(parts), k)?;
        if !js::truthy(v) {
            return Ok(v.map_or(Value::Null, Jv::to_value));
        }
    }
    Ok(prop(Some(parts), "year")?.map_or(Value::Null, Jv::to_value))
}

pub fn visible(sb: &Jv) -> Result<Vec<&'static str>, CoreError> {
    match prop(Some(sb), "ageUnits")? {
        Some(list @ Jv::Arr(_)) => units_in(list),
        _ => Ok(all_units()),
    }
}

/// A whole number in range, else none.
fn int(v: Option<&Jv>, min: f64, max: f64) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.trunc() == *n && *n >= min && *n <= max => Some(*n),
        _ => None,
    }
}

pub fn sanitize(value: &Jv) -> Result<Jv, CoreError> {
    if !value.truthy() || !matches!(value, Jv::Obj(_) | Jv::Arr(_)) {
        return Ok(Jv::Null);
    }
    let year = int(value.get("year"), 1.0, 9999.0);
    let month = int(value.get("month"), 1.0, 12.0);
    let day = int(value.get("day"), 1.0, 31.0);
    if year.is_none() && month.is_none() && day.is_none() {
        return Ok(Jv::Null);
    }
    let mut out = Vec::new();
    for (k, v) in [("year", year), ("month", month), ("day", day)] {
        if let Some(n) = v {
            out.push((k, Jv::Num(n)));
        }
    }
    if let Some(list @ Jv::Arr(_)) = value.get("ageUnits") {
        if full(year.is_some(), month.is_some(), day.is_some()) {
            out.push(("ageUnits", units_jv(units_in(list)?)));
        }
    }
    Ok(ordered(out))
}

fn leap(y: i64) -> bool {
    y.rem_euclid(4) == 0 && (y.rem_euclid(100) != 0 || y.rem_euclid(400) == 0)
}

fn days_in(y: i64, m: i64) -> i64 {
    match m {
        2 if leap(y) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `calendarDate(year, month, day) !== null`: the date exists as given, and
/// `Date` can hold it (±8.64e15 ms; the zone's offset is far inside a day).
pub fn valid(year: &Jv, month: &Jv, day: &Jv) -> bool {
    let whole = |v: &Jv| match v {
        Jv::Num(n) if n.is_finite() && n.trunc() == *n && n.abs() < 1e9 => Some(*n as i64),
        _ => None,
    };
    let (Some(y), Some(m), Some(d)) = (whole(year), whole(month), whole(day)) else { return false };
    if !(1..=12).contains(&m) || d < 1 || d > days_in(y, m) {
        return false;
    }
    (days_from_civil(y, m, d).abs() as f64) * 86_400_000.0 <= 8.64e15 - 86_400_000.0
}

pub fn age(diff: f64, birth: [f64; 3], now: [f64; 3]) -> Jv {
    if diff < 0.0 {
        return Jv::Null;
    }
    let total_seconds = (diff / 1000.0).floor();
    let total_minutes = (total_seconds / 60.0).floor();
    let total_hours = (total_minutes / 60.0).floor();
    let total_days = (total_hours / 24.0).floor();
    let [by, bm, bd] = birth;
    let [ny, nm, nd] = now;
    let mut years = ny - by;
    let month_delta = nm - bm;
    if month_delta < 0.0 || (month_delta == 0.0 && nd < bd) {
        years -= 1.0;
    }
    let mut total_months = years * 12.0 + (month_delta + 12.0) % 12.0;
    if nd < bd {
        total_months -= 1.0;
    }
    ordered(vec![
        ("years", Jv::Num(years)),
        ("totalMonths", Jv::Num(total_months)),
        ("totalDays", Jv::Num(total_days)),
        ("totalHours", Jv::Num(total_hours)),
        ("totalMinutes", Jv::Num(total_minutes)),
        ("totalSeconds", Jv::Num(total_seconds)),
    ])
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    let jv = |t: &str| js::parse(t);
    Ok(match q {
        Query::Consts {} => json!(ordered(vec![("units", units_jv(all_units())), ("all", ordered(vec![("day", Jv::Bool(true)), ("month", Jv::Bool(true)), ("year", Jv::Bool(true))]))]).text()),
        Query::Parts { parts: p, precision } => parts(&jv(&p)?, &jv(&precision)?),
        Query::Legacy { parts } => json!(legacy(&jv(&parts)?)?),
        Query::Units { raw } => json!(units(&jv(&raw)?)?),
        Query::Parse { iso } => json!(match parse(&jv(&iso)?) {
            None => Jv::Null,
            Some((y, m, d)) => ordered(vec![("year", Jv::Num(y)), ("month", Jv::Num(m)), ("day", Jv::Num(d))]),
        }
        .text()),
        Query::Reduce { iso, parts, units } => json!(reduce(&jv(&iso)?, &jv(&parts)?, &jv(&units)?)?.text()),
        Query::HasAge { sb } => json!(has_age(&jv(&sb)?)?),
        Query::AllowAge { parts } => allow_age(&jv(&parts)?)?,
        Query::Visible { sb } => json!(visible(&jv(&sb)?)?),
        Query::Sanitize { value } => json!(sanitize(&jv(&value)?)?.text()),
        Query::Valid { year, month, day } => json!(valid(&jv(&year)?, &jv(&month)?, &jv(&day)?)),
        Query::Age { diff, birth, now } => json!(age(diff, birth, now).text()),
    })
}
