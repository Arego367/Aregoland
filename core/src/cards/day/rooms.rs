//! Room tasks in the own calendar (card 5 5.53, the child variant 6.34d),
//! moved from `src/app/lib/calendar-room-tasks-bridge.ts` (cover 4024).
//!
//! A room task (a house's task, card 6 6.34) with a due date shows in the
//! own Alltag calendar as a read-only all-day entry; a guardian sees the
//! linked children's room tasks the same way. This part holds the rules of
//! that entry: the house gradient's colour, the entry itself (`null` without
//! a due date), and its ids — `room-task:<house>:<task>` and
//! `room-task-child:<child>:<house>:<task>` — built, recognised and taken
//! apart. A recurring room task stands only on its current due date: the
//! house materialises one occurrence at a time, so no `rrule` is handed on.
//!
//! The records come from the house sync, so every member may be anything:
//! the rules are JavaScript's (`String()` of an id, a falsy due date, a
//! colour that is no text has no `startsWith`). The adapter sends only the
//! members read here and puts the record's own title and due date back into
//! the answered entry.
//!
//! What stays on the web: which room tasks are mine or my children's — the
//! house store's cross-house reader (`room-tasks-aggregator.ts`, card 6) —
//! and the calendar screen that merges the entries.
//!
//! One fix against the web code (4024): a gradient `from-constructor-<n>`
//! looked its base up in an object literal and got `Object` itself back — a
//! function as the entry's colour. Only the table's own names count now;
//! anything else is `teal`.

use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};

use super::js::{def, get, index_of, string, to_str, truthy, undef, R};

/// The id marker of an own room task's entry.
pub const PREFIX: &str = "room-task:";
/// The id marker of a child's room task's entry; checked BEFORE
/// [`PREFIX`], which it starts like.
pub const CHILD_PREFIX: &str = "room-task-child:";

/// The house gradient's base colour → one of the six calendar colours.
const COLORS: [(&str, &str); 22] = [
    ("blue", "blue"),
    ("sky", "blue"),
    ("cyan", "teal"),
    ("teal", "teal"),
    ("emerald", "green"),
    ("green", "green"),
    ("lime", "green"),
    ("yellow", "orange"),
    ("amber", "orange"),
    ("orange", "orange"),
    ("red", "pink"),
    ("rose", "pink"),
    ("pink", "pink"),
    ("fuchsia", "purple"),
    ("purple", "purple"),
    ("violet", "purple"),
    ("indigo", "purple"),
    ("gray", "teal"),
    ("slate", "teal"),
    ("zinc", "teal"),
    ("neutral", "teal"),
    ("stone", "teal"),
];

fn starts(s: &[u16], lit: &str) -> bool {
    let l = u16s(lit);
    s.len() >= l.len() && s[..l.len()] == l[..]
}

fn lower(u: u16) -> bool {
    (u16::from(b'a')..=u16::from(b'z')).contains(&u)
}

/// The first match of `/from-([a-z]+)-\d+/`: its base.
fn gradient_base(s: &[u16]) -> Option<&[u16]> {
    let dash = u16::from(b'-');
    for i in 0..s.len() {
        if !starts(&s[i..], "from-") {
            continue;
        }
        let at = i + 5;
        let end = at + s[at..].iter().take_while(|&&u| lower(u)).count();
        // `[a-z]+` is greedy and `-` is no letter, so the longest run is the
        // only one that can be followed by `-`.
        if end > at && s.get(end) == Some(&dash) && s.get(end + 1).is_some_and(|u| (u16::from(b'0')..=u16::from(b'9')).contains(u)) {
            return Some(&s[at..end]);
        }
    }
    None
}

/// `mapRoomGradientToCalendarColor`: falsy → `teal`, a `#` colour as it
/// is, a `from-<base>-<shade>` base through the table, `teal` otherwise. A
/// truthy value that is no text throws (it has no `startsWith`).
pub fn color(gradient: Option<&Jv>) -> R<Jv> {
    if !truthy(gradient) {
        return Ok(Jv::s("teal"));
    }
    let s = string(gradient, "startsWith")?;
    if s.first() == Some(&u16::from(b'#')) {
        return Ok(Jv::Str(s.to_vec()));
    }
    let to = gradient_base(s).and_then(|base| COLORS.iter().find(|(b, _)| base.iter().copied().eq(b.encode_utf16())).map(|(_, c)| *c));
    Ok(Jv::s(to.unwrap_or("teal")))
}

fn joined(prefix: &str, parts: &[Option<&Jv>]) -> U16 {
    let mut out = u16s(prefix);
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b':'));
        }
        out.extend(to_str(*p));
    }
    out
}

/// `makeRoomTaskEventId`: `room-task:<house>:<task>` (`String()` of each).
pub fn id(space_id: Option<&Jv>, task_id: Option<&Jv>) -> U16 {
    joined(PREFIX, &[space_id, task_id])
}

/// `makeRoomTaskChildEventId`: `room-task-child:<child>:<house>:<task>`.
pub fn child_id(child_id: Option<&Jv>, space_id: Option<&Jv>, task_id: Option<&Jv>) -> U16 {
    joined(CHILD_PREFIX, &[child_id, space_id, task_id])
}

/// The entry of a room task: `null` without a due date.
fn entry(task: Option<&Jv>, space: Option<&Jv>, child: Option<Option<&Jv>>) -> R<Jv> {
    let due = get(task, "dueDate")?;
    if !truthy(due) {
        return Ok(Jv::Null);
    }
    let id = match child {
        Some(child) => child_id(get(child, "childId")?, get(space, "id")?, get(task, "id")?),
        None => id(get(space, "id")?, get(task, "id")?),
    };
    let title = get(task, "title")?.cloned().unwrap_or_else(undef);
    let date = due.cloned().unwrap_or_else(undef);
    let color = color(get(space, "color")?)?;
    let mut o = JsObject::new();
    o.set("id", Jv::Str(id));
    o.set("title", title);
    o.set("date", date);
    o.set("startTime", Jv::s("00:00"));
    o.set("duration", Jv::s("allday"));
    o.set("reminder", Jv::s("none"));
    o.set("color", color);
    Ok(Jv::Obj(o))
}

/// `roomTaskToCalendarEvent({ task, space })`.
pub fn event(e: Option<&Jv>) -> R<Jv> {
    let (task, space) = (get(e, "task")?, get(e, "space")?);
    entry(task, space, None)
}

/// `childRoomTaskToCalendarEvent({ task, space, child })`.
pub fn child_event(e: Option<&Jv>) -> R<Jv> {
    let (task, space, child) = (get(e, "task")?, get(e, "space")?, get(e, "child")?);
    entry(task, space, Some(child))
}

/// `isRoomTaskEventId`: an own entry's id (never a child's).
pub fn is_id(id: Option<&Jv>) -> R<bool> {
    let s = string(id, "startsWith")?;
    Ok(starts(s, PREFIX) && !starts(s, CHILD_PREFIX))
}

/// `isRoomTaskChildEventId`.
pub fn is_child_id(id: Option<&Jv>) -> R<bool> {
    Ok(starts(string(id, "startsWith")?, CHILD_PREFIX))
}

fn record(names: &[&str], parts: Vec<&[u16]>) -> Jv {
    let mut o = JsObject::new();
    for (n, p) in names.iter().zip(parts) {
        o.set(n, Jv::Str(p.to_vec()));
    }
    Jv::Obj(o)
}

/// `parseRoomTaskEventId`: `{ spaceId, taskId }` — the task id is all after
/// the first `:` of the rest — or `null`.
pub fn parse(id: Option<&Jv>) -> R<Jv> {
    if !is_id(id)? {
        return Ok(Jv::Null);
    }
    let rest = &string(id, "slice")?[PREFIX.len()..];
    let Some(sep) = index_of(rest, u16::from(b':')) else { return Ok(Jv::Null) };
    let (space, task) = (&rest[..sep], &rest[sep + 1..]);
    if space.is_empty() || task.is_empty() {
        return Ok(Jv::Null);
    }
    Ok(record(&["spaceId", "taskId"], vec![space, task]))
}

/// `parseRoomTaskChildEventId`: `{ childId, spaceId, taskId }` or `null`.
pub fn parse_child(id: Option<&Jv>) -> R<Jv> {
    if !is_child_id(id)? {
        return Ok(Jv::Null);
    }
    let rest = &string(id, "slice")?[CHILD_PREFIX.len()..];
    let colon = u16::from(b':');
    let Some(first) = index_of(rest, colon) else { return Ok(Jv::Null) };
    let (child, remainder) = (&rest[..first], &rest[first + 1..]);
    let Some(second) = index_of(remainder, colon) else { return Ok(Jv::Null) };
    let (space, task) = (&remainder[..second], &remainder[second + 1..]);
    if child.is_empty() || space.is_empty() || task.is_empty() {
        return Ok(Jv::Null);
    }
    Ok(record(&["childId", "spaceId", "taskId"], vec![child, space, task]))
}

/// The questions of part `rooms`.
pub fn query(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| def(a.get(n));
    Ok(Some(match q {
        "color" => color(g("gradient"))?,
        "event" => event(g("entry"))?,
        "childEvent" => child_event(g("entry"))?,
        "id" => Jv::Str(id(g("spaceId"), g("taskId"))),
        "childId" => Jv::Str(child_id(g("childId"), g("spaceId"), g("taskId"))),
        "isId" => Jv::Bool(is_id(g("id"))?),
        "isChildId" => Jv::Bool(is_child_id(g("id"))?),
        "parse" => parse(g("id"))?,
        "parseChild" => parse_child(g("id"))?,
        other => return Err(crate::viewmodel::CoreError::Format(format!("day rooms question: unknown variant `{other}`"))),
    }))
}
