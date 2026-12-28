//! JSON the way the web app's `JSON.stringify` / `JSON.parse` treat it, for
//! the values the sync engine STORES and SEALS — so a stored record and a
//! sealed event come out byte for byte as the web app writes them.
//!
//! Two things serde_json (without `preserve_order`, which the core does not
//! turn on) does differently from JavaScript, and both matter here:
//!
//! * **Member order.** A JavaScript object keeps its members in insertion
//!   order — except that array-index keys (`"0"`, `"42"`, any canonical
//!   integer below 2³²−1) come first, ascending. serde_json's `Map` sorts.
//!   [`JsObject`] keeps the JavaScript order.
//! * **Opaque values.** An event, an item of a pot, is the host's JSON: the
//!   engine must hand it on with its members in the order they came, so it
//!   keeps the TEXT ([`raw_members`], [`raw_elements`]) and never re-encodes it.
//!
//! The text forms here assume the input is the output of `JSON.stringify`
//! (compact, no whitespace). Parsed input may have whitespace; the scanner
//! skips it.

use std::sync::OnceLock;

use serde_json::Value;

/// A JSON string literal as `JSON.stringify` writes it.
pub fn js_str(s: &str) -> String {
    serde_json::to_string(s).expect("a str always serialises")
}

/// A number as `JSON.stringify` writes it, for the numbers the engine stores
/// (epoch milliseconds, counters). Integral values within ±2⁵³ print without a
/// fraction; others take Rust's shortest form, which equals JavaScript's for
/// every value between 1e-6 and 1e21 (outside that JavaScript writes an
/// exponent — no stored value of the engine lies there).
pub fn js_num(n: f64) -> String {
    if !n.is_finite() {
        return "null".to_string();
    }
    if n == 0.0 {
        return "0".to_string(); // -0 too
    }
    // Number::toString (ECMA-262 6.1.6.1.20) on the shortest round-trip digits.
    let sci = format!("{:e}", n.abs());
    let (mant, exp) = sci.split_once('e').expect("{:e} has an exponent");
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let e: i32 = exp.parse().expect("exponent");
    let point = e + 1; // the n of the spec
    let body = if k <= point && point <= 21 {
        format!("{digits}{}", "0".repeat((point - k) as usize))
    } else if 0 < point && point <= 21 {
        format!("{}.{}", &digits[..point as usize], &digits[point as usize..])
    } else if -6 < point && point <= 0 {
        format!("0.{}{digits}", "0".repeat((-point) as usize))
    } else {
        let sign = if point - 1 < 0 { '-' } else { '+' };
        let tail = if k == 1 { String::new() } else { format!(".{}", &digits[1..]) };
        format!("{}{tail}e{sign}{}", &digits[..1], (point - 1).abs())
    };
    if n < 0.0 {
        format!("-{body}")
    } else {
        body
    }
}

/// Is `k` an array index in JavaScript's sense (canonical decimal, < 2³²−1)?
pub(crate) fn array_index(k: &str) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if k.len() > 1 && k.starts_with('0') {
        return None;
    }
    let v: u64 = k.parse().ok()?;
    if v < u32::MAX as u64 {
        Some(v as u32)
    } else {
        None
    }
}

/// Up to this many members a search through the list is as quick as an index.
const INDEX_FROM: usize = 32;
/// After this many removals the index is made anew.
const INDEX_REMOVALS: usize = 64;

/// Where the members of a large object stand (7181): an open-addressed table
/// of (hash of the name, place), so a store with thousands of members is read
/// in time that grows with their number, not with its square. The names stay
/// in the object alone.
///
/// A removal moves every later member one place up. The table is not touched
/// for it: a noted place is at most `removed` too high, and a search looks at
/// those places ([`Index::find`]).
#[derive(Debug)]
struct Index {
    /// Length a power of two, at most half full; `place == FREE` = empty.
    slots: Vec<(u32, u32)>,
    used: usize,
    removed: usize,
}

const FREE: u32 = u32::MAX;

fn name_hash(k: &str) -> u32 {
    use std::hash::Hasher;
    let mut h = std::hash::DefaultHasher::new();
    h.write(k.as_bytes());
    h.finish() as u32
}

impl Index {
    fn of<V>(entries: &[(String, V)]) -> Index {
        let size = (entries.len() * 4).next_power_of_two();
        let mut ix = Index { slots: vec![(0, FREE); size], used: 0, removed: 0 };
        for (i, (k, _)) in entries.iter().enumerate() {
            ix.put(name_hash(k), i as u32);
        }
        ix
    }

    fn put(&mut self, hash: u32, place: u32) {
        let mask = self.slots.len() - 1;
        let mut at = hash as usize & mask;
        while self.slots[at].1 != FREE {
            at = (at + 1) & mask;
        }
        self.slots[at] = (hash, place);
        self.used += 1;
    }

    fn find<V>(&self, entries: &[(String, V)], k: &str) -> Option<usize> {
        let hash = name_hash(k);
        let mask = self.slots.len() - 1;
        let mut at = hash as usize & mask;
        while self.slots[at].1 != FREE {
            let (h, place) = self.slots[at];
            if h == hash {
                let place = place as usize;
                let end = (place + 1).min(entries.len());
                let start = place.saturating_sub(self.removed).min(end);
                if let Some(i) = entries[start..end].iter().rposition(|(n, _)| n == k) {
                    return Some(start + i);
                }
            }
            at = (at + 1) & mask;
        }
        None
    }

    /// A member was put at the end, now at place `last`. `false` = the table
    /// is full.
    fn pushed(&mut self, k: &str, last: usize) -> bool {
        if (self.used + 1) * 2 > self.slots.len() {
            return false;
        }
        self.put(name_hash(k), (last + self.removed) as u32);
        true
    }
}

/// An object with JavaScript's member order.
#[derive(Debug)]
pub struct JsObject<V> {
    entries: Vec<(String, V)>,
    /// Made at the first search in a large object; empty = not made.
    index: OnceLock<Box<Index>>,
}

impl<V> Default for JsObject<V> {
    fn default() -> Self {
        JsObject { entries: Vec::new(), index: OnceLock::new() }
    }
}

impl<V: Clone> Clone for JsObject<V> {
    fn clone(&self) -> Self {
        JsObject { entries: self.entries.clone(), index: OnceLock::new() }
    }
}

impl<V: PartialEq> PartialEq for JsObject<V> {
    fn eq(&self, o: &Self) -> bool {
        self.entries == o.entries
    }
}

impl<V> JsObject<V> {
    pub fn new() -> Self {
        JsObject::default()
    }

    /// Where the member `k` stands.
    fn place(&self, k: &str) -> Option<usize> {
        if self.entries.len() <= INDEX_FROM {
            return self.entries.iter().position(|(n, _)| n == k);
        }
        self.index.get_or_init(|| Box::new(Index::of(&self.entries))).find(&self.entries, k)
    }

    pub fn get(&self, k: &str) -> Option<&V> {
        self.place(k).map(|i| &self.entries[i].1)
    }

    pub fn get_mut(&mut self, k: &str) -> Option<&mut V> {
        self.place(k).map(|i| &mut self.entries[i].1)
    }

    pub fn contains(&self, k: &str) -> bool {
        self.place(k).is_some()
    }

    /// `obj[k] = v`: an existing member keeps its place, a new one goes where
    /// JavaScript puts it.
    pub fn set(&mut self, k: &str, v: V) {
        if let Some(slot) = self.get_mut(k) {
            *slot = v;
            return;
        }
        let end = self.entries.len();
        let pos = match array_index(k) {
            // Indices first, ascending: they are the sorted front of the list.
            Some(i) => self.entries.partition_point(|(n, _)| array_index(n).is_some_and(|j| j < i)),
            None => end,
        };
        self.entries.insert(pos, (k.to_string(), v));
        if pos < end || self.index.get_mut().is_some_and(|ix| !ix.pushed(k, end)) {
            self.index = OnceLock::new();
        }
    }

    /// `obj[k] ??= make()`.
    pub fn entry(&mut self, k: &str, make: impl FnOnce() -> V) -> &mut V {
        if !self.contains(k) {
            self.set(k, make());
        }
        self.get_mut(k).expect("just set")
    }

    pub fn remove(&mut self, k: &str) -> Option<V> {
        let i = self.place(k)?;
        let gone = self.entries.remove(i).1;
        if let Some(ix) = self.index.get_mut() {
            ix.removed += 1;
            if ix.removed > INDEX_REMOVALS {
                self.index = OnceLock::new();
            }
        }
        Some(gone)
    }

    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().map(|(k, _)| k.as_str())
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &V)> {
        self.entries.iter().map(|(k, v)| (k.as_str(), v))
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn retain(&mut self, mut f: impl FnMut(&str, &V) -> bool) {
        let before = self.entries.len();
        self.entries.retain(|(k, v)| f(k, v));
        if self.entries.len() != before {
            self.index = OnceLock::new();
        }
    }

    /// The object as `JSON.stringify` writes it, each value by `value`.
    pub fn to_json(&self, mut value: impl FnMut(&V) -> String) -> String {
        let mut out = String::from("{");
        for (i, (k, v)) in self.entries.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&js_str(k));
            out.push(':');
            out.push_str(&value(v));
        }
        out.push('}');
        out
    }
}

// ── The raw scanner ─────────────────────────────────────────────────────────

/// The end of the JSON value that starts at `i` (whitespace skipped before).
/// Only called on text serde_json has accepted, so it never meets garbage.
fn value_end(s: &[u8], mut i: usize) -> usize {
    i = skip_ws(s, i);
    match s[i] {
        b'"' => string_end(s, i),
        b'{' | b'[' => {
            // Iterative: depth counted, strings skipped as a whole.
            let mut depth = 0usize;
            loop {
                match s[i] {
                    b'"' => {
                        i = string_end(s, i);
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => {
                        depth -= 1;
                        if depth == 0 {
                            return i + 1;
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
        }
        _ => {
            while i < s.len() && !matches!(s[i], b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r') {
                i += 1;
            }
            i
        }
    }
}

fn string_end(s: &[u8], mut i: usize) -> usize {
    i += 1;
    while s[i] != b'"' {
        if s[i] == b'\\' {
            i += 1;
        }
        i += 1;
    }
    i + 1
}

fn skip_ws(s: &[u8], mut i: usize) -> usize {
    while i < s.len() && matches!(s[i], b' ' | b'\t' | b'\n' | b'\r') {
        i += 1;
    }
    i
}

/// The members of a JSON object as (key, raw value text), in their order.
/// `None` when the text is not JSON or not an object.
pub fn raw_members(text: &str) -> Option<Vec<(String, &str)>> {
    if !matches!(serde_json::from_str::<Value>(text), Ok(Value::Object(_))) {
        return None;
    }
    let s = text.as_bytes();
    let mut i = skip_ws(s, 0) + 1;
    let mut out = Vec::new();
    loop {
        i = skip_ws(s, i);
        if s[i] == b'}' {
            return Some(out);
        }
        if s[i] == b',' {
            i += 1;
            continue;
        }
        let ke = string_end(s, i);
        let key: String = serde_json::from_str(&text[i..ke]).ok()?;
        i = skip_ws(s, ke) + 1; // the ':'
        let vs = skip_ws(s, i);
        let ve = value_end(s, vs);
        out.push((key, &text[vs..ve]));
        i = ve;
    }
}

/// The members as `JSON.parse` orders them (array-index keys first; a
/// repeated name keeps its first place and takes the last value).
pub fn js_members(text: &str) -> Option<JsObject<&str>> {
    let mut o = JsObject::new();
    for (k, v) in raw_members(text)? {
        o.set(&k, v);
    }
    Some(o)
}

/// The elements of a JSON array as raw text. `None` when not a JSON array.
pub fn raw_elements(text: &str) -> Option<Vec<&str>> {
    if !matches!(serde_json::from_str::<Value>(text), Ok(Value::Array(_))) {
        return None;
    }
    let s = text.as_bytes();
    let mut i = skip_ws(s, 0) + 1;
    let mut out = Vec::new();
    loop {
        i = skip_ws(s, i);
        if s[i] == b']' {
            return Some(out);
        }
        if s[i] == b',' {
            i += 1;
            continue;
        }
        let ve = value_end(s, i);
        out.push(&text[i..ve]);
        i = ve;
    }
}

// ── Time as `Date` writes and reads it ──────────────────────────────────────

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// `new Date(ms).toISOString()` for years 0..=9999.
pub fn iso(ms: i64) -> String {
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

/// `Date.parse` for the forms the app writes: `YYYY-MM-DD`,
/// `YYYY-MM-DDTHH:MM[:SS[.fff…]]` with `Z` or `±HH:MM` (no zone = UTC, as
/// JavaScript reads the date-only form; the app never writes a zoneless
/// date-time). Anything else is `None` — JavaScript's own fallback parser
/// reads more forms, which no device of the account writes.
pub fn parse_iso(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    let num = |from: usize, len: usize| -> Option<i64> {
        let part = s.get(from..from + len)?;
        if !part.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    };
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let (y, mo, d) = (num(0, 4)?, num(5, 2)?, num(8, 2)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let mut ms = days_from_civil(y, mo, d) * 86_400_000;
    if b.len() == 10 {
        return Some(ms);
    }
    if b[10] != b'T' || b.len() < 16 || b[13] != b':' {
        return None;
    }
    let (h, mi) = (num(11, 2)?, num(14, 2)?);
    if h > 24 || mi > 59 {
        return None;
    }
    ms += h * 3_600_000 + mi * 60_000;
    let mut i = 16;
    if b.get(i) == Some(&b':') {
        let sec = num(i + 1, 2)?;
        if sec > 59 {
            return None;
        }
        ms += sec * 1000;
        i += 3;
        if b.get(i) == Some(&b'.') {
            let start = i + 1;
            let mut j = start;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            if j == start {
                return None;
            }
            let frac = &s[start..j.min(start + 3)];
            ms += frac.parse::<i64>().ok()? * 10_i64.pow(3 - frac.len() as u32);
            i = j;
        }
    }
    match &s[i..] {
        "" | "Z" => Some(ms),
        zone if zone.len() == 6 && (zone.starts_with('+') || zone.starts_with('-')) && zone.as_bytes()[3] == b':' => {
            let (zh, zm) = (num(i + 1, 2)?, num(i + 4, 2)?);
            let off = zh * 3_600_000 + zm * 60_000;
            Some(if zone.starts_with('+') { ms - off } else { ms + off })
        }
        _ => None,
    }
}
