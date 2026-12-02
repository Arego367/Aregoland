//! A device without history asks the contact for it (card 4 4.85 „Verlauf
//! anfragen", 901; cover 4457 piece 2), moved into the core from
//! `src/app/lib/history-restore.ts` and `history-restore-offer.ts`:
//!
//! * whether a chat may ask at all (1:1, storable, empty here);
//! * the own ask `aregoland_history_restore_ask_<room>` — the proof that THIS
//!   device asked, without which no packet is taken (the forgery bar): noted,
//!   read with its seven days, open per chat and request id, swept;
//! * the question of a contact `aregoland_history_restore_incoming`: only from a
//!   known peer (the web asks contacts, children and guardians and hands the
//!   answer in), with a history here, outside the 24-hour quiet time after a
//!   „Nein" `aregoland_history_restore_declined`; one per chat; gone once the
//!   history is; declined; accepted into the yes the caller sends;
//! * whether a yes waiting in the travelling pot still holds (seven days);
//! * the old outboxes of before 4349b, as a plan the web carries into the pot;
//! * the packets: what travels (no call rows, no media), the wire form, the
//!   newest 200, cut by count and by bytes;
//! * the packets taken in: the buffer `aregoland_history_restore_buf_<room>`,
//!   whole or nothing, the bounds, a newer request starting over, 200 at most,
//!   the side swap, the restored block without doubles — the web sets it
//!   before its history (its own save, without the mirror);
//! * a chat's restore state cleared; when an empty chat may lack history.
//!
//! **Start module** (card 0.134.5), beside the histories: the inbox and the
//! line take a question or a packet from the first frame on.
//!
//! What stays on the web: the pot's orders (`chat-signals.ts`), who counts as a
//! known peer (cards 2/4), drawing the request id, the canonical room, saving
//! the history and the events.

use serde_json::{json, Value};

use super::history;
use crate::doors::{families, keys, LocalKey};
use crate::js::parse_iso;
use crate::jsv::jv::{lossy, type_error, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::transport::sync::json::js_num;
use crate::viewmodel::{Context, CoreError};

/// At most this many messages travel back (the newest).
pub const MAX_MESSAGES: usize = 200;
const CHUNK_MAX_MESSAGES: usize = 20;
const CHUNK_MAX_BYTES: usize = 12_000;
/// How long an own ask and a yes hold.
pub const TTL_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const DECLINE_COOLDOWN_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const MAX_TEXT_LEN: usize = 8000;
const MAX_PACKETS: f64 = MAX_MESSAGES as f64;

#[derive(Debug, Clone)]
pub enum Query {
    CanAsk { room: String },
    Packets { room: String },
    MayLack { added: Option<String>, created: Option<String> },
    GrantLive { grant: Option<String>, now: f64 },
    LegacyGrants,
    /// 4457ai: the most messages and how long a request stands — `{maxMessages, ttlMs}`.
    Limits,
}

#[derive(Debug, Clone)]
pub enum Action {
    NoteAsk { transport: String, room: String, request: String, now: f64 },
    LoadAsk { transport: String, now: f64 },
    ClearAsk { transport: String },
    Prune { now: f64 },
    AskOpen { room: String, request: Option<String>, now: f64 },
    AskSent { transport: String },
    NoteIncoming { input: String, known: bool, now: f64 },
    GetIncoming { room: String },
    RemoveIncoming { room: String },
    Decline { room: String, now: f64 },
    Accept { room: String, now: f64 },
    DropLegacyGrant { room: String },
    Stage { input: String, now: f64 },
    ClearRoom { room: String, now: f64 },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "canAsk" => Query::CanAsk { room: m.string("room")? },
        "packets" => Query::Packets { room: m.string("room")? },
        "mayLack" => Query::MayLack { added: m.opt_string("added")?, created: m.opt_string("created")? },
        "grantLive" => Query::GrantLive { grant: m.opt_string("grant")?, now: m.number("now")? },
        "legacyGrants" => Query::LegacyGrants,
        "limits" => Query::Limits,
        other => return Err(format!("people query: unknown variant `historyRestore.{other}`")),
    })
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "noteAsk" => Action::NoteAsk { transport: m.string("transport")?, room: m.string("room")?, request: m.string("request")?, now: m.number("now")? },
        "loadAsk" => Action::LoadAsk { transport: m.string("transport")?, now: m.number("now")? },
        "clearAsk" => Action::ClearAsk { transport: m.string("transport")? },
        "prune" => Action::Prune { now: m.number("now")? },
        "askOpen" => Action::AskOpen { room: m.string("room")?, request: m.opt_string("request")?, now: m.number("now")? },
        "askSent" => Action::AskSent { transport: m.string("transport")? },
        "noteIncoming" => Action::NoteIncoming { input: m.string("input")?, known: m.bool("known")?, now: m.number("now")? },
        "getIncoming" => Action::GetIncoming { room: m.string("room")? },
        "removeIncoming" => Action::RemoveIncoming { room: m.string("room")? },
        "decline" => Action::Decline { room: m.string("room")?, now: m.number("now")? },
        "accept" => Action::Accept { room: m.string("room")?, now: m.number("now")? },
        "dropLegacyGrant" => Action::DropLegacyGrant { room: m.string("room")? },
        "stage" => Action::Stage { input: m.string("input")?, now: m.number("now")? },
        "clearRoom" => Action::ClearRoom { room: m.string("room")?, now: m.number("now")? },
        other => return Err(format!("people action: unknown variant `historyRestore.{other}`")),
    })
}

// ── JavaScript's rules the web code leaned on ───────────────────────────────

fn read(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

fn write(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok()
}

fn drop(cx: &Context, key: &LocalKey) {
    let _ = cx.store.remove(key);
}

/// `readJson(key, fallback)`: through the shelf; empty or unreadable text is `None`.
fn read_json(cx: &Context, key: &LocalKey) -> Option<Jv> {
    read(cx, key).filter(|r| !r.is_empty()).and_then(|r| Jv::parse(&r))
}

/// `Number(v)`.
fn to_number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(j) => crate::js::js_number(&j.to_value()),
    }
}

/// `String(v)` for a value that is not `null`/`undefined`.
fn js_string(v: &Jv) -> U16 {
    match v {
        Jv::Null => u16s("null"),
        Jv::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Jv::Num(n) => u16s(&js_num(*n)),
        Jv::Str(s) => s.clone(),
        Jv::Arr(a) => {
            let mut out = Vec::new();
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(js_string(x));
                }
            }
            out
        }
        Jv::Obj(_) => u16s("[object Object]"),
    }
}

/// `String(v ?? "")`.
fn string_or_empty(v: Option<&Jv>) -> U16 {
    match v {
        None | Some(Jv::Null) => Vec::new(),
        Some(x) => js_string(x),
    }
}

/// `s.slice(0, n)` in UTF-16 units.
fn cut(s: &[u16], n: usize) -> U16 {
    s[..s.len().min(n)].to_vec()
}

fn text_of(v: Option<&Jv>) -> Option<&[u16]> {
    match v {
        Some(Jv::Str(s)) => Some(s),
        _ => None,
    }
}

fn is_text(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `JSON.stringify(v).length` (UTF-16 units).
fn json_len(v: &Jv) -> usize {
    v.text().encode_utf16().count()
}

// ── The own ask ─────────────────────────────────────────────────────────────

fn ask_key(transport: &str) -> LocalKey {
    families::AREGOLAND_HISTORY_RESTORE_ASK_.key(transport)
}

/// The rooms of all own asks — committed and on the shelf (`listLocalKeys`).
fn ask_rooms(cx: &Context) -> Vec<String> {
    let prefix = families::AREGOLAND_HISTORY_RESTORE_ASK_.prefix();
    cx.store
        .members(&families::AREGOLAND_HISTORY_RESTORE_ASK_)
        .unwrap_or_default()
        .iter()
        .filter_map(|k| k.name().strip_prefix(prefix).map(str::to_string))
        .collect()
}

/// `loadRestoreAsk`: the live ask, or `None`; an expired one is dropped and its
/// room named in `expired` (the web clears its pot order too).
fn load_ask(cx: &Context, transport: &str, now: f64, expired: &mut Vec<String>) -> Option<Jv> {
    let ask = read_json(cx, &ask_key(transport))?;
    if !ask.truthy() || text_of(ask.get("requestId")).is_none() {
        return None;
    }
    if now - to_number(ask.get("askedAt")) > TTL_MS {
        drop(cx, &ask_key(transport));
        expired.push(transport.to_string());
        return None;
    }
    Some(ask)
}

fn ask_open(cx: &Context, room: &str, request: Option<&str>, now: f64, expired: &mut Vec<String>) -> bool {
    for r in ask_rooms(cx) {
        let Some(ask) = load_ask(cx, &r, now, expired) else { continue };
        if !ask.get("canonicalRoomId").is_some_and(|c| c.is_str(room)) {
            continue;
        }
        if let Some(q) = request.filter(|q| !q.is_empty()) {
            if !ask.get("requestId").is_some_and(|x| x.is_str(q)) {
                continue;
            }
        }
        return true;
    }
    false
}

/// `finishRestore` / the ask half of `clearRestoreStateForRoom`: every own ask of
/// this chat goes (cleared rooms named in `expired`).
fn clear_asks_of(cx: &Context, room: &str, now: f64, expired: &mut Vec<String>) {
    for r in ask_rooms(cx) {
        if load_ask(cx, &r, now, expired).is_some_and(|a| a.get("canonicalRoomId").is_some_and(|c| c.is_str(room))) {
            drop(cx, &ask_key(&r));
            expired.push(r);
        }
    }
}

// ── The question of a contact ───────────────────────────────────────────────

fn incoming(cx: &Context) -> Vec<Jv> {
    match read_json(cx, &keys::AREGOLAND_HISTORY_RESTORE_INCOMING) {
        Some(Jv::Arr(a)) => a.into_iter().filter(|r| r.truthy() && text_of(r.get("roomId")).is_some()).collect(),
        _ => Vec::new(),
    }
}

fn save_incoming(cx: &Context, list: Vec<Jv>) {
    write(cx, &keys::AREGOLAND_HISTORY_RESTORE_INCOMING, &Jv::Arr(list).text());
}

fn of_room(r: &Jv, room: &str) -> bool {
    r.get("roomId").is_some_and(|x| x.is_str(room))
}

/// `removeIncomingRestoreRequest`: whether it announced.
fn remove_incoming(cx: &Context, room: &str) -> bool {
    let before = incoming(cx);
    let n = before.len();
    let after: Vec<Jv> = before.into_iter().filter(|r| !of_room(r, room)).collect();
    if after.len() == n {
        return false;
    }
    save_incoming(cx, after);
    true
}

fn history_empty(cx: &Context, room: &str) -> bool {
    history::load(cx, room).is_empty()
}

/// `getIncomingRestoreRequest`: the question (or `None`), and whether it was
/// taken away for an empty history (announced).
fn get_incoming(cx: &Context, room: &str) -> (Option<Jv>, bool) {
    let Some(req) = incoming(cx).into_iter().find(|r| of_room(r, room)) else { return (None, false) };
    if history_empty(cx, room) {
        return (None, remove_incoming(cx, room));
    }
    (Some(req), false)
}

fn declined(cx: &Context) -> Jv {
    match read_json(cx, &keys::AREGOLAND_HISTORY_RESTORE_DECLINED) {
        Some(m) if m.truthy() && matches!(m, Jv::Obj(_) | Jv::Arr(_)) => m,
        _ => Jv::Obj(Jv::obj()),
    }
}

fn in_cooldown(cx: &Context, room: &str, now: f64) -> bool {
    let d = declined(cx);
    let at = match d.get(room) {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(v) => v.clone(),
    };
    let n = to_number(Some(&at));
    n > 0.0 && now - n < DECLINE_COOLDOWN_MS
}

// ── The packets ─────────────────────────────────────────────────────────────

fn transferable(m: &Jv) -> bool {
    if !m.truthy() || !text_of(m.get("id")).is_some_and(|s| !s.is_empty()) {
        return false;
    }
    if is_text(m.get("type"), "call") || truthy(m.get("mediaId")) || truthy(m.get("fileData")) {
        return false;
    }
    !(is_text(m.get("type"), "image") || is_text(m.get("type"), "audio") || is_text(m.get("type"), "file"))
}

fn to_wire(m: &Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("id", m.get("id").cloned().unwrap_or(Jv::Null));
    o.set("text", Jv::Str(text_of(m.get("text")).map(|s| cut(s, MAX_TEXT_LEN)).unwrap_or_default()));
    o.set("sender", Jv::s(if is_text(m.get("sender"), "me") { "me" } else { "them" }));
    o.set("timestamp", Jv::Str(text_of(m.get("timestamp")).map(<[u16]>::to_vec).unwrap_or_default()));
    o.set("status", Jv::s("sent"));
    o.set("type", Jv::s(if is_text(m.get("type"), "task_discussion_marker") { "task_discussion_marker" } else { "text" }));
    if truthy(m.get("isEdited")) {
        o.set("isEdited", Jv::Bool(true));
    }
    if let Some(r) = m.get("replyTo").filter(|r| truthy(r.get("id"))) {
        let mut ro = Jv::obj();
        ro.set("id", Jv::Str(js_string(r.get("id").unwrap())));
        ro.set("text", Jv::Str(cut(&string_or_empty(r.get("text")), 400)));
        ro.set("sender", Jv::Str(string_or_empty(r.get("sender"))));
        o.set("replyTo", Jv::Obj(ro));
    }
    if let Some(t) = m.get("relatedTaskId").filter(|t| t.truthy()) {
        o.set("relatedTaskId", Jv::Str(js_string(t)));
        if let Some(title) = m.get("relatedTaskTitle").filter(|t| t.truthy()) {
            o.set("relatedTaskTitle", Jv::Str(cut(&js_string(title), 200)));
        }
    }
    Jv::Obj(o)
}

fn packets(cx: &Context, room: &str) -> Vec<Vec<Jv>> {
    let all: Vec<Jv> = history::load(cx, room).iter().filter(|m| transferable(m)).map(to_wire).collect();
    let list = &all[all.len().saturating_sub(MAX_MESSAGES)..];
    let mut out: Vec<Vec<Jv>> = Vec::new();
    let mut current: Vec<Jv> = Vec::new();
    let mut bytes = 0usize;
    for m in list {
        let size = json_len(m);
        if !current.is_empty() && (current.len() >= CHUNK_MAX_MESSAGES || bytes + size > CHUNK_MAX_BYTES) {
            out.push(std::mem::take(&mut current));
            bytes = 0;
        }
        current.push(m.clone());
        bytes += size;
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

// ── Taking packets in ───────────────────────────────────────────────────────

fn buf_key(room: &str) -> LocalKey {
    families::AREGOLAND_HISTORY_RESTORE_BUF_.key(room)
}

/// `fromWire`: a clean local message with the sides swapped, or `None`.
fn from_wire(m: &Jv) -> Option<Jv> {
    if !m.truthy() {
        return None;
    }
    let id = text_of(m.get("id")).filter(|s| !s.is_empty())?;
    let ty = if is_text(m.get("type"), "task_discussion_marker") { "task_discussion_marker" } else { "text" };
    let mut o = Jv::obj();
    o.set("id", Jv::Str(cut(id, 200)));
    o.set("text", Jv::Str(text_of(m.get("text")).map(|s| cut(s, MAX_TEXT_LEN)).unwrap_or_default()));
    // The side swap — the heart of the transfer.
    o.set("sender", Jv::s(if is_text(m.get("sender"), "me") { "them" } else { "me" }));
    o.set("timestamp", Jv::Str(text_of(m.get("timestamp")).map(|s| cut(s, 40)).unwrap_or_default()));
    o.set("status", Jv::s("sent"));
    o.set("type", Jv::s(ty));
    if truthy(m.get("isEdited")) {
        o.set("isEdited", Jv::Bool(true));
    }
    if let Some(r) = m.get("replyTo").filter(|r| r.truthy()) {
        if let Some(rid) = text_of(r.get("id")) {
            let mut ro = Jv::obj();
            ro.set("id", Jv::Str(cut(rid, 200)));
            ro.set("text", Jv::Str(cut(&string_or_empty(r.get("text")), 400)));
            ro.set("sender", Jv::Str(cut(&string_or_empty(r.get("sender")), 100)));
            o.set("replyTo", Jv::Obj(ro));
        }
    }
    if let Some(t) = text_of(m.get("relatedTaskId")).filter(|t| !t.is_empty()) {
        o.set("relatedTaskId", Jv::Str(cut(t, 200)));
        if let Some(title) = text_of(m.get("relatedTaskTitle")) {
            o.set("relatedTaskTitle", Jv::Str(cut(title, 200)));
        }
    }
    Some(Jv::Obj(o))
}

/// `part.length` as JavaScript reads it (NaN where there is none).
fn length_of(v: &Jv) -> f64 {
    match v {
        Jv::Arr(a) => a.len() as f64,
        Jv::Str(s) => s.len() as f64,
        Jv::Obj(o) => match o.get("length") {
            Some(l) => to_number(Some(l)),
            None => f64::NAN,
        },
        _ => f64::NAN,
    }
}

/// `obj[String(i)]` of the buffer's parts.
fn part_at(parts: &Jv, i: usize) -> Option<&Jv> {
    match parts {
        Jv::Obj(o) => o.get(&i.to_string()),
        Jv::Arr(a) => a.get(i),
        _ => None,
    }
}

/// `obj[String(i)] = v` — an array grows with holes (written as `null`), a
/// primitive throws (module code is strict).
fn set_part(parts: &mut Jv, i: usize, v: Jv) -> Result<(), CoreError> {
    match parts {
        Jv::Obj(o) => {
            o.set(&i.to_string(), v);
            Ok(())
        }
        Jv::Arr(a) => {
            while a.len() <= i {
                a.push(Jv::Null);
            }
            a[i] = v;
            Ok(())
        }
        _ => Err(type_error("Cannot create property on a primitive")),
    }
}

/// `for (const msg of part ?? [])`.
fn iterate_part(part: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match part {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(Jv::Str(s)) => Ok(crate::jsv::jv::code_points(s).into_iter().map(Jv::Str).collect()),
        Some(_) => Err(type_error("part is not iterable")),
    }
}

struct Staged {
    added: usize,
    complete: bool,
    /// The restored block the web sets before its history (`None`: nothing to save).
    restored: Option<Vec<Jv>>,
}

fn stage(cx: &Context, input: &Jv, now: f64, expired: &mut Vec<String>, announce: &mut usize) -> Result<Staged, CoreError> {
    let none = Staged { added: 0, complete: false, restored: None };
    let room = string_or_empty(input.get("canonicalRoomId"));
    let room = lossy(&room);
    let request = input.get("requestId").cloned().unwrap_or(Jv::Null);
    if !history::storable(&room) {
        return Ok(none);
    }
    let total = to_number(input.get("total"));
    let idx = to_number(input.get("idx"));
    let whole = |n: f64| n.is_finite() && n.trunc() == n;
    if !whole(total) || total < 0.0 || total > MAX_PACKETS {
        return Ok(none);
    }
    if !whole(idx) || idx < 0.0 || idx >= total.max(1.0) {
        return Ok(none);
    }
    if total == 0.0 {
        drop(cx, &buf_key(&room));
        clear_asks_of(cx, &room, now, expired);
        *announce += 1;
        return Ok(Staged { added: 0, complete: true, restored: None });
    }
    let (total, idx) = (total as usize, idx as usize);
    let existing = read_json(cx, &buf_key(&room)).filter(|b| b.truthy() && text_of(b.get("requestId")).is_some() && truthy(b.get("parts")));
    let mut buf = match existing {
        Some(b) if b.get("requestId").is_some_and(|r| r.strict_eq(&request)) && b.get("total").is_some_and(|t| t.strict_eq(&Jv::Num(total as f64))) => b,
        _ => {
            let mut o = Jv::obj();
            o.set("requestId", request.clone());
            o.set("total", Jv::Num(total as f64));
            o.set("parts", Jv::Obj(Jv::obj()));
            Jv::Obj(o)
        }
    };
    let messages = match input.get("messages") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let mut parts = buf.get("parts").cloned().unwrap_or(Jv::Null);
    let mut held = 0.0;
    let own = idx.to_string();
    let entries: Vec<(String, Jv)> = match &parts {
        Jv::Obj(o) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        Jv::Arr(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        Jv::Str(s) => s.iter().enumerate().map(|(i, u)| (i.to_string(), Jv::Str(vec![*u]))).collect(),
        _ => Vec::new(),
    };
    for (k, part) in &entries {
        if *k != own {
            held += length_of(part);
        }
    }
    let room_left = (MAX_MESSAGES as f64 - held).max(0.0);
    // `slice(0, Math.min(20, room))`: NaN takes nothing.
    let take = if room_left.is_nan() { 0 } else { (CHUNK_MAX_MESSAGES as f64).min(room_left) as usize };
    let part: Vec<Jv> = messages.iter().take(take).filter_map(from_wire).collect();
    set_part(&mut parts, idx, Jv::Arr(part))?;
    if let Jv::Obj(o) = &mut buf {
        o.set("parts", parts.clone());
    }
    write(cx, &buf_key(&room), &buf.text());
    for i in 0..total {
        if !part_at(&parts, i).is_some_and(Jv::truthy) {
            return Ok(none);
        }
    }
    // The whole delivery as one block, before what is here; no doubles.
    let local = history::load(cx, &room);
    let mut have: Vec<Option<Jv>> = local.iter().map(|m| m.get("id").cloned()).collect();
    let mut restored: Vec<Jv> = Vec::new();
    for i in 0..total {
        for m in iterate_part(part_at(&parts, i))? {
            let id = m.get("id").cloned();
            if have.iter().any(|h| match (h, &id) {
                (None, None) => true,
                (Some(a), Some(b)) => a.strict_eq(b),
                _ => false,
            }) {
                continue;
            }
            have.push(id);
            restored.push(m);
        }
    }
    drop(cx, &buf_key(&room));
    clear_asks_of(cx, &room, now, expired);
    *announce += 1;
    let added = restored.len();
    if added == 0 {
        return Ok(Staged { added: 0, complete: true, restored: None });
    }
    let block = restored[restored.len().saturating_sub(MAX_MESSAGES)..].to_vec();
    Ok(Staged { added, complete: true, restored: Some(block) })
}

// ── The faces ───────────────────────────────────────────────────────────────

fn text_or_null(v: Option<Jv>) -> Value {
    v.map_or(Value::Null, |j| Value::String(j.text()))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::CanAsk { room } => json!(room.contains(':') && history::storable(&room) && history_empty(cx, &room)),
        Query::Packets { room } => Value::String(Jv::Arr(packets(cx, &room).into_iter().map(Jv::Arr).collect()).text()),
        Query::MayLack { added, created } => {
            let p = |s: &Option<String>| parse_iso(s.as_deref().unwrap_or("")).map(|v| v as f64);
            json!(match (p(&added), p(&created)) {
                (Some(a), Some(c)) => a < c,
                _ => true,
            })
        }
        Query::GrantLive { grant, now } => {
            let g = grant.as_deref().and_then(Jv::parse);
            json!(match g {
                Some(g) if g.truthy() && text_of(g.get("requestId")).is_some() => {
                    if now - to_number(g.get("grantedAt")) > TTL_MS { "expired" } else { "live" }
                }
                _ => "none",
            })
        }
        Query::Limits => json!({ "maxMessages": MAX_MESSAGES, "ttlMs": crate::jsv::jv::num_value(TTL_MS) }),
        Query::LegacyGrants => {
            let prefix = families::AREGOLAND_HISTORY_RESTORE_GRANT_.prefix();
            let rows: Vec<Value> = cx
                .store
                .members(&families::AREGOLAND_HISTORY_RESTORE_GRANT_)
                .unwrap_or_default()
                .iter()
                .filter_map(|k| {
                    let room = k.name().strip_prefix(prefix)?.to_string();
                    let old = read_json(cx, k);
                    let grant = old.filter(|o| o.truthy() && text_of(o.get("requestId")).is_some() && matches!(o.get("grantedAt"), Some(Jv::Num(n)) if n.is_finite()));
                    Some(json!({ "room": room, "grant": grant.map(|g| json!({ "requestId": g.get("requestId").unwrap().to_value(), "grantedAt": g.get("grantedAt").unwrap().to_value() })) }))
                })
                .collect();
            json!(rows)
        }
    })
}

/// What an action leaves for the web: its answer, the rooms whose pot order of
/// the ask it clears, and how many change events it fires.
fn done(ret: Value, expired: Vec<String>, announce: usize) -> Value {
    json!({ "ret": ret, "expired": expired, "announce": announce })
}

pub fn act(cx: &Context, a: Action) -> Result<Value, CoreError> {
    let mut expired = Vec::new();
    let mut announce = 0usize;
    let ret = match a {
        Action::NoteAsk { transport, room, request, now } => {
            let mut o = Jv::obj();
            o.set("requestId", Jv::s(&request));
            o.set("canonicalRoomId", Jv::s(&room));
            o.set("askedAt", Jv::Num(now));
            o.set("pending", Jv::Bool(false));
            let ask = Jv::Obj(o);
            write(cx, &ask_key(&transport), &ask.text());
            announce += 1;
            Value::String(ask.text())
        }
        Action::LoadAsk { transport, now } => text_or_null(load_ask(cx, &transport, now, &mut expired)),
        Action::ClearAsk { transport } => {
            drop(cx, &ask_key(&transport));
            Value::Null
        }
        Action::Prune { now } => {
            for r in ask_rooms(cx) {
                load_ask(cx, &r, now, &mut expired);
            }
            Value::Null
        }
        Action::AskOpen { room, request, now } => json!(ask_open(cx, &room, request.as_deref(), now, &mut expired)),
        Action::AskSent { transport } => {
            if let Some(Jv::Obj(mut o)) = read_json(cx, &ask_key(&transport)) {
                o.set("pending", Jv::Bool(false));
                write(cx, &ask_key(&transport), &Jv::Obj(o).text());
            }
            Value::Null
        }
        Action::NoteIncoming { input, known, now } => {
            let i = Jv::parse(&input).ok_or_else(|| CoreError::Format("history restore: `input` is no JSON text".into()))?;
            let room_v = i.get("canonicalRoomId").cloned();
            let from = i.get("fromDeviceId").cloned();
            if !truthy(i.get("requestId")) || !truthy(room_v.as_ref()) || !truthy(from.as_ref()) {
                json!(false)
            } else {
                let room = lossy(&string_or_empty(room_v.as_ref()));
                if !known || in_cooldown(cx, &room, now) || history_empty(cx, &room) {
                    json!(false)
                } else {
                    let mut list: Vec<Jv> = incoming(cx).into_iter().filter(|r| !of_room(r, &room)).collect();
                    let name: Option<U16> = match i.get("fromName") {
                        None | Some(Jv::Null) => None,
                        Some(Jv::Str(s)) => Some(trim(s).to_vec()),
                        Some(_) => return Err(type_error("input.fromName?.trim is not a function")),
                    };
                    let from_text = text_of(from.as_ref());
                    let keep = name.filter(|n| !n.is_empty() && from_text != Some(n.as_slice()));
                    let mut o = Jv::obj();
                    o.set("requestId", i.get("requestId").cloned().unwrap());
                    o.set("roomId", room_v.unwrap());
                    if let Some(t) = i.get("transportRoomId") {
                        o.set("transportRoomId", t.clone());
                    }
                    o.set("fromDeviceId", from.unwrap());
                    o.set("fromName", Jv::Str(keep.unwrap_or_default()));
                    o.set("receivedAt", Jv::Num(now));
                    list.push(Jv::Obj(o));
                    save_incoming(cx, list);
                    announce += 1;
                    json!(true)
                }
            }
        }
        Action::GetIncoming { room } => {
            let (req, removed) = get_incoming(cx, &room);
            announce += usize::from(removed);
            text_or_null(req)
        }
        Action::RemoveIncoming { room } => {
            announce += usize::from(remove_incoming(cx, &room));
            Value::Null
        }
        Action::Decline { room, now } => {
            let mut d = declined(cx);
            if let Jv::Obj(o) = &mut d {
                o.set(&room, Jv::Num(now));
            }
            write(cx, &keys::AREGOLAND_HISTORY_RESTORE_DECLINED, &d.text());
            announce += usize::from(remove_incoming(cx, &room));
            Value::Null
        }
        Action::Accept { room, now } => {
            let (req, removed) = get_incoming(cx, &room);
            announce += usize::from(removed);
            match req {
                None => Value::Null,
                Some(req) => {
                    let mut g = Jv::obj();
                    g.set("requestId", req.get("requestId").cloned().unwrap_or(Jv::Null));
                    g.set("canonicalRoomId", Jv::s(&room));
                    g.set("grantedAt", Jv::Num(now));
                    announce += usize::from(remove_incoming(cx, &room));
                    let mut o = Jv::obj();
                    o.set("grant", Jv::Obj(g));
                    if let Some(t) = req.get("transportRoomId") {
                        o.set("transportRoomId", t.clone());
                    }
                    Value::String(Jv::Obj(o).text())
                }
            }
        }
        Action::DropLegacyGrant { room } => {
            drop(cx, &families::AREGOLAND_HISTORY_RESTORE_GRANT_.key(&room));
            Value::Null
        }
        Action::Stage { input, now } => {
            let i = Jv::parse(&input).ok_or_else(|| CoreError::Format("history restore: `input` is no JSON text".into()))?;
            let s = stage(cx, &i, now, &mut expired, &mut announce)?;
            json!({ "added": s.added, "complete": s.complete, "restored": s.restored.map(|r| Jv::Arr(r).text()) })
        }
        Action::ClearRoom { room, now } => {
            announce += usize::from(remove_incoming(cx, &room));
            drop(cx, &buf_key(&room));
            let mut d = declined(cx);
            if truthy(d.get(&room)) {
                if let Jv::Obj(o) = &mut d {
                    let kept: Vec<(String, Jv)> = o.iter().filter(|(k, _)| *k != room).map(|(k, v)| (k.to_string(), v.clone())).collect();
                    let mut n = Jv::obj();
                    for (k, v) in kept {
                        n.set(&k, v);
                    }
                    *o = n;
                }
                write(cx, &keys::AREGOLAND_HISTORY_RESTORE_DECLINED, &d.text());
            }
            clear_asks_of(cx, &room, now, &mut expired);
            Value::Null
        }
    };
    Ok(done(ret, expired, announce))
}
