//! The chat list `aregoland_chats` (card 4 4.2, 4.39, 4.129), the contact
//! status `aregoland_contact_status` and the „delete for both" marks
//! `aregoland_pend_clear_<room>`, moved into the core from
//! `src/app/lib/chats.ts` (3882c).
//!
//! A row carries what a conversation shows in the lists — name, preview, the
//! clock of its newest message, the sort key and the unread count; the
//! history itself lies in [`super::history`]. The rules kept here:
//!
//! * **A moved-away or removed group gets no row** (1414, 1599): a late packet
//!   must not lay a visible row for a group that is gone here. A group row
//!   carries the own identity the group knows (3301 H5c) — its tag outlives my
//!   entry.
//! * **The preview's time is the message's**, never moved back behind the
//!   row's own last moment; without one, the device's now.
//! * **A missing row for a known contact is laid** (2098y/2098au): after a
//!   device pairing the history travels, the row does not; the next own,
//!   mirrored or back-filled message brings it — but never for someone who is
//!   no contact here (the mirror invents no contacts). A back-filled message
//!   moves an existing row only when it is really younger.
//! * **Unread:** the Menschen tile counts 1:1 rows only (groups are the Kreis
//!   tile's, a hidden identity's rows are not shown); a read mark from another
//!   own device never raises a count.
//!
//! What stays on the web: the clock label (`clockStamp` in the device's zone —
//! the core asks for it with `{need}`), the read listener, the group and
//! identity questions (moved, removed, the Kreis tag, an identity's row, a
//! hidden row — handed in), the change event.

use serde_json::{json, Value};

use super::js::{self, prop, Lit};
use crate::doors::{families, keys};
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum ChatsAction {
    /// `savePersistedChat(chat)` with the group answers.
    Save { chat: String, keys: Option<Vec<String>>, moved: bool, removed: bool, tag: Option<String> },
    /// `updateChatLastMessage(id, text, at)`: `text` as JSON text.
    Update { id: String, text: String, at: Option<f64>, me: Option<String>, label: Option<(f64, String)>, now: f64 },
    /// `applyBackfilledChatPreview(roomId, text, at, identityId)`.
    Backfilled { room: String, text: String, at: f64, row: RowIn, me: Option<String>, label: Option<(f64, String)> },
    /// `applyMirroredChatPreview(roomId, text, identityId)`.
    Mirrored { room: String, text: String, row: RowIn, me: Option<String>, label: Option<(f64, String)>, now: f64 },
    /// `incrementChatUnread(id)`.
    Unread { id: String },
    /// The store part of `clearChatUnread(id)`.
    Clear { id: String },
    /// `lowerChatUnread(id, count)`.
    Lower { id: String, count: f64 },
    /// `removePersistedChat(id)`.
    Remove { id: String },
    /// The rows of `forgetIdentityChats(identityId)`: answers their rooms.
    Forget { identity: String },
    /// `setContactStatus(id, status)`.
    SetStatus { id: String, status: String },
    /// `deleteContactStatus(id)`.
    DeleteStatus { id: String },
    /// `savePendingChatClear(roomId)`.
    MarkClear { room: String },
    /// `clearPendingChatClear(roomId)`.
    UnmarkClear { room: String },
}

/// The identity half of `rowForMirroredRoom`, as the adapter found it: an
/// identity's row (JSON text, `None` = none — then no row at all), or `Page`
/// (the core lays the page's row for a known contact).
#[derive(Debug, Clone)]
pub enum RowIn {
    Identity(Option<String>),
    Page,
}

#[derive(Debug, Clone)]
pub enum ChatsQuery {
    /// `loadPersistedChats()` (JSON text).
    List {},
    /// `getTotalUnread()` — `hidden`: the indices of a hidden identity's rows.
    Total { hidden: Vec<usize> },
    /// `loadContactStatuses()` (JSON text).
    Statuses {},
    /// `getContactStatus(id)` (JSON text or `null`).
    Status { id: String },
    /// `hasPendingChatClear(roomId)`.
    HasClear { room: String },
    /// 4703z: the plan for folding a person's second chat into its one chat
    /// (`person-chat-fold.ts`) — JSON text in, JSON out; see [`fold_plan`].
    FoldPlan { input: String },
}

/// `JSON.parse(readLocal(key) ?? '[]')`, `[]` where it throws — whatever it parses to.
pub(crate) fn load(cx: &Context) -> Jv {
    let raw = js::read(cx, &keys::AREGOLAND_CHATS).unwrap_or_else(|| "[]".into());
    js::parse_stored(&raw).unwrap_or(Jv::Arr(Vec::new()))
}

/// The list as an array; anything else has no `findIndex` and throws.
fn rows(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    match load(cx) {
        Jv::Arr(a) => Ok(a),
        _ => Err(js::type_err()),
    }
}

fn store(cx: &Context, all: Vec<Jv>) -> bool {
    js::write(cx, &keys::AREGOLAND_CHATS, &Jv::Arr(all).text())
}

/// `all.findIndex((c) => c.<k> === v)` — a `null` row before the match throws.
fn find(all: &[Jv], k: &str, v: &Jv) -> Result<Option<usize>, CoreError> {
    for (i, c) in all.iter().enumerate() {
        if js::same(prop(Some(c), k)?, Some(v)) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

fn set(row: &Jv, pairs: Vec<(&str, Jv)>) -> Jv {
    let mut o = row.spread();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `isGroupRoomId` (`room-id.ts`): `group-…`, the old family `fg-…` and bound `gb-…`.
pub fn is_group_room(room: &str) -> bool {
    room.starts_with("group-") || room.starts_with("fg-") || room.starts_with("gb-")
}

/// `rowForKnownContact`: a fresh row for a contact that stands here, else none.
fn row_for_contact(cx: &Context, id: &str, room: &str, me: Option<&str>) -> Option<Jv> {
    let (list, _) = super::contacts::list(cx, me);
    let c = list.into_iter().find(|c| js::is_text(c.get("deviceId"), id))?;
    let mut r = crate::js::JsObject::new();
    r.set("id", Jv::s(id));
    // `name: kontakt.displayName` — `undefined` leaves the member out.
    if let Some(n) = c.get("displayName") {
        r.set("name", n.clone());
    }
    r.set("avatarUrl", Jv::s(""));
    r.set("isGroup", Jv::Bool(false));
    r.set("lastMessage", Jv::s(""));
    r.set("time", Jv::s(""));
    r.set("sortKey", Jv::Num(0.0));
    r.set("unreadCount", Jv::Num(0.0));
    r.set("roomId", Jv::s(room));
    Some(Jv::Obj(r))
}

/// `rowForMirroredRoom`: the identity's row as handed in, else the page's
/// row for a 1:1 room whose other side is a contact here.
fn mirror_row(cx: &Context, room: &str, row: &RowIn, me: Option<&str>) -> Result<Option<Jv>, CoreError> {
    match row {
        RowIn::Identity(None) => Ok(None),
        RowIn::Identity(Some(t)) => Ok(Some(js::parse(t)?)),
        RowIn::Page => {
            let parts: Vec<&str> = room.split(':').collect();
            let Some(me) = me.filter(|_| !is_group_room(room) && parts.len() == 2) else { return Ok(None) };
            match parts.iter().find(|p| **p != me) {
                Some(peer) if !peer.is_empty() => Ok(row_for_contact(cx, peer, room, Some(me))),
                _ => Ok(None),
            }
        }
    }
}

/// The clock label for `at` as the adapter computed it, or the question for it.
fn label_for(at: f64, label: &Option<(f64, String)>) -> Result<String, Value> {
    match label {
        Some((l_at, text)) if *l_at == at || (l_at.is_nan() && at.is_nan()) => Ok(text.clone()),
        _ => Err(json!({ "need": crate::jsv::jv::num_value(at), "needText": js::key_of(Some(&Jv::Num(at))) })),
    }
}

fn changed(b: bool) -> Value {
    json!({ "changed": b })
}

pub fn act(cx: &Context, a: ChatsAction) -> Result<Value, CoreError> {
    Ok(match a {
        ChatsAction::Save { chat, keys, moved, removed, tag } => {
            if moved || removed {
                return Ok(json!({ "stored": true, "changed": false }));
            }
            let chat = js::lit_of(&chat, keys.as_deref())?;
            let mut all = rows(cx)?;
            let id = js::lit_get(&chat, "id").cloned();
            let idx = match &id {
                Some(id) => find(&all, "id", id)?,
                None => {
                    let mut f = None;
                    for (i, c) in all.iter().enumerate() {
                        if prop(Some(c), "id")?.is_none() {
                            f = Some(i);
                            break;
                        }
                    }
                    f
                }
            };
            let stored_identity = idx.and_then(|i| all[i].get("identityId")).filter(|v| v.truthy());
            let tag = tag.filter(|_| js::truthy(js::lit_get(&chat, "isGroup")) && !js::truthy(js::lit_get(&chat, "identityId")) && stored_identity.is_none());
            match idx {
                Some(i) => {
                    let mut o = all[i].spread();
                    for k in ["name", "avatarUrl", "roomId"] {
                        match js::lit_get(&chat, k) {
                            Some(v) => o.set(k, v.clone()),
                            None => {
                                o.remove(k);
                            }
                        }
                    }
                    if let Some(t) = &tag {
                        o.set("identityId", Jv::s(t));
                    }
                    all[i] = Jv::Obj(o);
                }
                None => {
                    let mut r: Lit = chat.clone();
                    if let Some(t) = &tag {
                        r.set("identityId", Some(Jv::s(t)));
                    }
                    all.insert(0, js::lit_jv(&r));
                }
            }
            let stored = store(cx, all);
            json!({ "stored": stored, "changed": stored })
        }
        ChatsAction::Update { id, text, at, me, label, now } => {
            let text = js::parse(&text)?;
            let mut all = rows(cx)?;
            let me = me.filter(|m| !m.is_empty());
            let idx = match find(&all, "id", &Jv::s(&id))? {
                Some(i) => i,
                None => {
                    // 2098y: the row is missing but the contact stands here.
                    let Some(me) = me.as_deref() else { return Ok(changed(false)) };
                    let mut pair = [me, id.as_str()];
                    pair.sort();
                    let Some(r) = row_for_contact(cx, &id, &pair.join(":"), Some(me)) else { return Ok(changed(false)) };
                    all.push(r);
                    all.len() - 1
                }
            };
            let shown = match at {
                Some(a) if a.is_finite() && a > 0.0 => {
                    let sk = all[idx].get("sortKey").filter(|v| v.truthy()).map(|v| js::number(Some(v))).unwrap_or(0.0);
                    if sk.is_nan() { f64::NAN } else { a.max(sk) }
                }
                _ => now,
            };
            let label = match label_for(shown, &label) {
                Ok(l) => l,
                Err(need) => return Ok(need),
            };
            let updated = set(&all[idx], vec![("lastMessage", text), ("time", Jv::s(&label)), ("sortKey", Jv::Num(shown))]);
            all.remove(idx);
            all.insert(0, updated);
            store(cx, all);
            changed(true)
        }
        ChatsAction::Backfilled { room, text, at, row, me, label } => {
            let text = js::parse(&text)?;
            let mut all = rows(cx)?;
            let me = me.filter(|m| !m.is_empty());
            let time = if at > 0.0 {
                match label_for(at, &label) {
                    Ok(l) => l,
                    Err(need) => return Ok(need),
                }
            } else {
                String::new()
            };
            match find(&all, "roomId", &Jv::s(&room))? {
                None => {
                    let Some(r) = mirror_row(cx, &room, &row, me.as_deref())? else { return Ok(changed(false)) };
                    all.push(set(&r, vec![("lastMessage", text), ("time", Jv::s(&time)), ("sortKey", Jv::Num(at))]));
                }
                Some(i) => {
                    // Only a really younger message moves an existing row. One that shows no
                    // message yet (a contact's fresh chat, `link` `ensure`) has the moment it
                    // was made, not a message's: it takes the first one that has a moment.
                    let bare = js::is_text(all[i].get("lastMessage"), "") && at > 0.0;
                    let sk = js::number(all[i].get("sortKey"));
                    if !(at > sk || bare) {
                        return Ok(changed(false));
                    }
                    all[i] = set(&all[i], vec![("lastMessage", text), ("time", Jv::s(&time)), ("sortKey", Jv::Num(at))]);
                }
            }
            store(cx, all);
            changed(true)
        }
        ChatsAction::Mirrored { room, text, row, me, label, now } => {
            let text = js::parse(&text)?;
            let mut all = rows(cx)?;
            let me = me.filter(|m| !m.is_empty());
            let idx = match find(&all, "roomId", &Jv::s(&room))? {
                Some(i) => i,
                None => {
                    let Some(r) = mirror_row(cx, &room, &row, me.as_deref())? else { return Ok(changed(false)) };
                    all.push(r);
                    all.len() - 1
                }
            };
            let label = match label_for(now, &label) {
                Ok(l) => l,
                Err(need) => return Ok(need),
            };
            let updated = set(&all[idx], vec![("lastMessage", text), ("time", Jv::s(&label)), ("sortKey", Jv::Num(now))]);
            all.remove(idx);
            all.insert(0, updated);
            store(cx, all);
            changed(true)
        }
        ChatsAction::Unread { id } => {
            let mut all = rows(cx)?;
            let Some(i) = find(&all, "id", &Jv::s(&id))? else { return Ok(changed(false)) };
            // `unreadCount + 1`: absent is NaN, a text concatenates.
            let n = match all[i].get("unreadCount") {
                None => Jv::Num(f64::NAN),
                Some(v) => js::plus(v, Some(&Jv::Num(1.0))),
            };
            all[i] = set(&all[i], vec![("unreadCount", n)]);
            store(cx, all);
            changed(true)
        }
        ChatsAction::Clear { id } => {
            let mut all = rows(cx)?;
            let Some(i) = find(&all, "id", &Jv::s(&id))? else { return Ok(changed(false)) };
            if matches!(all[i].get("unreadCount"), Some(Jv::Num(n)) if *n == 0.0) {
                return Ok(changed(false));
            }
            all[i] = set(&all[i], vec![("unreadCount", Jv::Num(0.0))]);
            store(cx, all);
            changed(true)
        }
        ChatsAction::Lower { id, count } => {
            let mut all = rows(cx)?;
            let next = 0f64.max(count.floor());
            let next = if count.is_nan() { f64::NAN } else { next };
            let Some(i) = find(&all, "id", &Jv::s(&id))? else { return Ok(changed(false)) };
            // `unreadCount <= next` — a string compares as its number, NaN never.
            let cur = js::number(all[i].get("unreadCount"));
            if cur <= next {
                return Ok(changed(false));
            }
            all[i] = set(&all[i], vec![("unreadCount", Jv::Num(next))]);
            store(cx, all);
            changed(true)
        }
        ChatsAction::Remove { id } => {
            let all = rows(cx)?;
            let jid = Jv::s(&id);
            let mut kept = Vec::with_capacity(all.len());
            for c in &all {
                if !js::same(prop(Some(c), "id")?, Some(&jid)) {
                    kept.push(c.clone());
                }
            }
            if kept.len() == all.len() {
                return Ok(changed(false));
            }
            store(cx, kept);
            changed(true)
        }
        ChatsAction::Forget { identity } => {
            if identity.is_empty() {
                return Ok(json!({ "rooms": [], "changed": false }));
            }
            let all = rows(cx)?;
            let jid = Jv::s(&identity);
            let mut gone = Vec::new();
            let mut kept = Vec::new();
            for c in &all {
                if js::same(prop(Some(c), "identityId")?, Some(&jid)) {
                    gone.push(prop(Some(c), "roomId")?.map(Jv::to_value).unwrap_or(Value::Null));
                } else {
                    kept.push(c.clone());
                }
            }
            if gone.is_empty() {
                return Ok(json!({ "rooms": [], "changed": false }));
            }
            store(cx, kept);
            json!({ "rooms": gone, "changed": true })
        }
        ChatsAction::SetStatus { id, status } => {
            let mut all = statuses(cx);
            js::set_member(&mut all, &id, Jv::s(&status))?;
            js::write(cx, &keys::AREGOLAND_CONTACT_STATUS, &all.text());
            Value::Null
        }
        ChatsAction::DeleteStatus { id } => {
            let mut all = statuses(cx);
            js::delete_member(&mut all, &id)?;
            js::write(cx, &keys::AREGOLAND_CONTACT_STATUS, &all.text());
            Value::Null
        }
        ChatsAction::MarkClear { room } => {
            // Only 1:1; a group's clear runs another way.
            if !room.contains(':') {
                return Ok(json!(false));
            }
            json!(js::write(cx, &families::AREGOLAND_PEND_CLEAR_.key(&room), "1"))
        }
        ChatsAction::UnmarkClear { room } => {
            js::drop(cx, &families::AREGOLAND_PEND_CLEAR_.key(&room));
            Value::Null
        }
    })
}

/// `JSON.parse(readLocal(key) ?? '{}')`, `{}` where it throws.
fn statuses(cx: &Context) -> Jv {
    let raw = js::read(cx, &keys::AREGOLAND_CONTACT_STATUS).unwrap_or_else(|| "{}".into());
    js::parse_stored(&raw).unwrap_or_else(|| Jv::Obj(crate::js::JsObject::new()))
}

pub fn query(cx: &Context, q: ChatsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ChatsQuery::List {} => json!(load(cx).text()),
        ChatsQuery::FoldPlan { input } => fold_plan(&input).map_err(CoreError::Format)?,
        ChatsQuery::Total { hidden } => {
            // 1:1 rows only; a group's count is the Kreis tile's, a hidden
            // identity's row is not shown. `reduce` on anything else throws.
            let Jv::Arr(all) = load(cx) else { return Err(js::type_err()) };
            let mut sum = Jv::Num(0.0);
            for (i, c) in all.iter().enumerate() {
                if js::truthy(prop(Some(c), "isGroup")?) || hidden.contains(&i) {
                    continue;
                }
                sum = js::plus(&sum, c.get("unreadCount"));
            }
            json!(sum.text())
        }
        ChatsQuery::Statuses {} => json!(statuses(cx).text()),
        ChatsQuery::Status { id } => match js::index(Some(&statuses(cx)), &id)? {
            None | Some(Jv::Null) => Value::Null,
            Some(v) => json!(v.text()),
        },
        ChatsQuery::HasClear { room } => json!(js::read(cx, &families::AREGOLAND_PEND_CLEAR_.key(&room)).as_deref() == Some("1")),
    })
}


/// 4703z — one person, one chat. What becomes of a second chat of a person
/// when it folds into the person's chat; the web only reads and writes.
///
/// In: `{old:[{id,at?,timestamp?}], there:[…], fromUnread, fromSortKey,
/// fromPreview, targetSortKey|null, oldDraft, theirDraft, fromMuted,
/// targetMuted}`. Out: `{order:[ids], unreadAdd, preview|null, draft|null,
/// muteTarget}`:
/// * the HISTORY merged by message id (what the target already holds stays,
///   a message of the old chat that stands there already is not doubled — a
///   fold that died half-way runs again cleanly) and ordered by time: `at`,
///   else the parsed `timestamp`, else 0; a tie keeps the target's order
///   first, then the old chat's (stable);
/// * the CARD: the old unread count is added; the old preview replaces the
///   target's only when the old row is younger; no target row → `null` here
///   and the web lays one from the old row;
/// * the DRAFT is appended to the target's, never dropped (`null`: no change);
/// * a muted second chat leaves the person's chat muted.
pub fn fold_plan(input: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(input).map_err(|e| format!("fold plan: {e}"))?;
    let time_of = |m: &Value| -> f64 {
        if let Some(at) = m.get("at").and_then(Value::as_f64) {
            if at.is_finite() {
                return at;
            }
        }
        m.get("timestamp").and_then(Value::as_str).and_then(crate::js::parse_iso).map(|ms| ms as f64).unwrap_or(0.0)
    };
    let list = |k: &str| -> Vec<Value> { v.get(k).and_then(Value::as_array).cloned().unwrap_or_default() };
    let there = list("there");
    let old = list("old");
    let id_of = |m: &Value| m.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let held: std::collections::HashSet<String> = there.iter().map(id_of).collect();
    let mut all: Vec<(f64, usize, String)> = Vec::new();
    for (i, m) in there.iter().enumerate() {
        all.push((time_of(m), i, id_of(m)));
    }
    for (i, m) in old.iter().enumerate() {
        let id = id_of(m);
        if id.is_empty() || held.contains(&id) {
            continue;
        }
        all.push((time_of(m), there.len() + i, id));
    }
    all.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
    let order: Vec<Value> = all.into_iter().map(|(_, _, id)| Value::String(id)).collect();

    let num = |k: &str| v.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    let text = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let preview = match v.get("targetSortKey").and_then(Value::as_f64) {
        Some(t) if num("fromSortKey") > t && !text("fromPreview").is_empty() => Value::String(text("fromPreview")),
        _ => Value::Null,
    };
    let old_draft = text("oldDraft");
    let theirs = text("theirDraft");
    let draft = if old_draft.trim().is_empty() {
        Value::Null
    } else if theirs.trim().is_empty() {
        Value::String(old_draft)
    } else {
        Value::String(format!("{theirs}\n{old_draft}"))
    };
    let muted = |k: &str| v.get(k).and_then(Value::as_bool).unwrap_or(false);
    Ok(json!({
        "order": order,
        "unreadAdd": num("fromUnread").max(0.0).floor(),
        "preview": preview,
        "draft": draft,
        "muteTarget": muted("fromMuted") && !muted("targetMuted"),
    }))
}
