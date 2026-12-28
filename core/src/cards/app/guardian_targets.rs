//! The living devices of a guardian or linked child, as the own server names
//! them (635 layer 1, 726, 1606; moved from `signal/guardian-targets.ts` with
//! 3998g; card 0 App Module.md 0.134.8 „The guardian targets"). Part
//! `guardiantargets` of card App.
//!
//! * **How to ask** ([`first`], [`after`]): the session token when there is
//!   one; without it a key that signs for free signs at once (3359, 3536j),
//!   a passkey asks unsigned first — no network then costs no touch. A 401 or
//!   400 is followed up signed, once; a refused token is dropped. A 403 is
//!   not: every contact in the chat would cost a touch for the same „no".
//! * **What counts as an answer** ([`is_answer`]): 2xx, 400, 401, 403, 404,
//!   410. A 429, a 5xx or no reply decided nothing (1606e, 2943).
//! * **What an answer does** ([`Targets::answer`]): devices replace the
//!   contact's override, „none" or „no such relation" drops it (2943 D14);
//!   two or more devices with the contact are ONE person — a family group.
//! * **Once a session** ([`Targets::due`]): a family member is asked until the
//!   server has answered, not until it was tried (1606e).
//!
//! Only the server's answer writes here; a caller names an id, which is a
//! question and no claim (1606). In memory only: presence, no directory.

use std::collections::{BTreeSet, HashMap, HashSet};

use serde_json::{json, Value};

use super::gossip::bad;
use crate::viewmodel::CoreError;

#[derive(Debug, Default)]
pub struct Targets {
    overrides: HashMap<String, Vec<String>>,
    /// Oldest first, each once whatever its order.
    groups: Vec<Vec<String>>,
    answered: HashSet<String>,
}

/// The first request: `token`, `probe` (unsigned), `sign`, or `none`.
pub fn first(me: &str, contact: &str, token: bool, touch: bool) -> &'static str {
    match () {
        _ if me.is_empty() || contact.is_empty() || me == contact => "none",
        _ if token => "token",
        _ if touch => "probe",
        _ => "sign",
    }
}

/// After the first request's status: is its token refused, and is it asked again signed?
pub fn after(sent: &str, status: Option<u64>) -> (bool, bool) {
    (sent == "token" && status == Some(401), sent != "sign" && matches!(status, Some(400 | 401)))
}

/// A status that is the server's decision, not its failure.
pub fn is_answer(status: u64) -> bool {
    matches!(status, 200..=299 | 400 | 401 | 403 | 404 | 410)
}

/// What an answer changed.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Noted {
    pub answered: bool,
    pub targets: Vec<String>,
    /// A new family group: lists of people are built again.
    pub grouped: bool,
}

impl Targets {
    pub fn of(&self, contact: &str) -> &[String] {
        self.overrides.get(contact).map_or(&[], Vec::as_slice)
    }

    /// 3359: can the server have targets for this contact at all? For any
    /// other the answer is a 403 by design.
    pub fn may(&self, contact: &str, family: &[String]) -> bool {
        !contact.is_empty()
            && (family.iter().any(|f| f == contact) || self.overrides.contains_key(contact) || self.groups.iter().any(|g| g.iter().any(|d| d == contact)))
    }

    pub fn due(&self, me: &str, member: &str) -> bool {
        !me.is_empty() && !member.is_empty() && member != me && !self.answered.contains(member)
    }

    pub fn answer(&mut self, contact: &str, status: Option<u64>, named: Vec<String>) -> Noted {
        let Some(status) = status.filter(|s| is_answer(*s)) else { return Noted::default() };
        let targets: Vec<String> = if (200..300).contains(&status) { named.into_iter().filter(|t| !t.is_empty()).collect() } else { Vec::new() };
        if targets.is_empty() {
            self.overrides.remove(contact);
            return Noted { answered: true, ..Noted::default() };
        }
        self.overrides.insert(contact.to_string(), targets.clone());
        let grouped = self.group(contact, &targets);
        Noted { answered: true, targets, grouped }
    }

    fn group(&mut self, contact: &str, targets: &[String]) -> bool {
        let mut all: Vec<String> = Vec::new();
        for id in std::iter::once(contact).chain(targets.iter().map(String::as_str)) {
            if !all.iter().any(|a| a == id) {
                all.push(id.to_string());
            }
        }
        let set: BTreeSet<&String> = all.iter().collect();
        if all.len() < 2 || self.groups.iter().any(|g| g.iter().collect::<BTreeSet<_>>() == set) {
            return false;
        }
        self.groups.push(all);
        true
    }

    pub fn query(&self, v: &Value) -> Result<Value, CoreError> {
        Ok(match text(v, "q")? {
            "of" => json!(self.of(text(v, "contact")?)),
            "may" => json!(self.may(text(v, "contact")?, &ids(v, "family"))),
            "groups" => json!(self.groups),
            "due" => json!(self.due(text(v, "me")?, text(v, "member")?)),
            "first" => json!(first(text(v, "me")?, text(v, "contact")?, flag(v, "token")?, flag(v, "touch")?)),
            "after" => {
                let (refused, sign) = after(text(v, "sent")?, v["status"].as_u64());
                json!({ "refused": refused, "sign": sign })
            }
            other => return Err(bad(format!("guardiantargets: no question `{other}`"))),
        })
    }

    pub fn act(&mut self, v: &Value) -> Result<Value, CoreError> {
        match text(v, "op")? {
            "answer" => {
                let n = self.answer(text(v, "contact")?, v["status"].as_u64(), ids(v, "targets"));
                Ok(json!({ "answered": n.answered, "targets": n.targets, "grouped": n.grouped }))
            }
            "asked" => {
                self.answered.insert(text(v, "member")?.to_string());
                Ok(Value::Null)
            }
            "forget" => {
                self.overrides.remove(text(v, "contact")?);
                Ok(Value::Null)
            }
            other => Err(bad(format!("guardiantargets: no action `{other}`"))),
        }
    }
}

fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str, CoreError> {
    v[k].as_str().ok_or_else(|| bad(format!("guardiantargets: `{k}` is no text")))
}

fn flag(v: &Value, k: &str) -> Result<bool, CoreError> {
    v[k].as_bool().ok_or_else(|| bad(format!("guardiantargets: `{k}` is no yes or no")))
}

/// The texts of a list; anything else in the server's list is left out.
fn ids(v: &Value, k: &str) -> Vec<String> {
    v[k].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}
