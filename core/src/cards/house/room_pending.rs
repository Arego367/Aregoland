//! The pending queues per pair line (4013e, card 6 6.141 part 6e;
//! `room-task-pending.ts` and `group-event-pending.ts`).
//!
//! THE ROOM-TASK QUEUE (`aregoland_room_tasks_pending_<line>`) holds the
//! upserts, removals and comments a member has not taken yet. An item's key is
//! `<house>:<task>` (a comment adds `:<comment>`); a new item replaces one of
//! its kind and key, and a removal takes every queued upsert and comment of its
//! task along — sent after it they would only be refused, or bring the task
//! back at an older peer. An item goes off the queue only when it carries
//! exactly the message that went out (a newer upsert queued meanwhile stays).
//! The queue is read through `readLocal` (a list, `[]` for anything else),
//! written through `placeLocalList` (an empty list drops the key).
//!
//! WHAT ARRIVES over a line is asked two questions before the room-task rules
//! (part 6b) judge it: am I a member of the house (my device in it is the
//! web's, `hausDevice`), and is the sender — the line's peer, never a name in
//! the packet; without one there is no sender, and not knowing is a no.
//!
//! THE GROUP-EVENT QUEUE (`aregoland_group_event_pending_<line>`) holds a
//! circle group's events for a member who was not reached: one entry per event
//! kind (and member). A fresher event supersedes the older of its key, the
//! counter-event of the same member, everything of its group when it is an
//! announcement (but a removal of a member the announcement no longer names),
//! and the whole history of a line whose own peer is removed. It is read
//! through `readLocal` (only entries with a text key count), written through
//! `writeLocal` (an empty queue dropped). Whether something still waits for a
//! group: `stopped` as soon as one entry's deadline (card 11's marks, asked as
//! `triesUntil`) has passed, else `trying`, else `none`. The entry's stamp,
//! the lines that hold a queue, the change event, the old invitation queue's
//! move, the sending and its timers stay on the web.

use serde_json::Value;

use super::js;
use super::roles::{Run, Stop, S};
use super::room_tasks::{apply, apply_comment, apply_remove, key_of};
use super::sync::ask::arg_text;
use super::sync::members::{dot, same, truthy};
use crate::cards::cooking::jsx;
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::{families, LocalKey};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 14] = [
    "loadRoomTaskPending", "roomTaskPendingKey", "addRoomTaskPending", "removeRoomTaskPending",
    "handleRoomTaskUpsert", "handleRoomTaskRemove", "handleRoomTaskComment",
    "groupEventKey", "loadGroupEventPending", "addGroupEventPending", "writeGroupEventPending", "removeGroupEventPending",
    "removeGroupEventPendingForGroup", "pendingGroupEventState",
];
pub const WRITERS: [&str; 9] = [
    "addRoomTaskPending", "removeRoomTaskPending", "handleRoomTaskUpsert", "handleRoomTaskRemove", "handleRoomTaskComment",
    "addGroupEventPending", "writeGroupEventPending", "removeGroupEventPending", "removeGroupEventPendingForGroup",
];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    v.is_some_and(|v| v.is_str(t))
}

fn rt_key(line: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_ROOM_TASKS_PENDING_.key(&key_of(line))
}

fn ge_key(line: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_GROUP_EVENT_PENDING_.key(&key_of(line))
}

/// Whether this round writes (an action with nothing missing any more).
fn writes(r: &Run) -> bool {
    r.write && !r.ask.needs()
}

// ── the room-task queue ─────────────────────────────────────────────────────

/// `readLocalList(key)`: a list, `[]` for anything else.
fn rt_load(r: &Run, line: Option<&Jv>) -> Vec<Jv> {
    let text = jsx::read(r.cx, &rt_key(line)).unwrap_or_default();
    if text.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&text) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `pendingItemKey(item)` — `undefined` for another kind.
fn rt_item_key(item: Option<&Jv>) -> S<Option<Jv>> {
    let kind = dot(item, "kind")?;
    let (sp, task) = (dot(item, "spaceId")?, dot(item, "taskId")?);
    Ok(if is(kind.as_ref(), "room_task_upsert") || is(kind.as_ref(), "room_task_remove") {
        Some(s(&format!("{}:{}", key_of(sp.as_ref()), key_of(task.as_ref()))))
    } else if is(kind.as_ref(), "room_task_comment") {
        let c = dot(item, "commentId")?;
        Some(s(&format!("{}:{}:{}", key_of(sp.as_ref()), key_of(task.as_ref()), key_of(c.as_ref()))))
    } else {
        None
    })
}

/// `placeLocalList(key, items) !== "nowhere"` — an empty list drops the key.
fn rt_place(r: &Run, line: Option<&Jv>, items: Vec<Jv>) -> bool {
    if !writes(r) {
        return true;
    }
    if items.is_empty() {
        pjs::drop(r.cx, &rt_key(line));
        return true;
    }
    jsx::place(r.cx, &rt_key(line), &Jv::Arr(items).text())
}

/// `addRoomTaskPending(roomId, item)`.
fn rt_add(r: &Run, line: Option<&Jv>, item: Option<&Jv>) -> S<bool> {
    let queue = rt_load(r, line);
    let key = rt_item_key(item)?;
    let kind = dot(item, "kind")?;
    let mut kept = Vec::new();
    for q in queue {
        let drop = same(dot(Some(&q), "kind")?.as_ref(), kind.as_ref()) && same(rt_item_key(Some(&q))?.as_ref(), key.as_ref());
        if !drop {
            kept.push(q);
        }
    }
    if is(kind.as_ref(), "room_task_remove") {
        let (sp, task) = (dot(item, "spaceId")?, dot(item, "taskId")?);
        let mut left = Vec::new();
        for q in kept {
            let drop = !is(dot(Some(&q), "kind")?.as_ref(), "room_task_remove")
                && same(dot(Some(&q), "spaceId")?.as_ref(), sp.as_ref())
                && same(dot(Some(&q), "taskId")?.as_ref(), task.as_ref());
            if !drop {
                left.push(q);
            }
        }
        kept = left;
    }
    kept.push(item.cloned().unwrap_or(Jv::Null));
    Ok(rt_place(r, line, kept))
}

/// `removeRoomTaskPending(roomId, kind, key, msg?)`.
fn rt_remove(r: &Run, line: Option<&Jv>, kind: Option<&Jv>, key: Option<&Jv>, msg: Option<&Jv>) -> S<()> {
    let sent = msg.map(Jv::text);
    let mut kept = Vec::new();
    for q in rt_load(r, line) {
        let hit = same(dot(Some(&q), "kind")?.as_ref(), kind)
            && same(rt_item_key(Some(&q))?.as_ref(), key)
            && match &sent {
                None => true,
                Some(t) => dot(Some(&q), "msg")?.is_some_and(|m| m.text() == *t),
            };
        if !hit {
            kept.push(q);
        }
    }
    rt_place(r, line, kept);
    Ok(())
}

/// `hausIdentity(spaceId)?.deviceId` — the web's answer.
fn my_device(r: &mut Run, space: &Jv) -> S<Option<Jv>> {
    match r.ask.rule("hausDevice", vec![arg_text(Some(space))]) {
        None => Err(Stop::Wait),
        Some(Value::String(t)) => Ok(Some(Jv::Str(u16s(&t)))),
        Some(_) => Ok(None),
    }
}

/// `acceptedForSpace(spaceId, sender)` — after `isSpaceIdOf(msg)`.
fn accepted(r: &mut Run, msg: Option<&Jv>, sender: Option<&Jv>) -> S<Option<Jv>> {
    let Some(m) = msg.filter(|m| m.truthy() && matches!(m, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(None) };
    let Some(space @ Jv::Str(_)) = m.get("spaceId").cloned() else { return Ok(None) };
    let Some(me) = my_device(r, &space)? else { return Ok(None) };
    if !super::gate::is_member(r.cx, Some(&space), Some(&me)) || !truthy(sender) {
        return Ok(None);
    }
    Ok(super::gate::is_member(r.cx, Some(&space), sender).then_some(space))
}

// ── the group-event queue ───────────────────────────────────────────────────

/// `groupEventKey(evt)` — `undefined` for another action.
fn ge_event_key(evt: Option<&Jv>) -> S<Option<Jv>> {
    let action = dot(evt, "action")?;
    let g = key_of(dot(evt, "groupId")?.as_ref());
    let a = |t: &str| is(action.as_ref(), t);
    Ok(Some(if a("group_announce") {
        s(&format!("announce:{g}"))
    } else if a("meta_updated") {
        s(&format!("meta:{g}"))
    } else if a("member_added") {
        let id = js::or(js::opt(dot(evt, "member")?.as_ref(), "deviceId").as_ref(), s(""));
        s(&format!("member_added:{g}:{}", key_of(Some(&id))))
    } else if a("member_removed") {
        let id = js::or(dot(evt, "memberDeviceId")?.as_ref(), s(""));
        s(&format!("member_removed:{g}:{}", key_of(Some(&id))))
    } else if a("left") {
        s(&format!("left:{g}"))
    } else {
        return Ok(None);
    }))
}

/// `loadGroupEventPending(roomId)`: the entries with a text key.
fn ge_load(r: &Run, line: Option<&Jv>) -> Vec<Jv> {
    let text = jsx::read(r.cx, &ge_key(line)).unwrap_or_else(|| "[]".into());
    match Jv::parse(&text) {
        Some(Jv::Arr(a)) => a.into_iter().filter(|q| matches!(q, Jv::Obj(_) | Jv::Arr(_)) && q.truthy() && matches!(q.get("key"), Some(Jv::Str(_)))).collect(),
        _ => Vec::new(),
    }
}

/// `writeLocal(key, JSON.stringify(items))`, or `dropLocal` for none.
fn ge_write(r: &Run, line: Option<&Jv>, items: Vec<Jv>, drop_empty: bool) -> bool {
    if !writes(r) {
        return true;
    }
    if drop_empty && items.is_empty() {
        pjs::drop(r.cx, &ge_key(line));
        return true;
    }
    jsx::write(r.cx, &ge_key(line), &Jv::Arr(items).text())
}

/// The announcement's member list, read once per parking: the first place of
/// each device id, and where `.some` would first throw (a `null` member).
struct Named {
    first: std::collections::HashMap<Vec<u16>, usize>,
    others: Vec<(usize, Jv)>,
    throws_at: Option<usize>,
    not_a_list: bool,
}

impl Named {
    fn of(evt: Option<&Jv>) -> S<Named> {
        let mut n = Named { first: Default::default(), others: Vec::new(), throws_at: None, not_a_list: false };
        let members = match dot(evt, "members")? {
            None | Some(Jv::Null) => return Ok(n),
            Some(Jv::Arr(m)) => m,
            Some(_) => {
                n.not_a_list = true;
                return Ok(n);
            }
        };
        for (i, m) in members.iter().enumerate() {
            match dot(Some(m), "deviceId") {
                Err(_) => {
                    n.throws_at = Some(i);
                    break;
                }
                Ok(Some(Jv::Str(d))) => {
                    n.first.entry(d).or_insert(i);
                }
                Ok(Some(v)) => n.others.push((i, v)),
                Ok(None) => {}
            }
        }
        Ok(n)
    }

    /// `(evt.members ?? []).some((m) => m.deviceId === removed)`.
    fn names(&self, removed: Option<&Jv>) -> S<bool> {
        if self.not_a_list {
            return Err(type_err().into());
        }
        let hit = match removed {
            Some(Jv::Str(d)) => self.first.get(d).copied(),
            None => None,
            Some(v) => self.others.iter().find(|(_, x)| x.strict_eq(v)).map(|(i, _)| *i),
        };
        match (hit, self.throws_at) {
            (Some(i), Some(t)) if i < t => Ok(true),
            (_, Some(_)) => Err(type_err().into()),
            (hit, None) => Ok(hit.is_some()),
        }
    }
}

/// `isSuperseded(q, evt, peerDeviceId)`; `named` = the announcement's members, read once.
fn superseded(q: &Jv, evt: Option<&Jv>, peer: Option<&Jv>, named: &mut Option<Named>) -> S<bool> {
    if same(q.get("key"), ge_event_key(evt)?.as_ref()) {
        return Ok(true);
    }
    let qe = dot(Some(q), "evt")?;
    let qe = qe.as_ref();
    if !same(dot(qe, "groupId")?.as_ref(), dot(evt, "groupId")?.as_ref()) {
        return Ok(false);
    }
    let action = dot(evt, "action")?;
    let a = |t: &str| is(action.as_ref(), t);
    if truthy(peer) && a("member_removed") && same(dot(evt, "memberDeviceId")?.as_ref(), peer) {
        return Ok(true);
    }
    if a("group_announce") {
        if is(dot(qe, "action")?.as_ref(), "member_removed") {
            let removed = dot(qe, "memberDeviceId")?;
            if named.is_none() {
                *named = Some(Named::of(evt)?);
            }
            return named.as_ref().expect("just read").names(removed.as_ref());
        }
        return Ok(true);
    }
    let member = if a("member_added") {
        js::opt(dot(evt, "member")?.as_ref(), "deviceId")
    } else if a("member_removed") {
        dot(evt, "memberDeviceId")?
    } else {
        None
    };
    if truthy(member.as_ref()) {
        let qa = dot(qe, "action")?;
        if is(qa.as_ref(), "member_added") && same(js::opt(dot(qe, "member")?.as_ref(), "deviceId").as_ref(), member.as_ref()) {
            return Ok(true);
        }
        if is(qa.as_ref(), "member_removed") && same(dot(qe, "memberDeviceId")?.as_ref(), member.as_ref()) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `addGroupEventPending(roomId, peer, evt, ack)` with the entry the web stamped.
fn ge_add(r: &Run, line: Option<&Jv>, peer: Option<&Jv>, evt: Option<&Jv>, item: Option<Jv>) -> S<bool> {
    let mut queue = Vec::new();
    let mut named = None;
    for q in ge_load(r, line) {
        if !superseded(&q, evt, peer, &mut named)? {
            queue.push(q);
        }
    }
    queue.push(item.unwrap_or(Jv::Null));
    Ok(ge_write(r, line, queue, false))
}

/// `tryingEnded(receiptOf(q).triesUntil, now)` — the deadline is the web's answer.
fn ended(r: &mut Run, q: &Jv, now: f64) -> bool {
    match r.ask.rule("triesUntil", vec![arg_text(Some(q))]) {
        Some(Value::Number(n)) => n.as_f64().is_some_and(|t| t.is_finite() && now >= t),
        _ => false,
    }
}

/// `pendingGroupEventState(groupId, action, now)` over the lines the web lists.
fn ge_state(r: &mut Run, group: Option<&Jv>, action: Option<&Jv>, now: f64, lines: &[Jv]) -> S<Jv> {
    let mut state = "none";
    for line in lines {
        for q in ge_load(r, Some(line)) {
            let qe = dot(Some(&q), "evt")?;
            if !same(dot(qe.as_ref(), "groupId")?.as_ref(), group) || !same(dot(qe.as_ref(), "action")?.as_ref(), action) {
                continue;
            }
            if ended(r, &q, now) {
                return Ok(s("stopped"));
            }
            state = "trying";
        }
    }
    Ok(s(state))
}

/// `removeGroupEventPendingForGroup(groupId)` over the lines the web lists.
fn ge_remove_group(r: &Run, group: Option<&Jv>, lines: &[Jv]) -> S<()> {
    for line in lines {
        let mut kept = Vec::new();
        for q in ge_load(r, Some(line)) {
            if !same(dot(dot(Some(&q), "evt")?.as_ref(), "groupId")?.as_ref(), group) {
                kept.push(q);
            }
        }
        ge_write(r, Some(line), kept, true);
    }
    Ok(())
}

fn lines_of(v: Option<Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a),
        None => Ok(Vec::new()),
        Some(_) => Err(type_err().into()),
    }
}

fn b(v: bool) -> Option<Jv> {
    Some(Jv::Bool(v))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "loadRoomTaskPending" => Ok(Some(Jv::Arr(rt_load(r, a("roomId")?.as_ref())))),
        "roomTaskPendingKey" => rt_item_key(a("item")?.as_ref()),
        "addRoomTaskPending" => {
            let (line, item) = (a("roomId")?, a("item")?);
            Ok(b(rt_add(r, line.as_ref(), item.as_ref())?))
        }
        "removeRoomTaskPending" => {
            let (line, kind, key, msg) = (a("roomId")?, a("kind")?, a("key")?, a("msg")?);
            rt_remove(r, line.as_ref(), kind.as_ref(), key.as_ref(), msg.as_ref())?;
            Ok(None)
        }
        "handleRoomTaskUpsert" | "handleRoomTaskRemove" | "handleRoomTaskComment" => {
            let (msg, sender) = (a("msg")?, a("sender")?);
            let Some(space) = accepted(r, msg.as_ref(), sender.as_ref())? else { return Ok(b(false)) };
            let m = msg.as_ref();
            let sp = Some(&space);
            Ok(b(match op {
                "handleRoomTaskUpsert" => apply(r, sp, dot(m, "task")?.as_ref(), sender.as_ref())?,
                "handleRoomTaskRemove" => {
                    let (id, at) = (dot(m, "taskId")?, dot(m, "removedAt")?);
                    apply_remove(r, sp, id.as_ref(), at.as_ref(), sender.as_ref())?
                }
                _ => apply_comment(r, sp, dot(m, "comment")?.as_ref(), sender.as_ref())?,
            }))
        }
        "groupEventKey" => ge_event_key(a("evt")?.as_ref()),
        "loadGroupEventPending" => Ok(Some(Jv::Arr(ge_load(r, a("roomId")?.as_ref())))),
        "addGroupEventPending" => {
            let (line, peer, evt, item) = (a("roomId")?, a("peer")?, a("evt")?, a("item")?);
            Ok(b(ge_add(r, line.as_ref(), peer.as_ref(), evt.as_ref(), item)?))
        }
        "writeGroupEventPending" => {
            let (line, items) = (a("roomId")?, a("items")?);
            let items = match items {
                Some(Jv::Arr(i)) => i,
                _ => return Err(type_err().into()),
            };
            Ok(b(ge_write(r, line.as_ref(), items, true)))
        }
        "removeGroupEventPending" => {
            let (line, key) = (a("roomId")?, a("key")?);
            let mut kept = Vec::new();
            for q in ge_load(r, line.as_ref()) {
                if !same(q.get("key"), key.as_ref()) {
                    kept.push(q);
                }
            }
            Ok(b(ge_write(r, line.as_ref(), kept, true)))
        }
        "removeGroupEventPendingForGroup" => {
            let (group, lines) = (a("groupId")?, a("rooms")?);
            ge_remove_group(r, group.as_ref(), &lines_of(lines)?)?;
            Ok(None)
        }
        "pendingGroupEventState" => {
            let (group, action, now, lines) = (a("groupId")?, a("action")?, a("now")?, a("rooms")?);
            let now = match now {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            Ok(Some(ge_state(r, group.as_ref(), action.as_ref(), now, &lines_of(lines)?)?))
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
