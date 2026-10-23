//! The small JS shapes the stored formats need: objects in insertion order
//! (what `JSON.stringify` writes and an object spread keeps), `toISOString`
//! and `Date.parse` of its output. The JSON itself is the core's JS-faithful
//! one (`crate::formats::vault::js`).

pub use crate::formats::vault::js::{self, Json};

use crate::transport::Millis;

/// An object's members, in JS property order. `None` is a member whose value
/// is `undefined`: JSON.stringify leaves it out, but it keeps its place in the
/// object (a later spread writes the value back THERE) — the web's parsed
/// caches keep such objects between writes, so the core must too.
pub type Obj = Vec<(String, Option<Json>)>;

/// The members of a parsed JSON object (every member defined).
pub fn obj_of(v: &Json) -> Option<Obj> {
    match v {
        Json::Obj(m) => Some(m.iter().map(|(k, v)| (k.clone(), Some(v.clone()))).collect()),
        _ => None,
    }
}

/// The JSON value of an object (undefined members dropped, as JSON.stringify does).
pub fn to_json(o: &Obj) -> Json {
    Json::Obj(o.iter().filter_map(|(k, v)| v.as_ref().map(|v| (k.clone(), v.clone()))).collect())
}

pub fn get<'a>(o: &'a Obj, key: &str) -> Option<&'a Json> {
    o.iter().find(|(k, _)| k == key).and_then(|(_, v)| v.as_ref())
}

pub fn get_str<'a>(o: &'a Obj, key: &str) -> Option<&'a str> {
    get(o, key).and_then(Json::str)
}

pub fn get_num(o: &Obj, key: &str) -> Option<f64> {
    get(o, key).and_then(Json::num)
}

/// `{...o, [key]: value}` — in place where the key stands (also an undefined one), appended otherwise.
pub fn set(o: &mut Obj, key: &str, value: Option<Json>) {
    match o.iter_mut().find(|(k, _)| k == key) {
        Some((_, v)) => *v = value,
        None => o.push((key.to_string(), value)),
    }
}

/// `delete o[key]` / a rest pattern without it.
pub fn remove(o: &mut Obj, key: &str) -> Option<Json> {
    let i = o.iter().position(|(k, _)| k == key)?;
    o.remove(i).1
}

pub fn has(o: &Obj, key: &str) -> bool {
    o.iter().any(|(k, _)| k == key)
}

pub fn s(v: &str) -> Json {
    Json::Str(v.to_string())
}

pub fn n(v: f64) -> Json {
    Json::Num(v)
}

/// A `Record<string, X>` held as members of a JSON object.
pub type Map = Vec<(String, Json)>;

pub fn map_of(v: Option<&Json>) -> Map {
    match v {
        Some(Json::Obj(m)) => m.clone(),
        _ => Vec::new(),
    }
}

pub fn map_get<'a>(m: &'a Map, key: &str) -> Option<&'a Json> {
    m.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

pub fn map_set(m: &mut Map, key: &str, value: Json) {
    js::set(m, key, value)
}

pub fn map_remove(m: &mut Map, key: &str) {
    m.retain(|(k, _)| k != key);
}

/// `typeof v === "object" && v` (an array counts, as in JS).
pub fn is_object(v: Option<&Json>) -> bool {
    matches!(v, Some(Json::Obj(_)) | Some(Json::Arr(_)))
}

/// `JSON.stringify(list)` of a list of objects.
pub fn stringify_list(list: &[Obj]) -> String {
    js::stringify(&Json::Arr(list.iter().map(to_json).collect()))
}

/// `JSON.parse(raw)` as an array, every element kept that `keep` admits; unreadable → empty.
pub fn parse_list(raw: &str, keep: &dyn Fn(&Json) -> bool) -> Vec<Obj> {
    if raw.is_empty() {
        return Vec::new();
    }
    match js::parse(raw) {
        Some(Json::Arr(a)) => a.iter().filter(|v| keep(v)).filter_map(obj_of).collect(),
        _ => Vec::new(),
    }
}

/// `typeof x.<key> === "string"`.
pub fn is_str_field(v: &Json, key: &str) -> bool {
    matches!(v.field(key), Some(Json::Str(_)))
}

/// JS `Date.parse(a) > Date.parse(b)` — NaN on either side is false.
pub fn later(a: Option<&str>, b: Option<&str>) -> bool {
    match (parse_iso(a.unwrap_or("")), parse_iso(b.unwrap_or(""))) {
        (Some(x), Some(y)) => x > y,
        _ => false,
    }
}

// ── time ──────────────────────────────────────────────────────────────────────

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

/// `new Date(ms).toISOString()` for the years 0000–9999.
pub fn iso(ms: Millis) -> String {
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    )
}

/// `Date.parse` for the forms the app writes (`toISOString`, with or without
/// milliseconds or seconds, `Z` or `±HH:MM`, or a bare date). Anything else is
/// `NaN` in JS, `None` here — and every comparison with it is false, as there.
pub fn parse_iso(text: &str) -> Option<f64> {
    let b = text.as_bytes();
    let num = |from: usize, len: usize| -> Option<i64> {
        let s = text.get(from..from + len)?;
        s.bytes().all(|c| c.is_ascii_digit()).then(|| s.parse().ok())?
    };
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let (y, mo, d) = (num(0, 4)?, num(5, 2)?, num(8, 2)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let day_ms = days_from_civil(y, mo, d) * 86_400_000;
    if b.len() == 10 {
        return Some(day_ms as f64);
    }
    if b[10] != b'T' || b.len() < 16 || b[13] != b':' {
        return None;
    }
    let (h, mi) = (num(11, 2)?, num(14, 2)?);
    let mut i = 16;
    let mut sec = 0;
    let mut milli = 0;
    if b.get(i) == Some(&b':') {
        sec = num(i + 1, 2)?;
        i += 3;
        if b.get(i) == Some(&b'.') {
            let start = i + 1;
            let mut end = start;
            while b.get(end).is_some_and(u8::is_ascii_digit) {
                end += 1;
            }
            if end == start {
                return None;
            }
            let frac = &text[start..end];
            let f3: String = frac.chars().chain(std::iter::repeat('0')).take(3).collect();
            milli = f3.parse::<i64>().ok()?;
            i = end;
        }
    }
    if h > 24 || mi > 59 || sec > 59 || (h == 24 && (mi > 0 || sec > 0 || milli > 0)) {
        return None;
    }
    let offset = match &text[i..] {
        "Z" => 0,
        "" => return None, // a local time — the app never writes one
        rest if rest.len() == 6 && (rest.starts_with('+') || rest.starts_with('-')) && rest.as_bytes()[3] == b':' => {
            let oh = num(i + 1, 2)?;
            let om = num(i + 4, 2)?;
            let o = (oh * 60 + om) * 60_000;
            if rest.starts_with('+') { o } else { -o }
        }
        _ => return None,
    };
    Some((day_ms + ((h * 60 + mi) * 60 + sec) * 1000 + milli - offset) as f64)
}
