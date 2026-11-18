//! „<Name> ist jetzt dein Kontakt" — ONE notice per person (card 4, 3328,
//! 3347i; 4458h), moved into the core from `src/app/lib/contact-added-notice.ts`.
//!
//! * **Own peers never get one:** no id, an own identity's device or one of
//!   my identities, a device of my account's roster.
//! * **The claim** at an add frame's start (before any await): an own peer
//!   or a person already in my list (or in the further identity's) gets no
//!   notice; otherwise the person is new right now — an announcement made
//!   earlier for him was undone since, so his mark goes.
//! * **The announcement** happens once per person and session (the key is
//!   the further identity and the device): of copies that overlap, the first
//!   to get through announces; a failed copy takes nothing.
//!
//! The marks are the session's: card 4's view model keeps them, nothing is
//! stored. What stays on the web: whether a device is an own identity's, the
//! roster, whether the person is in the further identity's contacts, the
//! notification gate, the toast and the system notification.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum Query {
    /// `isOwnContactPeer(id)` — `identity` / `identityDevice` the web's answers, `roster` the account's devices.
    OwnPeer { id: String, identity: bool, identity_device: bool, roster: Vec<Option<String>> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// `claimContactAddedNotice(id, furtherId)` — `own` and `known` as the web answered.
    Claim { id: String, further: Option<String>, own: bool, known: bool },
    /// Take the announcement: `true` = this copy announces.
    Announce { id: String, further: Option<String> },
    Reset {},
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "ownPeer" => Query::OwnPeer {
            id: m.string("deviceId")?,
            identity: m.bool("identity")?,
            identity_device: m.bool("identityDevice")?,
            roster: m.list("roster")?.into_iter().map(|d| d.as_str().map(str::to_string)).collect(),
        },
        other => return Err(format!("people query: unknown variant `added.{other}`")),
    })
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "claim" => Action::Claim { id: m.string("deviceId")?, further: m.opt_string("furtherId")?, own: m.bool("own")?, known: m.bool("known")? },
        "announce" => Action::Announce { id: m.string("deviceId")?, further: m.opt_string("furtherId")? },
        "reset" => Action::Reset {},
        other => return Err(format!("people action: unknown variant `added.{other}`")),
    })
}

fn key_of(id: &str, further: Option<&str>) -> String {
    format!("{}|{id}", further.unwrap_or(""))
}

pub fn own_peer(id: &str, identity: bool, identity_device: bool, roster: &[Option<String>]) -> bool {
    id.is_empty() || identity || identity_device || roster.iter().any(|d| d.as_deref() == Some(id))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::OwnPeer { id, identity, identity_device, roster } => json!(own_peer(&id, identity, identity_device, &roster)),
    })
}

pub fn act(announced: &mut Vec<String>, a: Action) -> Result<Value, CoreError> {
    Ok(match a {
        Action::Claim { id, further, own, known } => {
            if own || known {
                return Ok(json!(false));
            }
            let k = key_of(&id, further.as_deref());
            announced.retain(|x| *x != k);
            json!(true)
        }
        Action::Announce { id, further } => {
            let k = key_of(&id, further.as_deref());
            if announced.contains(&k) {
                return Ok(json!(false));
            }
            announced.push(k);
            json!(true)
        }
        Action::Reset {} => {
            announced.clear();
            Value::Null
        }
    })
}
