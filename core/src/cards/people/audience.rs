//! Whom a Kreis item travels to (card 11 11.13, 4115t; 4458b), moved into
//! the core from `src/app/lib/item-audience.ts`. It sits in card 4 because
//! it is a recipient rule — who of the given people gets a record — and the
//! people card is in the start module (the test device's scenario
//! `circle.item-audience` asks without waiting for the cards module).
//!
//! * **Recipients:** the given (proven) group devices, narrowed to the
//!   item's audience when it has one; no audience (or an empty one) = an item
//!   made for the whole group, all members.
//! * **The audience of a new item:** the chosen members (by their person id
//!   or one of their devices) with their devices and the author's own ids —
//!   or none when every member is chosen (the item is the whole group's, and
//!   a member who joins later gets its updates too). First seen first, no
//!   repeats, empty ids out; nothing left = none.
//!
//! What stays on the web: the item's own `announce…` function that sends,
//! the members' devices (the group's proven roster, handed in per member),
//! the first stored audience (`core/src/cards/circle/area.rs`).

use serde_json::{json, Value};

use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum AudienceQuery {
    /// `audienceRecipients(ids, audience)`.
    Recipients { ids: Vec<String>, audience: Option<Vec<String>> },
    /// `audienceOf(members, chosen, devicesOf, authors)` — `devices[i]` the
    /// devices of `members[i]`.
    Of { members: Vec<String>, chosen: Vec<String>, devices: Vec<Vec<String>>, authors: Vec<String> },
}

pub fn recipients(ids: &[String], audience: Option<&[String]>) -> Vec<String> {
    match audience {
        None | Some([]) => ids.to_vec(),
        Some(keep) => ids.iter().filter(|d| keep.contains(d)).cloned().collect(),
    }
}

pub fn of(members: &[String], chosen: &[String], devices: &[Vec<String>], authors: &[String]) -> Option<Vec<String>> {
    let picked: Vec<usize> = (0..members.len())
        .filter(|&i| chosen.contains(&members[i]) || devices[i].iter().any(|d| chosen.contains(d)))
        .collect();
    if !members.is_empty() && picked.len() == members.len() {
        return None;
    }
    let mut out: Vec<String> = Vec::new();
    let mut add = |id: &String| {
        if !out.contains(id) {
            out.push(id.clone());
        }
    };
    for id in authors.iter().filter(|id| !id.is_empty()) {
        add(id);
    }
    for &i in &picked {
        add(&members[i]);
        for d in devices[i].iter().filter(|d| !d.is_empty()) {
            add(d);
        }
    }
    (!out.is_empty()).then_some(out)
}

pub fn query(q: AudienceQuery) -> Result<Value, CoreError> {
    Ok(match q {
        AudienceQuery::Recipients { ids, audience } => json!(recipients(&ids, audience.as_deref())),
        AudienceQuery::Of { members, chosen, devices, authors } => {
            if devices.len() != members.len() {
                return Err(CoreError::Format("audience: one device list per member".into()));
            }
            json!(of(&members, &chosen, &devices, &authors))
        }
    })
}
