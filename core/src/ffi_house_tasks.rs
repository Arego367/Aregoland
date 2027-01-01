//! A house's tasks between its members, for the native apps (card 6 6.34,
//! 6.34a „Native"). The web's `RoomTaskManagerSection.tsx` (what a press
//! does), `room-tasks.ts` (`fanOutRoomTaskUpsert`), `room-task-devices.ts`
//! (`roomTaskTargets`) and `node-room-tasks.ts`; no rule is decided here, each
//! is card 6's by its name.
//!
//! * [`AppCore::house_task_do`] — one press: the change is stored, and the
//!   answer names what goes to whom: `sends` over the members' 1:1 lines, each
//!   with its receipts and its Nest like any packet, `nodes` to the house's
//!   nodes ([`AppCore::house_node_send`]).
//! * [`AppCore::house_task_taken`] — a member's packet.
//! * [`AppCore::house_tasks_from_node`] — what the node kept while this device
//!   was away. A comment whose task has not come yet waits two minutes for it,
//!   in memory.
//!
//! * [`AppCore::house_tasks_page`] — the tab „Aufgaben" as rows.
//!
//! My own other devices are in no sending: they get the change over the
//! account's sync.
//!
//! List, time block and „Wartet auf …" of a house's task are this device's
//! own (`RoomTaskOwn`, 4894u): kept beside the task, in no message.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::cards::day::task_editor;
use crate::doors::LocalKey;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, object, Host};
use crate::ffi_house_line::{host, part, text, truthy, HouseSide};
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::Card;

/// `WAITING_COMMENT_MS`, `WAITING_COMMENT_MAX`.
const WAITING_MS: f64 = 2.0 * 60_000.0;
const WAITING_MAX: usize = 300;

/// `ownKeyOf`: one map per house, task id → its own choices.
const OWN: &str = "aregoland_room_task_own_";

/// What the page shows of a house's task as it is stored.
const SHOWN: [&str; 14] = [
    "id", "title", "description", "dueDate", "recurrence", "reminders", "priority", "color", "requiresApproval", "photos",
    "parentTaskId", "createdAt", "rewardPoints", "visibleToAll",
];

struct Waiting {
    comment: Jv,
    author: Jv,
    at: f64,
}

static WAITING: Mutex<Option<HashMap<String, Vec<Waiting>>>> = Mutex::new(None);

fn obj(pairs: Vec<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn list(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

/// What a change sends.
#[derive(Default)]
struct Out {
    sends: Vec<Jv>,
    nodes: Vec<Jv>,
    /// `{container, ids, to}`: the saved task's photos and who gets it whole.
    photos: Option<Jv>,
    /// Photos the press took off a task.
    let_go: Vec<Jv>,
    /// The occurrence of a series that was finished: the task keeps no trace
    /// of the day behind it, its points are booked by it (6.142).
    finished: Option<(Jv, Jv)>,
}

/// Who acts: the id the house knows me by, and every device of mine.
struct Me {
    id: Jv,
    ids: Vec<Jv>,
}

impl Host<'_> {
    fn task_me(&mut self, space: &str, me: &str) -> Result<Me, CoreFault> {
        let who = self.crossed("roomTaskMe", &[("spaceId", text(&json!(space))), ("me", text(&json!(me)))])?;
        let who = who.unwrap_or(Jv::Null);
        Ok(Me { id: who.get("id").cloned().unwrap_or_else(|| Jv::s(me)), ids: list(who.get("ids")).to_vec() })
    }

    fn task(&mut self, space: &str, id: &Jv) -> Result<Option<Jv>, CoreFault> {
        self.crossed("getRoomTask", &[("spaceId", text(&json!(space))), ("taskId", json!(id.text()))])
    }

    /// One writer of the house's tasks, its answer with the members in their order.
    fn task_act(&mut self, space: &str, op: &str, args: &[(&str, Value)]) -> Result<Option<Jv>, CoreFault> {
        let mut m = vec![("spaceId", text(&json!(space)))];
        m.extend(args.iter().cloned());
        self.crossed_act(op, &m)
    }

    fn to_nodes(&mut self, space: &str, change: Jv, out: &mut Out) -> Result<(), CoreFault> {
        if let Some(m) = self.crossed("nodeRoomTaskMessage", &[("spaceId", text(&json!(space))), ("change", json!(change.text()))])? {
            out.nodes.push(m);
        }
        Ok(())
    }

    /// `fanOutRoomTaskUpsert`.
    fn task_changed(&mut self, space: &str, me: &Me, task: &Jv, out: &mut Out) -> Result<(), CoreFault> {
        self.to_nodes(space, obj(vec![("op", Jv::s("upsert")), ("task", task.clone())]), out)?;
        let sends = self.crossed("roomTaskFanOut", &[("spaceId", text(&json!(space))), ("task", json!(task.text()))])?;
        for s in list(sends.as_ref()) {
            let (hide, strip) = (s.get("hide").is_some_and(Jv::truthy), s.get("strip").is_some_and(Jv::truthy));
            let sent = if hide || strip {
                self.crossed("roomTaskSentCopy", &[("task", json!(task.text())), ("hide", json!(hide.to_string())), ("strip", json!(strip.to_string()))])?.unwrap_or(Jv::Null)
            } else {
                task.clone()
            };
            let msg = obj(vec![("_t", Jv::s("room_task_upsert")), ("spaceId", Jv::s(space)), ("task", sent)]);
            self.push_send(space, me, msg, task.get("id"), None, list(s.get("to")), out);
        }
        Ok(())
    }

    fn push_send(&self, space: &str, me: &Me, msg: Jv, task: Option<&Jv>, comment: Option<&Jv>, to: &[Jv], out: &mut Out) {
        let to: Vec<Jv> = to.iter().filter(|id| !me.ids.contains(id)).cloned().collect();
        if to.is_empty() {
            return;
        }
        let mut item = vec![("kind", msg.get("_t").cloned().unwrap_or(Jv::Null)), ("spaceId", Jv::s(space)), ("taskId", task.cloned().unwrap_or(Jv::Null))];
        if let Some(c) = comment {
            item.push(("commentId", c.clone()));
        }
        item.push(("msg", msg));
        out.sends.push(obj(vec![("item", obj(item)), ("to", Jv::Arr(to))]));
    }

    fn everyone(&mut self, space: &str) -> Result<Vec<Jv>, CoreFault> {
        Ok(list(self.crossed("loadRoomMemberIds", &[("spaceId", text(&json!(space)))])?.as_ref()).to_vec())
    }

    fn task_commented(&mut self, space: &str, me: &Me, task: &Jv, words: &str, id: Value, out: &mut Out) -> Result<(), CoreFault> {
        if words.trim().is_empty() {
            return Ok(());
        }
        let input = obj(vec![("roomTaskId", task.clone()), ("authorId", me.id.clone()), ("text", Jv::s(words.trim()))]);
        let Some(comment) = self.task_act(space, "addRoomTaskComment", &[("input", json!(input.text())), ("id", id)])? else { return Ok(()) };
        self.to_nodes(space, obj(vec![("op", Jv::s("comment")), ("comment", comment.clone())]), out)?;
        let msg = obj(vec![("_t", Jv::s("room_task_comment")), ("spaceId", Jv::s(space)), ("comment", comment.clone())]);
        let all = self.everyone(space)?;
        self.push_send(space, me, msg, Some(task), comment.get("id"), &all, out);
        Ok(())
    }

    /// `sendHousePhotos`: a kept photo goes again, somebody added since needs it as well.
    fn photos_out(&mut self, space: &str, device: &str, task: &Jv, ids: Vec<Jv>) -> Result<Option<Jv>, CoreFault> {
        if ids.is_empty() {
            return Ok(None);
        }
        let container = self.crossed("roomTaskPhotoContainer", &[("spaceId", text(&json!(space))), ("taskId", part(task.get("id")))])?.unwrap_or(Jv::Null);
        let to = self.crossed("roomTaskFullRecipients", &[("spaceId", text(&json!(space))), ("task", json!(task.text()))])?;
        let to = list(to.as_ref()).iter().filter(|t| **t != Jv::s(device)).cloned().collect();
        Ok(Some(obj(vec![("container", container), ("ids", Jv::Arr(ids)), ("to", Jv::Arr(to))])))
    }

    /// Every photo a task of a house here names.
    fn named_photos(&mut self) -> Result<Vec<String>, CoreFault> {
        let mut out = Vec::new();
        for house in crate::ffi_house::items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?) {
            let Some(id) = word(house.get("id")) else { continue };
            let tasks = self.crossed("loadRoomTasks", &[("spaceId", text(&json!(id)))])?;
            out.extend(list(tasks.as_ref()).iter().flat_map(photo_ids).filter_map(|p| word(Some(&p))));
        }
        Ok(out)
    }

    /// Whose photos the container `room~<house>~<task>` takes; None = it is no such container, null = the task is not here.
    fn photo_senders(&mut self, container: &str) -> Result<Option<Jv>, CoreFault> {
        let Some(at) = self.crossed("parseRoomTaskPhotoContainer", &[("id", text(&json!(container)))])?.filter(Jv::truthy) else { return Ok(None) };
        let (Some(space), Some(id)) = (word(at.get("spaceId")), at.get("taskId").cloned()) else { return Ok(None) };
        let Some(task) = self.task(&space, &id)?.filter(Jv::truthy) else { return Ok(Some(Jv::Null)) };
        Ok(Some(self.crossed("roomTaskPhotoSenders", &[("spaceId", text(&json!(space))), ("task", json!(task.text()))])?.unwrap_or(Jv::Null)))
    }

    fn task_do(&mut self, space: &str, me: &str, press: &Map<String, Value>) -> Result<(Value, Out), CoreFault> {
        let device = me;
        let me = self.task_me(space, me)?;
        let mut out = Out::default();
        let id = Jv::from_value(&press.get("task").cloned().unwrap_or(Value::Null));
        let words = press.get("text").and_then(Value::as_str).unwrap_or_default();
        let fresh = text(press.get("id").unwrap_or(&Value::Null));
        // Without an id every other member would refuse what is new here.
        if matches!(press.get("do").and_then(Value::as_str), Some("add" | "add-sub" | "comment")) && !press.get("id").and_then(Value::as_str).is_some_and(|id| !id.is_empty()) {
            return Err(bad("something new without its id"));
        }
        let mut kept = Value::Null;
        match press.get("do").and_then(Value::as_str).unwrap_or_default() {
            // The editor's answer: `input` as `RoomTaskInput`, created in my name.
            "add" => {
                let Some(Jv::Obj(mut input)) = press.get("input").and_then(Value::as_str).and_then(Jv::parse) else { return Err(bad("a new task without its fields")) };
                input.set("createdBy", me.id.clone());
                if let Some(task) = self.task_act(space, "addRoomTask", &[("input", json!(Jv::Obj(input).text())), ("id", fresh)])? {
                    self.task_changed(space, &me, &task, &mut out)?;
                    kept = part(task.get("id"));
                }
            }
            // `patch`: the members that change as `[[name, JSON text | null]…]`, null = taken away.
            "change" => {
                let patch = json!({ "entries": press.get("patch").cloned().unwrap_or(json!([])) });
                if let Some(task) = self.task_act(space, "updateRoomTask", &[("taskId", json!(id.text())), ("patch", text(&patch))])? {
                    self.task_changed(space, &me, &task, &mut out)?;
                    kept = part(task.get("id"));
                }
            }
            // `form`: the page „Neue Aufgabe" as it stands; `task`: the one it changes, none = a new one named `id`.
            "save" => {
                let form = press.get("form").unwrap_or(&Value::Null);
                let fields = self.task_fields(space, &me, form)?;
                let had = if id.truthy() { self.task(space, &id)?.map(|t| photo_ids(&t)).unwrap_or_default() } else { Vec::new() };
                let saved = if id.truthy() {
                    let entries: Vec<Value> = fields.iter().map(|(k, v)| json!([k, v.as_ref().map(Jv::text)])).collect();
                    self.task_act(space, "updateRoomTask", &[("taskId", json!(id.text())), ("patch", text(&json!({ "entries": entries })))])?
                } else {
                    if !press.get("id").and_then(Value::as_str).is_some_and(|id| !id.is_empty()) {
                        return Err(bad("something new without its id"));
                    }
                    let given = fields.into_iter().filter_map(|(k, v)| Some((k, v?))).collect();
                    self.new_task(space, &me, given, fresh)?
                };
                if let Some(task) = saved {
                    self.task_changed(space, &me, &task, &mut out)?;
                    let ids = photo_ids(&task);
                    out.let_go = had.into_iter().filter(|id| !ids.contains(id)).collect();
                    out.photos = self.photos_out(space, device, &task, ids)?;
                    if let (Some(at), true) = (word(task.get("id")), form["own"].is_object()) {
                        self.keep_own(space, &at, &form["own"])?;
                    }
                    kept = part(task.get("id"));
                }
            }
            // 4894: a sub-task has its task's people and visibility; one level only.
            "add-sub" => {
                let parent = self.task(space, &id)?.filter(|p| !yes(p.get("parentTaskId")));
                if let (Some(parent), false) = (parent, words.trim().is_empty()) {
                    let given = vec![
                        ("title", Jv::s(words.trim())),
                        ("assignedTo", Jv::Arr(list(parent.get("assignedTo")).to_vec())),
                        ("parentTaskId", id.clone()),
                        ("visibleToAll", Jv::Bool(parent.get("visibleToAll") != Some(&Jv::Bool(false)))),
                    ];
                    if let Some(task) = self.new_task(space, &me, given, fresh)? {
                        self.task_changed(space, &me, &task, &mut out)?;
                        kept = part(task.get("id"));
                    }
                }
            }
            // 1172b: a series moves on to its next day.
            "done" => {
                let day = self.task(space, &id)?.and_then(|t| t.get("dueDate").cloned()).filter(Jv::truthy);
                let done = self.task_act(space, "completeRoomTaskOccurrence", &[("taskId", json!(id.text()))])?;
                if done.as_ref().and_then(|d| d.get("advanced")).is_some_and(Jv::truthy) {
                    out.finished = day.map(|d| (id.clone(), d));
                }
                if let Some(task) = done.as_ref().and_then(|d| d.get("task")).filter(|t| t.truthy()).cloned() {
                    self.task_changed(space, &me, &task, &mut out)?;
                    kept = part(task.get("id"));
                }
            }
            "comment" => self.task_commented(space, &me, &id, words, fresh, &mut out)?,
            // 4894: a task goes with its sub-tasks.
            "remove" => {
                let all = self.crossed("loadRoomTasks", &[("spaceId", text(&json!(space)))])?;
                let goes = |t: &&Jv| t.get("id") == Some(&id) || t.get("parentTaskId") == Some(&id);
                out.let_go = list(all.as_ref()).iter().filter(goes).flat_map(photo_ids).collect();
                let below = list(all.as_ref()).iter().filter(|t| t.get("parentTaskId") == Some(&id)).filter_map(|t| t.get("id").cloned());
                let everyone = self.everyone(space)?;
                for id in std::iter::once(id.clone()).chain(below.collect::<Vec<_>>()) {
                    let at = Jv::s(&crate::transport::sync::json::iso(self.now()));
                    self.task_act(space, "removeRoomTask", &[("taskId", json!(id.text())), ("deletedAt", json!(at.text()))])?;
                    self.to_nodes(space, obj(vec![("op", Jv::s("remove")), ("taskId", id.clone()), ("removedAt", at.clone())]), &mut out)?;
                    let msg = obj(vec![("_t", Jv::s("room_task_remove")), ("spaceId", Jv::s(space)), ("taskId", id.clone()), ("removedAt", at)]);
                    self.push_send(space, &me, msg, Some(&id), None, &everyone, &mut out);
                    if let Some(at) = word(Some(&id)) {
                        self.keep_own(space, &at, &Value::Null)?;
                    }
                }
            }
            // `template`: the one that changes, none = a new one; `form`: what was typed.
            "template-save" => {
                let at = press.get("template").filter(|t| t.is_string()).cloned();
                let fields = template_fields(press.get("form").unwrap_or(&Value::Null)).ok_or_else(|| bad("a template without a name or a task"))?;
                let saved = match &at {
                    Some(t) => {
                        let entries: Vec<Value> = ["name", "description", "items"].iter().map(|k| json!([k, part(fields.get(k)).as_str()])).collect();
                        self.task_act(space, "updateTemplate", &[("templateId", text(t)), ("patch", text(&json!({ "entries": entries })))])?
                    }
                    None => {
                        let Jv::Obj(mut input) = fields else { return Err(bad("a template without its fields")) };
                        input.set("createdBy", me.id.clone());
                        self.task_act(space, "createTemplate", &[("input", json!(Jv::Obj(input).text())), ("id", text(&json!(new_id()?)))])?
                    }
                };
                kept = saved.as_ref().map_or(Value::Null, |t| part(t.get("id")));
            }
            "template-remove" => {
                self.task_act(space, "deleteTemplate", &[("templateId", text(press.get("template").unwrap_or(&Value::Null)))])?;
            }
            // `anchor`: the day the days count from; `people`: who gets each task, in the template's order.
            "template-apply" => {
                let chosen: Map<String, Value> = press.get("people").and_then(Value::as_array).into_iter().flatten().enumerate().map(|(i, p)| (i.to_string(), p.clone())).collect();
                let options = json!({ "anchorDate": press.get("anchor"), "assigneeOverrides": chosen, "createdBy": me.id.to_value() });
                let made = self.task_act(space, "instantiateTemplate", &[("templateId", text(press.get("template").unwrap_or(&Value::Null))), ("options", text(&options))])?;
                for task in list(made.as_ref().and_then(|m| m.get("tasks"))) {
                    self.task_changed(space, &me, task, &mut out)?;
                    kept = part(task.get("id"));
                }
            }
            other => return Err(bad(format!("no press {other:?} on a house's task"))),
        }
        Ok((kept, out))
    }

    fn tasks_from_node(&mut self, space: &str, me: &str, message: &str) -> Result<(usize, usize), CoreFault> {
        let founder = self.house(&json!(space))?.and_then(|h| h.get("founderId").filter(|f| f.truthy()).cloned());
        let Some(founder) = founder else { return Ok((0, 0)) };
        if !truthy(&self.roles("isSpaceMemberDevice", &[("spaceId", text(&json!(space))), ("deviceId", text(&json!(me)))])?) {
            return Ok((0, 0));
        }
        let lists = self.crossed("nodeRoomTaskLists", &[("msg", json!(message))])?.unwrap_or(Jv::Null);
        // The node checked the change's own sender: it stands for the founder.
        let (by, mine) = (json!(founder.text()), text(&json!(me)));
        let mut n = 0;
        let yes = |v: Option<Jv>| usize::from(v == Some(Jv::Bool(true)));
        for r in list(lists.get("removed")) {
            let args = [("taskId", part(r.get("id"))), ("removedAt", part(r.get("removedAt"))), ("senderId", by.clone())];
            n += yes(self.task_act(space, "applyIncomingRoomTaskRemove", &args)?);
        }
        for t in list(lists.get("tasks")) {
            n += yes(self.task_act(space, "applyIncomingRoomTask", &[("raw", json!(t.text())), ("senderId", by.clone()), ("me", mine.clone())])?);
        }
        let now = self.now() as f64;
        let mut all = WAITING.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new).remove(space).unwrap_or_default();
        all.retain(|w| now - w.at < WAITING_MS);
        for c in list(lists.get("comments")) {
            all.push(Waiting { comment: c.get("comment").cloned().unwrap_or(Jv::Null), author: c.get("authorId").cloned().unwrap_or(Jv::Null), at: now });
        }
        let mut still = Vec::new();
        for w in all {
            let task = w.comment.get("roomTaskId").filter(|t| matches!(t, Jv::Str(_))).cloned();
            if let Some(id) = &task {
                if self.task(space, id)?.is_none() {
                    still.push(w);
                    continue;
                }
            }
            n += yes(self.task_act(space, "applyIncomingRoomTaskComment", &[("raw", json!(w.comment.text())), ("senderId", json!(w.author.text()))])?);
        }
        let waits = still.len();
        if waits > 0 {
            let from = waits.saturating_sub(WAITING_MAX);
            WAITING.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new).insert(space.into(), still.split_off(from));
        }
        Ok((n, waits))
    }
}

fn yes(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// The photos a task carries, by their ids.
fn photo_ids(task: &Jv) -> Vec<Jv> {
    list(task.get("photos")).iter().filter_map(|p| p.get("attachmentId")).filter(|id| id.truthy()).cloned().collect()
}

fn new_id() -> Result<String, CoreFault> {
    crate::formats::device_sync::random_uuid().map_err(|e| bad(e.to_string()))
}

/// `itemsFromForm` and the form's name: every text trimmed, a task without a
/// title left out. None without a name or without a task.
fn template_fields(form: &Value) -> Option<Jv> {
    let said = |v: &Value| v.as_str().map(str::trim).filter(|t| !t.is_empty()).map(Jv::s);
    let tasks: Vec<Jv> = form["items"]
        .as_array()?
        .iter()
        .filter_map(|i| {
            let mut one = vec![("title", said(&i["title"])?)];
            one.extend(said(&i["description"]).map(|d| ("description", d)));
            one.extend(i["days"].as_f64().map(|n| ("relativeDueDays", Jv::Num(n))));
            one.extend(said(&i["role"]).map(|r| ("defaultAssigneeRole", r)));
            one.extend(i["points"].as_f64().filter(|n| *n >= 0.0).map(|n| ("defaultRewardPoints", Jv::Num(n))));
            Some(obj(one))
        })
        .collect();
    if tasks.is_empty() {
        return None;
    }
    let mut fields = vec![("name", said(&form["name"])?)];
    fields.extend(said(&form["description"]).map(|d| ("description", d)));
    fields.push(("items", Jv::Arr(tasks)));
    Some(obj(fields))
}

/// A text that says something.
fn word(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    }
}

impl Host<'_> {
    /// A task of my own making. CEO 4698v: no proof is asked for any more, tags and guest visibility are not written.
    fn new_task(&mut self, space: &str, me: &Me, given: Vec<(&str, Jv)>, id: Value) -> Result<Option<Jv>, CoreFault> {
        let mut input = given;
        input.extend([
            ("proofRequired", Jv::Bool(false)),
            ("proofVisibility", Jv::s("requester_and_assignee")),
            ("tags", Jv::Arr(Vec::new())),
            ("createdBy", me.id.clone()),
        ]);
        self.task_act(space, "addRoomTask", &[("input", json!(obj(input).text())), ("id", id)])
    }

    /// What the page saves (`handleSave`, `houseTaskFields`), every member as
    /// it stands: one that is empty is cleared on the task (None). `form`:
    /// `{title, description, due, recurrence, rows, priority, color, approval,
    /// visible, people, withMe, points, photos, own}`; `own` stays here ([`Host::keep_own`]); `points` counts only where the house
    /// has points, else what the task carries stays.
    fn task_fields(&mut self, space: &str, me: &Me, form: &Value) -> Result<Vec<(&'static str, Option<Jv>)>, CoreFault> {
        let said = |k: &str| form[k].as_str().map(str::trim).filter(|t| !t.is_empty()).map(Jv::s);
        let title = said("title").ok_or_else(|| bad("a task without a title"))?;
        let due = said("due");
        let rows = Jv::from_value(&form["rows"]);
        let rules = task_editor::saved_rules(Some(&rows).filter(|r| r.truthy()), due.is_some()).map_err(|e| bad(e.to_string()))?;
        let mut people: Vec<Jv> = form["people"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|p| !p.is_empty()).map(Jv::s).filter(|p| !me.ids.contains(p)).collect();
        // „Erledigung muss ich bestätigen" stands only with somebody else.
        let approval = form["approval"] == json!(true) && !people.is_empty();
        if !people.is_empty() && form["withMe"] != json!(false) {
            people.push(me.id.clone());
        }
        let mut fields = vec![
            ("title", Some(title)),
            ("description", said("description")),
            ("assignedTo", Some(Jv::Arr(people))),
            // Without a day nothing repeats.
            ("recurrence", said("recurrence").filter(|_| due.is_some())),
            ("dueDate", due),
            ("visibleToAll", Some(Jv::Bool(form["visible"] != json!(false)))),
            ("reminders", rules.get("reminders").filter(|r| matches!(r, Jv::Arr(_))).cloned()),
            ("priority", form["priority"].as_f64().map(Jv::Num)),
            ("color", said("color")),
            ("requiresApproval", approval.then_some(Jv::Bool(true))),
        ];
        // `taskPhotoRefs`: the references only.
        if let Some(photos) = form["photos"].as_array() {
            let refs: Vec<Jv> = photos
                .iter()
                .filter_map(|p| Some(obj(vec![("attachmentId", Jv::s(p["attachmentId"].as_str().filter(|i| !i.is_empty())?)), ("mime", Jv::s(p["mime"].as_str()?))])))
                .collect();
            fields.push(("photos", (!refs.is_empty()).then_some(Jv::Arr(refs))));
        }
        if self.house_points(space)?.is_number() {
            fields.push(("rewardPoints", form["points"].as_f64().filter(|n| *n >= 0.0).map(Jv::Num)));
        }
        Ok(fields)
    }

    /// `loadRoomTaskOwn(spaceId)`.
    fn own_choices(&self, space: &str) -> Result<crate::js::JsObject<Jv>, CoreFault> {
        Ok(match self.stored(&format!("{OWN}{space}"))?.as_deref().and_then(Jv::parse) {
            Some(Jv::Obj(all)) => all,
            _ => Jv::obj(),
        })
    }

    /// `setRoomTaskOwn(spaceId, taskId, own)`: `{listId, timeBlockId, dependsOn}`; nothing in it = none kept.
    fn keep_own(&self, space: &str, task: &str, own: &Value) -> Result<(), CoreFault> {
        let mut all = self.own_choices(space)?;
        let mut kept = Vec::new();
        for k in ["listId", "timeBlockId"] {
            kept.extend(own[k].as_str().filter(|v| !v.is_empty()).map(|v| (k, Jv::s(v))));
        }
        kept.extend(own["dependsOn"].as_array().filter(|d| !d.is_empty()).map(|_| ("dependsOn", Jv::from_value(&own["dependsOn"]))));
        if kept.is_empty() {
            if all.get(task).is_none() {
                return Ok(());
            }
            all.remove(task);
        } else {
            all.set(task, obj(kept));
        }
        let Some(key) = LocalKey::known(&format!("{OWN}{space}")) else { return Ok(()) };
        if all.iter().next().is_none() {
            return Ok(self.core.store().remove(&key)?);
        }
        Ok(self.core.store().put(&key, Jv::Obj(all).text().as_bytes())?)
    }

    /// What the house gives per task (6.142), null without points.
    fn house_points(&mut self, space: &str) -> Result<Value, CoreFault> {
        let points = self.ask(Card::Circle, "points", json!({ "q": "system", "scope": format!("house:{space}") }))?;
        Ok(points["versions"].as_array().and_then(|v| v.last()).map(|v| v["task"].clone()).unwrap_or(Value::Null))
    }

    /// The house's tasks as the page of the Alltag knows a task (`asTask`),
    /// and whom one can be for: every member but me.
    fn task_editing(&mut self, space: &str, me: &str) -> Result<Jv, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(Jv::Null) };
        let who = self.task_me(space, me)?;
        let stored = self.crossed("loadRoomTasks", &[("spaceId", text(&json!(space)))])?;
        let own = self.own_choices(space)?;
        let tasks = list(stored.as_ref())
            .iter()
            .map(|t| {
                let ended = matches!(word(t.get("status")).as_deref(), Some("done" | "rejected"));
                let mut one: Vec<(&str, Jv)> = SHOWN.iter().filter_map(|k| Some((*k, t.get(k)?.clone()))).collect();
                if let Some(mine) = word(t.get("id")).and_then(|id| own.get(&id)) {
                    one.extend(["listId", "timeBlockId", "dependsOn"].iter().filter_map(|k| Some((*k, mine.get(k)?.clone()))));
                }
                one.push(("status", Jv::s(if ended { "done" } else { "open" })));
                one.push(("invitedBy", Jv::s(me)));
                // The page asks for this device.
                let people = list(t.get("assignedTo")).iter().map(|id| obj(vec![("deviceId", if who.ids.contains(id) { Jv::s(me) } else { id.clone() }), ("status", Jv::s("open"))]));
                one.push(("invitedMembers", Jv::Arr(people.collect())));
                obj(one)
            })
            .collect();
        let people = list(house.get("members")).iter().filter_map(|m| m.get("deviceId")).filter(|id| id.truthy() && !who.ids.contains(id)).cloned().collect();
        let name = house.get("name").filter(|n| n.truthy()).cloned().unwrap_or_else(|| Jv::s(space));
        let points = Jv::from_value(&self.house_points(space)?);
        Ok(obj(vec![("name", name), ("people", Jv::Arr(people)), ("points", points), ("tasks", Jv::Arr(tasks))]))
    }

    /// The list of `RoomTaskManagerSection.tsx`: a guest sees the public tasks only, the open ones
    /// stand first by their day, a sub-task right under its task.
    fn tasks_page(&mut self, space: &str, me: &str, child: bool) -> Result<Value, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(Value::Null) };
        let who = self.task_me(space, me)?;
        let guest = list(house.get("members")).iter().find(|m| m.get("deviceId") == Some(&who.id)).is_none_or(|m| word(m.get("role")).as_deref() == Some("guest"));
        let create = self.roles("createAllowed", &[("spaceId", text(&json!(space))), ("userId", text(&json!(me))), ("child", text(&json!(child)))])?;
        let stored = self.crossed("loadRoomTasks", &[("spaceId", text(&json!(space)))])?;
        let mut tasks: Vec<&Jv> = list(stored.as_ref()).iter().filter(|t| !guest || t.get("public") == Some(&Jv::Bool(true))).collect();
        let finished = |t: &Jv| matches!(word(t.get("status")).as_deref(), Some("done" | "rejected"));
        // No day stands behind every day.
        tasks.sort_by_cached_key(|t| (finished(t), word(t.get("dueDate")).unwrap_or_else(|| "\u{ffff}".into()), word(t.get("createdAt")).unwrap_or_default()));
        let open = tasks.iter().filter(|t| matches!(word(t.get("status")).as_deref(), Some("open" | "in_progress"))).count();
        let parent = |t: &Jv| t.get("parentTaskId").filter(|p| p.truthy() && tasks.iter().any(|x| x.get("id") == Some(p))).cloned();
        let mut order: Vec<(&Jv, bool)> = Vec::new();
        for t in tasks.iter().filter(|t| parent(t).is_none()) {
            order.push((t, false));
            order.extend(tasks.iter().filter(|c| parent(c).is_some_and(|p| Some(&p) == t.get("id"))).map(|c| (*c, true)));
        }
        let said = self.crossed("loadRoomTaskComments", &[("spaceId", text(&json!(space)))])?;
        let mine = |id: Option<&Jv>| id.is_some_and(|id| who.ids.contains(id));
        let rows: Vec<Value> = order
            .iter()
            .map(|(t, under)| {
                let people = list(t.get("assignedTo"));
                // The others first, me behind them.
                let names: Vec<String> = people.iter().filter(|p| !mine(Some(p))).chain(people.iter().filter(|p| mine(Some(p)))).filter_map(|p| word(Some(p))).collect();
                let creator = mine(t.get("createdBy"));
                let mut comments: Vec<&Jv> = list(said.as_ref()).iter().filter(|c| c.get("roomTaskId") == t.get("id")).collect();
                comments.sort_by_cached_key(|c| word(c.get("createdAt")).unwrap_or_default());
                json!({
                    "id": word(t.get("id")).unwrap_or_default(),
                    "title": word(t.get("title")).unwrap_or_default(),
                    "under": under,
                    "series": yes(t.get("recurrence")),
                    "due": word(t.get("dueDate")),
                    "status": word(t.get("status")).unwrap_or_else(|| "open".into()),
                    "people": names,
                    "mine": people.iter().any(|p| mine(Some(p))),
                    "creator": creator,
                    // 4894: where the creator confirms, an assignee's done is a report; doing it himself needs none.
                    "confirms": yes(t.get("requiresApproval")) && !creator,
                    "reported": yes(t.get("reportedAt")) && !finished(t),
                    "photos": list(t.get("photos")).iter().filter_map(|p| word(p.get("attachmentId"))).collect::<Vec<_>>(),
                    "comments": comments.iter().map(|c| json!({
                        "id": word(c.get("id")).unwrap_or_default(), "author": word(c.get("authorId")).unwrap_or_default(),
                        "at": word(c.get("createdAt")), "text": word(c.get("text")).unwrap_or_default(),
                    })).collect::<Vec<_>>(),
                })
            })
            .collect();
        let templates = self.templates(space, &house)?;
        Ok(json!({ "open": open, "total": rows.len(), "create": create == json!(true), "tasks": rows, "templates": templates }))
    }

    /// The templates (6.34g), and what their form and their window choose from:
    /// the roles, the members with theirs, what the house gives per task.
    fn templates(&mut self, space: &str, house: &Jv) -> Result<Value, CoreFault> {
        let stored = self.crossed("loadTemplatesForSpace", &[("spaceId", text(&json!(space)))])?;
        let num = |v: Option<&Jv>| match v {
            Some(Jv::Num(n)) if n.is_finite() => json!(*n as i64),
            _ => Value::Null,
        };
        let rows: Vec<Value> = list(stored.as_ref())
            .iter()
            .map(|t| {
                let tasks: Vec<Value> = list(t.get("items"))
                    .iter()
                    .map(|i| json!({
                        "title": word(i.get("title")).unwrap_or_default(), "description": word(i.get("description")).unwrap_or_default(),
                        "days": num(i.get("relativeDueDays")), "role": word(i.get("defaultAssigneeRole")).unwrap_or_default(), "points": num(i.get("defaultRewardPoints")),
                    }))
                    .collect();
                json!({ "id": word(t.get("id")).unwrap_or_default(), "name": word(t.get("name")).unwrap_or_default(), "description": word(t.get("description")).unwrap_or_default(), "items": tasks })
            })
            .collect();
        let mut roles: Vec<String> = ["founder", "admin", "guest"].map(String::from).to_vec();
        for r in list(house.get("customRoles")).iter().filter_map(|r| word(r.get("name"))) {
            if !roles.contains(&r) {
                roles.push(r);
            }
        }
        let members: Vec<Value> = list(house.get("members")).iter().filter_map(|m| Some(json!({ "id": word(m.get("deviceId"))?, "role": word(m.get("role")) }))).collect();
        let points = self.house_points(space)?;
        Ok(json!({ "list": rows, "roles": roles, "members": members, "points": points }))
    }
}

#[uniffi::export]
impl AppCore {
    /// The tab „Aufgaben" of a house: `{open, total, create, tasks: [{id,
    /// title, under, series, due, status, people, mine, creator, confirms,
    /// reported, photos, comments: [{id, author, at, text}]}], templates: {list:
    /// [{id, name, description, items: [{title, description, days, role,
    /// points}]}], roles, members: [{id, role}], points}}`, null without the house. `people` and `author` are ids; `child` = this is a child account.
    pub fn house_tasks_page(&self, space_id: String, me: String, child: bool, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).tasks_page(&space_id, &me, child)?.to_string())
    }

    /// What the page „Neue Aufgabe" needs for a house: `{name, people, points,
    /// tasks}` — the members' ids without me, the house's points per task (null
    /// = none), and its tasks in the shape card 5 `editing` takes as
    /// `allTasks`, with `rewardPoints` and `visibleToAll`. Null without the house.
    pub fn house_task_editing(&self, space_id: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).task_editing(&space_id, &me)?.text())
    }

    /// One press on a house's tasks: `{do, task?, …}` as JSON text — `save`
    /// (`form`: the page's fields, `id` for a new one), `add-sub` (`text`,
    /// `id`), `add` (`input`: JSON text, `id`), `change` (`patch`: `[[name, JSON text |
    /// null]…]`), `done`, `comment` (`text`, `id`), `remove`; for the templates
    /// `template-save` (`template?`, `form`), `template-remove` and
    /// `template-apply` (`anchor`, `people`: `[[id…]…]`). `me` is this device.
    /// The answer: `{task, sends: [{item, to}…], nodes: [message…], photos,
    /// letGo, finished}`; `task` is the changed task's id, null when nothing changed.
    /// `photos` (`{container, ids, to}` or null) go out after `sends`; `letGo`
    /// = the ids of the photos no longer on the task; `finished`: `{task, day}`
    /// of the series whose occurrence this finished, else null (its points:
    /// [`AppCore::house_points_finished`]).
    pub fn house_task_do(&self, space_id: String, press: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let press = object(&press, "the press")?;
        let (task, out) = host(self, None, side.as_ref()).task_do(&space_id, &me, &press)?;
        // The answer keeps the messages' members in their order.
        let task = task.as_str().and_then(Jv::parse).unwrap_or(Jv::Null);
        let finished = out.finished.map_or(Jv::Null, |(task, day)| obj(vec![("task", task), ("day", day)]));
        Ok(obj(vec![("task", task), ("sends", Jv::Arr(out.sends)), ("nodes", Jv::Arr(out.nodes)), ("photos", out.photos.unwrap_or(Jv::Null)), ("letGo", Jv::Arr(out.let_go)), ("finished", finished)]).text())
    }

    /// The ids of all photos the tasks of the houses here name: none of them is left over.
    pub fn house_task_photos(&self, side: Box<dyn HouseSide>) -> Result<Vec<String>, CoreFault> {
        host(self, None, side.as_ref()).named_photos()
    }

    /// Whose photos a house task's container (`room~<house>~<task>`) takes: a
    /// JSON list of device ids, `null` while the task is not here. None = another kind of container.
    pub fn house_photo_senders(&self, container: String, side: Box<dyn HouseSide>) -> Result<Option<String>, CoreFault> {
        Ok(host(self, None, side.as_ref()).photo_senders(&container)?.map(|s| s.text()))
    }

    /// A member's packet (`room_task_upsert`, `room_task_remove`,
    /// `room_task_comment`), `sender` the device its line proves: taken in, or
    /// refused for good by the house's rules.
    pub fn house_task_taken(&self, packet: String, sender: String, me: String, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        let op = match object(&packet, "the packet")?.get("_t").and_then(Value::as_str) {
            Some("room_task_upsert") => "handleRoomTaskUpsert",
            Some("room_task_remove") => "handleRoomTaskRemove",
            Some("room_task_comment") => "handleRoomTaskComment",
            _ => return Ok(false),
        };
        let mut args = vec![("msg", json!(packet)), ("sender", text(&json!(sender)))];
        if op == "handleRoomTaskUpsert" {
            args.push(("me", text(&json!(me))));
        }
        Ok(host(self, None, side.as_ref()).crossed_act(op, &args)? == Some(Jv::Bool(true)))
    }

    /// The node's `room_tasks` message: `{taken, waiting}` — how many changes
    /// were taken, how many comments wait for their task.
    pub fn house_tasks_from_node(&self, space_id: String, message: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let (taken, waiting) = host(self, None, side.as_ref()).tasks_from_node(&space_id, &me, &message)?;
        Ok(json!({ "taken": taken, "waiting": waiting }).to_string())
    }
}
