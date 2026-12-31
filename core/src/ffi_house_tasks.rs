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

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, object, Host};
use crate::ffi_house_line::{host, part, text, truthy, HouseSide};
use crate::jsv::jv::{lossy, Jv};

/// `WAITING_COMMENT_MS`, `WAITING_COMMENT_MAX`.
const WAITING_MS: f64 = 2.0 * 60_000.0;
const WAITING_MAX: usize = 300;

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

    fn task_do(&mut self, space: &str, me: &str, press: &Map<String, Value>) -> Result<(Value, Out), CoreFault> {
        let me = self.task_me(space, me)?;
        let mut out = Out::default();
        let id = Jv::from_value(&press.get("task").cloned().unwrap_or(Value::Null));
        let words = press.get("text").and_then(Value::as_str).unwrap_or_default();
        let fresh = text(press.get("id").unwrap_or(&Value::Null));
        // Without an id every other member would refuse what is new here.
        if matches!(press.get("do").and_then(Value::as_str), Some("add" | "comment")) && !press.get("id").and_then(Value::as_str).is_some_and(|id| !id.is_empty()) {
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
            // 1172b: a series moves on to its next day.
            "done" => {
                let done = self.task_act(space, "completeRoomTaskOccurrence", &[("taskId", json!(id.text()))])?;
                if let Some(task) = done.as_ref().and_then(|d| d.get("task")).filter(|t| t.truthy()).cloned() {
                    self.task_changed(space, &me, &task, &mut out)?;
                    kept = part(task.get("id"));
                }
            }
            "comment" => self.task_commented(space, &me, &id, words, fresh, &mut out)?,
            // 4894: a task goes with its sub-tasks.
            "remove" => {
                let all = self.crossed("loadRoomTasks", &[("spaceId", text(&json!(space)))])?;
                let below = list(all.as_ref()).iter().filter(|t| t.get("parentTaskId") == Some(&id)).filter_map(|t| t.get("id").cloned());
                let everyone = self.everyone(space)?;
                for id in std::iter::once(id.clone()).chain(below.collect::<Vec<_>>()) {
                    let at = Jv::s(&crate::transport::sync::json::iso(self.now()));
                    self.task_act(space, "removeRoomTask", &[("taskId", json!(id.text())), ("deletedAt", json!(at.text()))])?;
                    self.to_nodes(space, obj(vec![("op", Jv::s("remove")), ("taskId", id.clone()), ("removedAt", at.clone())]), &mut out)?;
                    let msg = obj(vec![("_t", Jv::s("room_task_remove")), ("spaceId", Jv::s(space)), ("taskId", id.clone()), ("removedAt", at)]);
                    self.push_send(space, &me, msg, Some(&id), None, &everyone, &mut out);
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

/// A text that says something.
fn word(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    }
}

impl Host<'_> {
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
        Ok(json!({ "open": open, "total": rows.len(), "create": create == json!(true), "tasks": rows }))
    }
}

#[uniffi::export]
impl AppCore {
    /// The tab „Aufgaben" of a house: `{open, total, create, tasks: [{id,
    /// title, under, series, due, status, people, mine, creator, confirms,
    /// reported, photos, comments: [{id, author, at, text}]}]}`, null without
    /// the house. `people` and `author` are ids; `child` = this is a child account.
    pub fn house_tasks_page(&self, space_id: String, me: String, child: bool, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).tasks_page(&space_id, &me, child)?.to_string())
    }

    /// One press on a house's tasks: `{do, task?, …}` as JSON text — `add`
    /// (`input`: JSON text, `id`), `change` (`patch`: `[[name, JSON text |
    /// null]…]`), `done`, `comment` (`text`, `id`), `remove`. `me` is this device.
    /// The answer: `{task, sends: [{item, to}…], nodes: [message…]}`; `task` is
    /// the changed task's id, null when nothing changed.
    pub fn house_task_do(&self, space_id: String, press: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let press = object(&press, "the press")?;
        let (task, out) = host(self, None, side.as_ref()).task_do(&space_id, &me, &press)?;
        // The answer keeps the messages' members in their order.
        let task = task.as_str().and_then(Jv::parse).unwrap_or(Jv::Null);
        Ok(obj(vec![("task", task), ("sends", Jv::Arr(out.sends)), ("nodes", Jv::Arr(out.nodes))]).text())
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
