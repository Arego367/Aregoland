//! The one-time renames and clean-ups at the app's start (4928h), moved into
//! the core from `src/app/lib/legacy-storage-migration.ts`:
//!
//! * **the guardians' approval** under its English name (1066): the old
//!   key's value goes over unless the new key really lies already (2117: the
//!   old key goes only once the value lies under the new one; 2943: a new key
//!   only on the store's shelf does not count — it is written again);
//! * **the identity's German members** (`ist_kind` → `is_child`, `verwalter`
//!   → `guardians`, an existing member keeps its place), written only when
//!   one was there; text that is no JSON object changes nothing;
//! * **the old chat backgrounds** swept once — the marker says it ran
//!   (2943 G LOW 10);
//! * **the keys nobody reads any more** (4.46, 1135, 2990, 3023, 3404).
//!
//! The old keys are not declared (nothing reads them), so the platform reads
//! and removes them by the names this part gives; what it decides is here.

use serde_json::{json, Value};

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The approval key's old name.
pub const OLD_APPROVED: &str = "aregoland_verwalter_approved";
/// What the chat-background sweep removes.
pub const CHATBG_PREFIX: &str = "aregoland_chatbg_";
/// Removed as they lie (a refused value on the shelf is no concern of theirs).
pub const DROP_RAW: [&str; 2] = ["aregoland_contact_verifications", "aregoland_official_tiles"];
/// Removed through the store's door (a refused value lies on the shelf, 2912x).
pub const DROP_DOOR: [&str; 6] = [
    "aregoland_parent_fsk_inbox",
    "aregoland_child_decision_log",
    "aregoland_child_calendar_log",
    "aregoland_child_in_space",
    "aregoland_kind_in_raum",
    "aregoland_is_child_backfill_done",
];

#[derive(Debug, Clone)]
pub enum Query {
    /// The names the platform reads and removes: `{renameFrom, renameTo, sweepPrefix, dropRaw, dropDoor}`.
    Plan,
    /// Does the chat-background sweep run (its marker is not `"1"`)?
    Sweep,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// The approval's old value as the platform read it (`null`: none) and
    /// whether the store refuses the new key now: `{dropOld}`.
    Rename { old: Option<String>, refused: bool },
    /// The identity's members renamed in place (written when one was there).
    Identity,
    /// The sweep ran: its marker.
    Swept,
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, m) = Members::tagged(v, "q", "legacy question")?;
        let out = match q.as_str() {
            "plan" => Query::Plan,
            "sweep" => Query::Sweep,
            other => return Err(format!("legacy question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "legacy action")?;
        let out = match op.as_str() {
            "rename" => Action::Rename { old: m.opt_string("old")?, refused: m.bool("refused")? },
            "identity" => Action::Identity,
            "swept" => Action::Swept,
            other => return Err(format!("legacy action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn read(cx: &Context, key: &crate::doors::LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Plan => json!({ "renameFrom": OLD_APPROVED, "renameTo": keys::AREGOLAND_GUARDIAN_APPROVED.name(), "sweepPrefix": CHATBG_PREFIX, "dropRaw": DROP_RAW, "dropDoor": DROP_DOOR }),
        Query::Sweep => json!(read(cx, &keys::AREGOLAND_LEGACY_CHATBG_SWEPT).as_deref() != Some("1")),
    })
}

/// `{...}` with `from` renamed to `to` — `to` keeps its place when it is
/// there (JavaScript's assignment), `from` goes.
fn rename_member(o: &mut crate::js::JsObject<Jv>, from: &str, to: &str) -> bool {
    let Some(v) = o.get(from).cloned() else { return false };
    o.set(to, v);
    o.remove(from);
    true
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::Rename { old, refused } => {
            let Some(old) = old else { return Ok((json!({ "dropOld": false }), false)) };
            let new_lies = read(cx, &keys::AREGOLAND_GUARDIAN_APPROVED).is_some() && !refused;
            if !new_lies && cx.store.put(&keys::AREGOLAND_GUARDIAN_APPROVED, old.as_bytes()).is_err() {
                return Ok((json!({ "dropOld": false }), false));
            }
            (json!({ "dropOld": true }), false)
        }
        Action::Identity => {
            let Some(raw) = read(cx, &keys::AREGOLAND_IDENTITY) else { return Ok((Value::Null, false)) };
            // Text that is no JSON, or no object: `in` throws or finds nothing — nothing changes.
            let Some(Jv::Obj(mut id)) = Jv::parse(&raw) else { return Ok((Value::Null, false)) };
            let a = rename_member(&mut id, "ist_kind", "is_child");
            let b = rename_member(&mut id, "verwalter", "guardians");
            if a || b {
                let _ = cx.store.put(&keys::AREGOLAND_IDENTITY, Jv::Obj(id).text().as_bytes());
            }
            (Value::Null, false)
        }
        Action::Swept => {
            let _ = cx.store.put(&keys::AREGOLAND_LEGACY_CHATBG_SWEPT, b"1");
            (Value::Null, false)
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_existing_member_keeps_its_place() {
        let Some(Jv::Obj(mut o)) = Jv::parse(r#"{"is_child":false,"d":1,"ist_kind":true}"#) else { panic!() };
        assert!(rename_member(&mut o, "ist_kind", "is_child"));
        assert_eq!(Jv::Obj(o).text(), r#"{"is_child":true,"d":1}"#);
    }
}
