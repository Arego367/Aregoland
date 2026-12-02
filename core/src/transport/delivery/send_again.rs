//! „Erneut senden" and „Nicht mehr senden" (0.1.68, 2754/2755/2786e/3644/
//! 4219, 4454aa; card 0's part `delivery`, card 0 0.134.8). TS counterpart:
//! `src/app/lib/sending-resend.ts`.
//!
//! Which waiting things a tap reaches — the platform does the reaching (a new
//! deadline, the parked text, the flush, the invitation):
//!
//! * a chat sending: its text orders and its files — not those into a group
//!   whose membership ended (2786e);
//! * a text whose ended order already left the queue (3644): parked anew from
//!   the message itself, only my own plain text (no medium, no file), not into
//!   a group I left, to exactly the targets whose order left; 5743 the same
//!   for my own file whose ended order left, while its bytes are still on
//!   this device (the platform says so: [`Found::file`]);
//! * the row above the group list: every ended entry of the group (not once I
//!   left it); „Nicht mehr senden" there: every ended entry; at the invitation
//!   row only the group's invitation (`group_announce`); at a circle object:
//!   exactly its own entries, not into a group I left;
//! * a task's or a list's line: its own orders of the kinds the line folds,
//!   only while they still fit the members ([`super::sending_read::fits_members`]);
//!   and the members whose invitation or state already left the queue ended,
//!   who get the object anew.

use super::ledger::{ended_targets_of, Record};
use super::sending_read::fits_members;

/// A waiting chat order or file.
#[derive(Debug, Clone)]
pub struct ChatItem {
    /// Its receipt (an order) or message id (a file).
    pub msg: String,
    /// The group it goes into (`order.groupId` / `file.groupId` when a non-empty text).
    pub group: Option<String>,
}

fn into_left_group(group: &Option<String>, ended: &dyn Fn(&str) -> bool) -> bool {
    group.as_deref().is_some_and(|g| !g.is_empty() && ended(g))
}

/// The orders and files (by place) a chat sending's „Erneut senden" reaches.
pub fn chat(msg: &str, orders: &[ChatItem], files: &[ChatItem], ended: &dyn Fn(&str) -> bool) -> (Vec<usize>, Vec<usize>) {
    if msg.is_empty() {
        return (vec![], vec![]);
    }
    let pick = |items: &[ChatItem]| (0..items.len()).filter(|&i| items[i].msg == msg && !into_left_group(&items[i].group, ended)).collect();
    (pick(orders), pick(files))
}

/// The message in the history the left text would be parked from.
#[derive(Debug, Clone)]
pub struct Found {
    pub mine: bool,
    pub plain_text: bool,
    /// 5743: a file (or a medium) whose bytes are still on this device — it
    /// can be parked anew from the media store like a text from the history.
    pub file: bool,
    /// The group chat it stands in.
    pub group: Option<String>,
}

/// The targets a left text (or a left file whose bytes are here) is parked anew for, or none.
pub fn left_text(record: Option<&Record>, found: Option<&Found>, ended: &dyn Fn(&str) -> bool) -> Vec<String> {
    let targets = ended_targets_of(record);
    let Some(f) = found else { return vec![] };
    if targets.is_empty() || !f.mine || !(f.plain_text || f.file) || into_left_group(&f.group, ended) {
        return vec![];
    }
    targets
}

/// One waiting circle entry as a pick sees it.
#[derive(Debug, Clone)]
pub struct CircleItem {
    pub group: Option<String>,
    pub key: String,
    /// An invitation's `evt.action` and `evt.groupId`.
    pub evt_action: Option<String>,
    pub evt_group: Option<String>,
}

/// Which circle entries a tap picks (the platform reopens or drops the ended ones of them).
#[derive(Debug, Clone)]
pub enum CirclePick {
    /// „Erneut senden" at the group row.
    Group(String),
    /// „Nicht mehr senden" at the group row.
    GiveUpGroup(String),
    /// „Nicht mehr senden" at the invitation row.
    GiveUpInvite(String),
    /// „Erneut senden" at a circle object: its kind and its id.
    Object { object: String, id: String },
}

/// Whether a tap reaches anything at all (an empty group, a group I left).
pub fn circle_open(pick: &CirclePick, ended: &dyn Fn(&str) -> bool) -> bool {
    match pick {
        CirclePick::Group(g) => !g.is_empty() && !ended(g),
        CirclePick::GiveUpGroup(g) | CirclePick::GiveUpInvite(g) => !g.is_empty(),
        CirclePick::Object { id, .. } => !id.is_empty(),
    }
}

/// Does this tap pick this entry?
pub fn circle_picks(pick: &CirclePick, e: &CircleItem, ended: &dyn Fn(&str) -> bool) -> bool {
    match pick {
        CirclePick::Group(g) | CirclePick::GiveUpGroup(g) => e.group.as_deref() == Some(g),
        CirclePick::GiveUpInvite(g) => e.evt_action.as_deref() == Some("group_announce") && e.evt_group.as_deref() == Some(g) && e.group.as_deref().is_none_or(|x| x == g),
        // `circleSending(object, id)`: the Sendung's own key
        CirclePick::Object { object, id } => e.key == format!("circle:{object}:{id}") && !into_left_group(&e.group, ended),
    }
}

/// A waiting task order.
#[derive(Debug, Clone)]
pub struct TaskOrder {
    pub target: String,
    pub kind: Option<String>,
    pub task: Option<String>,
    pub list: Option<String>,
}

fn line_kinds(object: &str) -> Option<[&'static str; 3]> {
    match object {
        "task" => Some(["task_invite", "task_status_update", "task_invite_revoke"]),
        "task-list" => Some(["task_list_invite", "task_list_item_status", "task_list_invite_revoke"]),
        _ => None,
    }
}

/// The task orders (by place) a line's „Erneut senden" reopens.
pub fn task(object: &str, id: &str, orders: &[TaskOrder], members: &[String], same: &dyn Fn(&str, &str) -> bool) -> Option<Vec<usize>> {
    let kinds = line_kinds(object)?;
    if id.is_empty() {
        return Some(vec![]);
    }
    Some(
        (0..orders.len())
            .filter(|&i| {
                let o = &orders[i];
                let names = if object == "task" { o.task.as_deref() } else { o.list.as_deref() };
                names == Some(id)
                    && o.kind.as_deref().is_some_and(|k| kinds.contains(&k))
                    && fits_members(object, o.kind.as_deref(), &o.target, members, same) == Some(true)
            })
            .collect(),
    )
}

/// The members whose invitation or state of the object left the queue ended — who get it anew.
pub fn task_left(records: &[Option<Record>], members: &[String], same: &dyn Fn(&str, &str) -> bool) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for r in records {
        for t in ended_targets_of(r.as_ref()) {
            if members.iter().any(|m| *m == t || same(m, &t)) && !out.contains(&t) {
                out.push(t);
            }
        }
    }
    out
}
