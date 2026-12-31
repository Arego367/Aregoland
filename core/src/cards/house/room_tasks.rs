//! A house's room tasks — their records (4013b, card 6 6.141 part 6b;
//! `room-tasks.ts`, card 6 6.34).
//!
//! THE STORES, one set per house: the tasks (`aregoland_room_tasks_<house>`,
//! a list), their comments (`aregoland_room_task_comments_<house>`, a list)
//! and the deletion marks (`aregoland_room_task_tombstones_<house>`, task id →
//! deletion time). Every one is read through `readLocal` — a write a full
//! device refused waits on the shelf and is read back from there — and a
//! list is written through `placeLocal` (`false` = it lies nowhere); the
//! marks through `writeLocal`. A list that is no array reads as empty, but a
//! `null` in it throws where the web's `find` or `filter` reached it, as the
//! web threw.
//!
//! ON THIS DEVICE: adding a task or a comment (the id is drawn by the web),
//! editing (a series' anchor follows a new rule or date, goes with the rule),
//! completing an occurrence (a series moves on to its next date — card 5's
//! rule, asked of the web as `nextOccurrence` — or the task is done; points
//! only on the first `done` of an occurrence), removing (the mark first, then
//! the task and its comments). The mark keeps the newest 1000; an older one
//! never overwrites a newer, and a task id that names a member of
//! `Object.prototype` finds that member there, as the web's plain object did.
//!
//! WHAT ARRIVES (the sender is the pair room's, never the packet's): the shape
//! first (ids at most 200 units, a title at most 1000, texts 20 000, lists 500
//! entries, a reward 0–10 000, a known status, the attachment record checked
//! by `room_attachments.rs` (slice d, 4013d) —
//! and `updatedAt` a time, a future one clamped to now + 5 minutes); then a
//! deleted task stays deleted; a new task only from the founder (any of the
//! founder's devices) or an admin; an existing one from them in full, from
//! its creator but for the reward, from an assignee only its status, proof,
//! completion and the due date moving forward (a series' next occurrence or
//! „Verschieben", 4698) (and a legacy series' anchor
//! filled once), from nobody else; who made it and when never changes. Last
//! writer wins; at the same moment the larger canonical text wins, so every
//! device ends on the same version. A member who may not see a restricted
//! proof does not wipe it with the copy it holds. A removal from the founder,
//! an admin or the creator leaves the mark even for a task not here yet; a
//! comment only from its author, on a task that is here and not deleted, and
//! once.
//!
//! WHO: may create (not a child account — the web says which — the founder,
//! an admin), the members' devices (the founder first; 7167: every device of
//! each member, not only the one that joined), and to whom an upsert goes
//! (a restricted proof only to the devices of its creator and assignees; the
//! others get the task without it). The sending, the node's copy and the
//! events stay on the web.
//!
//! BETWEEN MY OWN DEVICES (7167, pot `house_task`, `room-task-devices.ts`): a
//! task or comment another own device holds is taken without asking who may
//! change what — that device asked it already. The shape, the deletion marks,
//! who may see a hidden task and last writer wins hold as above.

use serde_json::Value;

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{device_ids, dot, elements, has_device, role_list, same, truthy};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::{families, keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 24] = [
    "loadRoomTasks", "getRoomTask", "roomTaskOccurrenceId", "isRoomTaskTombstoned", "loadRoomTaskComments", "roomTaskReminderItems",
    "roomEventReminderItems",
    "createAllowed", "loadRoomMemberIds", "roomTaskFanOut",
    "saveRoomTasks", "saveRoomTaskComments", "addRoomTask", "completeRoomTaskOccurrence", "updateRoomTask",
    "removeRoomTask", "applyIncomingRoomTask", "applyIncomingRoomTaskRemove", "addRoomTaskComment", "applyIncomingRoomTaskComment",
    "takeOwnRoomTask", "takeOwnRoomTaskComment", "dropRoomTaskCopy", "roomTaskMe",
];
/// The writers: every round is an action; the store is written only in the
/// round in which nothing is missing any more.
pub const WRITERS: [&str; 13] = [
    "saveRoomTasks", "saveRoomTaskComments", "addRoomTask", "completeRoomTaskOccurrence", "updateRoomTask",
    "removeRoomTask", "applyIncomingRoomTask", "applyIncomingRoomTaskRemove", "addRoomTaskComment", "applyIncomingRoomTaskComment",
    "takeOwnRoomTask", "takeOwnRoomTaskComment", "dropRoomTaskCopy",
];

/// Clock tolerance for a peer's time before it is clamped.
const UPDATED_AT_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
const MAX_ID_LEN: usize = 200;
const MAX_TITLE_LEN: usize = 1000;
const MAX_TEXT_LEN: usize = 20000;
const MAX_LIST_LEN: usize = 500;
const MAX_REWARD_POINTS: f64 = 10000.0;
/// How many deletion marks a house keeps (newest first).
const TOMBSTONE_CAP: usize = 1000;
const STATUSES: [&str; 4] = ["open", "in_progress", "done", "rejected"];
const PROOF_VISIBILITIES: [&str; 2] = ["requester_and_assignee", "whole_space"];
/// 4894: at most so many reminder rows on a house task.
const MAX_REMINDERS: usize = 20;
/// 4894: at most so many photos on a house task.
const MAX_PHOTOS: usize = 20;
/// 4894: `reportedAt` — an assignee reports done where the creator confirms.
const ASSIGNEE_FIELDS: [&str; 6] = ["status", "proofAttachment", "updatedAt", "rewardedAt", "dueDate", "reportedAt"];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

/// `typeof v === "string"` with at most `max` units.
fn text_upto(v: Option<&Jv>, max: usize) -> bool {
    matches!(v, Some(Jv::Str(t)) if t.len() <= max)
}

/// `isId(v)`: a non-empty text of at most 200 units.
fn is_id(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if !t.is_empty() && t.len() <= MAX_ID_LEN)
}

/// `isOptString(v, max)`: `undefined`, or a text of at most `max` units.
fn opt_text(v: Option<&Jv>, max: usize) -> bool {
    v.is_none() || text_upto(v, max)
}

/// `isStringList(v)`: an array of at most 500 ids.
fn id_list(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Arr(a)) if a.len() <= MAX_LIST_LEN && a.iter().all(|x| is_id(Some(x))))
}

/// `ToNumber` of a value already made primitive the way `<` makes it.
fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => pjs::number(Some(&Jv::Str(crate::cards::cooking::jsx::to_js_string(v)))),
        other => pjs::number(other),
    }
}

/// The string `ToPrimitive` gives, when both sides become strings.
fn prim_text(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(t)) => Some(t.clone()),
        Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => Some(crate::cards::cooking::jsx::to_js_string(v)),
        _ => None,
    }
}

/// `a >= b`: two strings by their units, anything else as numbers (`NaN`
/// never).
pub(super) fn ge(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    if let (Some(x), Some(y)) = (prim_text(a), prim_text(b)) {
        return x >= y;
    }
    let (x, y) = (num(a), num(b));
    !x.is_nan() && !y.is_nan() && x >= y
}

/// `a <= b`.
pub(super) fn le(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    ge(b, a)
}

/// `` `${v}` `` — a property key or a template literal.
pub(super) fn key_of(v: Option<&Jv>) -> String {
    pjs::key_of(v)
}

pub(super) fn tasks_key(space: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_ROOM_TASKS_.key(&key_of(space))
}

fn comments_key(space: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_ROOM_TASK_COMMENTS_.key(&key_of(space))
}

fn tombs_key(space: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_ROOM_TASK_TOMBSTONES_.key(&key_of(space))
}

/// `JSON.parse(readLocal(key) ?? fallback)` — `None` when it is no JSON.
pub(super) fn read(r: &Run, key: &LocalKey, fallback: &str) -> Option<Jv> {
    let text = jsx::read(r.cx, key).unwrap_or_else(|| fallback.to_string());
    Jv::parse(&text)
}

/// A list store: the array, or `[]` for anything else.
pub(super) fn list(r: &Run, key: &LocalKey) -> Vec<Jv> {
    match read(r, key, "[]") {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `placeLocal(key, JSON.stringify(list)) !== "nowhere"` — on the round that writes.
pub(super) fn place(r: &Run, key: &LocalKey, text: &str) -> bool {
    if !r.write || r.ask.needs() {
        return true;
    }
    jsx::place(r.cx, key, text)
}

/// `writeLocal(key, text)` — on the round that writes.
fn write(r: &Run, key: &LocalKey, text: &str) {
    if r.write && !r.ask.needs() {
        jsx::write(r.cx, key, text);
    }
}

fn now(r: &Run) -> Jv {
    iso_of(r.at)
}

/// `list.find((t) => t.id === id)` — the place; a `null` before the hit throws.
fn find_at(items: &[Jv], field: &str, id: Option<&Jv>) -> S<Option<usize>> {
    for (i, t) in items.iter().enumerate() {
        if same(dot(Some(t), field)?.as_ref(), id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `loadSpace(spaceId)`: the first house in the store with that id.
pub(super) fn space(r: &Run, id: Option<&Jv>) -> S<Option<Jv>> {
    let Some(Jv::Arr(all)) = read(r, &keys::AREGOLAND_SPACES, "[]") else { return Ok(None) };
    for h in &all {
        if truthy(Some(h)) && same(dot(Some(h), "id")?.as_ref(), id) {
            return Ok(Some(h.clone()));
        }
    }
    Ok(None)
}

/// `space.members ?? []` as `find` and `filter` need it: anything but an array throws.
fn members_of(space: &Jv) -> S<Vec<Jv>> {
    match dot(Some(space), "members")? {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a),
        Some(_) => Err(type_err().into()),
    }
}

fn includes_text(list: &Jv, t: &str) -> S<bool> {
    Ok(pjs::includes(list, Some(&s(t)))?)
}

/// `isFounderSender(space, id)` (card 2, `founder-acting.ts`).
fn founder_sender(space: &Jv, id: Option<&Jv>) -> S<bool> {
    crate::cards::account::founder::is_sender(Some(space), id).map_err(|_| Stop::Err(type_err()))
}

// ── canonical text (the tie-break and the field comparison) ─────────────────

/// `canonicalJson(value)`: members sorted by their units, `undefined` ones left out.
fn canonical(v: &Jv, out: &mut String) {
    match v {
        Jv::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical(x, out);
            }
            out.push(']');
        }
        Jv::Obj(o) => {
            let mut keys: Vec<(U16, &str)> = o.keys().map(|k| (u16s(k), k)).collect();
            keys.sort_by(|a, b| a.0.cmp(&b.0));
            out.push('{');
            for (i, (_, k)) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&s(k).text());
                out.push(':');
                canonical(o.get(k).expect("listed"), out);
            }
            out.push('}');
        }
        other => out.push_str(&other.text()),
    }
}

fn canonical_text(v: &Jv) -> U16 {
    let mut out = String::new();
    canonical(v, &mut out);
    u16s(&out)
}

/// `canonicalWithout(task, fields)`.
fn canonical_without(task: &Jv, fields: &[&str]) -> U16 {
    canonical_text(&Jv::Obj(js::rest(task, fields)))
}

// ── reading ─────────────────────────────────────────────────────────────────

/// `roomTaskOccurrenceId(task)` — `undefined` when the task has no id.
fn occurrence_id(task: Option<&Jv>) -> S<Option<Jv>> {
    let id = dot(task, "id")?;
    let (rec, due) = (dot(task, "recurrence")?, dot(task, "dueDate")?);
    Ok(if truthy(rec.as_ref()) && truthy(due.as_ref()) {
        Some(s(&format!("{}:{}", key_of(id.as_ref()), key_of(due.as_ref()))))
    } else {
        id
    })
}

/// `v[i]` of an array.
fn at_index(v: &Jv, i: usize) -> Option<&Jv> {
    match v {
        Jv::Arr(a) => a.get(i),
        _ => None,
    }
}

/// The deletion marks: an object, `{}` for anything else.
fn tombs(r: &Run, space: Option<&Jv>) -> JsObject<Jv> {
    match read(r, &tombs_key(space), "{}") {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

/// `isRoomTaskTombstoned(spaceId, taskId)`: an own text mark.
fn tombstoned(r: &Run, space: Option<&Jv>, task: Option<&Jv>) -> bool {
    matches!(tombs(r, space).get(&key_of(task)), Some(Jv::Str(_)))
}

/// `all[k]` of a plain object: its own member, else what `Object.prototype`
/// holds under that name (a function, or the prototype itself), as the
/// string `>=` makes of it.
fn mark_of(all: &JsObject<Jv>, k: &str) -> Option<Jv> {
    if let Some(v) = all.get(k) {
        return Some(v.clone());
    }
    if pjs::has_in(&Jv::Obj(JsObject::new()), k).unwrap_or(false) {
        return Some(if k == "__proto__" { s("[object Object]") } else { s(&format!("function {k}() {{ [native code] }}")) });
    }
    None
}

/// `writeRoomTaskTombstone(spaceId, taskId, deletedAt)`.
fn write_mark(r: &Run, space: Option<&Jv>, task: Option<&Jv>, at: &Jv) -> S<()> {
    let mut all = tombs(r, space);
    let k = key_of(task);
    let before = mark_of(&all, &k);
    if truthy(before.as_ref()) && ge(before.as_ref(), Some(at)) {
        return Ok(());
    }
    let mut obj = Jv::Obj(all.clone());
    js::assign(&mut obj, &k, at.clone())?;
    if let Jv::Obj(o) = obj {
        all = o;
    }
    let kept = if all.len() > TOMBSTONE_CAP {
        let mut entries: Vec<Jv> = all.iter().map(|(k, v)| Jv::Arr(vec![s(k), v.clone()])).collect();
        // `(a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)`
        jsx::v8_sort(&mut entries, &mut |a, b| {
            let (x, y) = (at_index(a, 1), at_index(b, 1));
            !jsx::lt(x, y) && jsx::gt(x, y)
        });
        let mut o = JsObject::new();
        for e in entries.into_iter().take(TOMBSTONE_CAP) {
            if let Jv::Arr(mut kv) = e {
                let v = kv.pop().expect("pair");
                let k = kv.pop().expect("pair");
                o.set(&key_of(Some(&k)), v);
            }
        }
        o
    } else {
        all
    };
    write(r, &tombs_key(space), &Jv::Obj(kept).text());
    Ok(())
}

// ── the own records ─────────────────────────────────────────────────────────

/// `addRoomTask(spaceId, input)` with the id the web drew.
pub(super) fn add(r: &Run, space: Option<&Jv>, input: Option<&Jv>, id: Jv) -> S<Jv> {
    let task = build(r, space, input, id)?;
    let mut all = list(r, &tasks_key(space));
    all.push(task.clone());
    place(r, &tasks_key(space), &Jv::Arr(all).text());
    Ok(task)
}

/// The task `addRoomTask` makes of an input (without storing it).
pub(super) fn build(r: &Run, space: Option<&Jv>, input: Option<&Jv>, id: Jv) -> S<Jv> {
    let at = now(r);
    let f = |k: &str| dot(input, k);
    let or = |v: Option<Jv>, d: Jv| -> Option<Jv> { Some(js::or(v.as_ref(), d)) };
    let (rec, due) = (f("recurrence")?, f("dueDate")?);
    let mut t = Lit::new();
    t.set("id", Some(id))
        .set("spaceId", space.cloned())
        .set("title", f("title")?)
        .set("description", f("description")?)
        .set("assignedTo", or(f("assignedTo")?, Jv::Arr(Vec::new())))
        .set("dueDate", due.clone())
        .set("status", or(f("status")?, s("open")))
        .set("proofRequired", or(f("proofRequired")?, Jv::Bool(false)))
        .set("proofVisibility", or(f("proofVisibility")?, s("requester_and_assignee")))
        .set("proofAttachment", f("proofAttachment")?)
        .set("tags", or(f("tags")?, Jv::Arr(Vec::new())))
        .set("createdBy", f("createdBy")?)
        .set("createdAt", Some(at.clone()))
        .set("updatedAt", Some(at))
        .set("public", or(f("public")?, Jv::Bool(false)))
        .set("recurrence", rec.clone())
        .set("recurrenceStart", if truthy(rec.as_ref()) && truthy(due.as_ref()) { due } else { None })
        .set("rewardPoints", f("rewardPoints")?)
        // 4894: what a house task holds as a group task does.
        .set("visibleToAll", f("visibleToAll")?)
        .set("reminders", f("reminders")?)
        .set("priority", f("priority")?)
        .set("color", f("color")?)
        .set("requiresApproval", f("requiresApproval")?)
        .set("photos", f("photos")?)
        .set("parentTaskId", f("parentTaskId")?);
    Ok(t.done())
}

/// `completeRoomTaskOccurrence(spaceId, taskId)`.
fn complete(r: &mut Run, space: Option<&Jv>, id: Option<&Jv>) -> S<Option<Jv>> {
    let mut all = list(r, &tasks_key(space));
    let Some(idx) = find_at(&all, "id", id)? else { return Ok(None) };
    let current = all[idx].clone();
    let at = now(r);
    let c = Some(&current);
    let has_reward = jsx::gt(Some(&js::or(dot(c, "rewardPoints")?.as_ref(), Jv::Num(0.0))), Some(&Jv::Num(0.0)));
    let occurrence = occurrence_id(c)?;
    let answer = |task: Jv, advanced: bool, awarded: bool| {
        let mut o = Lit::new();
        o.set("task", Some(task)).set("advanced", Some(Jv::Bool(advanced))).set("awarded", Some(Jv::Bool(awarded))).set("occurrenceId", occurrence.clone());
        o.done()
    };
    let (rec, due) = (dot(c, "recurrence")?, dot(c, "dueDate")?);
    if truthy(rec.as_ref()) && truthy(due.as_ref()) {
        let anchor = js::or(dot(c, "recurrenceStart")?.as_ref(), due.clone().unwrap_or(Jv::Null));
        let args = vec![arg_text(Some(&anchor)), arg_text(rec.as_ref()), arg_text(due.as_ref())];
        let next = match r.ask.rule("nextOccurrence", args) {
            None => return Err(Stop::Wait),
            Some(Value::String(t)) => Some(s(&t)),
            Some(Value::Null) => None,
            Some(v) => Some(Jv::from_value(&v)),
        };
        if truthy(next.as_ref()) {
            let mut t = Lit::new();
            t.spread(c);
            t.set("dueDate", next).set("status", Some(s("open"))).set("proofAttachment", None).set("rewardedAt", None).set("reportedAt", None).set("updatedAt", Some(at));
            let advanced = t.done();
            all[idx] = advanced.clone();
            place(r, &tasks_key(space), &Jv::Arr(all).text());
            return Ok(Some(answer(advanced, true, has_reward)));
        }
    }
    let already = truthy(dot(c, "rewardedAt")?.as_ref());
    let awarded = has_reward && !already;
    let mut t = Lit::new();
    t.spread(c);
    // 6791g: when it was finished first — the day its points count for.
    let rewarded = if already { dot(c, "rewardedAt")? } else { Some(at.clone()) };
    // 4894: done ends a waiting report.
    t.set("status", Some(s("done"))).set("updatedAt", Some(at)).set("rewardedAt", rewarded).set("reportedAt", None);
    let done = t.done();
    all[idx] = done.clone();
    place(r, &tasks_key(space), &Jv::Arr(all).text());
    Ok(Some(answer(done, false, awarded)))
}

/// The patch as the adapter sends it: a caller's object as its entries
/// (`[name, JSON text | null for undefined]`), anything else as itself.
pub(super) enum Patch {
    Entries(Vec<(String, Option<Jv>)>),
    Plain(Option<Jv>),
}

impl Patch {
    pub(super) fn of(v: Option<Jv>) -> S<Patch> {
        let Some(Jv::Obj(o)) = &v else { return Ok(Patch::Plain(v)) };
        let Some(Jv::Arr(entries)) = o.get("entries") else { return Ok(Patch::Plain(v)) };
        let mut out = Vec::new();
        for e in entries {
            let (Some(Jv::Str(k)), val) = (at_index(e, 0), at_index(e, 1)) else { return Err(type_err().into()) };
            let val = match val {
                Some(Jv::Str(t)) => Some(pjs::parse(&crate::jsv::jv::lossy(t))?),
                _ => None,
            };
            out.push((crate::jsv::jv::lossy(k), val));
        }
        Ok(Patch::Entries(out))
    }

    pub(super) fn spread_into(&self, l: &mut Lit) {
        match self {
            Patch::Entries(e) => l.spread_entries(e),
            Patch::Plain(v) => l.spread(v.as_ref()),
        }
    }

    /// `patch[k]` (a `null` or `undefined` patch throws).
    pub(super) fn get(&self, k: &str) -> S<Option<Jv>> {
        match self {
            Patch::Entries(e) => Ok(e.iter().rev().find(|(n, _)| n == k).and_then(|(_, v)| v.clone())),
            Patch::Plain(v) => Ok(dot(v.as_ref(), k)?),
        }
    }
}

fn lit_get(l: &Lit, k: &str) -> Option<Jv> {
    l.0.get(k).cloned().flatten()
}

/// `updateRoomTask(spaceId, taskId, patch)`.
fn update(r: &Run, space: Option<&Jv>, id: Option<&Jv>, patch: &Patch) -> S<Option<Jv>> {
    let mut all = list(r, &tasks_key(space));
    let Some(idx) = find_at(&all, "id", id)? else { return Ok(None) };
    let prev = all[idx].clone();
    let mut merged = Lit::new();
    merged.spread(Some(&prev));
    patch.spread_into(&mut merged);
    merged.set("updatedAt", Some(now(r)));
    let (rec, due) = (lit_get(&merged, "recurrence"), lit_get(&merged, "dueDate"));
    if truthy(rec.as_ref()) && truthy(due.as_ref()) {
        let pr = patch.get("recurrence")?;
        let rec_changed = pr.is_some() && !same(pr.as_ref(), dot(Some(&prev), "recurrence")?.as_ref());
        let pd = patch.get("dueDate")?;
        let due_changed = pd.is_some() && !same(pd.as_ref(), dot(Some(&prev), "dueDate")?.as_ref());
        if !truthy(lit_get(&merged, "recurrenceStart").as_ref()) || rec_changed || due_changed {
            merged.set("recurrenceStart", due);
        }
    } else {
        merged.set("recurrenceStart", None);
    }
    let out = merged.done();
    all[idx] = out.clone();
    place(r, &tasks_key(space), &Jv::Arr(all).text());
    Ok(Some(out))
}

/// `removeRoomTask(spaceId, taskId, deletedAt)`: the mark, then the task and its comments.
fn remove(r: &Run, space: Option<&Jv>, id: Option<&Jv>, at: Option<Jv>) -> S<()> {
    write_mark(r, space, id, &at.unwrap_or_else(|| now(r)))?;
    let mut tasks = Vec::new();
    for t in list(r, &tasks_key(space)) {
        if !same(dot(Some(&t), "id")?.as_ref(), id) {
            tasks.push(t);
        }
    }
    place(r, &tasks_key(space), &Jv::Arr(tasks).text());
    let mut comments = Vec::new();
    for c in list(r, &comments_key(space)) {
        if !same(dot(Some(&c), "roomTaskId")?.as_ref(), id) {
            comments.push(c);
        }
    }
    place(r, &comments_key(space), &Jv::Arr(comments).text());
    Ok(())
}

/// `addRoomTaskComment(spaceId, input)` with the id the web drew.
fn add_comment(r: &Run, space: Option<&Jv>, input: Option<&Jv>, id: Jv) -> S<Jv> {
    let f = |k: &str| dot(input, k);
    let mut c = Lit::new();
    c.set("id", Some(id))
        .set("roomTaskId", f("roomTaskId")?)
        .set("authorId", f("authorId")?)
        .set("text", f("text")?)
        .set("attachmentId", f("attachmentId")?)
        .set("createdAt", Some(now(r)));
    let comment = c.done();
    let mut all = list(r, &comments_key(space));
    all.push(comment.clone());
    place(r, &comments_key(space), &Jv::Arr(all).text());
    Ok(comment)
}

// ── what arrives ────────────────────────────────────────────────────────────

/// `clampPeerTime(v)`: a text of at most 64 units that is a time; a future
/// one becomes now + 5 minutes. `None` = not a usable time.
fn clamp(r: &mut Run, v: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Str(t)) = v else { return None };
    if t.len() > 64 {
        return None;
    }
    let ms = r.ask.date_parse(t)?;
    if !ms.is_finite() {
        return None;
    }
    let max = r.at + UPDATED_AT_TOLERANCE_MS;
    Some(if ms > max { iso_of(max) } else { Jv::Str(t.clone()) })
}

/// One reminder row (`TaskReminder`, 4894): an object whose time is a
/// minute of the day, whose lead is whole days up to ten years, whose own day
/// is a short text.
fn reminder_row_ok(row: &Jv) -> bool {
    let Jv::Obj(_) = row else { return false };
    let num_in = |k: &str, max: f64| match row.get(k) {
        None => true,
        Some(Jv::Num(n)) => n.is_finite() && *n >= 0.0 && *n <= max,
        _ => false,
    };
    num_in("atMinutes", 1439.0) && num_in("offsetMinutes", 1440.0) && num_in("leadDays", 3660.0)
        && opt_text(row.get("onDate"), 64) && opt_text(row.get("channel"), 16)
}

/// Is the task shut to everybody but its creator and its people (4894,
/// „Für alle im Haus sichtbar" off)? Absent = visible, as every older task.
pub(super) fn hidden(task: Option<&Jv>) -> S<bool> {
    Ok(matches!(dot(task, "visibleToAll")?, Some(Jv::Bool(false))))
}

/// `sanitizeIncomingTask(raw, spaceId)`: the task with a clamped `updatedAt`
/// and the checked attachment record, or `None`.
fn sanitize(r: &mut Run, raw: Option<&Jv>, space: Option<&Jv>) -> S<Option<Jv>> {
    let Some(t @ Jv::Obj(_)) = raw else { return Ok(None) };
    let f = |k: &str| t.get(k);
    if !is_id(f("id")) || !same(f("spaceId"), space) {
        return Ok(None);
    }
    if !text_upto(f("title"), MAX_TITLE_LEN) || !opt_text(f("description"), MAX_TEXT_LEN) || !id_list(f("assignedTo")) {
        return Ok(None);
    }
    if !opt_text(f("dueDate"), 64) || !opt_text(f("recurrence"), 2000) || !opt_text(f("recurrenceStart"), 64) {
        return Ok(None);
    }
    if !matches!(f("status"), Some(Jv::Str(x)) if STATUSES.iter().any(|st| u16s(st) == *x)) {
        return Ok(None);
    }
    if f("proofRequired").is_some_and(|v| !matches!(v, Jv::Bool(_))) {
        return Ok(None);
    }
    if f("proofVisibility").is_some_and(|v| !PROOF_VISIBILITIES.iter().any(|p| v.is_str(p))) {
        return Ok(None);
    }
    // The attachment record comes from the author: its whole shape is checked
    // here (`room_attachments.rs`, 4013d), not only when it is opened.
    let mut attachment = None;
    if let Some(a) = f("proofAttachment") {
        match super::room_attachments::sanitize(Some(a), space) {
            Some(v) => attachment = Some(v),
            None => return Ok(None),
        }
    }
    if let Some(tags) = f("tags") {
        if !matches!(tags, Jv::Arr(a) if a.len() <= MAX_LIST_LEN && a.iter().all(|x| text_upto(Some(x), MAX_TITLE_LEN))) {
            return Ok(None);
        }
    }
    if !is_id(f("createdBy")) || !matches!(f("createdAt"), Some(Jv::Str(_))) {
        return Ok(None);
    }
    if f("public").is_some_and(|v| !matches!(v, Jv::Bool(_))) {
        return Ok(None);
    }
    if let Some(p) = f("rewardPoints") {
        if !matches!(p, Jv::Num(n) if n.is_finite() && *n >= 0.0 && *n <= MAX_REWARD_POINTS) {
            return Ok(None);
        }
    }
    if f("rewardedAt").is_some_and(|v| !matches!(v, Jv::Str(_))) {
        return Ok(None);
    }
    // 4894 (card 0.1.119): what a house task holds as a group task does —
    // the visibility switch, the priority 1–10, a colour, the reminder rows.
    if f("visibleToAll").is_some_and(|v| !matches!(v, Jv::Bool(_))) {
        return Ok(None);
    }
    if f("priority").is_some_and(|v| !matches!(v, Jv::Num(n) if n.is_finite() && *n >= 1.0 && *n <= 10.0)) {
        return Ok(None);
    }
    if !opt_text(f("color"), 64) {
        return Ok(None);
    }
    // 4894: „Erledigung muss ich bestätigen" and an assignee's waiting report.
    if f("requiresApproval").is_some_and(|v| !matches!(v, Jv::Bool(_))) || !opt_text(f("reportedAt"), 64) {
        return Ok(None);
    }
    // 4894: the photos are references (the pictures go as attachments of the
    // container `room~<house>~<task>`): an id and a mime each.
    // 4894: a sub-task names its parent task (an id; one level, the web keeps it).
    if f("parentTaskId").is_some_and(|v| !is_id(Some(v))) {
        return Ok(None);
    }
    if let Some(photos) = f("photos") {
        let Jv::Arr(photos) = photos else { return Ok(None) };
        if photos.len() > MAX_PHOTOS || !photos.iter().all(|p| matches!(p, Jv::Obj(_)) && is_id(p.get("attachmentId")) && text_upto(p.get("mime"), 100)) {
            return Ok(None);
        }
    }
    if let Some(rows) = f("reminders") {
        let Jv::Arr(rows) = rows else { return Ok(None) };
        if rows.len() > MAX_REMINDERS || !rows.iter().all(reminder_row_ok) {
            return Ok(None);
        }
    }
    let Some(updated) = clamp(r, f("updatedAt")) else { return Ok(None) };
    let mut out = Lit::new();
    out.spread(Some(t));
    out.set("updatedAt", Some(updated));
    if let Some(a) = attachment {
        out.set("proofAttachment", Some(a));
    }
    Ok(Some(out.done()))
}

/// What the sender is in this house.
pub(super) struct Standing {
    member: Option<Jv>,
    /// Founder (any of the founder's devices) or admin.
    privileged: bool,
    sender: Option<Jv>,
}

impl Standing {
    /// Founder or admin: may finish and change every task.
    pub(super) fn may_all(&self) -> bool {
        self.privileged
    }

    /// Does this device id belong to the sender (the same device or a sibling
    /// of the sender's member entry)?
    pub(super) fn owns(&self, device: Option<&Jv>) -> S<bool> {
        if !truthy(device) {
            return Ok(false);
        }
        if same(device, self.sender.as_ref()) {
            return Ok(true);
        }
        match &self.member {
            Some(m) => Ok(has_device(m, device)?),
            None => Ok(false),
        }
    }
}

/// `senderStanding(space, senderId)`.
pub(super) fn standing(space: &Jv, sender: Option<&Jv>) -> S<Standing> {
    let members = members_of(space)?;
    let mut member = None;
    for m in &members {
        if truthy(Some(m)) && same(dot(Some(m), "deviceId")?.as_ref(), sender) {
            member = Some(m.clone());
            break;
        }
    }
    if member.is_none() {
        for m in &members {
            if truthy(Some(m)) && has_device(m, sender)? {
                member = Some(m.clone());
                break;
            }
        }
    }
    let founder = dot(Some(space), "founderId")?;
    let mut founder_member = None;
    if truthy(founder.as_ref()) {
        for m in &members {
            if truthy(Some(m)) && same(dot(Some(m), "deviceId")?.as_ref(), founder.as_ref()) {
                founder_member = Some(m.clone());
                break;
            }
        }
    }
    let is_founder = truthy(founder.as_ref())
        && (same(founder.as_ref(), sender) || match &founder_member { Some(f) => has_device(f, sender)?, None => false });
    let roles = match &member {
        Some(m) => role_list(m)?,
        None => Jv::Arr(Vec::new()),
    };
    let privileged = is_founder || includes_text(&roles, "founder")? || includes_text(&roles, "admin")?;
    Ok(Standing { member, privileged, sender: sender.cloned() })
}

/// `mergeRoomTask(spaceId, incoming)`: last writer wins, the larger canonical
/// text at the same moment.
fn merge(r: &Run, space: Option<&Jv>, incoming: Jv) -> S<bool> {
    let mut all = list(r, &tasks_key(space));
    let key = tasks_key(space);
    let Some(idx) = find_at(&all, "id", incoming.get("id"))? else {
        all.push(incoming);
        return Ok(place(r, &key, &Jv::Arr(all).text()));
    };
    let local = &all[idx];
    let inc_at = js::or(incoming.get("updatedAt"), s(""));
    let loc_at = js::or(dot(Some(local), "updatedAt")?.as_ref(), s(""));
    if jsx::lt(Some(&inc_at), Some(&loc_at)) {
        return Ok(false);
    }
    if same(Some(&inc_at), Some(&loc_at)) && canonical_text(&incoming) <= canonical_text(local) {
        return Ok(false);
    }
    all[idx] = incoming;
    Ok(place(r, &key, &Jv::Arr(all).text()))
}

/// `applyIncomingRoomTask(spaceId, raw, senderId)`.
/// May `me` hold the task (4894)? A visible task everybody; a hidden one only
/// its creator and its people — any device of theirs. Without `me` (an older
/// caller) the question is not asked.
fn sees(space: &Jv, me: Option<&Jv>, task: &Jv) -> S<bool> {
    if !truthy(me) || !hidden(Some(task))? {
        return Ok(true);
    }
    let mine = standing(space, me)?;
    if mine.owns(task.get("createdBy"))? {
        return Ok(true);
    }
    if let Some(Jv::Arr(ids)) = task.get("assignedTo") {
        for id in ids {
            if mine.owns(Some(id))? {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// A hidden task's copy leaves this device — without a deletion mark, so the
/// task comes back when it is made visible again.
fn drop_copy(r: &Run, space: Option<&Jv>, id: Option<&Jv>) -> S<bool> {
    let mut all = list(r, &tasks_key(space));
    let Some(idx) = find_at(&all, "id", id)? else { return Ok(true) };
    all.remove(idx);
    Ok(place(r, &tasks_key(space), &Jv::Arr(all).text()))
}

pub(super) fn apply(r: &mut Run, space_id: Option<&Jv>, raw: Option<&Jv>, sender: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    let Some(space) = space(r, space_id)? else { return Ok(false) };
    if !truthy(sender) {
        return Ok(false);
    }
    let Some(incoming) = sanitize(r, raw, space_id)? else { return Ok(false) };
    // Deletion wins: a late edit must not bring the task back on this device only.
    if tombstoned(r, space_id, incoming.get("id")) {
        return Ok(false);
    }
    let st = standing(&space, sender)?;
    let all = list(r, &tasks_key(space_id));
    let Some(idx) = find_at(&all, "id", incoming.get("id"))? else {
        return if st.privileged && sees(&space, me, &incoming)? { merge(r, space_id, incoming) } else { Ok(false) };
    };
    let local = all[idx].clone();
    let l = |k: &str| dot(Some(&local), k);
    if !same(incoming.get("createdBy"), l("createdBy")?.as_ref()) || !same(incoming.get("createdAt"), l("createdAt")?.as_ref()) {
        return Ok(false);
    }
    let is_creator = st.owns(l("createdBy")?.as_ref())?;
    let mut is_assignee = false;
    let assigned = match l("assignedTo")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a,
        Some(_) => return Err(type_err().into()),
    };
    for id in &assigned {
        if st.owns(Some(id))? {
            is_assignee = true;
            break;
        }
    }
    if st.privileged {
        // a full edit
    } else if is_creator {
        let (a, b) = (js::or(incoming.get("rewardPoints"), Jv::Num(0.0)), js::or(l("rewardPoints")?.as_ref(), Jv::Num(0.0)));
        if !same(Some(&a), Some(&b)) {
            return Ok(false);
        }
    } else if is_assignee {
        // A legacy series without anchor gets it filled in on the assignee's
        // device by `updateRoomTask` — that one-time fill is not an edit.
        let anchor_fill = !truthy(l("recurrenceStart")?.as_ref())
            && truthy(l("recurrence")?.as_ref())
            && same(incoming.get("recurrenceStart"), l("dueDate")?.as_ref());
        let mut fields: Vec<&str> = ASSIGNEE_FIELDS.to_vec();
        if anchor_fill {
            fields.push("recurrenceStart");
        }
        if canonical_without(&incoming, &fields) != canonical_without(&local, &fields) {
            return Ok(false);
        }
        // 4894: where the creator confirms, an assignee only reports — it may
        // not set the task done itself (an occurrence moving on is the
        // creator's confirmation, so the due date stays too).
        if truthy(l("requiresApproval")?.as_ref()) {
            let now_done = incoming.get("status").is_some_and(|v| v.is_str("done"));
            let was_done = l("status")?.is_some_and(|v| v.is_str("done"));
            if (now_done && !was_done) || !same(incoming.get("dueDate"), l("dueDate")?.as_ref()) && truthy(l("recurrence")?.as_ref()) {
                return Ok(false);
            }
        }
        // The due date only forward: an occurrence of a series was completed,
        // or the assignee moved the task to later („Verschieben", 4698, card
        // 0.1.119) — never back, never cleared; one without a date may get one.
        let (inc_due, loc_due) = (incoming.get("dueDate").cloned(), l("dueDate")?);
        if !same(inc_due.as_ref(), loc_due.as_ref())
            && (!truthy(inc_due.as_ref()) || (truthy(loc_due.as_ref()) && le(inc_due.as_ref(), loc_due.as_ref())))
        {
            return Ok(false);
        }
    } else {
        return Ok(false);
    }
    // A member who is neither creator nor assignee holds a restricted proof
    // stripped; its copy must not wipe ours, unless the occurrence moved on.
    let mut next = incoming;
    let entitled = is_creator || is_assignee;
    let local_proof = l("proofAttachment")?;
    if !entitled
        && !truthy(next.get("proofAttachment"))
        && truthy(local_proof.as_ref())
        && l("proofVisibility")?.is_some_and(|v| v.is_str("requester_and_assignee"))
        && same(next.get("dueDate"), l("dueDate")?.as_ref())
    {
        let mut t = Lit::new();
        t.spread(Some(&next));
        t.set("proofAttachment", local_proof);
        next = t.done();
    }
    // 4894: shut to me now — my copy goes (an older one may not stay behind).
    if !sees(&space, me, &next)? {
        let newer = !jsx::lt(next.get("updatedAt"), dot(Some(&local), "updatedAt")?.as_ref());
        return if newer { drop_copy(r, space_id, next.get("id")) } else { Ok(false) };
    }
    merge(r, space_id, next)
}

/// 7167: a task as another own device holds it. A house that is not here yet
/// comes in the same answer — its task does not wait for it.
fn take_own(r: &mut Run, space_id: Option<&Jv>, raw: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    let Some(incoming) = sanitize(r, raw, space_id)? else { return Ok(false) };
    if tombstoned(r, space_id, incoming.get("id")) {
        return Ok(false);
    }
    if let Some(space) = space(r, space_id)? {
        if !sees(&space, me, &incoming)? {
            return Ok(false);
        }
    }
    merge(r, space_id, incoming)
}

/// 7167: a task was shut to me on another own device (`at` = the task's stamp
/// then): the copy here goes too, unless it is newer.
fn drop_own(r: &Run, space_id: Option<&Jv>, id: Option<&Jv>, at: Option<&Jv>) -> S<bool> {
    let all = list(r, &tasks_key(space_id));
    let Some(idx) = find_at(&all, "id", id)? else { return Ok(false) };
    if jsx::gt(dot(Some(&all[idx]), "updatedAt")?.as_ref(), at) {
        return Ok(false);
    }
    drop_copy(r, space_id, id)
}

/// `applyIncomingRoomTaskRemove(spaceId, taskId, removedAt, senderId)`.
pub(super) fn apply_remove(r: &mut Run, space_id: Option<&Jv>, id: Option<&Jv>, removed_at: Option<&Jv>, sender: Option<&Jv>) -> S<bool> {
    let Some(space) = space(r, space_id)? else { return Ok(false) };
    if !truthy(sender) || !is_id(id) {
        return Ok(false);
    }
    let st = standing(&space, sender)?;
    let all = list(r, &tasks_key(space_id));
    let local = find_at(&all, "id", id)?.map(|i| all[i].clone());
    let allowed = st.privileged || match &local { Some(t) => st.owns(dot(Some(t), "createdBy")?.as_ref())?, None => false };
    if !allowed {
        return Ok(false);
    }
    let at = clamp(r, removed_at);
    if r.ask.needs() {
        return Err(Stop::Wait);
    }
    remove(r, space_id, id, Some(at.unwrap_or_else(|| now(r))))?;
    Ok(true)
}

/// `applyIncomingRoomTaskComment(spaceId, raw, senderId)`: whether the comment is held.
pub(super) fn apply_comment(r: &mut Run, space_id: Option<&Jv>, raw: Option<&Jv>, sender: Option<&Jv>) -> S<bool> {
    let Some(space) = space(r, space_id)? else { return Ok(false) };
    if !truthy(sender) {
        return Ok(false);
    }
    let author = match raw {
        Some(c @ Jv::Obj(_)) => c.get("authorId"),
        _ => return Ok(false),
    };
    if !standing(&space, sender)?.owns(author)? {
        return Ok(false);
    }
    take_comment(r, space_id, raw, true)
}

/// A comment whose sender may bring it. `needs_task`: only on a task that is
/// here (7167: between own devices a comment may come before its task).
fn take_comment(r: &mut Run, space_id: Option<&Jv>, raw: Option<&Jv>, needs_task: bool) -> S<bool> {
    let Some(c @ Jv::Obj(_)) = raw else { return Ok(false) };
    let f = |k: &str| c.get(k);
    if !is_id(f("id")) || !is_id(f("roomTaskId")) || !is_id(f("authorId")) {
        return Ok(false);
    }
    if !text_upto(f("text"), MAX_TEXT_LEN) || !opt_text(f("attachmentId"), MAX_ID_LEN) {
        return Ok(false);
    }
    let Some(created) = clamp(r, f("createdAt")) else { return Ok(false) };
    if tombstoned(r, space_id, f("roomTaskId")) {
        return Ok(false);
    }
    if needs_task && find_at(&list(r, &tasks_key(space_id)), "id", f("roomTaskId"))?.is_none() {
        return Ok(false);
    }
    let mut all = list(r, &comments_key(space_id));
    if find_at(&all, "id", f("id"))?.is_some() {
        return Ok(true);
    }
    let mut o = Jv::obj();
    for k in ["id", "roomTaskId", "authorId", "text"] {
        o.set(k, f(k).cloned().unwrap_or(Jv::Null));
    }
    if truthy(f("attachmentId")) {
        o.set("attachmentId", f("attachmentId").cloned().unwrap_or(Jv::Null));
    }
    o.set("createdAt", created);
    all.push(Jv::Obj(o));
    Ok(place(r, &comments_key(space_id), &Jv::Arr(all).text()))
}

// ── who ─────────────────────────────────────────────────────────────────────

/// `createAllowed(spaceId, userId)`; `child` = `isChildAccount()` (the web's).
pub(super) fn create_allowed(r: &Run, space_id: Option<&Jv>, user: Option<&Jv>, child: bool) -> S<bool> {
    if child {
        return Ok(false);
    }
    let Some(space) = space(r, space_id)? else { return Ok(false) };
    if founder_sender(&space, user)? {
        return Ok(true);
    }
    let members = match dot(Some(&space), "members")? {
        None | Some(Jv::Null) => Vec::new(),
        other => elements(other.as_ref())?.clone(),
    };
    for m in &members {
        if has_device(m, user)? {
            let roles = role_list(m)?;
            return Ok(includes_text(&roles, "founder")? || includes_text(&roles, "admin")?);
        }
    }
    Ok(false)
}

/// `loadRoomMemberIds(spaceId)`: the founder, then every device of every
/// member, once each (7167: until then only the device a member joined with,
/// so a house task never reached anybody's second device).
pub(super) fn member_ids(r: &Run, space_id: Option<&Jv>) -> S<Vec<Jv>> {
    let Some(space) = space(r, space_id)? else { return Ok(Vec::new()) };
    let mut ids: Vec<Jv> = Vec::new();
    let mut add = |v: Jv| {
        if !ids.iter().any(|x| same(Some(x), Some(&v)) || (matches!((x, &v), (Jv::Num(a), Jv::Num(b)) if a.is_nan() && b.is_nan()))) {
            ids.push(v);
        }
    };
    let founder = dot(Some(&space), "founderId")?;
    if truthy(founder.as_ref()) {
        add(founder.unwrap());
    }
    let members = match dot(Some(&space), "members")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(&v)?,
    };
    for m in &members {
        for d in device_ids(m)?.into_iter().flatten() {
            if truthy(Some(&d)) {
                add(d);
            }
        }
    }
    Ok(ids)
}

/// Who I am in the house's tasks: `id`, the id the house knows me by (the member this device belongs to),
/// and `ids`, every device of mine there. A change of mine goes to nobody of `ids` (7167).
fn me_in(r: &Run, space_id: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let Some(me) = me.filter(|m| m.truthy()) else { return Ok(Jv::Null) };
    let mut ids: Vec<Jv> = Vec::new();
    for id in with_siblings(r, space_id, vec![me.clone()])? {
        if truthy(Some(&id)) && !ids.iter().any(|x| same(Some(x), Some(&id))) {
            ids.push(id);
        }
    }
    let mut id = me.clone();
    if let Some(space) = space(r, space_id)? {
        for m in &members_of(&space)? {
            if has_device(m, Some(me))? {
                if let Some(d) = dot(Some(m), "deviceId")?.filter(|d| d.truthy()) {
                    id = d;
                }
                break;
            }
        }
    }
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("ids", Jv::Arr(ids));
    Ok(Jv::Obj(o))
}

/// The ids and every further device of the members they name.
pub(super) fn with_siblings(r: &Run, space_id: Option<&Jv>, ids: Vec<Jv>) -> S<Vec<Jv>> {
    let Some(space) = space(r, space_id)? else { return Ok(ids) };
    let mut out = ids.clone();
    for m in &members_of(&space)? {
        let mut named = false;
        for id in &ids {
            named = named || has_device(m, Some(id))?;
        }
        if named {
            out.extend(device_ids(m)?.into_iter().flatten());
        }
    }
    Ok(out)
}

/// `fanOutRoomTaskUpsert`'s targets: `[{to, strip}]` in the order the web sends.
pub(super) fn fan_out(r: &Run, space_id: Option<&Jv>, task: Option<&Jv>) -> S<Jv> {
    let all = member_ids(r, space_id)?;
    let send = |to: Vec<Jv>, strip: bool, hide: bool| {
        let mut o = Jv::obj();
        o.set("to", Jv::Arr(to));
        o.set("strip", Jv::Bool(strip));
        if hide {
            o.set("hide", Jv::Bool(true));
        }
        Jv::Obj(o)
    };
    let restricted = truthy(dot(task, "proofAttachment")?.as_ref()) && dot(task, "proofVisibility")?.is_some_and(|v| v.is_str("requester_and_assignee"));
    // 4894: „Für alle im Haus sichtbar" off — the others get only a stub
    // (`hide`), which makes their device drop its copy; nothing of the task.
    let shut = hidden(task)?;
    if !restricted && !shut {
        return Ok(Jv::Arr(vec![send(all, false, false)]));
    }
    let mut allowed = vec![dot(task, "createdBy")?.unwrap_or(Jv::Null)];
    let assigned = dot(task, "assignedTo")?.ok_or_else(|| Stop::Err(type_err()))?;
    allowed.extend(js::iterate(&assigned)?);
    let allowed = with_siblings(r, space_id, allowed)?;
    let has = |id: &Jv| allowed.iter().any(|a| same(Some(a), Some(id)));
    let (yes, no): (Vec<Jv>, Vec<Jv>) = all.into_iter().partition(|id| has(id));
    let mut out = Vec::new();
    if !yes.is_empty() {
        out.push(send(yes, false, false));
    }
    if !no.is_empty() {
        out.push(send(no, true, shut));
    }
    Ok(Jv::Arr(out))
}

/// `roomTaskReminderItems(spaceId, me)` (4894, card 0.1.119): the house tasks
/// that remind `me` — those I am one of the people of and that hold reminder
/// rows —, each as the task the reminder plan reads (`id` `room~<house>~<task>`,
/// title, description, due date, series, rows, `done` once finished or declined).
fn reminder_items(r: &Run, space_id: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    let Some(space) = space(r, space_id)? else { return Ok(Jv::Arr(out)) };
    if !truthy(me) {
        return Ok(Jv::Arr(out));
    }
    let mine = standing(&space, me)?;
    let text = |v: Option<&Jv>| match v {
        Some(Jv::Str(t)) => String::from_utf16_lossy(t),
        _ => String::new(),
    };
    for t in list(r, &tasks_key(space_id)) {
        if !matches!(t.get("reminders"), Some(Jv::Arr(rows)) if !rows.is_empty()) {
            continue;
        }
        let mut mine_task = false;
        if let Some(Jv::Arr(ids)) = t.get("assignedTo") {
            for id in ids {
                if mine.owns(Some(id))? {
                    mine_task = true;
                    break;
                }
            }
        }
        if !mine_task {
            continue;
        }
        let finished = t.get("status").is_some_and(|v| v.is_str("done") || v.is_str("rejected"));
        let mut o = Lit::new();
        o.set("id", Some(Jv::Str(u16s(&format!("room~{}~{}", text(space_id), text(t.get("id")))))))
            .set("title", t.get("title").cloned())
            .set("description", t.get("description").cloned())
            .set("dueDate", t.get("dueDate").cloned())
            .set("recurrence", t.get("recurrence").cloned())
            .set("reminders", t.get("reminders").cloned())
            .set("status", Some(s(if finished { "done" } else { "open" })));
        out.push(o.done());
    }
    Ok(Jv::Arr(out))
}

/// `roomEventReminderItems(spaceId, me)` (4699z, card 0.1.121): the house
/// appointments that remind `me` — I made it or am one of its `people`, and
/// it holds reminder rows —, each as the appointment the reminder plan reads
/// (`id` `space-<house>-<post>`, the house layer's id); and the ids whose
/// plan entries go: every other appointment post of the house and every one
/// the house names as deleted.
fn event_reminder_items(r: &Run, space_id: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let mut remind = Vec::new();
    let mut cancel = Vec::new();
    let done = |remind: Vec<Jv>, cancel: Vec<Jv>| {
        let mut o = Lit::new();
        o.set("remind", Some(Jv::Arr(remind))).set("cancel", Some(Jv::Arr(cancel)));
        o.done()
    };
    let Some(space) = space(r, space_id)? else { return Ok(done(remind, cancel)) };
    let text = |v: Option<&Jv>| match v {
        Some(Jv::Str(t)) => String::from_utf16_lossy(t),
        _ => String::new(),
    };
    let sp = text(space_id);
    let id_of = |post: &str| Jv::Str(u16s(&format!("space-{sp}-{post}")));
    let mine = standing(&space, me)?;
    if let Some(Jv::Arr(posts)) = dot(Some(&space), "posts")? {
        for p in &posts {
            if !dot(Some(p), "badge")?.is_some_and(|b| b.is_str("event")) {
                continue;
            }
            let post = text(dot(Some(p), "id")?.as_ref());
            if post.is_empty() {
                continue;
            }
            let rows = matches!(dot(Some(p), "reminders")?, Some(Jv::Arr(ref r)) if !r.is_empty());
            let mut is_mine = truthy(me) && mine.owns(dot(Some(p), "authorId")?.as_ref())?;
            if truthy(me) && !is_mine {
                if let Some(Jv::Arr(people)) = dot(Some(p), "people")? {
                    for id in &people {
                        if mine.owns(Some(id))? {
                            is_mine = true;
                            break;
                        }
                    }
                }
            }
            let date = dot(Some(p), "eventDate")?;
            if !(rows && is_mine && truthy(date.as_ref())) {
                cancel.push(id_of(&post));
                continue;
            }
            let timed = dot(Some(p), "eventTime")?.filter(|t| matches!(t, Jv::Str(s) if s.len() == 5));
            let duration = dot(Some(p), "duration")?.unwrap_or_else(|| Jv::s(if timed.is_some() { "1h" } else { "allday" }));
            let mut o = Lit::new();
            o.set("id", Some(id_of(&post)))
                .set("title", dot(Some(p), "title")?)
                .set("date", date)
                .set("startTime", Some(timed.unwrap_or_else(|| Jv::s("09:00"))))
                .set("duration", Some(duration))
                .set("customDurationMinutes", dot(Some(p), "customDurationMinutes")?)
                .set("endDate", dot(Some(p), "endDate")?)
                .set("rrule", dot(Some(p), "rrule")?)
                .set("exdates", dot(Some(p), "exdates")?)
                .set("reminder", Some(Jv::s("none")))
                .set("reminders", dot(Some(p), "reminders")?)
                .set("color", Some(dot(Some(p), "color")?.unwrap_or_else(|| Jv::s("purple"))));
            remind.push(o.done());
        }
    }
    for gone in super::lists::deleted_ids(dot(Some(&space), "listDeletedIds")?.as_ref()) {
        cancel.push(id_of(&String::from_utf16_lossy(&gone)));
    }
    Ok(done(remind, cancel))
}

fn b(v: bool) -> Option<Jv> {
    Some(Jv::Bool(v))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let sp = a("spaceId")?;
    let sp = sp.as_ref();
    match op {
        "loadRoomTasks" => Ok(Some(Jv::Arr(list(r, &tasks_key(sp))))),
        "getRoomTask" => {
            let id = a("taskId")?;
            let all = list(r, &tasks_key(sp));
            Ok(find_at(&all, "id", id.as_ref())?.map(|i| all[i].clone()))
        }
        "roomTaskOccurrenceId" => occurrence_id(a("task")?.as_ref()),
        "isRoomTaskTombstoned" => Ok(b(tombstoned(r, sp, a("taskId")?.as_ref()))),
        "loadRoomTaskComments" => Ok(Some(Jv::Arr(list(r, &comments_key(sp))))),
        "roomTaskReminderItems" => {
            let me = a("me")?;
            Ok(Some(reminder_items(r, sp, me.as_ref())?))
        }
        "roomEventReminderItems" => {
            let me = a("me")?;
            Ok(Some(event_reminder_items(r, sp, me.as_ref())?))
        }
        "createAllowed" => {
            let (user, child) = (a("userId")?, a("child")?);
            Ok(b(create_allowed(r, sp, user.as_ref(), truthy(child.as_ref()))?))
        }
        "roomTaskMe" => Ok(Some(me_in(r, sp, a("me")?.as_ref())?)),
        "loadRoomMemberIds" => Ok(Some(Jv::Arr(member_ids(r, sp)?))),
        "roomTaskFanOut" => Ok(Some(fan_out(r, sp, a("task")?.as_ref())?)),
        "saveRoomTasks" => {
            let t = a("tasks")?;
            Ok(b(place(r, &tasks_key(sp), &t.map_or_else(|| "null".into(), |v| v.text()))))
        }
        "saveRoomTaskComments" => {
            let c = a("comments")?;
            Ok(b(place(r, &comments_key(sp), &c.map_or_else(|| "null".into(), |v| v.text()))))
        }
        "addRoomTask" => {
            let (input, id) = (a("input")?, a("id")?);
            Ok(Some(add(r, sp, input.as_ref(), id.unwrap_or(Jv::Null))?))
        }
        "completeRoomTaskOccurrence" => {
            let id = a("taskId")?;
            complete(r, sp, id.as_ref())
        }
        "updateRoomTask" => {
            let (id, patch) = (a("taskId")?, a("patch")?);
            let patch = Patch::of(patch)?;
            update(r, sp, id.as_ref(), &patch)
        }
        "removeRoomTask" => {
            let (id, at) = (a("taskId")?, a("deletedAt")?);
            let at = at.filter(|v| !matches!(v, Jv::Null));
            remove(r, sp, id.as_ref(), at)?;
            Ok(None)
        }
        "applyIncomingRoomTask" => {
            let (raw, sender, me) = (a("raw")?, a("senderId")?, a("me")?);
            Ok(b(apply(r, sp, raw.as_ref(), sender.as_ref(), me.as_ref())?))
        }
        "takeOwnRoomTask" => {
            let (raw, me) = (a("raw")?, a("me")?);
            Ok(b(take_own(r, sp, raw.as_ref(), me.as_ref())?))
        }
        "takeOwnRoomTaskComment" => {
            let raw = a("raw")?;
            Ok(b(take_comment(r, sp, raw.as_ref(), false)?))
        }
        "dropRoomTaskCopy" => {
            let (id, at) = (a("taskId")?, a("updatedAt")?);
            Ok(b(drop_own(r, sp, id.as_ref(), at.as_ref())?))
        }
        "applyIncomingRoomTaskRemove" => {
            let (id, at, sender) = (a("taskId")?, a("removedAt")?, a("senderId")?);
            Ok(b(apply_remove(r, sp, id.as_ref(), at.as_ref(), sender.as_ref())?))
        }
        "addRoomTaskComment" => {
            let (input, id) = (a("input")?, a("id")?);
            Ok(Some(add_comment(r, sp, input.as_ref(), id.unwrap_or(Jv::Null))?))
        }
        "applyIncomingRoomTaskComment" => {
            let (raw, sender) = (a("raw")?, a("senderId")?);
            Ok(b(apply_comment(r, sp, raw.as_ref(), sender.as_ref())?))
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
