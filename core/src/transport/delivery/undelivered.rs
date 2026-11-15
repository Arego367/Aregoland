//! The rows of my sendings (4454bi; card 0's part `delivery`, card 0 0.1.68,
//! 0.134.8). TS counterpart: `src/app/lib/sending-read.ts`.
//!
//! * The 1:1 chats the Menschen list marks „Nicht zugestellt": a text or a
//!   file of mine whose order ended (or whose ended order already left the
//!   queue — the ledger's mark), only while it is the chat's newest message
//!   (4112); a task or list invitation of mine that did not reach the person
//!   of the chat, unless a message came since — theirs or mine.
//! * The declined invitations whose answer is still on its way or did not
//!   arrive (they stay visible until the answer is delivered).
//!
//! Only an ENDED order can make a sending not delivered, so only those are
//! looked at. The platform reads the stores (the queue's orders, the waiting
//! files, the ledger's records, the chat list, the newest message of the chats
//! the part names, which devices are one person — card 4) and the part
//! decides in three steps: the candidates, the chat each belongs to, the pick.

use super::json::Json;
use super::ledger::{ended_targets_of, Record};
use super::rule::trying_ended;
use super::state::{fold, FoldInput, SendingOrder, SendingState};
use crate::transport::Millis;

fn earliest(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    match (a, b) {
        (None, b) => b,
        (a, None) => a,
        (Some(a), Some(b)) => Some(a.min(b)),
    }
}

/// `next = earliest(next, triesUntil)` where it is a number (JavaScript's `typeof … === "number"`, NaN included).
fn note_next(next: &mut Option<f64>, tries_until: Option<f64>) {
    if let Some(t) = tries_until {
        *next = earliest(*next, Some(t));
    }
}

/// One waiting chat order or file, as the rows read it.
#[derive(Debug, Clone)]
pub struct Waiting {
    /// The order's receipt (a text) or the file's message id.
    pub msg: String,
    /// It goes into a group chat (`order.groupId` / `file.groupId`).
    pub group: bool,
    pub tries_until: Option<f64>,
    /// Its target; a file whose room is no pair room has none.
    pub target: Option<String>,
}

/// The message candidates: ended text and file orders outside groups, and the
/// chat sendings whose ended order already left the queue (3644).
pub struct Candidates {
    pub msgs: Vec<String>,
    /// Per such sending, the targets whose ended order left.
    pub left: Vec<(String, Vec<String>)>,
    pub next_change_at: Option<f64>,
}

pub fn message_candidates(text: &[Waiting], files: &[Waiting], chat_records: &[Record], now: Millis) -> Candidates {
    let mut out = Candidates { msgs: vec![], left: vec![], next_change_at: None };
    let add = |msgs: &mut Vec<String>, m: &str| {
        if !msgs.iter().any(|x| x == m) {
            msgs.push(m.to_string());
        }
    };
    for w in text.iter().chain(files.iter()) {
        if w.group {
            continue;
        }
        if trying_ended(w.tries_until, now) {
            add(&mut out.msgs, &w.msg);
        } else {
            note_next(&mut out.next_change_at, w.tries_until);
        }
    }
    for r in chat_records {
        let targets = ended_targets_of(Some(r));
        if targets.is_empty() {
            continue;
        }
        let msg = r.id().get("chat:".len()..).unwrap_or("").to_string();
        add(&mut out.msgs, &msg);
        match out.left.iter_mut().find(|(m, _)| *m == msg) {
            Some(slot) => slot.1 = targets,
            None => out.left.push((msg, targets)),
        }
    }
    out
}

/// For each not-delivered sending (in the order of its state), the 1:1 chat
/// it belongs to — the first chat whose person is one of its targets' — or none.
pub fn message_chats(undelivered: &[String], text: &[Waiting], files: &[Waiting], left: &[(String, Vec<String>)], chats: &[String], same: &dyn Fn(&str, &str) -> bool) -> Vec<(String, String)> {
    let mut targets_of: Vec<(String, Vec<String>)> = vec![];
    let mut push = |m: &str, t: &str| match targets_of.iter_mut().find(|(x, _)| x == m) {
        Some(slot) => slot.1.push(t.to_string()),
        None => targets_of.push((m.to_string(), vec![t.to_string()])),
    };
    for w in text.iter().chain(files.iter()) {
        if let (false, Some(t)) = (w.group, &w.target) {
            push(&w.msg, t);
        }
    }
    for (m, ts) in left {
        for t in ts {
            push(m, t);
        }
    }
    let mut out = vec![];
    for m in undelivered {
        let targets = targets_of.iter().find(|(x, _)| x == m).map(|(_, t)| t.as_slice()).unwrap_or(&[]);
        if let Some(chat) = chats.iter().find(|c| targets.iter().any(|t| same(c, t))) {
            out.push((m.clone(), chat.clone()));
        }
    }
    out
}

/// Where a sending stands in its chat's history: its first place (`None`: not
/// in it) and the history's length.
pub struct Place {
    pub at: Option<usize>,
    pub len: usize,
}

/// The pick (4112): the mark stands only while the failed message is the
/// chat's newest; each chat once.
pub fn message_pick(pairs: &[(String, String, Place)]) -> Vec<String> {
    let mut chosen: Vec<String> = vec![];
    for (_, chat, p) in pairs {
        if chosen.contains(chat) {
            continue;
        }
        match p.at {
            Some(at) if at + 1 >= p.len => chosen.push(chat.clone()),
            _ => {}
        }
    }
    chosen
}

/// One waiting order of the task queue, as the row reads it.
#[derive(Debug, Clone)]
pub struct TaskOrder {
    pub target: String,
    pub tries_until: Option<f64>,
    /// `Date.parse(queuedAt)` (NaN when it does not read).
    pub queued_at: f64,
    pub kind: Option<String>,
    pub task: Option<String>,
    pub list: Option<String>,
}

/// One chat of the list the row can mark.
#[derive(Debug, Clone)]
pub struct Chat {
    pub id: String,
    pub sort_key: f64,
}

/// A chat to look at, and what the newest message must not be.
#[derive(Debug, Clone, PartialEq)]
pub enum Check {
    /// An invitation whose ended order left; the mark written at `marked_at`.
    Left { chat: String, marked_at: f64 },
    /// An invitation whose order ended, queued at `queued_at`; the chat's own sort key.
    Order { chat: String, queued_at: f64, sort_key: f64 },
}

/// The newest message of a chat (`loadHistory(room).at(-1)`).
pub struct Last {
    pub theirs: bool,
    /// `at` (`None` where the entry has none).
    pub at: Option<f64>,
}

fn invite_spec(kind: &str) -> Option<(&'static str, &'static str)> {
    // the object and its record prefix (`taskInvitationSending`)
    match kind {
        "task_invite" => Some(("task", "task-invite:")),
        "task_list_invite" => Some(("task-list", "list-invite:")),
        _ => None,
    }
}

/// The task-invitation half, first step: the chats to look at in their order,
/// and the next moment the clock alone changes anything. `records` the
/// ledger's records under `task-invite:` and then `list-invite:`.
pub fn task_checks(orders: &[TaskOrder], records: &[Record], chats: &[Chat], same: &dyn Fn(&str, &str) -> bool, now: Millis) -> (Vec<Check>, Option<f64>) {
    let mut next = None;
    let invites: Vec<&TaskOrder> = orders.iter().filter(|o| o.kind.as_deref().and_then(invite_spec).is_some()).collect();
    let ended: Vec<&TaskOrder> = invites
        .iter()
        .copied()
        .filter(|o| {
            if trying_ended(o.tries_until, now) {
                return true;
            }
            note_next(&mut next, o.tries_until);
            false
        })
        .collect();
    let mut left: Vec<(String, &Record)> = vec![];
    for r in records {
        for t in ended_targets_of(Some(r)) {
            left.push((t, r));
        }
    }
    let mut checks = vec![];
    if ended.is_empty() && left.is_empty() {
        return (checks, next);
    }
    let pairs = |r: &Record, which: fn(&Record) -> Vec<(String, Json)>| -> Vec<(String, String)> { which(r).into_iter().filter_map(|(k, v)| v.str().map(|s| (k, s.to_string()))).collect() };
    let not_delivered = |target: &str, r: Option<&Record>, orders: &[SendingOrder]| -> bool {
        let (parked, reached, ended) = match r {
            Some(r) => (pairs(r, Record::parked), pairs(r, Record::reached), pairs(r, Record::ended)),
            None => (vec![], vec![], vec![]),
        };
        let f = fold(&FoldInput { recipients: &[target.to_string()], parked: &parked, reached: &reached, ended: &ended, done: false, orders, same_person: same, now });
        f.state == Some(SendingState::NotDelivered)
    };
    for (target, r) in &left {
        let Some(chat) = chats.iter().find(|c| same(&c.id, target)) else { continue };
        if !not_delivered(target, Some(r), &[]) {
            continue;
        }
        let marked_at = r.0.field("updatedAt").and_then(Json::str).and_then(super::json::parse_iso).unwrap_or(f64::NAN);
        checks.push(Check::Left { chat: chat.id.clone(), marked_at });
    }
    for o in &ended {
        let kind = o.kind.as_deref().unwrap_or("");
        let Some((object, prefix)) = invite_spec(kind) else { continue };
        let Some(id) = (if object == "task" { o.task.as_deref() } else { o.list.as_deref() }) else { continue };
        let Some(chat) = chats.iter().find(|c| same(&c.id, &o.target)) else { continue };
        let rid = format!("{prefix}{id}");
        let record = records.iter().find(|r| r.id() == rid);
        let mine: Vec<SendingOrder> = invites
            .iter()
            .filter(|x| x.kind.as_deref() == Some(kind) && (if object == "task" { x.task.as_deref() } else { x.list.as_deref() }) == Some(id))
            .map(|x| SendingOrder { target: x.target.clone(), tries_until: x.tries_until })
            .collect();
        if !not_delivered(&o.target, record, &mine) {
            continue;
        }
        checks.push(Check::Order { chat: chat.id.clone(), queued_at: o.queued_at, sort_key: chat.sort_key });
    }
    (checks, next)
}

/// The task-invitation half, the pick (4112): a message since — theirs, or
/// mine after the mark / after the order was queued — goes first; each chat once.
pub fn task_pick(checks: &[(Check, Option<Last>)]) -> Vec<String> {
    let mut chosen: Vec<String> = vec![];
    for (c, last) in checks {
        let (chat, skip) = match c {
            Check::Left { chat, marked_at } => (chat, last.as_ref().is_some_and(|l| l.theirs || (marked_at.is_finite() && l.at.unwrap_or(0.0) > *marked_at))),
            Check::Order { chat, queued_at, sort_key } => (chat, last.as_ref().is_some_and(|l| queued_at.is_finite() && l.at.unwrap_or(*sort_key) > *queued_at)),
        };
        if chosen.contains(chat) || skip {
            continue;
        }
        chosen.push(chat.clone());
    }
    chosen
}

/// `readDeclinedAnswersOnTheirWay`: of the declined invitations with their
/// answer's state, those still on their way or not delivered, sorted as
/// JavaScript sorts texts (UTF-16 units), and the next moment.
pub fn declined_on_their_way(answers: &[(String, Option<SendingState>, Option<f64>)]) -> (Vec<String>, Option<f64>) {
    let mut ids: Vec<String> = vec![];
    let mut next = None;
    for (id, state, n) in answers {
        next = earliest(next, *n);
        if matches!(state, Some(SendingState::InDelivery) | Some(SendingState::NotDelivered)) {
            ids.push(id.clone());
        }
    }
    ids.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    (ids, next)
}
