//! What the area parts ask the web while they run (card 11 part 2; both modules since 4005).
//!
//! Two answers are not the core's own: whether two device ids provably are
//! one account (`isSenderAccountProven`, card 4's rule over the contact book
//! and the account proofs) and what `Date.parse` makes of a stamp that is not
//! in the form the app writes (`toISOString`). A stamp comes from other
//! members' devices and may be any text; JavaScript's fallback parser
//! accepts forms (`"Wed, 21 Oct 2026 11:30:00 GMT"`, `"2026-10-21"`, …) the
//! core does not port — it asks. A third is an id the web draws
//! (`rid(prefix)`, `crypto.getRandomValues`) where the web code drew one
//! only in some branch (a new lesson of the group timetable, 4003a).
//!
//! The run is batched: a missing answer is noted and a stand-in (`false`,
//! `NaN`) used, the part goes on until it would write or answer, and then
//! answers `{"need": [...]}` instead — each entry a `key`, the function `fn`
//! (`accountProven`, `dateParse`, `rid`) and its `args` as JSON text (`null` =
//! `undefined`). The adapter asks again with `answers: {key: value}`. Nothing
//! is written while an answer is missing, so a run with stand-ins leaves no
//! trace; the next run asks only what the code really evaluates.

use serde_json::{json, Map, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::CoreError;

/// Why a run stopped before its end.
pub enum Halt {
    /// The web must answer [`Ask::need`] first.
    Need,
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
    /// The keys in `need`, so a run asking many times stays linear (4011v;
    /// the same as the house parts' `sync::ask`, 4011j).
    asked: std::collections::HashSet<String>,
}

/// The text of a value, `null` for `undefined`.
fn text(v: Option<&Jv>) -> Value {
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
            Some(_) => return Err("circle: `answers` is no object".into()),
        };
        Ok(Ask { answers, need: Vec::new(), asked: Default::default() })
    }

    fn get(&mut self, f: &str, args: Vec<Value>) -> Option<Value> {
        let key = Value::Array(std::iter::once(Value::String(f.into())).chain(args.iter().cloned()).collect()).to_string();
        if let Some(v) = self.answers.get(&key) {
            return Some(v.clone());
        }
        if self.asked.insert(key.clone()) {
            self.need.push(json!({ "key": key, "fn": f, "args": args }));
        }
        None
    }

    /// `isSenderAccountProven(a, b)` — the web's answer (stand-in `false`).
    pub fn account_proven(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> bool {
        matches!(self.get("accountProven", vec![text(a), text(b)]), Some(Value::Bool(true)))
    }

    /// `sameAccount(a, b)` of the area files: both set and equal, or proven
    /// one account.
    pub fn same_account(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> bool {
        if !a.is_some_and(Jv::truthy) || !b.is_some_and(Jv::truthy) {
            return false;
        }
        if a.zip(b).is_some_and(|(x, y)| x.strict_eq(y)) {
            return true;
        }
        self.account_proven(a, b)
    }

    /// An answer of a web function that may throw: `{"$throws": name}` is
    /// thrown here, where the code uses it (4000b).
    fn thrown(v: &Value) -> Result<(), CoreError> {
        match v.get("$throws") {
            Some(Value::String(n)) if n == "TypeError" => Err(crate::cards::cooking::jsx::type_err()),
            Some(n) => Err(CoreError::Format(format!("the web threw {n}"))),
            None => Ok(()),
        }
    }

    /// `isOwnAccountDevice(id)`: this device, a further identity's, or proven
    /// one account with this device (stand-in: `false`; 4000c).
    pub fn own_device(&mut self, id: Option<&Jv>) -> bool {
        matches!(self.get("ownDevice", vec![text(id)]), Some(Value::Bool(true)))
    }

    /// Is the sender known — not an unknown sender, or vouched for by a group
    /// owner I know (2950e; stand-in: `false`; 4000c)?
    pub fn known_sender(&mut self, id: Option<&Jv>) -> bool {
        matches!(self.get("knownSender", vec![text(id)]), Some(Value::Bool(true)))
    }

    /// `loadGroupMembers(id)` (stand-in: none).
    pub fn group_members(&mut self, id: Option<&Jv>) -> Run<Vec<Jv>> {
        match self.get("groupMembers", vec![text(id)]) {
            None => Ok(Vec::new()),
            Some(v) => {
                Self::thrown(&v)?;
                match v {
                    Value::Array(a) => Ok(a.iter().map(Jv::from_value).collect()),
                    _ => Err(Halt::Err(CoreError::Format("groupMembers: no list".into()))),
                }
            }
        }
    }

    /// `[...handedOverOwnerIds(id)]` (stand-in: none).
    pub fn handed_over(&mut self, id: &Jv) -> Run<Vec<Vec<u16>>> {
        match self.get("handedOver", vec![text(Some(id))]) {
            None => Ok(Vec::new()),
            Some(v) => {
                Self::thrown(&v)?;
                match v {
                    Value::Array(a) => Ok(a.iter().filter_map(|x| x.as_str().map(|s| s.encode_utf16().collect())).collect()),
                    _ => Err(Halt::Err(CoreError::Format("handedOver: no list".into()))),
                }
            }
        }
    }

    /// `founderAnchorOf(id)` (stand-in: `null`).
    pub fn founder_anchor(&mut self, id: &Jv) -> Run<Option<String>> {
        match self.get("founderAnchor", vec![text(Some(id))]) {
            None => Ok(None),
            Some(v) => {
                Self::thrown(&v)?;
                Ok(v.as_str().map(str::to_string))
            }
        }
    }

    /// `isProvenFounderActor(groupId, deviceId)` (stand-in: `false`).
    pub fn founder_actor(&mut self, group: &Jv, device: Option<&Jv>) -> Run<bool> {
        match self.get("founderActor", vec![text(Some(group)), text(device)]) {
            None => Ok(false),
            Some(v) => {
                Self::thrown(&v)?;
                Ok(v == Value::Bool(true))
            }
        }
    }

    /// A fresh id `<prefix><24 hex digits>` (the web's randomness). The run
    /// stops at once while it is missing: nothing after it may run on a
    /// stand-in.
    pub fn fresh_id(&mut self, prefix: &str) -> Run<Jv> {
        match self.get("freshId", vec![Value::String(Jv::s(prefix).text())]) {
            Some(Value::String(id)) => Ok(Jv::s(&id)),
            Some(_) => Err(Halt::Err(CoreError::Format("freshId: no text".into()))),
            None => Err(Halt::Need),
        }
    }

    /// The `n`-th fresh receipt id of a run (`makeAckId()`, the web's clock
    /// and randomness; 4001). `None` while the answer is missing — the run
    /// goes on with a stand-in and [`Ask::check`] stops it before it answers.
    pub fn ack_id(&mut self, n: usize) -> Option<Jv> {
        match self.get("ackId", vec![Value::String(n.to_string())])? {
            Value::String(s) => Some(Jv::s(&s)),
            _ => None,
        }
    }

    /// `buildDeliveryIndex().sameAccount(a, b)` — card 4's rule over the
    /// contact book and the device lists (stand-in: `false`; 4001).
    pub fn delivery_same_account(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> bool {
        matches!(self.get("deliverySameAccount", vec![text(a), text(b)]), Some(Value::Bool(true)))
    }

    /// The messages of a group's history as `{sender, senderDeviceId, at}`
    /// (`loadHistory(id)`; a history that cannot be read is empty; stand-in:
    /// none; 4001).
    pub fn group_words(&mut self, id: Option<&Jv>) -> Vec<Jv> {
        match self.get("groupWords", vec![text(id)]) {
            Some(Value::Array(a)) => a.iter().map(Jv::from_value).collect(),
            _ => Vec::new(),
        }
    }

    /// The group of a moment by its id, as the feed holds it (`null`: none
    /// known; stand-in: `null`; 4001).
    pub fn moment_group(&mut self, id: Option<&Jv>) -> Option<Jv> {
        match self.get("momentGroup", vec![text(id)])? {
            Value::Null => None,
            v => Some(Jv::from_value(&v)),
        }
    }

    /// The caller's `pick(item)` for the `i`-th entry of a list (4001; stand-in: `false`).
    pub fn pick_item(&mut self, i: usize) -> bool {
        matches!(self.get("pickItem", vec![Value::String(i.to_string())]), Some(Value::Bool(true)))
    }

    /// The caller's `pick(groupId, key)` (4001; stand-in: `false`).
    pub fn pick(&mut self, group: Option<&Jv>, key: &Jv) -> bool {
        matches!(self.get("pick", vec![Value::String(group.map_or("null".into(), Jv::text)), text(Some(key))]), Some(Value::Bool(true)))
    }

    /// The ids a shared task admits for its attachments (`taskAllowed`, 5.60:
    /// its invited members and its author; `null` when the task is not here).
    /// Stand-in: not here.
    pub fn task_allowed(&mut self, id: Option<&Jv>) -> Run<Option<Vec<Jv>>> {
        match self.get("taskAllowed", vec![text(id)]) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => Ok(Some(a.iter().map(Jv::from_value).collect())),
            Some(_) => Err(Halt::Err(CoreError::Format("taskAllowed: no list".into()))),
        }
    }

    /// `Date.parse(s)` of a string: `None` is `NaN`.
    pub fn date_parse(&mut self, s: &[u16]) -> Option<f64> {
        if let Some(ms) = iso_ms(s) {
            return Some(ms);
        }
        match self.get("dateParse", vec![Value::String(Jv::Str(s.to_vec()).text())])? {
            Value::Number(n) => n.as_f64(),
            _ => None,
        }
    }

    /// `rid(prefix)` of the web (`crypto.getRandomValues`): an id drawn only
    /// in the branch where the web code drew one (4003a). `None` while the
    /// answer is missing.
    pub fn rid(&mut self, prefix: &str) -> Option<Vec<u16>> {
        match self.get("rid", vec![Value::String(Jv::s(prefix).text())])? {
            Value::String(s) => Some(crate::jsv::jv::u16s(&s)),
            _ => None,
        }
    }

    /// The order `a.localeCompare(b)` gives `texts` (4004a): the platform's
    /// collation (ICU) is the web's. Printable ASCII the core orders itself
    /// (`text::collate`); a text beyond it asks the web for the order of all
    /// of them — a rank each, one rank for texts `localeCompare` calls equal.
    /// `None` = order locally (all ASCII, or the answer is still missing).
    pub fn collation(&mut self, texts: &[Vec<u16>]) -> Option<std::collections::HashMap<Vec<u16>, f64>> {
        if texts.iter().all(|t| t.iter().all(|&u| u < 0x80)) {
            return None;
        }
        let mut uniq: Vec<Vec<u16>> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for t in texts {
            if seen.insert(t.clone()) {
                uniq.push(t.clone());
            }
        }
        let arg = Jv::Arr(uniq.iter().map(|t| Jv::Str(t.clone())).collect()).text();
        match self.get("collate", vec![Value::String(arg)])? {
            Value::Array(r) if r.len() == uniq.len() => Some(uniq.into_iter().zip(r.iter().map(|n| n.as_f64().unwrap_or(f64::NAN))).collect()),
            _ => None,
        }
    }

    /// Before a write and before the answer: stop when an answer is missing.
    pub fn check(&self) -> Run<()> {
        if self.need.is_empty() { Ok(()) } else { Err(Halt::Need) }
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
            Err(Halt::Need) => unreachable!("a halt without a need"),
        }
    }
}

/// `Date.parse` of the form `toISOString` writes (`YYYY-MM-DDTHH:mm:ss.sssZ`,
/// years 0000–9999) — V8 takes day 29–31 of any month and counts on into the
/// next one, as the day arithmetic here does. Anything else: `None` (asked).
fn iso_ms(s: &[u16]) -> Option<f64> {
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
    let days = days_from_civil(y, mo, d);
    Some((days * 86_400_000 + h * 3_600_000 + mi * 60_000 + se * 1000 + ms) as f64)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jsv::jv::u16s;

    #[test]
    fn the_written_form() {
        assert_eq!(iso_ms(&u16s("2026-10-21T12:00:00.000Z")), Some(1_792_584_000_000.0));
        // V8: 2026-02-31 is 3 March.
        assert_eq!(iso_ms(&u16s("2026-02-31T00:00:00.000Z")), Some(1_772_496_000_000.0));
        assert_eq!(iso_ms(&u16s("0000-01-01T00:00:00.000Z")), Some(-62_167_219_200_000.0));
        for odd in ["2026-10-21T24:00:00.000Z", "2026-10-21T12:00:00.000z", "2026-10-21T12:00:00Z", "2026-13-01T00:00:00.000Z", "+02026-10-21T12:00:00.000Z"] {
            assert_eq!(iso_ms(&u16s(odd)), None, "{odd}");
        }
    }
}
