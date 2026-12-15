//! The chat histories `aregoland_msg_<room>` (card 4 4.74, 4.76, 4.77) and
//! the chat mirror's record side, moved into the core from
//! `src/app/lib/chats.ts` and `src/app/lib/chat-mirror-sync.ts` (3882c).
//!
//! A history is kept for a 1:1 pair room (`a:b`) or a group room (`group-…`,
//! `fg-…`, `gb-…`); a one-word id (demo data) is not stored. Up to 500
//! messages per room, the newest last.
//!
//! **What a write leaves (2013).** A save answers what really stands after it,
//! never what it meant: `written` (everything), `trimmed` (on a full store the
//! largest newest rest that still fits — searched by halving, because every
//! message dropped is gone for good; the newest always stay), `unsaved` (not
//! even the newest alone fits) and `not-storable`. A receiving branch derives
//! its receipt from that: only what stands is acknowledged (P16). A text that
//! already stands as it is is not written again (3796).
//!
//! **The mirror (1649).** Every message that is NEW to a history at a write
//! goes to the own devices — the store is asked what is new, not a flag; a
//! message mirrored in from an own device is written without going back. A
//! mirrored message is taken once (by id); the snapshot for an own device that
//! was away carries per room the newest 50 without inline bytes.
//!
//! What stays on the web: the parse cache of the last histories (the adapter
//! keeps it on the raw text, 3796), the inline-media warning, the storage
//! state's note and event (`chat-storage-state.ts`, session memory), the
//! sending to the own devices with the media bytes, the room's localisation
//! for a mirrored message (rosters, children, canonical rooms of other cards),
//! the preview texts (language files), the history-changed event.

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::families;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

pub const MAX_MESSAGES: usize = 500;
/// Messages per room in the mirror's snapshot.
pub const SNAPSHOT_PER_ROOM: usize = 50;

#[derive(Debug, Clone)]
pub enum HistoryAction {
    /// `saveHistory(roomId, messages, { mirror })` — the list as JSON text.
    Save { room: String, messages: String, mirror: bool },
    /// `clearHistory(roomId)`.
    Clear { room: String },
    /// `updateMessagesStatus(roomId, ids, status)` — ids as JSON text.
    Status { room: String, ids: String, status: String },
    /// `mergeMirrored(roomId, message)` — the message as JSON text.
    Merge { room: String, message: String },
}

#[derive(Debug, Clone)]
pub enum HistoryQuery {
    /// `loadHistory(roomId)` (JSON text).
    Load { room: String },
    /// `isPersistableRoom(roomId)`.
    Storable { room: String },
    /// `listHistoryRoomIds()`.
    Rooms {},
    /// Does the history hold this id (`receiptFromHistory`)? `id` as JSON text.
    Has { room: String, id: String },
    /// `isNewInHistory(roomId, id)` of the mirror — `id` as JSON text.
    IsNew { room: String, id: String },
    /// The mirror's snapshot: `[roomId, identityId | null]` per room.
    Snapshot { rooms: Vec<(String, Option<String>)> },
}

/// `isStorableRoom`.
pub fn storable(room: &str) -> bool {
    room.contains(':') || super::chats::is_group_room(room)
}

/// 6373: the parsed histories of the last rooms read, each with the store's
/// stamp of the text it was parsed from and that text. The own-devices
/// mirror applies a catch-up one message at a time (`isNew`, then `merge`),
/// and each step read and parsed the whole history anew: on kind one
/// conversation (~60–90 k characters) 692 times in a minute after a start,
/// and the page blocked up to half the time. An unchanged stamp says the
/// stored text is the one parsed (any hand that writes it changes the
/// stamp, as the delivery queue relies on, 5522); a store without stamps
/// reads every time. The newest last, so the oldest falls out first.
const PARSED_KEEP: usize = 8;

struct Parsed {
    name: String,
    stamp: u64,
    raw: Option<String>,
    value: Option<Jv>,
}

thread_local! {
    static PARSED: std::cell::RefCell<Vec<Parsed>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn keep_parsed(name: &str, stamp: u64, raw: Option<String>, value: Option<Jv>) {
    PARSED.with(|p| {
        let mut p = p.borrow_mut();
        p.retain(|e| e.name != name);
        if p.len() >= PARSED_KEEP {
            p.remove(0);
        }
        p.push(Parsed { name: name.to_string(), stamp, raw, value });
    });
}

fn forget_parsed(name: &str) {
    PARSED.with(|p| p.borrow_mut().retain(|e| e.name != name));
}

/// The stored history of a room as parsed (`None`: no key or no JSON), and
/// its text when that is known without reading (`Some(None)`: no key).
fn with_stored<R>(cx: &Context, room: &str, f: impl FnOnce(Option<&Jv>, Option<Option<&str>>) -> R) -> R {
    let key = families::AREGOLAND_MSG_.key(room);
    let stamp = cx.store.stamp(&key);
    if let Some(stamp) = stamp {
        let hit = PARSED.with(|p| {
            let mut p = p.borrow_mut();
            let at = p.iter().position(|e| e.name == key.name() && e.stamp == stamp)?;
            let e = p.remove(at);
            p.push(e);
            Some(())
        });
        if hit.is_some() {
            return PARSED.with(|p| {
                let p = p.borrow();
                let e = p.last().expect("just kept");
                f(e.value.as_ref(), Some(e.raw.as_deref()))
            });
        }
    }
    let raw = js::read(cx, &key);
    let value = raw.as_deref().and_then(js::parse_stored);
    let out = f(value.as_ref(), None);
    if let Some(stamp) = stamp {
        keep_parsed(key.name(), stamp, raw, value);
    }
    out
}

/// `loadHistory`: the stored array, `[]` for anything else; each entry a
/// shallow copy (a `null` or a primitive entry reads as `{}`).
pub fn load(cx: &Context, room: &str) -> Vec<Jv> {
    if !storable(room) {
        return Vec::new();
    }
    // Copies (`{...m}`), as the web handed them out: callers change entries.
    with_stored(cx, room, |v, _| match v {
        Some(Jv::Arr(a)) => a.iter().map(|m| Jv::Obj(m.spread())).collect(),
        _ => Vec::new(),
    })
}

/// Does the stored history hold this id — without copying it.
fn stored_has(cx: &Context, room: &str, id: Option<&Jv>) -> Result<bool, CoreError> {
    with_stored(cx, room, |v, _| {
        let Some(Jv::Arr(a)) = v else { return Ok(false) };
        for m in a {
            // As on its copy: a `null` or a primitive entry reads as `{}`.
            let mid = if matches!(m, Jv::Obj(_)) { prop(Some(m), "id")? } else { None };
            if js::same(mid, id) {
                return Ok(true);
            }
        }
        Ok(false)
    })
}

/// `m.id` of each entry — a `null` entry throws.
fn ids_of(list: &[Jv]) -> Result<Vec<Option<Jv>>, CoreError> {
    list.iter().map(|m| prop(Some(m), "id").map(|v| v.cloned())).collect()
}

fn has_id(list: &[Jv], id: Option<&Jv>) -> Result<bool, CoreError> {
    for m in list {
        if js::same(prop(Some(m), "id")?, id) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// What a save answers: the outcome, the ids that stand after it, the ids
/// that went to the own devices (new to the history).
fn answer(outcome: &str, held: &[Jv], mirrored: Vec<Jv>) -> Value {
    let ids = |l: &[Jv]| -> Vec<Value> { l.iter().map(|m| m.get("id").map(Jv::to_value).unwrap_or(Value::Null)).collect() };
    json!({ "outcome": outcome, "held": Jv::Arr(held.iter().map(|m| m.get("id").cloned().unwrap_or(Jv::Null)).collect()).text(), "mirror": ids(&mirrored) })
}

pub fn save(cx: &Context, room: &str, messages: Vec<Jv>, mirror: bool) -> Result<Value, CoreError> {
    if !storable(room) || messages.is_empty() {
        return Ok(answer("not-storable", &[], Vec::new()));
    }
    let key = families::AREGOLAND_MSG_.key(room);
    let capped: Vec<Jv> = messages[messages.len().saturating_sub(MAX_MESSAGES)..].to_vec();
    // What is new to this history: the store is asked, not a flag.
    let known: Option<Vec<Option<Jv>>> = if mirror { Some(ids_of(&load(cx, room))?) } else { None };
    let new_of = |kept: &[Jv]| -> Vec<Jv> {
        match &known {
            None => Vec::new(),
            Some(k) => kept.iter().filter(|m| !k.iter().any(|x| js::same(x.as_ref(), m.get("id")))).cloned().collect(),
        }
    };
    let text = Jv::Arr(capped.clone()).text();
    // 3796: the same text stands already (and nothing waits on the shelf).
    // 6373: a text known by its stamp to differ needs neither read.
    let known_other = with_stored(cx, room, |_, raw| matches!(raw, Some(r) if r != Some(text.as_str())));
    if !known_other {
        let committed = js::committed(cx, &key);
        if committed.as_deref() == Some(text.as_str()) && js::read(cx, &key) == committed {
            return Ok(answer("written", &capped, Vec::new()));
        }
    }
    if js::write(cx, &key, &text) {
        let m = new_of(&capped);
        remember_written(cx, &key, text, &capped);
        return Ok(answer("written", &capped, m));
    }
    // A full store: the largest newest rest that still fits.
    let (mut lo, mut hi, mut kept) = (1usize, capped.len().saturating_sub(1), 0usize);
    while lo <= hi && hi > 0 {
        let mid = (lo + hi) / 2;
        let part = Jv::Arr(capped[capped.len() - mid..].to_vec()).text();
        if js::write(cx, &key, &part) {
            remember_written(cx, &key, part, &capped[capped.len() - mid..]);
            kept = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    if kept > 0 {
        let rest = &capped[capped.len() - kept..];
        let m = new_of(rest);
        return Ok(answer("trimmed", rest, m));
    }
    Ok(answer("unsaved", &[], Vec::new()))
}

/// 6373: what this core wrote is what it would parse — the next read takes
/// it by its stamp. A failed write leaves the memo (the stamp still says
/// whether the text changed).
fn remember_written(cx: &Context, key: &crate::doors::LocalKey, text: String, list: &[Jv]) {
    match cx.store.stamp(key) {
        Some(stamp) => keep_parsed(key.name(), stamp, Some(text), Some(Jv::Arr(list.to_vec()))),
        None => forget_parsed(key.name()),
    }
}

pub fn act(cx: &Context, a: HistoryAction) -> Result<Value, CoreError> {
    match a {
        HistoryAction::Save { room, messages, mirror } => {
            let list = match js::parse(&messages)? {
                Jv::Arr(a) => a,
                _ => return Err(CoreError::Format("history: messages are no list".into())),
            };
            save(cx, &room, list, mirror)
        }
        HistoryAction::Clear { room } => {
            js::drop(cx, &families::AREGOLAND_MSG_.key(&room));
            Ok(Value::Null)
        }
        HistoryAction::Status { room, ids, status } => {
            let ids = match js::parse(&ids)? {
                Jv::Arr(a) => a,
                _ => Vec::new(),
            };
            let mut history = load(cx, &room);
            let mut changed = false;
            for m in history.iter_mut() {
                let id = prop(Some(m), "id")?;
                if ids.iter().any(|x| js::same(Some(x), id)) && !js::is_text(m.get("status"), &status) {
                    if let Jv::Obj(o) = m {
                        o.set("status", Jv::s(&status));
                        changed = true;
                    }
                }
            }
            if !changed {
                return Ok(json!({ "saved": null }));
            }
            Ok(json!({ "saved": save(cx, &room, history, true)? }))
        }
        HistoryAction::Merge { room, message } => {
            if !storable(&room) {
                return Ok(json!({ "taken": false, "saved": null }));
            }
            let message = js::parse(&message)?;
            let mut history = load(cx, &room);
            if has_id(&history, message.get("id"))? {
                return Ok(json!({ "taken": false, "saved": null }));
            }
            let id = message.get("id").cloned();
            history.push(message);
            // Not mirrored on: it comes from an own device.
            let saved = save(cx, &room, history, false)?;
            let held = saved["held"].as_str().and_then(|t| Jv::parse(t)).map(|v| match v {
                Jv::Arr(a) => a.iter().any(|x| js::same(Some(x), id.as_ref())),
                _ => false,
            });
            Ok(json!({ "taken": held.unwrap_or(false), "saved": saved }))
        }
    }
}

pub fn query(cx: &Context, q: HistoryQuery) -> Result<Value, CoreError> {
    Ok(match q {
        HistoryQuery::Load { room } => json!(Jv::Arr(load(cx, &room)).text()),
        HistoryQuery::Storable { room } => json!(storable(&room)),
        HistoryQuery::Rooms {} => {
            let prefix = families::AREGOLAND_MSG_.prefix();
            let rooms: Vec<String> = cx.store.members(&families::AREGOLAND_MSG_).unwrap_or_default().iter().map(|k| k.name()[prefix.len()..].to_string()).collect();
            json!(rooms)
        }
        HistoryQuery::Has { room, id } => json!(storable(&room) && stored_has(cx, &room, Some(&js::parse(&id)?))?),
        HistoryQuery::IsNew { room, id } => {
            if !storable(&room) {
                return Ok(json!(false));
            }
            json!(!stored_has(cx, &room, Some(&js::parse(&id)?))?)
        }
        HistoryQuery::Snapshot { rooms } => {
            let mut out = Vec::new();
            for (room, identity) in rooms {
                let list: Vec<Jv> = load(cx, &room).into_iter().filter(|m| !js::truthy(m.get("fileData"))).collect();
                for m in &list[list.len().saturating_sub(SNAPSHOT_PER_ROOM)..] {
                    let mut o = crate::js::JsObject::new();
                    o.set("roomId", Jv::s(&room));
                    o.set("message", m.clone());
                    if let Some(i) = &identity {
                        o.set("identityId", Jv::s(i));
                    }
                    out.push(Jv::Obj(o));
                }
            }
            json!(Jv::Arr(out).text())
        }
    })
}
