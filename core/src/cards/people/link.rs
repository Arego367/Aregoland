//! A linked contact's chat and pair room (card 4 4.73, 2955ey; 4458i), moved
//! into the core from `src/app/lib/contact-link.ts`. The start's connections
//! come only from the chat list, so a redeemed contact without a chat never
//! joined his pair room and stayed unreachable.
//!
//! * **A chat for a linked contact:** never without my id, never for myself;
//!   the pair room is `sort([me, him]).join(":")` (UTF-16 order); a chat is
//!   made only when none stands for him (name, empty avatar, a 1:1 row, the
//!   clock stamp and time handed in).
//! * **The start's backfill:** every contact without a chat — not me, not one
//!   whose status is `pending` or `removed` (no status = arrived over the
//!   device sync, 2955ey), not a blocked one.
//!
//! The core answers the plan; `contact-link.ts` saves the chat through the
//! chat store's own writer (its change event) and announces the pair room.

use serde_json::{json, Value};

use super::js;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum Query {
    /// `ensureContactChat(me, contact)`'s plan — `contact` JSON text.
    Ensure { me: String, contact: String, stamp: String, now: f64 },
    /// `backfillContactChats(me)`: the positions in `contacts` (JSON text, the loaded list) that get a chat.
    Backfill { me: String, contacts: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "ensure" => Query::Ensure { me: m.string("me")?, contact: m.string("contact")?, stamp: m.string("stamp")?, now: m.number("now")? },
        "backfill" => Query::Backfill { me: m.string("me")?, contacts: m.string("contacts")? },
        other => return Err(format!("people query: unknown variant `link.{other}`")),
    })
}

/// `deriveRoomId(a, b)`.
pub fn room(a: &str, b: &str) -> String {
    let (x, y) = (u16s(a), u16s(b));
    if x <= y { format!("{a}:{b}") } else { format!("{b}:{a}") }
}

fn chat_ids(cx: &Context) -> Vec<Jv> {
    match super::chats::load(cx) {
        Jv::Arr(a) => a.iter().filter_map(|c| c.get("id").cloned()).collect(),
        _ => Vec::new(),
    }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Ensure { me, contact, stamp, now } => {
            let c = js::parse(&contact)?;
            let id = match c.get("deviceId") {
                Some(Jv::Str(s)) if !s.is_empty() => String::from_utf16_lossy(s),
                _ => return Ok(json!({ "room": null })),
            };
            if me.is_empty() || id == me {
                return Ok(json!({ "room": null }));
            }
            let r = room(&me, &id);
            let me_id = Jv::s(&id);
            let chat = if chat_ids(cx).iter().any(|x| x.strict_eq(&me_id)) {
                Value::Null
            } else {
                let mut o = Jv::obj();
                o.set("id", me_id);
                o.set("name", match c.get("displayName") {
                    None | Some(Jv::Null) => Jv::s(""),
                    Some(n) => n.clone(),
                });
                o.set("avatarUrl", Jv::s(""));
                o.set("isGroup", Jv::Bool(false));
                o.set("lastMessage", Jv::s(""));
                o.set("time", Jv::s(&stamp));
                o.set("sortKey", Jv::Num(now));
                o.set("unreadCount", Jv::Num(0.0));
                o.set("roomId", Jv::s(&r));
                json!(Jv::Obj(o).text())
            };
            json!({ "room": r, "chat": chat })
        }
        Query::Backfill { me, contacts } => {
            if me.is_empty() {
                return Ok(json!([]));
            }
            let Jv::Arr(list) = js::parse(&contacts)? else { return Err(CoreError::Format("link: the contacts are no list".into())) };
            let known = chat_ids(cx);
            let mut out = Vec::new();
            for (i, c) in list.iter().enumerate() {
                let Some(id) = c.get("deviceId") else { continue };
                if known.iter().any(|k| k.strict_eq(id)) || id.is_str(&me) {
                    continue;
                }
                let Jv::Str(s) = id else { continue };
                let id = String::from_utf16_lossy(s);
                let status = super::chats::query(cx, super::chats::ChatsQuery::Status { id: id.clone() })?;
                if status.as_str().is_some_and(|t| t == "\"pending\"" || t == "\"removed\"") {
                    continue;
                }
                if super::blocked::query(cx, super::blocked::BlockedQuery::Has { id })? == json!(true) {
                    continue;
                }
                out.push(i);
            }
            json!(out)
        }
    })
}
