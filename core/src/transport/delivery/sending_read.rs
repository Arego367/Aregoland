//! What a surface reads about the state of its sendings — the states per
//! object (4454g; card 0's part `delivery`, card 0 0.89, 0.1.68, 0.134.8).
//! TS counterpart: `src/app/lib/sending-read.ts`.
//!
//! The platform gathers — the ledger records, the waiting orders (with the
//! deadline the recipient's absence holds them to, card 4's answer), the
//! circle entries (card 11), the waiting files and whether their bytes are
//! still here, which devices are one person (card 4) — and the part folds:
//!
//! * a chat sending: its orders and files, the held deadline; a not-delivered
//!   file sending whose every ended entry lost its bytes names that reason;
//! * the invitation of an appointment: the invitees' fold with the
//!   un-invitations — any X → X, else any Uhr → Uhr; the word „Einladung"
//!   while an invitee's FIRST invitation is open, „Änderung" once a later
//!   version or an un-invitation is what the state is about; who is ended;
//! * a withdrawal: folded over the targets the ledger saw parked;
//! * the line of a task or a task list: the invitation, the states it sends on
//!   (a list: per entry), the un-invitations; the word; whether „Erneut senden"
//!   has anything — an ended order that still fits the members, or an order
//!   that already left the queue ended;
//! * my answer to an invitation; a circle object; the row above the group
//!   list (per Sendung, then per group, only Uhr or X).
//!
//! Every reader also gives the moment the clock alone can change its answer.

use super::json::Json;
use super::ledger::{ended_targets_of, Record};
use super::rule::trying_ended;
use super::state::{fold, Fold, FoldInput, SendingOrder, SendingState};
use crate::transport::Millis;

/// One waiting order, as far as a reader looks at it. `kind`, `event`,
/// `task`, `list`: the order's own `kind`, `eventId`, `taskId`, `listId` —
/// present only when they are texts (a reader compares them with texts).
#[derive(Debug, Clone, Default)]
pub struct Order {
    pub target: String,
    pub receipt: String,
    pub tries_until: Option<f64>,
    /// The deadline the recipient's absence holds it to (`heldTriesUntil`).
    pub held: Option<f64>,
    pub kind: Option<String>,
    pub event: Option<String>,
    pub task: Option<String>,
    pub list: Option<String>,
}

/// One waiting file of mine.
#[derive(Debug, Clone)]
pub struct File {
    pub msg: String,
    /// `None`: its room is no pair room of this account — it joins nothing.
    pub target: Option<String>,
    pub held: Option<f64>,
    /// Its trying ended (`tryingEndedFor`, the held deadline).
    pub ended: bool,
}

/// One circle entry that still lies here (`readCirclePending`).
#[derive(Debug, Clone)]
pub struct CircleEntry {
    pub group: Option<String>,
    pub key: String,
    pub target: String,
    pub tries_until: Option<f64>,
}

pub type Same<'a> = &'a dyn Fn(&str, &str) -> bool;

fn earliest(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    match (a, b) {
        (None, b) => b,
        (a, None) => a,
        (Some(a), Some(b)) => Some(a.min(b)),
    }
}

/// `combineStates`: the less free of several states; unknown parts do not count.
pub fn combine(states: &[Option<SendingState>]) -> Option<SendingState> {
    let known: Vec<SendingState> = states.iter().flatten().copied().collect();
    if known.is_empty() {
        None
    } else if known.contains(&SendingState::NotDelivered) {
        Some(SendingState::NotDelivered)
    } else if known.contains(&SendingState::InDelivery) {
        Some(SendingState::InDelivery)
    } else {
        Some(SendingState::Delivered)
    }
}

fn pairs(m: Vec<(String, Json)>) -> Vec<(String, String)> {
    m.into_iter().filter_map(|(k, v)| v.str().map(|s| (k, s.to_string()))).collect()
}

/// A record's three maps as the fold reads them (`?? {}` when none).
struct Maps {
    parked: Vec<(String, String)>,
    reached: Vec<(String, String)>,
    ended: Vec<(String, String)>,
    done: bool,
}

fn maps(r: Option<&Record>) -> Maps {
    match r {
        None => Maps { parked: vec![], reached: vec![], ended: vec![], done: false },
        Some(r) => Maps { parked: pairs(r.parked()), reached: pairs(r.reached()), ended: pairs(r.ended()), done: r.done() },
    }
}

fn keys(m: &[(String, String)]) -> Vec<String> {
    m.iter().map(|(k, _)| k.clone()).collect()
}

fn get<'a>(m: &'a [(String, String)], k: &str) -> Option<&'a str> {
    m.iter().find(|(x, _)| x == k).map(|(_, v)| v.as_str())
}

fn fold_with(m: &Maps, recipients: &[String], done: bool, orders: &[SendingOrder], same: Same, now: Millis) -> Fold {
    fold(&FoldInput { recipients, parked: &m.parked, reached: &m.reached, ended: &m.ended, done, orders, same_person: same, now })
}

fn plain(orders: &[&Order]) -> Vec<SendingOrder> {
    orders.iter().map(|o| SendingOrder { target: o.target.clone(), tries_until: o.tries_until }).collect()
}

/// 6290 (card 0.1.68, Aras 6259am, 6290b): the sign behind the time of an own
/// chat message, beside its state. „Sent": accepted on the way — a Nest of a
/// recipient holds it (its signed `held`), nobody's device has it yet.
/// „Delivered": a device of the recipient has it (its own receipt, or its
/// Nest's receipt, which since 5975 option C comes only once one of the
/// owner's devices took it); in a group with the count of persons (never
/// devices, never names) while not all have it. „Undeliverable" (Regel 146):
/// a day after sending still accepted nowhere — in a group for any member.
/// Never „read": there is no read receipt, not even as a setting.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ChatSign {
    Sent,
    Delivered { n: usize, total: usize },
    Undeliverable,
}

/// 6290: how long a message may be accepted nowhere before „Currently not deliverable".
pub const UNDELIVERABLE_AFTER_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

impl ChatSign {
    pub fn kind(self) -> &'static str {
        match self {
            ChatSign::Sent => "sent",
            ChatSign::Delivered { .. } => "delivered",
            ChatSign::Undeliverable => "undeliverable",
        }
    }
}

/// 6290: the sign of one chat sending whose fold is in delivery or delivered.
/// `recipients` the record's parked targets (or, without a record, the order
/// targets), `held` the targets whose Nest holds this message, `sent_at` when
/// it was sent. Returns the sign and the moment the clock alone changes it.
fn chat_sign(m: &Maps, recipients: &[String], held: &[String], sent_at: Option<f64>, same: Same, now: Millis) -> (Option<ChatSign>, Option<f64>) {
    let mut persons: Vec<Vec<String>> = Vec::new();
    for d in recipients.iter().filter(|d| !d.is_empty()) {
        match persons.iter_mut().find(|g| g.iter().any(|x| x == d || same(x, d))) {
            Some(g) => {
                if !g.iter().any(|x| x == d) {
                    g.push(d.clone());
                }
            }
            None => persons.push(vec![d.clone()]),
        }
    }
    let total = persons.len();
    // A record that reached everyone is folded to `done` at the start sweep —
    // its parked targets are gone then, so `done` is asked before the persons
    // (6290p: older own messages lost their two ticks after a restart).
    if m.done {
        let all = total.max(1);
        return (Some(ChatSign::Delivered { n: all, total: all }), None);
    }
    if total == 0 {
        return (None, None);
    }
    let belongs = |g: &[String], d: &str| g.iter().any(|x| x == d || same(x, d));
    let reached = |g: &[String]| m.reached.iter().any(|(d, r)| get(&m.parked, d) == Some(r.as_str()) && belongs(g, d));
    let accepted = |g: &[String]| reached(g) || held.iter().any(|d| belongs(g, d));
    let n = persons.iter().filter(|g| reached(g)).count();
    if n == total {
        return (Some(ChatSign::Delivered { n, total }), None);
    }
    let nowhere = persons.iter().any(|g| !accepted(g));
    let mut next = None;
    if nowhere {
        if let Some(at) = sent_at.filter(|t| t.is_finite()) {
            let due = at + UNDELIVERABLE_AFTER_MS;
            if now as f64 >= due {
                return (Some(ChatSign::Undeliverable), None);
            }
            next = Some(due);
        }
    }
    if n > 0 {
        return (Some(ChatSign::Delivered { n, total }), next);
    }
    if persons.iter().any(|g| accepted(g)) {
        return (Some(ChatSign::Sent), next);
    }
    (None, next)
}

/// The states of my chat sendings.
pub struct ChatStates {
    /// In the order of the asked ids.
    pub states: Vec<(String, SendingState)>,
    /// 6290: the sign behind the time, for the sendings that have one.
    pub signs: Vec<(String, ChatSign)>,
    /// The not-delivered sendings whose ended files the platform must look at
    /// for their bytes, with those files' places in `files`.
    pub check: Vec<(String, Vec<usize>)>,
    pub next_change_at: Option<f64>,
}

/// `readChatSendingStates`, first half: `records` the ledger's `chat:<id>`
/// records by message id; `text` the text queue's orders; `files` the waiting files.
/// 6290: `held` (message, target) the Nest-held messages, `sent` (message, time) when each was sent.
pub fn chat(
    msgs: &[String],
    records: &dyn Fn(&str) -> Option<Record>,
    text: &[Order],
    files: &[File],
    held: &[(String, String)],
    sent: &[(String, f64)],
    same: Same,
    now: Millis,
) -> ChatStates {
    let mut wanted: Vec<&String> = vec![];
    for m in msgs {
        if !wanted.contains(&m) {
            wanted.push(m);
        }
    }
    let mut out = ChatStates { states: vec![], signs: vec![], check: vec![], next_change_at: None };
    if msgs.is_empty() {
        return out;
    }
    let mut orders: Vec<(String, Vec<SendingOrder>)> = vec![];
    let mut add = |msg: &str, o: SendingOrder| match orders.iter_mut().find(|(m, _)| m == msg) {
        Some((_, list)) => list.push(o),
        None => orders.push((msg.to_string(), vec![o])),
    };
    for o in text {
        if wanted.iter().any(|w| **w == o.receipt) {
            add(&o.receipt, SendingOrder { target: o.target.clone(), tries_until: o.held });
        }
    }
    let mut by_msg: Vec<(String, Vec<usize>)> = vec![];
    for (i, f) in files.iter().enumerate() {
        if !wanted.iter().any(|w| **w == f.msg) {
            continue;
        }
        let Some(target) = &f.target else { continue };
        add(&f.msg, SendingOrder { target: target.clone(), tries_until: f.held });
        match by_msg.iter_mut().find(|(m, _)| *m == f.msg) {
            Some((_, l)) => l.push(i),
            None => by_msg.push((f.msg.clone(), vec![i])),
        }
    }
    for msg in wanted {
        let record = records(msg);
        let mine = orders.iter().find(|(m, _)| m == msg).map(|(_, l)| l.clone()).unwrap_or_default();
        if record.is_none() && mine.is_empty() {
            continue;
        }
        let m = maps(record.as_ref());
        let f = fold_with(&m, &keys(&m.parked), m.done, &mine, same, now);
        out.next_change_at = earliest(out.next_change_at, f.next_change_at);
        let Some(state) = f.state else { continue };
        out.states.push((msg.clone(), state));
        if state != SendingState::NotDelivered {
            // 6290: who it is for — the parked targets, or without a record the orders' targets.
            let recipients = if m.parked.is_empty() { mine.iter().map(|o| o.target.clone()).collect() } else { keys(&m.parked) };
            let held_here: Vec<String> = held.iter().filter(|(hm, _)| hm == msg).map(|(_, t)| t.clone()).collect();
            let at = sent.iter().find(|(sm, _)| sm == msg).map(|(_, t)| *t);
            let (sign, next) = chat_sign(&m, &recipients, &held_here, at, same, now);
            out.next_change_at = earliest(out.next_change_at, next);
            if let Some(sign) = sign {
                out.signs.push((msg.clone(), sign));
            }
            continue;
        }
        let ended: Vec<usize> = by_msg.iter().find(|(m, _)| m == msg).map(|(_, l)| l.iter().copied().filter(|&i| files[i].ended).collect()).unwrap_or_default();
        if !ended.is_empty() {
            out.check.push((msg.clone(), ended));
        }
    }
    out
}

/// `readChatSendingStates`, second half: the reason stands only where nothing
/// could be sent again — every ended file entry of the sending lost its bytes.
pub fn bytes_gone(have: &[bool]) -> bool {
    have.iter().all(|b| !b)
}

/// A withdrawal of mine (`readWithdrawalState`).
pub struct Withdrawal {
    pub state: Option<SendingState>,
    pub ended_targets: Vec<String>,
    pub recipients: usize,
    pub next_change_at: Option<f64>,
}

/// The order kind and the field that names each withdrawn object.
fn withdrawal_order(object: &str) -> Option<(&'static str, fn(&Order) -> Option<&str>)> {
    Some(match object {
        "event" => ("invite_cancel", |o| o.event.as_deref()),
        "task" => ("task_invite_revoke", |o| o.task.as_deref()),
        "task-list" => ("task_list_invite_revoke", |o| o.list.as_deref()),
        _ => return None,
    })
}

/// `readWithdrawalState`: `orders` the orders of the object's family.
pub fn withdrawal(object: &str, id: &str, record: Option<&Record>, orders: &[Order], same: Same, now: Millis) -> Option<Withdrawal> {
    let (kind, key) = withdrawal_order(object)?;
    let mine: Vec<&Order> = orders.iter().filter(|o| o.kind.as_deref() == Some(kind) && key(o) == Some(id)).collect();
    let m = maps(record);
    let recipients = keys(&m.parked);
    if record.is_none() && mine.is_empty() {
        return Some(Withdrawal { state: None, ended_targets: vec![], recipients: 0, next_change_at: None });
    }
    let orders = plain(&mine);
    let f = fold_with(&m, &recipients, false, &orders, same, now);
    let ended_targets = if f.state == Some(SendingState::NotDelivered) {
        recipients.iter().filter(|t| fold_with(&m, &[(*t).clone()], false, &orders, same, now).state == Some(SendingState::NotDelivered)).cloned().collect()
    } else {
        vec![]
    };
    Some(Withdrawal { state: f.state, ended_targets, recipients: recipients.len(), next_change_at: f.next_change_at })
}

/// The word of a line.
fn word(first_open: bool, changed: bool) -> &'static str {
    if !first_open && changed {
        "change"
    } else {
        "invitation"
    }
}

/// „Einladung" while an invitee's FIRST invitation is still open (no device of
/// that person has it acknowledged).
fn first_open(invitees: &[String], first: &Maps, same: Same) -> bool {
    invitees.iter().any(|id| {
        if get(&first.parked, id).is_none() {
            return false;
        }
        let group: Vec<&String> = invitees.iter().filter(|d| *d == id || same(d, id)).collect();
        !group.iter().any(|d| matches!(get(&first.parked, d), Some(p) if get(&first.reached, d) == Some(p)))
    })
}

/// A later version than the first, for some invitee.
fn later_version(invitees: &[String], first: &Maps, current: &Maps) -> bool {
    invitees.iter().any(|id| matches!((get(&first.parked, id), get(&current.parked, id)), (Some(f), Some(c)) if f != c))
}

/// The invitation of one of my appointments (`readInvitationState`).
pub struct Invitation {
    pub state: Option<SendingState>,
    pub word: &'static str,
    pub ended_invitees: Vec<String>,
    pub ended_removed: Vec<String>,
    pub next_change_at: Option<f64>,
}

/// `readInvitationState`: `invitees` the event's invitee device ids as stored;
/// `calendar` the calendar queue's orders; `removal` the withdrawal's record.
#[allow(clippy::too_many_arguments)]
pub fn invitation(id: &str, invitees: &[String], me: &str, record: Option<&Record>, first: Option<&Record>, removal: Option<&Record>, calendar: &[Order], same: Same, now: Millis) -> Invitation {
    let invitees: Vec<String> = invitees.iter().filter(|d| !d.is_empty() && *d != me).cloned().collect();
    let removal = withdrawal("event", id, removal, calendar, same, now).expect("a known object");
    if invitees.is_empty() && removal.state.is_none() {
        return Invitation { state: None, word: "invitation", ended_invitees: vec![], ended_removed: vec![], next_change_at: None };
    }
    let mine: Vec<&Order> = calendar.iter().filter(|o| o.kind.as_deref() == Some("invite") && o.event.as_deref() == Some(id)).collect();
    let orders = plain(&mine);
    let m = maps(record);
    let f = if invitees.is_empty() { Fold { state: None, next_change_at: None } } else { fold_with(&m, &invitees, false, &orders, same, now) };
    let ended_invitees = if f.state == Some(SendingState::NotDelivered) {
        invitees.iter().filter(|d| fold_with(&m, &[(*d).clone()], false, &orders, same, now).state == Some(SendingState::NotDelivered)).cloned().collect()
    } else {
        vec![]
    };
    let state = combine(&[f.state, removal.state]);
    let fm = maps(first);
    let changed = removal.recipients > 0 || later_version(&invitees, &fm, &m);
    Invitation {
        state,
        word: word(first_open(&invitees, &fm, same), changed),
        ended_invitees,
        ended_removed: removal.ended_targets,
        next_change_at: earliest(f.next_change_at, removal.next_change_at),
    }
}

/// The orders of a task's or a list's Sendungen and the field that names the object.
struct TaskKinds {
    key: fn(&Order) -> Option<&str>,
    invite: &'static str,
    sent_on: &'static str,
    revoke: &'static str,
}

fn task_kinds(object: &str) -> Option<TaskKinds> {
    Some(match object {
        "task" => TaskKinds { key: |o| o.task.as_deref(), invite: "task_invite", sent_on: "task_status_update", revoke: "task_invite_revoke" },
        "task-list" => TaskKinds { key: |o| o.list.as_deref(), invite: "task_list_invite", sent_on: "task_list_item_status", revoke: "task_list_invite_revoke" },
        _ => return None,
    })
}

fn is_member(target: &str, members: &[String], same: Same) -> bool {
    members.iter().any(|m| m == target || same(m, target))
}

/// `taskOrderFitsMembers` (2786e): an invitation or a state only to somebody
/// who is still a member, an un-invitation only to somebody who still is not.
pub fn fits_members(object: &str, kind: Option<&str>, target: &str, members: &[String], same: Same) -> Option<bool> {
    let spec = task_kinds(object)?;
    let member = is_member(target, members, same);
    Some(if kind == Some(spec.revoke) { !member } else { member })
}

/// The line of one of my tasks or task lists (`readTaskSendingState`).
pub struct TaskLine {
    pub state: Option<SendingState>,
    pub word: &'static str,
    pub has_ended: bool,
    pub next_change_at: Option<f64>,
}

/// `readTaskSendingState`: `task` the task queue's orders; `status` the
/// records of the states it sends on (a task: its one; a list: one per entry,
/// with the list's prefix `prefix` before each entry's id).
#[allow(clippy::too_many_arguments)]
pub fn task(
    object: &str,
    id: &str,
    members: &[String],
    me: &str,
    task: &[Order],
    invite: Option<&Record>,
    first: Option<&Record>,
    status: &[Record],
    prefix: &str,
    removal: Option<&Record>,
    same: Same,
    now: Millis,
) -> Option<TaskLine> {
    let spec = task_kinds(object)?;
    let invitees: Vec<String> = members.iter().filter(|d| !d.is_empty() && *d != me).cloned().collect();
    let removal = withdrawal(object, id, removal, task, same, now)?;
    let folded = [spec.invite, spec.sent_on, spec.revoke];
    let mine: Vec<&Order> = task.iter().filter(|o| (spec.key)(o) == Some(id) && o.kind.as_deref().is_some_and(|k| folded.contains(&k))).collect();
    let orders_of = |kind: &str, entry: Option<&str>| -> Vec<SendingOrder> {
        plain(&mine.iter().copied().filter(|o| o.kind.as_deref() == Some(kind) && entry.is_none_or(|e| o.task.as_deref() == Some(e))).collect::<Vec<_>>())
    };
    let im = maps(invite);
    let invite_fold = if invitees.is_empty() { Fold { state: None, next_change_at: None } } else { fold_with(&im, &invitees, false, &orders_of(spec.invite, None), same, now) };
    let status_folds: Vec<Fold> = status
        .iter()
        .map(|r| {
            let entry = if object == "task" { None } else { Some(r.id().get(prefix.len()..).unwrap_or("")) };
            let m = maps(Some(r));
            fold_with(&m, &keys(&m.parked), false, &orders_of(spec.sent_on, entry), same, now)
        })
        .collect();
    let mut all = vec![invite_fold.state, removal.state];
    all.extend(status_folds.iter().map(|f| f.state));
    let state = combine(&all);
    let mut next = earliest(invite_fold.next_change_at, removal.next_change_at);
    for f in &status_folds {
        next = earliest(next, f.next_change_at);
    }
    let fm = maps(first);
    let changed = removal.recipients > 0 || status.iter().any(|r| !r.parked().is_empty()) || later_version(&invitees, &fm, &im);
    let has_ended = state == Some(SendingState::NotDelivered)
        && (mine.iter().any(|o| trying_ended(o.tries_until, now) && fits_members(object, o.kind.as_deref(), &o.target, members, same) == Some(true))
            || std::iter::once(invite).chain(status.iter().map(Some)).any(|r| ended_targets_of(r).iter().any(|t| is_member(t, members, same))));
    Some(TaskLine { state, word: word(first_open(&invitees, &fm, same), changed), has_ended, next_change_at: next })
}

/// `readAnswerState`: my answer to an invitation; `None` before the first answer.
pub fn answer(event: &str, record: Option<&Record>, calendar: &[Order], same: Same, now: Millis) -> Fold {
    let mine: Vec<&Order> = calendar.iter().filter(|o| o.kind.as_deref() == Some("rsvp") && o.event.as_deref() == Some(event)).collect();
    if record.is_none() && mine.is_empty() {
        return Fold { state: None, next_change_at: None };
    }
    let m = maps(record);
    fold_with(&m, &keys(&m.parked), false, &plain(&mine), same, now)
}

/// A circle object I sent (`readCircleObjectState`): its state and whether
/// „Erneut senden" has anything.
pub fn circle_object(sending: &str, record: Option<&Record>, entries: &[CircleEntry], same: Same, now: Millis) -> (Fold, bool) {
    let orders: Vec<SendingOrder> = entries.iter().filter(|e| e.key == sending).map(|e| SendingOrder { target: e.target.clone(), tries_until: e.tries_until }).collect();
    if record.is_none() && orders.is_empty() {
        return (Fold { state: None, next_change_at: None }, false);
    }
    let m = maps(record);
    let f = fold_with(&m, &keys(&m.parked), false, &orders, same, now);
    let ended = f.state == Some(SendingState::NotDelivered) && orders.iter().any(|o| trying_ended(o.tries_until, now));
    (f, ended)
}

/// The row above the group list (`readCircleGroupStates`): group → Uhr or X,
/// in the order the groups first appear; once everything arrived a group has no row.
pub fn circle_groups(entries: &[CircleEntry], same: Same, now: Millis) -> (Vec<(String, SendingState)>, Option<f64>) {
    let mut by: Vec<(String, String, Vec<SendingOrder>)> = vec![];
    for e in entries {
        let Some(group) = e.group.as_deref().filter(|g| !g.is_empty()) else { continue };
        let id = format!("{group}|{}", e.key);
        let o = SendingOrder { target: e.target.clone(), tries_until: e.tries_until };
        match by.iter_mut().find(|(i, _, _)| *i == id) {
            Some((_, _, l)) => l.push(o),
            None => by.push((id, group.to_string(), vec![o])),
        }
    }
    let mut states: Vec<(String, SendingState)> = vec![];
    let mut next = None;
    let empty = Maps { parked: vec![], reached: vec![], ended: vec![], done: false };
    for (_, group, orders) in &by {
        // Unrecorded on purpose: the queue alone can say Uhr or X, never the Haken.
        let f = fold_with(&empty, &[], false, orders, same, now);
        next = earliest(next, f.next_change_at);
        let slot = states.iter_mut().find(|(g, _)| g == group);
        match (f.state, slot) {
            (Some(SendingState::NotDelivered), Some(s)) => s.1 = SendingState::NotDelivered,
            (Some(SendingState::NotDelivered), None) => states.push((group.clone(), SendingState::NotDelivered)),
            (Some(SendingState::InDelivery), None) => states.push((group.clone(), SendingState::InDelivery)),
            _ => {}
        }
    }
    (states, next)
}
