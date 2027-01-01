//! Read on one own device — read on all of them (card 4 4.129, 3495j): the
//! read marks `aregoland_chat_read`, moved into the core from
//! `src/app/lib/chat-read-sync.ts` (3882c).
//!
//! A mark per chat carries the chat's id and room, the ids of the newest 20
//! messages the reader had and the newest message time (a fallback only: the
//! same message may show a slightly different time on two devices, its id is
//! the same everywhere). A mark is written only when something new was read;
//! a mark from another own device leaves unread only the contact's messages
//! after the newest one it names, and never raises a count.
//!
//! The timings are here too (5985j): a mark waits [`MARK_DEBOUNCE_MS`] for
//! more reading, and the `seen` wake for a swiped-away Android app goes at most
//! once per [`SEEN_GAP_MS`].
//!
//! What stays on the web: the timers themselves, the distributor's pot (which
//! writes received marks into the same key), the notices it withdraws and the
//! wake.

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// How many of the newest message ids a mark carries.
pub const MARK_IDS: usize = 20;
/// How long a mark waits for more reading before it is written.
pub const MARK_DEBOUNCE_MS: f64 = 1_500.0;
/// One `seen` wake per this gap.
pub const SEEN_GAP_MS: f64 = 15_000.0;

#[derive(Debug, Clone)]
pub enum ReadAction {
    /// `writeMark(chatId)`: answers the mark (JSON text) when one was written.
    Mark { id: String, now: f64 },
    /// `applyRemoteMark(mark)` — JSON text.
    Apply { mark: String },
    /// 4476hw: a mark from another own device, stored when it is newer than
    /// the one here and then applied: `{stored, refused}` and, stored, what
    /// `apply` answers. `refused` = the store did not take it (it has to come
    /// again). For a shell without the web's own array pot.
    Take { mark: String },
    /// 4476hw: the mark with this id goes, no unread changes; `true` when one went.
    Drop { id: String },
    /// 7234: a message another own device handed on was new to the history
    /// here. A contact hands a message to ONE of the person's devices, so the
    /// others count it at this point; the sender's own copy, should it still
    /// come, is a double by its id and counts nothing. `{changed}`.
    Arrived { room: String, id: String, live: bool },
}

#[derive(Debug, Clone)]
pub enum ReadQuery {
    /// 4476hw: every mark that lies here (JSON text of an array).
    Marks {},
    /// `readMarkOf(chatId)` (JSON text or `null`).
    MarkOf { id: String },
    /// `unreadAfterMark(history, mark)` — both as JSON text.
    After { history: String, mark: String },
    /// `noAnyUnread()`.
    NoneUnread {},
    /// 5985j `markDebounceMs()`.
    MarkDelay {},
    /// 5985j `seenWakeWait(last, now)`: `Math.max(0, last + gap - now)`.
    SeenWait { last: f64, now: f64 },
}

fn marks(cx: &Context) -> Vec<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_CHAT_READ).unwrap_or_else(|| "[]".into());
    match js::parse_stored(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `findRow`: by the chat's id, else by its room.
fn find_row(rows: &[Jv], id: Option<&Jv>, room: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for c in rows {
        if js::same(prop(Some(c), "id")?, id) {
            return Ok(Some(c.clone()));
        }
    }
    if js::truthy(room) {
        for c in rows {
            if js::same(prop(Some(c), "roomId")?, room) {
                return Ok(Some(c.clone()));
            }
        }
    }
    Ok(None)
}

fn chat_rows(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    match super::chats::load(cx) {
        Jv::Arr(a) => Ok(a),
        _ => Err(js::type_err()),
    }
}

/// `unreadAfterMark`: the contact's messages after the newest id of the mark
/// known here; without one, after the mark's time.
pub fn unread_after(history: &[Jv], mark: &Jv) -> Result<usize, CoreError> {
    // `new Set(mark.ids)`: an array, a string's code points, nothing for
    // `undefined`/`null`; anything else is not iterable and throws.
    let ids: Vec<Jv> = match prop(Some(mark), "ids")? {
        Some(Jv::Arr(a)) => a.clone(),
        Some(s @ Jv::Str(_)) => s.iterate()?,
        None | Some(Jv::Null) => Vec::new(),
        Some(_) => return Err(js::type_err()),
    };
    let mut line: Option<usize> = None;
    for i in (0..history.len()).rev() {
        let hid = prop(Some(&history[i]), "id")?;
        if ids.iter().any(|x| js::same(Some(x), hid)) {
            line = Some(i);
            break;
        }
    }
    let up_to = js::number(prop(Some(mark), "upTo")?);
    let after: Vec<&Jv> = match line {
        Some(l) => history[l + 1..].iter().collect(),
        None => history.iter().filter(|m| matches!(m.get("at"), Some(Jv::Num(a)) if *a > up_to)).collect(),
    };
    let mut n = 0;
    for m in after {
        if js::is_text(prop(Some(m), "sender")?, "them") {
            n += 1;
        }
    }
    Ok(n)
}

fn none_unread(rows: &[Jv]) -> Result<bool, CoreError> {
    for c in rows {
        if js::truthy(prop(Some(c), "unreadCount")?) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// One mark by the array pot's rule (`registerJsonArrayPot`): by its id, newer
/// wins, a tie keeps what is here.
fn take(cx: &Context, text: &str) -> Result<Value, CoreError> {
    let mark = js::parse(text)?;
    let no = json!({ "stored": false, "refused": false });
    if !js::as_str(mark.get("id")).is_some_and(|s| !s.is_empty()) {
        return Ok(no);
    }
    let at = |m: &Jv| js::date_ms(m.get("updatedAt")).filter(|t| !t.is_nan()).unwrap_or(0.0);
    let mut all = marks(cx);
    match all.iter().position(|m| js::same(m.get("id"), mark.get("id"))) {
        Some(i) if crate::transport::sync::pot::keeps_own(at(&all[i]), at(&mark)) => return Ok(no),
        Some(i) => all[i] = mark,
        None => all.push(mark),
    }
    if !js::write(cx, &keys::AREGOLAND_CHAT_READ, &Jv::Arr(all).text()) {
        return Ok(json!({ "stored": false, "refused": true }));
    }
    // The mark lies here; one that cannot be applied stays stored, as on the web.
    let mut out = act(cx, ReadAction::Apply { mark: text.to_string() }).unwrap_or_else(|_| json!({ "row": null }));
    out["stored"] = json!(true);
    out["refused"] = json!(false);
    Ok(out)
}

/// Does this message, taken over from another own device, count as unread? The
/// contact's, and not read by the mark that lies here. Without a mark only one
/// that came live: a new own device gets old conversations whole, and nothing
/// says what of them was read.
fn is_news(history: &[Jv], id: &str, mark: Option<&Jv>, live: bool) -> Result<bool, CoreError> {
    let Some(i) = history.iter().position(|m| m.get("id").is_some_and(|v| v.is_str(id))) else { return Ok(false) };
    if !js::is_text(prop(Some(&history[i]), "sender")?, "them") {
        return Ok(false);
    }
    let Some(mark) = mark else { return Ok(live) };
    if matches!(mark.get("ids"), Some(Jv::Arr(a)) if a.iter().any(|x| x.is_str(id))) {
        return Ok(false);
    }
    // It is among the unread ones when they are one fewer without it.
    let mut others = history.to_vec();
    others.remove(i);
    Ok(unread_after(history, mark)? > unread_after(&others, mark)?)
}

fn drop_mark(cx: &Context, id: &str) -> bool {
    let all = marks(cx);
    let left: Vec<Jv> = all.iter().filter(|m| !m.get("id").is_some_and(|v| v.is_str(id))).cloned().collect();
    left.len() != all.len() && js::write(cx, &keys::AREGOLAND_CHAT_READ, &Jv::Arr(left).text())
}

pub fn act(cx: &Context, a: ReadAction) -> Result<Value, CoreError> {
    Ok(match a {
        ReadAction::Mark { id, now } => {
            let rows = chat_rows(cx)?;
            let Some(row) = find_row(&rows, Some(&Jv::s(&id)), Some(&Jv::s("")))? else { return Ok(json!({ "mark": null })) };
            let room = js::key_of(row.get("roomId"));
            let history = super::history::load(cx, &room);
            if history.is_empty() {
                return Ok(json!({ "mark": null }));
            }
            let mut ids = Vec::new();
            for m in &history[history.len().saturating_sub(MARK_IDS)..] {
                if let Some(i) = prop(Some(m), "id")?.filter(|i| i.truthy()) {
                    ids.push(i.clone());
                }
            }
            if ids.is_empty() {
                return Ok(json!({ "mark": null }));
            }
            let mut all = marks(cx);
            let idx = all.iter().position(|m| js::same(m.get("id"), row.get("id")));
            // Nothing new was read since the last mark.
            if let Some(i) = idx {
                let last = match all[i].get("ids") {
                    Some(Jv::Arr(a)) => a.last().cloned(),
                    _ => None,
                };
                if js::same(last.as_ref(), ids.last()) {
                    return Ok(json!({ "mark": null }));
                }
            }
            let mut up_to = row.get("sortKey").filter(|v| v.truthy()).cloned().unwrap_or(Jv::Num(0.0));
            for m in &history {
                if let Some(Jv::Num(a)) = m.get("at") {
                    if *a > js::number(Some(&up_to)) {
                        up_to = Jv::Num(*a);
                    }
                }
            }
            let mut o = crate::js::JsObject::new();
            o.set("id", row.get("id").cloned().unwrap_or(Jv::Null));
            o.set("roomId", row.get("roomId").cloned().unwrap_or(Jv::Null));
            o.set("ids", Jv::Arr(ids));
            o.set("upTo", up_to);
            o.set("updatedAt", Jv::s(&crate::js::iso(now as i64)));
            let mark = Jv::Obj(o);
            match idx {
                Some(i) => all[i] = mark.clone(),
                None => all.push(mark.clone()),
            }
            if !js::write(cx, &keys::AREGOLAND_CHAT_READ, &Jv::Arr(all).text()) {
                return Ok(json!({ "mark": null }));
            }
            json!({ "mark": mark.text(), "noneUnread": none_unread(&chat_rows(cx)?)? })
        }
        ReadAction::Take { mark } => take(cx, &mark)?,
        ReadAction::Drop { id } => json!(drop_mark(cx, &id)),
        ReadAction::Arrived { room, id, live } => {
            let Some(row) = find_row(&chat_rows(cx)?, Some(&Jv::s("")), Some(&Jv::s(&room)))? else { return Ok(json!({ "changed": false })) };
            let all = marks(cx);
            let mark = all.iter().find(|m| js::same(m.get("id"), row.get("id"))).or_else(|| all.iter().find(|m| m.get("roomId").is_some_and(|v| v.is_str(&room))));
            if !is_news(&super::history::load(cx, &room), &id, mark, live)? {
                return Ok(json!({ "changed": false }));
            }
            super::chats::act(cx, super::chats::ChatsAction::Unread { id: js::key_of(row.get("id")) })?
        }
        ReadAction::Apply { mark } => {
            let mark = js::parse(&mark)?;
            let rows = chat_rows(cx)?;
            let Some(row) = find_row(&rows, prop(Some(&mark), "id")?, prop(Some(&mark), "roomId")?)? else { return Ok(json!({ "row": null })) };
            let unread = js::number(row.get("unreadCount"));
            let mut lowered = false;
            if unread > 0.0 {
                let left = unread_after(&super::history::load(cx, &js::key_of(row.get("roomId"))), &mark)? as f64;
                if left < unread {
                    let r = super::chats::act(cx, super::chats::ChatsAction::Lower { id: js::key_of(row.get("id")), count: left })?;
                    lowered = r["changed"] == json!(true);
                }
            }
            json!({ "row": row.get("id").map(Jv::to_value), "lowered": lowered, "noneUnread": none_unread(&chat_rows(cx)?)? })
        }
    })
}

pub fn query(cx: &Context, q: ReadQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ReadQuery::Marks {} => json!(Jv::Arr(marks(cx)).text()),
        ReadQuery::MarkOf { id } => match marks(cx).into_iter().find(|m| m.get("id").is_some_and(|v| v.is_str(&id))) {
            None => Value::Null,
            Some(m) => json!(m.text()),
        },
        ReadQuery::After { history, mark } => {
            let h = match js::parse(&history)? {
                Jv::Arr(a) => a,
                _ => Vec::new(),
            };
            json!(unread_after(&h, &js::parse(&mark)?)?)
        }
        ReadQuery::NoneUnread {} => json!(none_unread(&chat_rows(cx)?)?),
        ReadQuery::MarkDelay {} => crate::jsv::jv::num_value(MARK_DEBOUNCE_MS),
        ReadQuery::SeenWait { last, now } => {
            let w = last + SEEN_GAP_MS - now;
            // `Math.max(0, NaN)` is NaN, which JSON writes as null.
            if w.is_nan() { Value::Null } else { crate::jsv::jv::num_value(w.max(0.0)) }
        }
    })
}
