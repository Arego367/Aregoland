//! Marked messages `aregoland_message_marks_<room>` (card 0.1.104, 3384) and
//! muted chats `aregoland_muted_chats` (card 4, 446f), moved into the core
//! from `src/app/lib/message-marks.ts` and `src/app/lib/chat-mute.ts` (3882c).
//!
//! A mark is per chat a list of message ids, newest mark last; only this
//! device knows it until someone reports. A muted chat raises no banner,
//! sound or vibration — its unread count runs on silently. Muted chats are
//! read past the web's shelf (`localStorage.getItem`, as the web did).
//!
//! What stays on the web: the two change events, the shells' muted list.

use serde_json::{json, Value};

use super::js;
use crate::doors::{families, keys};
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum MarksAction {
    /// `setMarked(roomId, id, on)`.
    Mark { room: String, id: String, on: bool },
    /// `setChatMuted(id, muted)`.
    Mute { id: String, on: bool },
}

#[derive(Debug, Clone)]
pub enum MarksQuery {
    /// `markedIds(roomId)`.
    Marked { room: String },
    /// `isMarked(roomId, id)`.
    IsMarked { room: String, id: String },
    /// `loadMutedChats()`.
    Muted {},
    /// `isChatMuted(id)`.
    IsMuted { id: String },
}

/// A stored list of strings, in order, each once (`new Set(…)`).
fn strings(raw: Option<String>) -> Vec<String> {
    let Some(Jv::Arr(a)) = js::parse_stored(&raw.unwrap_or_else(|| "[]".into())) else { return Vec::new() };
    let mut out: Vec<String> = Vec::new();
    for x in a {
        if let Jv::Str(s) = x {
            let s = crate::jsv::jv::lossy(&s);
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out
}

fn marked(cx: &Context, room: &str) -> Vec<String> {
    if room.is_empty() {
        return Vec::new();
    }
    strings(js::read(cx, &families::AREGOLAND_MESSAGE_MARKS_.key(room)))
}

fn muted(cx: &Context) -> Vec<String> {
    strings(js::committed(cx, &keys::AREGOLAND_MUTED_CHATS))
}

pub fn act(cx: &Context, a: MarksAction) -> Result<Value, CoreError> {
    Ok(match a {
        MarksAction::Mark { room, id, on } => {
            if room.is_empty() || id.is_empty() {
                return Ok(json!({ "ok": false, "changed": false }));
            }
            let mut ids: Vec<String> = marked(cx, &room).into_iter().filter(|x| *x != id).collect();
            if on {
                ids.push(id);
            }
            let key = families::AREGOLAND_MESSAGE_MARKS_.key(&room);
            let ok = if ids.is_empty() {
                js::drop(cx, &key);
                true
            } else {
                js::write(cx, &key, &json!(ids).to_string())
            };
            json!({ "ok": ok, "changed": true })
        }
        MarksAction::Mute { id, on } => {
            if id.is_empty() {
                return Ok(json!({ "changed": false }));
            }
            let mut all = muted(cx);
            if on {
                if !all.contains(&id) {
                    all.push(id);
                }
            } else {
                all.retain(|x| *x != id);
            }
            js::write(cx, &keys::AREGOLAND_MUTED_CHATS, &json!(all).to_string());
            json!({ "changed": true })
        }
    })
}

pub fn query(cx: &Context, q: MarksQuery) -> Result<Value, CoreError> {
    Ok(match q {
        MarksQuery::Marked { room } => json!(marked(cx, &room)),
        MarksQuery::IsMarked { room, id } => json!(marked(cx, &room).contains(&id)),
        MarksQuery::Muted {} => json!(muted(cx)),
        MarksQuery::IsMuted { id } => json!(!id.is_empty() && muted(cx).contains(&id)),
    })
}
