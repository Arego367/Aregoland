//! Public holidays of the German states (card 11 11.31, the timetable's free
//! days, Stundenplan 4234), moved from `src/app/lib/german-holidays.ts`
//! (4460d): computed on the device, no server, no list to download.
//!
//! * The 16 states by their usual short code ([`STATES`]).
//! * Easter Sunday by the Gregorian anonymous algorithm.
//! * The holidays of a state in a year, by date: New Year, Good Friday,
//!   Easter Monday, Labour Day, Ascension, Whit Monday, Unity Day and both
//!   Christmas days everywhere; Epiphany (BW, BY, ST), Women's Day (BE, MV),
//!   Corpus Christi (BW, BY, HE, NW, RP, SL), Assumption (SL), Children's Day
//!   (TH), Reformation (BB, HB, HH, MV, NI, SN, ST, SH, TH), All Saints (BW,
//!   BY, NW, RP, SL), Buß- und Bettag (SN, the Wednesday before 23 November).
//!   Only days a school is closed on a weekday; holidays of parts of a state
//!   and one-off holidays are left out (a missing free day is entered by hand,
//!   a wrong one would hide the lessons). An unknown state or a year that is
//!   no whole number: none. The names are i18n key suffixes
//!   (`kreis.holiday<Key>`).
//!
//! The web's date ways are kept: a day counted from Easter goes through a
//! `Date` at noon, which reads a year from 0 to 99 as 1900 + y and writes
//! `NaN` outside its range; the list is sorted with `localeCompare`.
//!
//! One fix against the web code: Buß- und Bettag of a year whose 22 November
//! lies outside the `Date` range walked back for ever (the page hung); it is
//! `NaN` there now.

use serde_json::{json, Value};

use crate::cards::day::js::{civil, clip_day, make_day, num_string};
use crate::jsv::jv::num_value;
use crate::jsv::text::collate;

/// The states, in their order.
pub const STATES: [&str; 16] = ["BW", "BY", "BE", "BB", "HB", "HH", "HE", "MV", "NI", "NW", "RP", "SL", "SN", "ST", "SH", "TH"];

const IN: [(&str, &[&str]); 8] = [
    ("epiphany", &["BW", "BY", "ST"]),
    ("womensDay", &["BE", "MV"]),
    ("corpusChristi", &["BW", "BY", "HE", "NW", "RP", "SL"]),
    ("assumption", &["SL"]),
    ("childrensDay", &["TH"]),
    ("reformation", &["BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH"]),
    ("allSaints", &["BW", "BY", "NW", "RP", "SL"]),
    ("repentance", &["SN"]),
];

/// `String(n).padStart(2, "0")`.
fn pad2(n: f64) -> String {
    let s = num_string(n);
    if s.chars().count() < 2 {
        format!("0{s}")
    } else {
        s
    }
}

fn iso(y: f64, m: f64, d: f64) -> String {
    format!("{}-{}-{}", num_string(y), pad2(m), pad2(d))
}

/// `easterSunday(year)` as JavaScript computes it in doubles.
pub fn easter(year: f64) -> (f64, f64) {
    let a = year % 19.0;
    let b = (year / 100.0).floor();
    let c = year % 100.0;
    let d = (b / 4.0).floor();
    let e = b % 4.0;
    let f = ((b + 8.0) / 25.0).floor();
    let g = ((b - f + 1.0) / 3.0).floor();
    let h = (19.0 * a + b - d - g + 15.0) % 30.0;
    let i = (c / 4.0).floor();
    let k = c % 4.0;
    let l = (32.0 + 2.0 * e + 2.0 * i - h - k) % 7.0;
    let m = ((a + 11.0 * h + 22.0 * l) / 451.0).floor();
    let month = ((h + l - 7.0 * m + 114.0) / 31.0).floor();
    let day = ((h + l - 7.0 * m + 114.0) % 31.0) + 1.0;
    (month, day)
}

/// `new Date(y, m, d, 12)`'s day number: a year 0–99 is 1900 + y; NaN outside
/// the range.
fn date_day(y: f64, m: f64, d: f64) -> f64 {
    let y = if (0.0..=99.0).contains(&y.trunc()) { 1900.0 + y.trunc() } else { y };
    clip_day(make_day(y, m, d))
}

/// The ISO text of a Date's own fields (`NaN-NaN-NaN` for no date).
fn day_iso(day: f64) -> String {
    if day.is_nan() {
        return "NaN-NaN-NaN".into();
    }
    let (y, m, d) = civil(day);
    iso(y, m + 1.0, d)
}

fn from_easter(year: f64, offset: f64) -> String {
    let (month, day) = easter(year);
    day_iso(date_day(year, month - 1.0, day + offset))
}

/// Buß- und Bettag: the Wednesday before 23 November (year as written).
fn repentance(year: f64) -> String {
    let start = date_day(year, 10.0, 22.0);
    if start.is_nan() {
        return iso(year, 11.0, f64::NAN);
    }
    // 1 January 1970 was a Thursday (day 4).
    let weekday = (start + 4.0).rem_euclid(7.0);
    let back = (weekday - 3.0).rem_euclid(7.0);
    let (_, _, d) = civil(start - back);
    iso(year, 11.0, d)
}

/// `publicHolidays(state, year)`.
pub fn holidays(state: &Value, year: &Value) -> Value {
    let Some(state) = state.as_str().filter(|s| STATES.contains(s)) else { return json!([]) };
    // `Number.isInteger(year)`: JSON has no NaN or ±Infinity, so those are no number here.
    let Some(year) = year.as_f64().filter(|y| y.fract() == 0.0) else { return json!([]) };
    let has = |k: &str| IN.iter().any(|(n, s)| *n == k && s.contains(&state));
    let mut out: Vec<(String, &str)> = vec![
        (iso(year, 1.0, 1.0), "NewYear"),
        (from_easter(year, -2.0), "GoodFriday"),
        (from_easter(year, 1.0), "EasterMonday"),
        (iso(year, 5.0, 1.0), "LabourDay"),
        (from_easter(year, 39.0), "Ascension"),
        (from_easter(year, 50.0), "WhitMonday"),
        (iso(year, 10.0, 3.0), "UnityDay"),
        (iso(year, 12.0, 25.0), "Christmas1"),
        (iso(year, 12.0, 26.0), "Christmas2"),
    ];
    if has("epiphany") {
        out.push((iso(year, 1.0, 6.0), "Epiphany"));
    }
    if has("womensDay") {
        out.push((iso(year, 3.0, 8.0), "WomensDay"));
    }
    if has("corpusChristi") {
        out.push((from_easter(year, 60.0), "CorpusChristi"));
    }
    if has("assumption") {
        out.push((iso(year, 8.0, 15.0), "Assumption"));
    }
    if has("childrensDay") {
        out.push((iso(year, 9.0, 20.0), "ChildrensDay"));
    }
    if has("reformation") {
        out.push((iso(year, 10.0, 31.0), "Reformation"));
    }
    if has("allSaints") {
        out.push((iso(year, 11.0, 1.0), "AllSaints"));
    }
    if has("repentance") {
        out.push((repentance(year), "Repentance"));
    }
    // `localeCompare`, stable.
    out.sort_by(|a, b| collate(&a.0.encode_utf16().collect::<Vec<_>>(), &b.0.encode_utf16().collect::<Vec<_>>()));
    Value::Array(out.into_iter().map(|(date, key)| json!({ "date": date, "key": key })).collect())
}

/// `easterSunday(year)`: `[month, day]` — the adapter writes `{month, day}`
/// in that order (a year that is no number gives no numbers, `null` — JSON
/// has no NaN).
pub fn easter_sunday(year: &Value) -> Value {
    let y = year.as_f64().unwrap_or(f64::NAN);
    let (month, day) = easter(y);
    let n = |x: f64| if x.is_finite() { num_value(x) } else { Value::Null };
    json!([n(month), n(day)])
}
