//! What the house sync asks the web while it runs (4007a) — the same batched
//! way as card 11's areas (`crate::cards::circle::ask`, which lives in the
//! cards module; the house lives in the start module, so it carries its own).
//!
//! The answers that are not the core's own:
//!
//! * `dateParse` — `Date.parse` of a stamp that is not in the form
//!   `toISOString` writes. Stamps come from other members' devices and may be
//!   any text; JavaScript's fallback parser reads forms the core does not
//!   port, so it asks.
//! * `collate` — the order `localeCompare` gives texts beyond printable ASCII
//!   (the platform's ICU).
//! * `alId` — `normalizeAlId` of a text beyond ASCII (NFC and the Latin
//!   script are the platform's Unicode tables).
//! * `guardians` — the guardians this device knows of a child
//!   (`localGuardiansOfChild`, or the audience's own `guardiansOf`).
//! * the payload's stores outside card 6 (`buildSyncPayload`, `payload.rs`).
//!
//! A missing answer is noted and a stand-in used (`NaN`, ASCII order, no
//! AL-ID, no guardians); the run goes on to its end and then answers
//! `{"need": [...]}` instead — each entry a `key`, the rule `fn` and its
//! `args` as JSON text (`null` = `undefined`). The adapter asks again with
//! `answers: {key: value}` (`src/app/lib/core/house-core.ts`). The sync's
//! questions write nothing, so a run on stand-ins leaves no trace.

use std::collections::HashMap;

use serde_json::{json, Map, Value};

use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::viewmodel::CoreError;

/// Why a run stopped before its end.
pub enum Halt {
    Err(CoreError),
}

impl From<CoreError> for Halt {
    fn from(e: CoreError) -> Halt {
        Halt::Err(e)
    }
}

pub type Run<T> = Result<T, Halt>;

#[derive(Debug, Default)]
pub struct Ask {
    answers: Map<String, Value>,
    need: Vec<Value>,
    /// The keys in `need`, so a run asking many times stays linear (4011j).
    asked: std::collections::HashSet<String>,
}

/// The text of a value, `null` for `undefined`.
pub fn arg_text(v: Option<&Jv>) -> Value {
    match v {
        Some(v) => Value::String(v.text()),
        None => Value::Null,
    }
}

impl Ask {
    pub fn new(answers: Option<Value>) -> Result<Ask, String> {
        let answers = match answers {
            None | Some(Value::Null) => Map::new(),
            Some(Value::Object(m)) => m,
            Some(_) => return Err("house sync: `answers` is no object".into()),
        };
        Ok(Ask { answers, need: Vec::new(), asked: Default::default() })
    }

    /// The web's answer to `f(args)`, or `None` (noted as needed).
    pub fn rule(&mut self, f: &str, args: Vec<Value>) -> Option<Value> {
        let key = Value::Array(std::iter::once(Value::String(f.into())).chain(args.iter().cloned()).collect()).to_string();
        if let Some(v) = self.answers.get(&key) {
            return Some(v.clone());
        }
        if self.asked.insert(key.clone()) {
            self.need.push(json!({ "key": key, "fn": f, "args": args }));
        }
        None
    }

    /// `Date.parse(s)` of a string: `None` is `NaN`.
    pub fn date_parse(&mut self, s: &[u16]) -> Option<f64> {
        if let Some(ms) = iso_ms(s) {
            return Some(ms);
        }
        match self.rule("dateParse", vec![Value::String(Jv::Str(s.to_vec()).text())])? {
            Value::Number(n) => n.as_f64(),
            _ => None,
        }
    }

    /// `Date.parse(v)` of any value: `Date.parse(String(v))`.
    pub fn parse_of(&mut self, v: Option<&Jv>) -> Option<f64> {
        match v {
            Some(Jv::Str(s)) => self.date_parse(s),
            other => {
                let t = crate::cards::cooking::jsx::to_js_string(other);
                self.date_parse(&t)
            }
        }
    }

    /// The ranks `localeCompare` gives `texts`, or `None` to order by
    /// [`text::collate`] (all printable ASCII, or the answer still missing).
    pub fn collation(&mut self, texts: &[U16]) -> Option<HashMap<U16, f64>> {
        if texts.iter().all(|t| t.iter().all(|&u| (0x20..0x7f).contains(&u))) {
            return None;
        }
        let mut uniq: Vec<U16> = Vec::new();
        for t in texts {
            if !uniq.contains(t) {
                uniq.push(t.clone());
            }
        }
        let arg = Jv::Arr(uniq.iter().map(|t| Jv::Str(t.clone())).collect()).text();
        match self.rule("collate", vec![Value::String(arg)])? {
            Value::Array(r) if r.len() == uniq.len() => Some(uniq.into_iter().zip(r.iter().map(|n| n.as_f64().unwrap_or(f64::NAN))).collect()),
            _ => None,
        }
    }

    /// `a.localeCompare(b)` as a sign (`-1`, `0`, `1`) under `ranks`.
    pub fn compare(ranks: Option<&HashMap<U16, f64>>, a: &[u16], b: &[u16]) -> i32 {
        let ord = match ranks.and_then(|r| Some((r.get(a)?, r.get(b)?))) {
            Some((x, y)) => x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal),
            None => text::collate(a, b),
        };
        match ord {
            std::cmp::Ordering::Less => -1,
            std::cmp::Ordering::Equal => 0,
            std::cmp::Ordering::Greater => 1,
        }
    }

    /// `normalizeAlId(raw)` (`identity.ts`): a string, trimmed, of Latin
    /// letters and digits in hyphen-joined groups, at most 37 units — or
    /// `None`. ASCII the core checks itself; anything else the web answers.
    pub fn al_id(&mut self, raw: Option<&Jv>) -> Option<U16> {
        let Some(Jv::Str(s)) = raw else { return None };
        if s.iter().all(|&u| u < 0x80) {
            let t = text::trim(s);
            return ascii_al_id(t).then(|| t.to_vec());
        }
        match self.rule("alId", vec![Value::String(Jv::Str(s.clone()).text())])? {
            Value::String(t) => Some(u16s(&t)),
            _ => None,
        }
    }

    /// The guardians of `child` the audience knows (`guardiansOf(childId)`).
    pub fn guardians(&mut self, child: &[u16]) -> Vec<U16> {
        match self.rule("guardians", vec![Value::String(Jv::Str(child.to_vec()).text())]) {
            Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(u16s).collect(),
            _ => Vec::new(),
        }
    }

    /// Whether an answer is still missing (an action writes only without).
    pub fn needs(&self) -> bool {
        !self.need.is_empty()
    }

    /// The end of a run: its value, or `{need}` when an answer was missing
    /// (also when the run failed — it may have failed on a stand-in).
    pub fn finish(self, r: Run<Value>) -> Result<Value, CoreError> {
        if !self.need.is_empty() {
            return Ok(json!({ "need": self.need }));
        }
        match r {
            Ok(v) => Ok(v),
            Err(Halt::Err(e)) => Err(e),
        }
    }
}

/// The ASCII case of `AL_ID_SHAPE`: 1–37 of `[0-9A-Za-z-]`, groups of
/// letters and digits joined by single hyphens.
fn ascii_al_id(t: &[u16]) -> bool {
    if t.is_empty() || t.len() > 37 || !t.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == b'-' as u16)) {
        return false;
    }
    lossy(t).split('-').all(|g| !g.is_empty())
}

/// `Date.parse` of the form `toISOString` writes (`YYYY-MM-DDTHH:mm:ss.sssZ`,
/// years 0000–9999) — V8 takes day 29–31 of any month and counts on into the
/// next one, as the day arithmetic here does. Anything else: `None` (asked).
pub fn iso_ms(s: &[u16]) -> Option<f64> {
    if s.len() != 24 {
        return None;
    }
    let t = lossy(s);
    let b = t.as_bytes();
    if b.len() != 24 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || b[19] != b'.' || b[23] != b'Z' {
        return None;
    }
    let num = |from: usize, len: usize| -> Option<i64> {
        let d = &b[from..from + len];
        d.iter().all(u8::is_ascii_digit).then(|| d.iter().fold(0i64, |n, c| n * 10 + (c - b'0') as i64))
    };
    let (y, mo, d) = (num(0, 4)?, num(5, 2)?, num(8, 2)?);
    let (h, mi, se, ms) = (num(11, 2)?, num(14, 2)?, num(17, 2)?, num(20, 3)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 59 {
        return None;
    }
    Some((days_from_civil(y, mo, d) * 86_400_000 + h * 3_600_000 + mi * 60_000 + se * 1000 + ms) as f64)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `new Date(ms).toISOString()` (years 0000–9999; the clamps here never
/// leave them).
pub fn iso_of(ms: f64) -> Jv {
    Jv::s(&crate::transport::sync::json::iso(ms as i64))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn al_id_ascii() {
        let long = "a".repeat(38);
        for (t, ok) in [("AL-1", true), (" AL-1 ", true), ("AL--1", false), ("-AL", false), ("", false), ("a", true), (long.as_str(), false), ("A_B", false)] {
            assert_eq!(Ask::default().al_id(Some(&Jv::s(t))).is_some(), ok, "{t}");
        }
    }

    #[test]
    fn iso() {
        assert_eq!(iso_ms(&u16s("2026-10-21T12:00:00.000Z")), Some(1_792_584_000_000.0));
        assert_eq!(iso_of(1_792_584_000_000.0), Jv::s("2026-10-21T12:00:00.000Z"));
        assert_eq!(iso_ms(&u16s("2026-10-21")), None);
    }
}
