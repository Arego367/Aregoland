//! Folding a person's second chat and counting people (card 4; 4703z „one
//! person, one chat", 3301 H4c identity chats, 2950f; cover 4458 piece ae),
//! moved into the core from `src/app/lib/person-chat-fold.ts` and
//! `src/app/lib/person-identity.ts`; the fold's own plan (order, unread,
//! preview, draft, mute) is part `chats`, `foldPlan`.
//!
//! * **Which chats fold** — a 1:1 row with a pair room (`a:b`), not a group;
//!   it folds when its room is not the person's room.
//! * **The target row** — the room's other device, the peer; a further own
//!   identity's chat is that identity's chat id `peer@identity`; no peer (no
//!   pair room, or my id twice) folds nothing.
//! * **The history** — merged by id; a message the person's room already holds
//!   keeps the room's copy.
//! * **A new row** — when the person has no row yet, the old row moves over
//!   under the target id and room; a further identity's row keeps its peer.
//! * **People in a member list** — all my own devices are one person, me;
//!   everyone else counts once per person.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum Query {
    /// `foldPersonChats`'s filter: may this row fold at all?
    Candidate { is_group: bool, room: Option<String> },
    /// The target row of a fold into `to` (`rowIdFor`), with the peer.
    Row { to: String, me: Option<String>, identity: Option<String> },
    /// Per id of the merged order, whose copy stands: `there` (the person's room) or `old`.
    Pick { order: Vec<String>, there: Vec<String> },
    /// `countPersons`: per device, whether it is mine, and its person.
    Count { own: Vec<bool>, persons: Vec<String> },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "candidate" => Query::Candidate { is_group: m.bool("isGroup")?, room: m.opt_string("room")? },
        "row" => Query::Row { to: m.string("to")?, me: m.opt_string("me")?, identity: m.opt_string("identity")? },
        "pick" => Query::Pick { order: m.strings("order")?, there: m.strings("there")? },
        "count" => Query::Count {
            own: m.list("own")?.iter().map(|v| v.as_bool() == Some(true)).collect(),
            persons: m.strings("persons")?,
        },
        other => return Err(format!("people query: unknown variant `fold.{other}`")),
    })
}

/// `getPeerIdFromRoomId(room, me)`: the first part of a pair room that is not me.
pub fn peer_of(room: &str, me: Option<&str>) -> Option<String> {
    let me = me.filter(|m| !m.is_empty())?;
    if !room.contains(':') {
        return None;
    }
    room.split(':').find(|p| *p != me).map(str::to_string)
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Candidate { is_group, room } => json!(!is_group && room.is_some_and(|r| r.contains(':'))),
        Query::Row { to, me, identity } => match peer_of(&to, me.as_deref()) {
            None => json!({ "row": null, "peer": null }),
            Some(peer) => {
                let row = match identity.filter(|i| !i.is_empty()) {
                    Some(i) => format!("{peer}@{i}"),
                    None => peer.clone(),
                };
                json!({ "row": row, "peer": peer })
            }
        },
        Query::Pick { order, there } => json!(order.iter().map(|id| if there.contains(id) { "there" } else { "old" }).collect::<Vec<_>>()),
        Query::Count { own, persons } => {
            let mut seen: Vec<&str> = Vec::new();
            let mut me = false;
            for (i, p) in persons.iter().enumerate() {
                if own.get(i).copied().unwrap_or(false) {
                    me = true;
                    continue;
                }
                if !seen.contains(&p.as_str()) {
                    seen.push(p);
                }
            }
            json!(seen.len() + usize::from(me))
        }
    })
}
