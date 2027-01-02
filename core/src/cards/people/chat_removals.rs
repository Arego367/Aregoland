//! The notes of what was deleted in a chat, and what they reach (card 4 4.49;
//! 7137, 7140), moved into the core from `src/app/lib/chat-removals.ts`
//! (3998h). What a sweep takes out of the histories is [`super::history`]'s.
//!
//! **Four notes** in the mirror's pot `chat_message`: a message's plain id, and
//! three marks of ONE conversation (`<room>` as it is mirrored, `<identity>` the
//! further own identity it belongs to or empty):
//!
//! * `clear|<room>|<identity>|<moment>|<deleted at>` — the chat was deleted for
//!   both: messages up to the moment, call lines up to the deletion;
//! * `theirs|<room>|<identity>|<id>` — the contact deleted a message that is not
//!   here: bound to that conversation and to the other side's messages;
//! * `from|<room>|<identity>|<author>|<id>` — the same in a group, bound to the
//!   author too.
//!
//! **A plain id is noted** only when no other conversation here holds it: a
//! contact chooses the ids of its messages and must not name somebody else's.
//!
//! **The reach of a clear.** The person's own goes up to the newest message
//! here (call lines: up to now). A contact's goes up to the newest message the
//! CONTACT held — by that message where it stands here, else by its moment,
//! never beyond now — and its mark stays below what stays here.
//!
//! On the web stay the notes themselves (the distributor's store), which room
//! of this device a mark means, the memory of both for a run of removals, the
//! writes and the row's preview text.

use serde_json::{json, Value};

use super::chat_signals::{answer, find, Facts, Run};
use super::history::{moment, with_list};
use super::js;
use crate::jsv::jv::{num_value, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const CLEAR: &str = "clear";
const THEIRS: &str = "theirs";
const FROM: &str = "from";

/// A mark of a conversation of this device (`room` is the one here).
#[derive(Debug, Clone)]
pub struct Mark {
    room: String,
    up_to: Option<f64>,
    calls_up_to: Option<f64>,
    id: Option<String>,
    from: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// `isMarkId(id)`: a note of a conversation, not a message's id.
    IsMark { id: String },
    /// Notes read as marks; the room is the mirror's. What is no mark is left out.
    Marks { notes: Vec<String> },
    /// The text of a mark.
    MarkText { kind: String, room: String, identity: String, last: Vec<String> },
    /// `wasMessageDeleted`: `noted` = the plain id is noted.
    Deleted { room: String, id: String, author: Option<String>, noted: bool, marks: Vec<Mark> },
    /// `isRemovedFromChat`: may this mirrored message not come (back)?
    Removed { room: String, message: String, noted: bool, marks: Vec<Mark> },
    /// The author-bound marks whose message stands here: `[{room, id}]`.
    Authored { marks: Vec<Mark> },
    /// Which of `ids` (deleted in `room`) are noted; `held`: per id, the rooms holding it.
    Notable { room: String, ids: Vec<String>, held: Vec<Vec<String>> },
    /// The person clears the chat for both.
    ClearOwn { room: String, now: f64 },
    /// The contact cleared it.
    ClearTheirs { room: String, up_to: f64, at: f64, last: Option<String>, now: f64 },
    /// The message the chat's row shows: its place in the history, id, moment.
    /// `gone`: the contact's account is deleted, its requests to call back ended (4476it).
    Shown { room: String, gone: bool },
    /// When a correction made now counts: always later than the one before it.
    EditedAt { room: String, id: String, now: f64 },
}

fn marks_in(m: &mut Members) -> Result<Vec<Mark>, String> {
    m.list("marks")?
        .into_iter()
        .map(|v| {
            let text = |k: &str| v[k].as_str().map(str::to_string);
            Ok(Mark { room: text("room").ok_or("a mark names no room")?, up_to: v["upTo"].as_f64(), calls_up_to: v["callsUpTo"].as_f64(), id: text("id"), from: text("from") })
        })
        .collect()
}

pub fn query_of(q: &str, m: &mut Members) -> Result<(Query, Facts), String> {
    let query = match q {
        "isMark" => Query::IsMark { id: m.string("id")? },
        "marks" => Query::Marks { notes: m.strings("notes")? },
        "markText" => Query::MarkText { kind: m.string("kind")?, room: m.string("room")?, identity: m.string("identity")?, last: m.strings("last")? },
        "deleted" => Query::Deleted { room: m.string("room")?, id: m.string("id")?, author: m.opt_string("author")?, noted: m.bool("noted")?, marks: marks_in(m)? },
        "removed" => Query::Removed { room: m.string("room")?, message: m.string("message")?, noted: m.bool("noted")?, marks: marks_in(m)? },
        "authored" => Query::Authored { marks: marks_in(m)? },
        "notable" => Query::Notable {
            room: m.string("room")?,
            ids: m.strings("ids")?,
            held: m
                .list("held")?
                .into_iter()
                .map(|l| match l {
                    Value::Array(a) => a.into_iter().map(|r| r.as_str().map(str::to_string).ok_or_else(|| "a room is no string".to_string())).collect(),
                    _ => Err("`held` holds a non-list".to_string()),
                })
                .collect::<Result<_, String>>()?,
        },
        "clearOwn" => Query::ClearOwn { room: m.string("room")?, now: m.number("now")? },
        "clearTheirs" => Query::ClearTheirs { room: m.string("room")?, up_to: m.number("upTo")?, at: m.number("at")?, last: m.opt_string("last")?, now: m.number("now")? },
        "shown" => Query::Shown { room: m.string("room")?, gone: m.opt_value("gone")? == Some(Value::Bool(true)) },
        "editedAt" => Query::EditedAt { room: m.string("room")?, id: m.string("id")?, now: m.number("now")? },
        other => return Err(format!("people query: unknown variant `removals.{other}`")),
    };
    Ok((query, Facts::of(m)?))
}

fn is_mark(id: &str) -> bool {
    [CLEAR, THEIRS, FROM].iter().any(|k| id.strip_prefix(k).is_some_and(|r| r.starts_with('|')))
}

/// `readMark`, before its room is this device's.
fn read_mark(note: &str) -> Option<Value> {
    let mut parts = note.splitn(4, '|');
    let (kind, room, identity, last) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    if room.is_empty() || last.is_empty() {
        return None;
    }
    let mut mark = json!({ "room": room, "identity": identity });
    match kind {
        THEIRS => mark["id"] = json!(last),
        FROM => {
            let (author, id) = last.split_once('|').filter(|(a, _)| !a.is_empty())?;
            mark["from"] = json!(author);
            mark["id"] = json!(id);
        }
        CLEAR => {
            let mut at = last.split('|').map(|t| js::number(Some(&Jv::s(t))));
            let (up_to, calls) = (at.next()?, at.next()?);
            if !up_to.is_finite() || !calls.is_finite() {
                return None;
            }
            mark["upTo"] = num_value(up_to);
            mark["callsUpTo"] = num_value(calls);
        }
        _ => return None,
    }
    Some(mark)
}

fn is_call(m: &Jv) -> bool {
    js::is_text(m.get("type"), "call")
}

/// A message's id as it stands.
fn id_of(m: &Jv) -> Value {
    m.get("id").map(Jv::to_value).unwrap_or(Value::Null)
}

/// The newest message that is no call line, with its place; with `gone` no request to call back either.
fn shown(list: &[Jv], gone: bool) -> Option<(usize, &Jv)> {
    let ended = |m: &Jv| gone && m.get("callbackRequest").is_some_and(Jv::truthy);
    list.iter().enumerate().rev().find(|(_, m)| !is_call(m) && !ended(m))
}

/// What the contact's clear takes, given the whole history.
fn clear_theirs(list: &[Jv], up_to: f64, at: f64, last: Option<&str>, now: f64) -> Value {
    let cut = last.filter(|l| !l.is_empty()).and_then(|l| list.iter().position(|m| js::is_text(m.get("id"), l)));
    let at = at.min(now);
    let mut up_to = up_to.min(now);
    if let Some(m) = cut.map(|c| moment(&list[c])).filter(|m| *m != 0.0) {
        up_to = m;
    }
    let goes = |i: usize, m: &Jv| match cut {
        _ if is_call(m) => moment(m) <= at,
        Some(c) => i <= c,
        None => moment(m) <= up_to,
    };
    let (gone, stays): (Vec<_>, Vec<_>) = list.iter().enumerate().partition(|(i, m)| goes(*i, m));
    let mut mark = up_to;
    if !gone.is_empty() {
        // The mark goes by moments: it must not reach a message that stays.
        for (_, m) in stays.iter().filter(|(_, m)| !is_call(m)) {
            mark = mark.min(moment(m) - 1.0);
        }
    }
    json!({
        "all": stays.is_empty(),
        "ids": gone.iter().map(|(_, m)| id_of(m)).collect::<Vec<_>>(),
        "media": gone.iter().filter_map(|(_, m)| m.get("mediaId").filter(|x| x.truthy()).map(Jv::to_value)).collect::<Vec<_>>(),
        "upTo": num_value(mark),
        "at": num_value(at),
    })
}

fn run(cx: &Context, q: Query, f: &Facts) -> Run<Value> {
    Ok(match q {
        Query::IsMark { id } => json!(is_mark(&id)),
        Query::Marks { notes } => json!(notes.iter().filter(|n| is_mark(n)).filter_map(|n| read_mark(n)).collect::<Vec<_>>()),
        Query::MarkText { kind, room, identity, last } => json!(format!("{kind}|{room}|{identity}|{}", last.join("|"))),
        Query::Deleted { room, id, author, noted, marks } => {
            if noted {
                return Ok(json!(true));
            }
            for k in marks.iter().filter(|k| k.room == room && k.id.as_deref() == Some(&id)) {
                let theirs = match k.from.as_deref().filter(|a| !a.is_empty()) {
                    None => true,
                    Some(from) => f.written_by(author.as_deref(), from)?,
                };
                if theirs {
                    return Ok(json!(true));
                }
            }
            json!(false)
        }
        Query::Removed { room, message, noted, marks } => {
            let m = js::parse(&message)?;
            let id = js::as_str(m.get("id")).map(crate::jsv::jv::lossy);
            if noted || id.as_deref().is_some_and(is_mark) {
                return Ok(json!(true));
            }
            let mine = js::is_text(m.get("sender"), "me");
            let device = js::as_str(m.get("senderDeviceId")).map(crate::jsv::jv::lossy);
            for k in marks.iter().filter(|k| k.room == room) {
                let hit = match k.up_to {
                    Some(up_to) => moment(&m) <= if is_call(&m) { k.calls_up_to.unwrap_or(up_to) } else { up_to },
                    None => {
                        k.id.is_some() && k.id == id && !mine
                            && match k.from.as_deref().filter(|a| !a.is_empty()) {
                                None => true,
                                Some(from) => f.written_by(device.as_deref(), from)?,
                            }
                    }
                };
                if hit {
                    return Ok(json!(true));
                }
            }
            json!(false)
        }
        Query::Authored { marks } => {
            let mut out: Vec<(String, String)> = Vec::new();
            for k in marks {
                let (Some(from), Some(id)) = (k.from.filter(|a| !a.is_empty()), k.id.filter(|i| !i.is_empty())) else { continue };
                let one = (k.room, id);
                if out.contains(&one) {
                    continue;
                }
                let Some(hit) = find(cx, &one.0, &Jv::s(&one.1)) else { continue };
                if hit.not_mine() && f.written_by(hit.sender_device.as_deref(), &from)? {
                    out.push(one);
                }
            }
            json!(out.iter().map(|(room, id)| json!({ "room": room, "id": id })).collect::<Vec<_>>())
        }
        Query::Notable { room, ids, held } => {
            let alone = |i: usize| held.get(i).is_none_or(|rooms| rooms.iter().all(|r| *r == room));
            json!(ids.iter().enumerate().filter(|(i, id)| !id.is_empty() && !is_mark(id) && alone(*i)).map(|(_, id)| id).collect::<Vec<_>>())
        }
        Query::ClearOwn { room, now } => with_list(cx, &room, |list| {
            let newest = list.iter().filter(|m| !is_call(m)).map(moment).fold(0.0, f64::max);
            let last = shown(list, false).and_then(|(_, m)| m.get("id")).filter(|x| x.truthy()).map(Jv::to_value);
            json!({
                "ids": list.iter().map(id_of).collect::<Vec<_>>(),
                "upTo": num_value(if newest > 0.0 { newest } else { now }),
                "last": last,
            })
        }),
        Query::ClearTheirs { room, up_to, at, last, now } => with_list(cx, &room, |list| clear_theirs(list, up_to, at, last.as_deref(), now)),
        Query::Shown { room, gone } => with_list(cx, &room, |list| match shown(list, gone) {
            Some((i, m)) => json!({ "index": i, "id": id_of(m), "at": num_value(moment(m)) }),
            None => Value::Null,
        }),
        Query::EditedAt { room, id, now } => {
            let id = js::parse(&id)?;
            with_list(cx, &room, |list| match list.iter().find(|m| js::same(m.get("id"), Some(&id))) {
                Some(m) => num_value(now.max(super::history::edited_at(m) + 1.0)),
                None => Value::Null,
            })
        }
    })
}

pub fn query(cx: &Context, q: Query, f: &Facts) -> Result<Value, CoreError> {
    answer(run(cx, q, f))
}
