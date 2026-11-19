//! The house rows of the Menschen list (card 4; 1021h floating rooms, 1021i
//! hidden calling, 873u, 2943ae; cover 4458 piece ab), moved into the core
//! from `src/app/lib/menschen-rooms.ts`:
//!
//! * **Which houses get a row** — a stored house with an id, not above my age
//!   level unless I am in it (the Spaces screen's one rule, 2945; checked
//!   before any message is read, so neither name nor preview comes in), shown
//!   in Menschen (its list settings, part `menschen`).
//! * **Its unread count** — the channels of the house and of its rooms (old
//!   records: `subrooms`) summed; nothing counted on this device yet but a
//!   channel unseen counts as one, so the house shows as „has news" (873u); a
//!   muted house counts none.
//! * **Its newest message** over those channels — the first of equal times,
//!   unreadable times skipped — and the preview words: picture, voice, file
//!   (the language's words, handed in), else „Author: text".
//! * **The members whose call buttons hide** (a house with „Anrufe
//!   verbergen", 1021i).
//!
//! The web hands in the stored texts and, per stored house, what other cards
//! answer: the age-level verdict, the unseen count (card 6's channel marks) and
//! the text colour (its look).

use serde_json::{json, Value};

use super::js;
use super::menschen::{room_of, rooms};
use crate::jsv::jv::{u16s, Jv};
use crate::transport::sync::json::js_num;
use crate::viewmodel::{Context, CoreError};

/// What other cards answer per stored house (positions as stored).
pub struct HouseFacts {
    pub fails: Vec<Value>,
    pub unseen: Vec<Value>,
    pub text_color: Vec<Value>,
    pub image: String,
    pub voice: String,
    pub file: String,
}

/// `readJson(key, fallback)`: a missing, broken or `null` text is the fallback.
fn read_json(raw: Option<&str>) -> Option<Jv> {
    match raw.filter(|r| !r.is_empty()).and_then(Jv::parse) {
        None | Some(Jv::Null) => None,
        v => v,
    }
}

/// `for (const x of v ?? [])` — a list, nothing for `null`/`undefined`, a TypeError (`people-type-error`) for the rest.
fn each(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(_) => Err(js::type_err()),
    }
}

/// `x.k` of a value that must be an object (`null`/`undefined` throw).
fn member(v: &Jv, k: &str) -> Result<Option<Jv>, CoreError> {
    match v {
        Jv::Null => Err(js::type_err()),
        _ => Ok(v.get(k).cloned()),
    }
}

/// `${v}` for what a message holds.
fn tpl(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Null) => "null".into(),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(n)) => js_num(*n),
        Some(Jv::Str(s)) => String::from_utf16_lossy(s),
        Some(Jv::Arr(a)) => a.iter().map(|x| if matches!(x, Jv::Null) { String::new() } else { tpl(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Jv::Obj(_)) => "[object Object]".into(),
    }
}

/// The channels of a house and of its rooms (`rooms`, else the old `subrooms`).
fn channels(space: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut all = each(space.get("channels"))?;
    let rooms = match space.get("rooms") {
        None | Some(Jv::Null) => space.get("subrooms"),
        r => r,
    };
    for sr in each(rooms)? {
        all.extend(each(member(&sr, "channels")?.as_ref())?);
    }
    Ok(all)
}

/// `sumUnread`: the counts summed; none counted but a channel unseen → 1 (873u).
fn unread(chs: &[Jv], unseen: f64) -> Result<f64, CoreError> {
    let mut n = 0.0;
    for ch in chs {
        match member(ch, "unreadCount")? {
            None | Some(Jv::Null) => {}
            Some(Jv::Num(c)) => n += c,
            Some(_) => return Err(CoreError::Format("menschen: a channel's unread count is no number".into())),
        }
    }
    Ok(if n == 0.0 && unseen > 0.0 { 1.0 } else { n })
}

/// `pickLatestMessage`: the newest by its time; the first of equal times; unreadable times skipped.
fn latest(chats: &Jv, chs: &[Jv]) -> Result<Option<(Jv, f64)>, CoreError> {
    let mut best: Option<(Jv, f64)> = None;
    for ch in chs {
        let id = js::key_of(member(ch, "id")?.as_ref());
        let Some(Jv::Arr(msgs)) = js::index(Some(chats), &id)? else { continue };
        for m in msgs {
            let ts = js::date_ms(member(&m, "timestamp")?.as_ref());
            if let Some(ts) = ts.filter(|t| t.is_finite()) {
                if best.as_ref().is_none_or(|(_, b)| ts > *b) {
                    best = Some((m.clone(), ts));
                }
            }
        }
    }
    Ok(best)
}

fn preview(m: &Jv, f: &HouseFacts) -> String {
    match m.get("type") {
        t if js::is_text(t, "image") => format!("📷 {}", f.image),
        t if js::is_text(t, "audio") => format!("🎤 {}", f.voice),
        t if js::is_text(t, "file") => format!("📎 {}", f.file),
        _ => {
            let author = if js::truthy(m.get("authorName")) { format!("{}: ", tpl(m.get("authorName"))) } else { String::new() };
            let text = match m.get("text") {
                None | Some(Jv::Null) => String::new(),
                t => tpl(t),
            };
            format!("{author}{text}")
        }
    }
}

fn fact_true(v: Option<&Value>) -> bool {
    v == Some(&Value::Bool(true))
}

/// `loadFloatingRoomEntries()` as JSON text.
pub fn rows(cx: &Context, spaces: Option<&str>, chats: Option<&str>, f: &HouseFacts) -> Result<String, CoreError> {
    let Some(Jv::Arr(spaces)) = read_json(spaces) else { return Ok("[]".into()) };
    let chats = read_json(chats).unwrap_or_else(|| Jv::Obj(crate::js::JsObject::new()));
    let settings = rooms(cx);
    let mut out = Vec::new();
    for (i, space) in spaces.iter().enumerate() {
        let Some(Jv::Str(id)) = space.get("id").filter(|_| space.truthy()) else { continue };
        // 2943ae: the one house rule of the Spaces screen, before any message is read.
        if fact_true(f.fails.get(i)) {
            continue;
        }
        let id = String::from_utf16_lossy(id);
        let s = room_of(&settings, &id)?;
        if !js::truthy(s.get("showInMenschen")) {
            continue;
        }
        let chs = channels(space)?;
        let newest = latest(&chats, &chs)?;
        let muted = js::is_text(s.get("notifications"), "muted");
        let unseen = f.unseen.get(i).and_then(Value::as_f64).unwrap_or(0.0);
        let count = if muted { 0.0 } else { unread(&chs, unseen)? };
        let mut o = crate::js::JsObject::new();
        o.set("id", Jv::s(&id));
        o.set("kind", Jv::s("room"));
        o.set("avatar", Jv::s(""));
        if let Some(n) = space.get("name") {
            o.set("name", n.clone());
        }
        o.set("unreadCount", Jv::Num(count));
        o.set("missedCallCount", Jv::Num(0.0));
        o.set("lastCallAt", Jv::Num(0.0));
        if let Some((m, ts)) = &newest {
            let mut a = crate::js::JsObject::new();
            a.set("type", Jv::s("message"));
            a.set("timestamp", Jv::Num(*ts));
            a.set("preview", Jv::Str(u16s(&preview(m, f))));
            o.set("lastActivity", Jv::Obj(a));
        }
        o.set("roomId", Jv::s(&id));
        if let Some(c) = newest.as_ref().and_then(|(m, _)| m.get("channelId")) {
            o.set("roomChannelId", c.clone());
        }
        if let Some(c) = space.get("color") {
            o.set("roomColor", c.clone());
        }
        // 0.1.42: the text on the house colour belongs to that choice; without one, none.
        if let Some(t) = f.text_color.get(i).filter(|t| !t.is_null()) {
            o.set("roomTextColor", js::parse(&t.to_string())?);
        }
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out).text())
}

/// `loadHiddenCallingMemberIds()`: the members of every house that hides call buttons, each once.
pub fn hidden(cx: &Context, spaces: Option<&str>) -> Result<Value, CoreError> {
    let spaces = match read_json(spaces) {
        None => Vec::new(),
        Some(Jv::Arr(a)) => a,
        Some(_) => return Err(js::type_err()),
    };
    let settings = rooms(cx);
    let mut out: Vec<String> = Vec::new();
    for space in &spaces {
        let id = js::key_of(member(space, "id")?.as_ref());
        if !js::truthy(room_of(&settings, &id)?.get("hideCallButtons")) {
            continue;
        }
        for m in each(space.get("members"))? {
            if let Some(d) = member(&m, "deviceId")?.filter(|d| d.truthy()) {
                let d = js::key_of(Some(&d));
                if !out.contains(&d) {
                    out.push(d);
                }
            }
        }
    }
    Ok(json!(out))
}

#[derive(Debug, Clone)]
pub enum Query {
    /// `loadFloatingRoomEntries()` — the stored texts (or none) and the facts per stored house.
    Rows { spaces: Option<String>, chats: Option<String>, fails: Vec<Value>, unseen: Vec<Value>, text_color: Vec<Value>, words: Value },
    /// `loadHiddenCallingMemberIds()`.
    Hidden { spaces: Option<String> },
}

pub fn query_of(q: &str, m: &mut crate::jsv::wire::Members) -> Result<Query, String> {
    Ok(match q {
        "rows" => Query::Rows {
            spaces: m.opt_string("spaces")?,
            chats: m.opt_string("chats")?,
            fails: m.opt_list("fails")?.unwrap_or_default(),
            unseen: m.opt_list("unseen")?.unwrap_or_default(),
            text_color: m.opt_list("textColor")?.unwrap_or_default(),
            words: m.value("words").unwrap_or(Value::Null),
        },
        "hidden" => Query::Hidden { spaces: m.opt_string("spaces")? },
        other => return Err(format!("people query: unknown variant `houseRows.{other}`")),
    })
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Rows { spaces, chats, fails, unseen, text_color, words } => {
            let w = |k: &str| words.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            let f = HouseFacts { fails, unseen, text_color, image: w("image"), voice: w("voice"), file: w("file") };
            json!(rows(cx, spaces.as_deref(), chats.as_deref(), &f)?)
        }
        Query::Hidden { spaces } => hidden(cx, spaces.as_deref())?,
    })
}
