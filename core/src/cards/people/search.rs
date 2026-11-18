//! The Menschen search (card 4, 1021s, 2943 K7, 3301 H5b; 4458d), moved into
//! the core from `src/app/lib/menschen-search.ts`. One search over the
//! entries the list shows — so every filter in front of it holds (tab, child
//! lock, blocked) — and everything stored behind them:
//!
//! * **People and rooms by name**, lower-cased the German way (`de-DE`:
//!   Unicode's default lower case, the final sigma included).
//! * **Chat messages:** text messages only (no `type`, or `text`) of the
//!   1:1 and group chats. A group is searched when its row is in the list; a
//!   1:1 chat when its contact's row is — or the row of the same PROVEN
//!   person (2943 K7: the list folds all devices of one person into one
//!   row, and a chat of the other device leads there). A hidden identity's
//!   chat is not searched (3301 H5b).
//! * **House room messages:** a channel's house (its channels, its rooms'
//!   channels, the old `subrooms`) must be in the list.
//! * Messages newest first (a time that is no date counts as 0; stable).
//! * **The call log:** a hit only for a contact whose row is in the list,
//!   not blocked and not of a hidden identity — by name, by the date and
//!   time as the list prints them, by the kind words (`audio`, `video`,
//!   `verpasst`/`missed`, `ausgehend`/`outgoing`, `eingehend`/`incoming`),
//!   by the duration („1:23 min", „23s").
//!
//! The core reads the chat list, the histories, the house chats and houses
//! and the block list itself. What stays on the web: the entries the list
//! shows, the proven index's inputs (`person-identity.ts`), which chats and
//! calls belong to a hidden identity (card 2's identities), the call log as
//! `calls.ts` validates it, and each call's date and time as the list
//! prints them (the app's locale and clock). One deliberate difference: a
//! message time is read as an ISO date; JavaScript's `Date.parse` also took
//! other forms the app never writes.

use serde_json::{json, Value};

use super::js::{self, prop};
use super::persons::{self, FoldIn, Folded, Index};
use crate::doors::{families, keys};
use crate::js::JsObject;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub struct SearchIn {
    /// The query, JSON text.
    pub query: String,
    /// `[{id, kind, name}]` of the visible entries, JSON text.
    pub entries: String,
    pub persons: FoldIn,
    /// Positions in the chat list of a hidden identity's chats.
    pub hidden_chats: Vec<usize>,
    /// Positions where asking „hidden?" threw (a `null` row).
    pub throw_chats: Vec<usize>,
    /// The validated call log, JSON text (`{contactId, contactName, callType, direction, durationSeconds}` each).
    pub calls: String,
    /// Per call: of a hidden identity?
    pub hidden_calls: Vec<bool>,
    /// Per call: its date and time as the list prints them.
    pub when: Vec<String>,
}

/// `s.toLocaleLowerCase("de-DE")`.
pub fn lower(s: &[u16]) -> U16 {
    u16s(&lossy(s).to_lowercase())
}

fn contains(hay: &[u16], needle: &[u16]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

/// `normalize(v).includes(needle)` — a value that is no text throws.
fn matches(v: Option<&Jv>, needle: &[u16]) -> Result<bool, CoreError> {
    match v {
        Some(Jv::Str(s)) => Ok(contains(&lower(s), needle)),
        _ => Err(js::type_err()),
    }
}

/// `for (const x of v)`: an array's items, a string's code points; `null`,
/// `undefined` and every other value throw.
fn items(v: &Jv) -> Result<Vec<Jv>, CoreError> {
    match v {
        Jv::Arr(a) => Ok(a.clone()),
        Jv::Str(s) => Ok(crate::jsv::jv::code_points(s).into_iter().map(Jv::Str).collect()),
        _ => Err(js::type_err()),
    }
}

/// `v ?? []` iterated.
fn items_or_none(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(x) => items(x),
    }
}

struct Rows<'a> {
    visible: Vec<Jv>,
    row_of_person: Vec<(String, Jv)>,
    ix: &'a Index,
}

impl Rows<'_> {
    fn person_of(&self, id: &Jv) -> Option<String> {
        let Jv::Str(s) = id else { return None };
        let s = lossy(s);
        Some(self.ix.persons.iter().find(|(_, m)| m.iter().any(|x| *x == s)).map_or(s, |(p, _)| p.clone()))
    }
    fn is_visible(&self, id: &Jv) -> bool {
        self.visible.iter().any(|v| v.strict_eq(id))
    }
    /// `visibleRowOf(id)`.
    fn row_of(&self, id: &Jv) -> Option<Jv> {
        if self.is_visible(id) {
            return Some(id.clone());
        }
        let pid = self.person_of(id)?;
        self.row_of_person.iter().rev().find(|(p, _)| *p == pid).map(|(_, r)| r.clone())
    }
}

/// `JSON.parse(readLocal(key))`, the fallback for none or a throw.
fn read_json(cx: &Context, key: &crate::doors::LocalKey, fallback: Jv) -> Jv {
    match js::read(cx, key) {
        Some(raw) if !raw.is_empty() => js::parse_stored(&raw).unwrap_or(fallback),
        _ => fallback,
    }
}

/// `loadDirectHistory(roomId)`: the stored array as it is, `[]` otherwise.
fn history(cx: &Context, room: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let room = match room {
        None => return Ok(Vec::new()),
        Some(r) if !r.truthy() => return Ok(Vec::new()),
        Some(Jv::Str(s)) => lossy(s),
        Some(_) => return Err(js::type_err()),
    };
    if !super::history::storable(&room) {
        return Ok(Vec::new());
    }
    match js::read(cx, &families::AREGOLAND_MSG_.key(&room)).as_deref().map(js::parse_stored) {
        Some(Some(Jv::Arr(a))) => Ok(a),
        _ => Ok(Vec::new()),
    }
}

/// A text message whose text holds the needle.
fn text_hit(m: &Jv, needle: &[u16]) -> Result<bool, CoreError> {
    let kind = prop(Some(m), "type")?;
    if js::truthy(kind) && !js::is_text(kind, "text") {
        return Ok(false);
    }
    let t = prop(Some(m), "text")?;
    if !js::truthy(t) {
        return Ok(false);
    }
    matches(t, needle)
}

fn stamp(m: &Jv) -> f64 {
    js::date_ms(m.get("timestamp")).filter(|n| n.is_finite()).unwrap_or(0.0)
}

/// `{k: v, …}` — a member that is `undefined` is left out, as `JSON.stringify` does.
fn hit(members: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o: JsObject<Jv> = Jv::obj();
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

fn calls_match(c: &Jv, when: &str, needle: &[u16]) -> Result<bool, CoreError> {
    if matches(c.get("contactName"), needle)? {
        return Ok(true);
    }
    if contains(&lower(&u16s(when)), needle) {
        return Ok(true);
    }
    let is = |k: &str, v: &str| js::is_text(c.get(k), v);
    let word = lossy(needle);
    let w = word.as_str();
    if (w == "audio" && is("callType", "audio"))
        || (w == "video" && is("callType", "video"))
        || ((w == "verpasst" || w == "missed") && is("direction", "missed"))
        || ((w == "ausgehend" || w == "outgoing") && is("direction", "outgoing"))
        || ((w == "eingehend" || w == "incoming") && is("direction", "incoming"))
    {
        return Ok(true);
    }
    if let Some(Jv::Num(d)) = c.get("durationSeconds") {
        if *d > 0.0 {
            let m = (d / 60.0).floor();
            let s = d % 60.0;
            let dur = if m == 0.0 {
                format!("{}s", crate::js::js_num(s))
            } else {
                format!("{}:{:0>2} min", crate::js::js_num(m), crate::js::js_num(s))
            };
            if contains(&lower(&u16s(&dur)), needle) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

pub fn run(cx: &Context, i: &SearchIn) -> Result<Value, CoreError> {
    let empty = || json!({ "people": [], "rooms": [], "messages": "[]", "calls": [] });
    let Jv::Str(query) = js::parse(&i.query)? else { return Err(js::type_err()) };
    let q = text::trim(&query);
    if q.is_empty() {
        return Ok(empty());
    }
    let needle = lower(q);
    let Jv::Arr(entries) = js::parse(&i.entries)? else { return Err(CoreError::Format("search: the entries are no list".into())) };

    // ── 1) people and rooms by name ──
    let Folded::Index(ix) = persons::fold(cx, true, &i.persons)? else { unreachable!("the proven mode needs no heads") };
    let mut rows = Rows { visible: entries.iter().map(|e| e.get("id").cloned().unwrap_or(Jv::Null)).collect(), row_of_person: Vec::new(), ix: &ix };
    for e in &entries {
        if js::is_text(e.get("kind"), "person") {
            if let Some(id) = e.get("id") {
                if let Some(p) = rows.person_of(id) {
                    rows.row_of_person.push((p, id.clone()));
                }
            }
        }
    }
    let (mut people, mut rooms) = (Vec::new(), Vec::new());
    for (n, e) in entries.iter().enumerate() {
        if !matches(e.get("name"), &needle)? {
            continue;
        }
        if js::is_text(e.get("kind"), "person") {
            people.push(n);
        } else {
            rooms.push(n);
        }
    }

    // ── 2) chat messages ──
    let mut messages: Vec<(f64, Jv)> = Vec::new();
    let chats = match super::chats::load(cx) {
        Jv::Str(_) => Vec::new(),
        other => items(&other)?,
    };
    for (n, chat) in chats.iter().enumerate() {
        if i.throw_chats.contains(&n) {
            return Err(js::type_err());
        }
        if i.hidden_chats.contains(&n) {
            continue;
        }
        let group = js::truthy(prop(Some(chat), "isGroup")?);
        let id = chat.get("id").cloned().unwrap_or(Jv::Null);
        let row = if group { rows.is_visible(&id).then(|| id.clone()) } else { rows.row_of(&id) };
        let Some(row) = row.filter(Jv::truthy) else { continue };
        for m in history(cx, chat.get("roomId"))? {
            if !text_hit(&m, &needle)? {
                continue;
            }
            let ts = stamp(&m);
            messages.push((
                ts,
                hit(vec![
                    ("entryId", Some(row.clone())),
                    ("chatName", chat.get("name").cloned()),
                    ("chatAvatar", chat.get("avatarUrl").cloned()),
                    ("roomId", chat.get("roomId").cloned()),
                    ("messageId", m.get("id").cloned()),
                    ("text", m.get("text").cloned()),
                    ("sender", m.get("sender").cloned()),
                    ("timestamp", Some(Jv::Num(ts))),
                    ("kind", Some(Jv::s(if group { "group" } else { "direct" }))),
                ]),
            ));
        }
    }

    // ── 3) house room messages ──
    let space_msgs = read_json(cx, &keys::AREGOLAND_SPACE_CHATS, Jv::Obj(Jv::obj()));
    let spaces = match read_json(cx, &keys::AREGOLAND_SPACES, Jv::Arr(Vec::new())) {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    };
    let mut channel_to_space: Vec<(Jv, Jv)> = Vec::new();
    for s in &spaces {
        for ch in items_or_none(prop(Some(s), "channels")?)? {
            channel_to_space.push((prop(Some(&ch), "id")?.cloned().unwrap_or(Jv::Null), s.clone()));
        }
        let subs = match s.get("rooms") {
            None | Some(Jv::Null) => s.get("subrooms"),
            r => r,
        };
        for sr in items_or_none(subs)? {
            for ch in items_or_none(prop(Some(&sr), "channels")?)? {
                channel_to_space.push((prop(Some(&ch), "id")?.cloned().unwrap_or(Jv::Null), s.clone()));
            }
        }
    }
    let entries_of: JsObject<Jv> = if space_msgs.truthy() && matches!(space_msgs, Jv::Obj(_) | Jv::Arr(_)) { space_msgs.spread() } else { Jv::obj() };
    for (channel, msgs) in entries_of.iter() {
        let key = Jv::s(channel);
        let Some((_, space)) = channel_to_space.iter().rev().find(|(k, _)| k.strict_eq(&key)) else { continue };
        let space_id = space.get("id").cloned().unwrap_or(Jv::Null);
        let Jv::Arr(list) = msgs else { continue };
        if !rows.is_visible(&space_id) {
            continue;
        }
        for m in list {
            if !text_hit(m, &needle)? {
                continue;
            }
            let ts = stamp(m);
            messages.push((
                ts,
                hit(vec![
                    ("entryId", Some(space_id.clone())),
                    ("chatName", space.get("name").cloned()),
                    ("chatAvatar", Some(Jv::s(""))),
                    ("channelId", Some(key.clone())),
                    ("messageId", m.get("id").cloned()),
                    ("text", m.get("text").cloned()),
                    ("sender", m.get("authorName").cloned()),
                    ("timestamp", Some(Jv::Num(ts))),
                    ("kind", Some(Jv::s("room"))),
                ]),
            ));
        }
    }
    messages.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

    // ── 4) the call log ──
    let Jv::Arr(calls) = js::parse(&i.calls)? else { return Err(CoreError::Format("search: the call log is no list".into())) };
    if i.hidden_calls.len() != calls.len() || i.when.len() != calls.len() {
        return Err(CoreError::Format("search: one flag and one time per call".into()));
    }
    let blocked = read_json(cx, &keys::AREGOLAND_BLOCKED, Jv::Arr(Vec::new()));
    let mut call_hits = Vec::new();
    for (n, c) in calls.iter().enumerate() {
        if i.hidden_calls[n] {
            continue;
        }
        let id = c.get("contactId").cloned().unwrap_or(Jv::Null);
        if !rows.row_of(&id).is_some_and(|r| r.truthy()) {
            continue;
        }
        if js::includes(&blocked, Some(&id))? {
            continue;
        }
        if calls_match(c, &i.when[n], &needle)? {
            call_hits.push(n);
        }
    }

    let list = Jv::Arr(messages.into_iter().map(|(_, h)| h).collect());
    Ok(json!({ "people": people, "rooms": rooms, "messages": list.text(), "calls": call_hits }))
}
