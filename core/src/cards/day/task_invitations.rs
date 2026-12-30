//! Invited tasks and lists: their send queue and what arrives (card 5 5.41,
//! 5.60; 802, 817b, 1561, 1816, 1817ag, 1831, 1874, 1967f, 1975, 2076, 2755,
//! 2944e, 3005e, 3300n), moved from `src/app/lib/task-invitations.ts`
//! (cover 4099).
//!
//! * The queue's rules over the orders the web hands in (the delivery queue
//!   stays the web's store, family `task`): an entry's key (an approval's
//!   occurrence in it, 2944e #3), its row of the delivery door, its ledger
//!   record and the first invitation's, what parking drops and stores, the
//!   entries a removal, a deadline or a counter touches, what a receipt
//!   clears, the first invitation reached (2755), the old device-local
//!   queue lifted (1817ag), the ask source (1816), and the flush: what it
//!   does with an entry (`step`), what follows a send (`after`) and the cap
//!   (`capped`).
//! * Whether a peer still belongs to a task (1561) and the contact
//!   rebuilders (802): the packet rebuilt from the current store, or `gone`.
//! * The receivers: a task invite (the envelope and the task name the same
//!   id, the established owner, 2944e #1), a status and a call-off (3300n),
//!   an approval report and decision (5.60), a list invite, a list item's
//!   status, a withdrawal of a task and of a list (817b, 1967f) and a
//!   member's leave — the claimed sender bound to the line, the approval
//!   guard, the owner checks. The store write is part `tasks`' (the answer
//!   names its call, the web runs it through `tasks.ts`).
//! * The viewers of a group task or list (4115t, the shape of the
//!   appointment's 4115r): who gets it only to look at (`viewers`), the
//!   packet per recipient (`wire`: a viewer's says `viewer`, the list of
//!   viewers stays home), a received invite keeps the mark (a non-boolean
//!   one is refused), a stored one is view-only (`viewOnly`) and its own
//!   state, report or leave never goes out (`silent`). A rebuild reaches a
//!   viewer too, marked.
//!
//! What only the web holds is asked with `{"need": [{k, t}]}` and comes back
//! in `facts`: `proven` (card 4's person index: is `t` the line's person,
//! `isSenderAccountProven`), `parse` (`Date.parse(t)`), `same` (the delivery
//! index: is `t` the peer's account), `record` (the sending ledger's record
//! `t`).
//!
//! The old queue's counter (`attempts`) is read as a count here: a whole
//! number of runs, at most [`LEGACY_NOTES_MAX`] — the web lifted a carried
//! counter twice, concatenated a text one and never ended on `1e400`.
//!
//! What stays on the web: the delivery queue's store, its brake and who may
//! deliver, the sending ledger, the resend door and its spacing, the send
//! history, the P2P line, the own name gate, the receipt ids it mints, the
//! held shares of the consent queue, and the three sender checks (card 4's
//! person index, the own device registry and the actor proof).

use crate::js::JsObject;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::transport::delivery::rule::{known_kind, quiet_after_for, receipt_id_toward, trying_ended};
use crate::viewmodel::{Context, CoreError};

use super::js::{def, get, index_of, or_undef, same, to_str, truthy, undef, R};
use super::tasks::{Clock, Session};

/// The most runs a carried counter counts (the old queue, 1831t).
pub const LEGACY_NOTES_MAX: f64 = 1000.0;

/// The key of a one-off call-off (`CANCEL_MARK_ONE_OFF`, `task-cancel.ts`).
const ONE_OFF: &str = "*";

/// The nine sorts: stored kind, row of the delivery door, the send way.
const SORTS: [(&str, &str, &str); 9] = [
    ("task_invite", "task", "sendTaskInvite"),
    ("task_status_update", "task-status", "sendTaskStatusUpdate"),
    ("task_list_invite", "task-list", "sendTaskListInvite"),
    ("task_list_item_status", "task-list-item-status", "sendTaskListItemStatus"),
    ("task_list_invite_revoke", "task-list-revoke", "sendTaskListInviteRevoke"),
    ("task_invite_revoke", "task-revoke", "sendTaskInviteRevoke"),
    ("task_invite_decline", "task-decline", "sendTaskInviteDecline"),
    ("task_approval_report", "task-approval-report", "sendTaskApprovalReport"),
    ("task_approval_decision", "task-approval-decision", "sendTaskApprovalDecision"),
];

/// The former family point (6791bb): an entry an older version parked goes without a send.
const FORMER: &str = "family_reward";

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn s_of(parts: &[&[u16]]) -> Jv {
    Jv::Str(parts.concat())
}

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

fn is_kind(k: Option<&Jv>, lit: &str) -> bool {
    k.is_some_and(|k| k.is_str(lit))
}

fn sort_of(kind: Option<&Jv>) -> Option<&'static (&'static str, &'static str, &'static str)> {
    SORTS.iter().find(|(k, _, _)| is_kind(kind, k))
}

fn kind_of(item: Option<&Jv>) -> R<Option<Jv>> {
    Ok(get(item, "kind")?.cloned())
}

// ── the queue's rules ───────────────────────────────────────────────────────

/// `occurrenceSuffix(msg)`: `@<date>` for a dated occurrence, else nothing.
fn occurrence_suffix(msg: Option<&Jv>) -> R<U16> {
    let date = match def(msg) {
        None | Some(Jv::Null) => None,
        m => get(m, "date")?,
    };
    Ok(match date {
        Some(Jv::Str(d)) if !d.is_empty() => [u16s("@"), d.clone()].concat(),
        _ => U16::new(),
    })
}

/// `pendingItemKey(item)`: the key an entry replaces an older one under.
pub fn key(item: Option<&Jv>) -> R<Option<Jv>> {
    let kind = kind_of(item)?;
    let k = kind.as_ref();
    let g = |n: &str| get(item, n);
    Ok(if ["task_invite", "task_invite_revoke", "task_invite_decline"].iter().any(|l| is_kind(k, l)) {
        g("taskId")?.cloned()
    } else if is_kind(k, "task_status_update") || is_kind(k, "task_approval_report") {
        // 6659l: a series' state is one per day — without it Tuesday's done
        // took Monday's out of the queue and nobody heard of Monday.
        Some(s_of(&[&to_str(g("taskId")?), &occurrence_suffix(g("msg")?)?]))
    } else if is_kind(k, "task_list_invite") || is_kind(k, "task_list_invite_revoke") {
        g("listId")?.cloned()
    } else if is_kind(k, "task_list_item_status") {
        Some(s_of(&[&to_str(g("listId")?), &u16s(":"), &to_str(g("taskId")?), &occurrence_suffix(g("msg")?)?]))
    } else if is_kind(k, "task_approval_decision") {
        Some(s_of(&[&to_str(g("taskId")?), &u16s(":"), &to_str(g("memberDeviceId")?), &occurrence_suffix(g("msg")?)?]))
    } else {
        None
    })
}

/// `deliveryKindOfPendingTask(kind)`: the row, `undefined` for a sort this
/// version does not know.
pub fn row(kind: Option<&Jv>) -> Option<&'static str> {
    sort_of(kind).map(|(_, r, _)| *r)
}

fn row_jv(kind: Option<&Jv>) -> Jv {
    row(kind).map_or_else(undef, Jv::s)
}

/// `sendingOfTaskItem(item)`: the ledger record of an entry, or `null`.
pub fn sending(item: Option<&Jv>) -> R<Jv> {
    let k = kind_of(item)?;
    let k = k.as_ref();
    let task = get(item, "taskId")?;
    let list = get(item, "listId")?;
    let id = |prefix: &str, id: Option<&Jv>| s_of(&[&u16s(prefix), &to_str(id)]);
    Ok(if is_kind(k, "task_invite_revoke") && truthy(task) {
        id("withdraw:task:", task)
    } else if is_kind(k, "task_list_invite_revoke") && truthy(list) {
        id("withdraw:task-list:", list)
    } else if is_kind(k, "task_invite") && truthy(task) {
        id("task-invite:", task)
    } else if is_kind(k, "task_list_invite") && truthy(list) {
        id("list-invite:", list)
    } else if is_kind(k, "task_status_update") && truthy(task) {
        id("task-status:", task)
    } else if is_kind(k, "task_list_item_status") && truthy(list) && truthy(task) {
        s_of(&[&u16s("list-item-status:"), &to_str(list), &u16s(":"), &to_str(task)])
    } else {
        Jv::Null
    })
}

/// The first-invitation record of an invitation entry (2755), or `null`.
fn first_sending(item: Option<&Jv>) -> R<Jv> {
    let k = kind_of(item)?;
    let task = get(item, "taskId")?;
    let list = get(item, "listId")?;
    Ok(if is_kind(k.as_ref(), "task_invite") && truthy(task) {
        s_of(&[&u16s("task-invite-first:"), &to_str(task)])
    } else if is_kind(k.as_ref(), "task_list_invite") && truthy(list) {
        s_of(&[&u16s("list-invite-first:"), &to_str(list)])
    } else {
        Jv::Null
    })
}

/// The stored entry of an order (`o.order`), `None` for a nullish one.
fn order_of(o: &Jv) -> R<Option<&Jv>> {
    Ok(get(Some(o), "order")?.filter(|q| !matches!(q, Jv::Null)))
}

fn receipt_of(o: &Jv) -> R<Jv> {
    Ok(or_undef(get(Some(o), "receipt")?.cloned()))
}

fn orders(a: &Jv) -> R<Vec<Jv>> {
    match arg(a, "orders") {
        Some(Jv::Arr(l)) => Ok(l.clone()),
        _ => Err(type_error("orders.filter is not a function")),
    }
}

/// `q?.kind === kind && pendingItemKey(q) === key`.
fn matches_entry(q: Option<&Jv>, kind: Option<&Jv>, k: Option<&Jv>) -> R<bool> {
    let qk = match q {
        Some(q) => get(Some(q), "kind")?,
        None => None,
    };
    if !same(qk, kind) {
        return Ok(false);
    }
    Ok(same(key(q)?.as_ref(), k))
}

/// A carried counter as a count of runs: a positive number, rounded up (the
/// old loop ran `n < x` times), at most [`LEGACY_NOTES_MAX`]; anything else
/// is none. A text is no count (the web concatenated it, `'2'` → `'0211'`).
pub fn carried(v: Option<&Jv>) -> f64 {
    match def(v) {
        Some(Jv::Num(x)) if *x > 0.0 => x.ceil().min(LEGACY_NOTES_MAX),
        _ => 0.0,
    }
}

/// `addTaskPending`'s rules: the receipts it drops (the same entry), the
/// order it parks (without counter and deadline), the counter it carries,
/// the row, the receipt (`null`: the web mints a fresh one, never a derived
/// one), the ledger record and the first invitation's.
pub fn park(a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let kind = kind_of(item)?;
    let k = key(item)?;
    let mut drops = Vec::new();
    for o in orders(a)? {
        if matches_entry(order_of(&o)?, kind.as_ref(), k.as_ref())? {
            drops.push(receipt_of(&o)?);
        }
    }
    let mut order = item.map(Jv::spread).unwrap_or_default();
    let attempts = carried(order.remove("attempts").as_ref());
    order.remove("triesUntil");
    let receipt = match get(item, "ackId")? {
        Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s.clone()),
        _ => Jv::Null,
    };
    Ok(obj(vec![
        ("drops", Jv::Arr(drops)),
        ("order", Jv::Obj(order)),
        ("attempts", Jv::Num(attempts)),
        ("row", row(kind.as_ref()).map_or(Jv::Null, Jv::s)),
        ("receipt", receipt),
        ("sending", sending(item)?),
        ("first", first_sending(item)?),
    ]))
}

/// `asPendingTask(order)`: the entry with the account-wide attempts and its
/// deadline.
pub fn item(o: Option<&Jv>) -> R<Jv> {
    let mut e = get(o, "order")?.map(Jv::spread).unwrap_or_default();
    let mut n = 0.0;
    if let Some(Jv::Obj(by)) = get(o, "attemptsBy")? {
        for (_, b) in by.iter() {
            if let Some(Jv::Num(x)) = def(Some(b)) {
                if *x != 0.0 && !x.is_nan() {
                    n += x;
                }
            }
        }
    }
    if n > 0.0 {
        e.set("attempts", Jv::Num(n));
    } else {
        e.remove("attempts");
    }
    match get(o, "triesUntil")? {
        Some(t) => e.set("triesUntil", t.clone()),
        None => {
            e.remove("triesUntil");
        }
    }
    Ok(Jv::Obj(e))
}

/// The receipts of the orders of one entry (`kind` + `key`); my states of a
/// task all of them, whatever their day — who leaves takes every one back.
pub fn matching(a: &Jv) -> R<Jv> {
    let (kind, k) = (arg(a, "kind"), arg(a, "key"));
    let mut out = Vec::new();
    for o in orders(a)? {
        let q = order_of(&o)?;
        let whole = is_kind(kind, "task_status_update") && same(kind_of(q)?.as_ref(), kind) && same(get(q, "taskId")?, k);
        if whole || matches_entry(q, kind, k)? {
            out.push(receipt_of(&o)?);
        }
    }
    Ok(Jv::Arr(out))
}

/// `removeTaskPendingByAckIds`'s rule: the orders a receipt clears, each with
/// its target, the send history to forget (`[kind, key]`), its ledger record
/// and its first invitation's.
pub fn acked(a: &Jv) -> R<Jv> {
    let ids: Vec<Jv> = match arg(a, "ackIds") {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    };
    let mut hits = Vec::new();
    for o in orders(a)? {
        let q = order_of(&o)?;
        let ack = match q {
            Some(q) => get(Some(q), "ackId")?,
            None => None,
        };
        if !matches!(ack, Some(Jv::Str(_))) || !ids.iter().any(|x| same(Some(x), ack)) {
            continue;
        }
        hits.push(obj(vec![
            ("receipt", receipt_of(&o)?),
            ("target", or_undef(get(Some(&o), "target")?.cloned())),
            ("forget", Jv::Arr(vec![or_undef(kind_of(q)?), or_undef(key(q)?)])),
            ("sending", sending(q)?),
            ("first", first_sending(q)?),
        ]));
    }
    Ok(Jv::Arr(hits))
}

/// `firstTaskInvitationReachedBy(item, target)`: the first invitation's
/// receipt to note as reached, or `null` — `record` is the ledger's record
/// (asked as `record` when not given).
pub fn reached(a: &Jv) -> R<Jv> {
    let first = first_sending(arg(a, "item"))?;
    if matches!(first, Jv::Null) {
        return Ok(Jv::Null);
    }
    let Some(record) = a.get("record") else { return Ok(need(vec![need_of("record", first)])) };
    let record = def(Some(record));
    let t = String::from_utf16_lossy(&to_str(arg(a, "target")));
    let receipt = match record {
        None | Some(Jv::Null) => None,
        Some(r) => get(get(Some(r), "parked")?, &t)?,
    };
    if !truthy(receipt) {
        return Ok(Jv::Null);
    }
    let reached = get(get(record, "reached")?, &t)?;
    if same(reached, receipt) {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![("sending", first), ("receipt", receipt.cloned().unwrap_or(Jv::Null))]))
}

/// The old device-local queue of one room (`aregoland_tasks_pending_<room>`,
/// 1817ag): the entries to park — each with its counter as a count and its
/// deadline (`until`, a finite number or `null`). A text that is no list
/// lifts nothing (the web threw on `null`, an object or a number).
pub fn legacy(a: &Jv) -> R<Jv> {
    let list = match arg(a, "text") {
        Some(Jv::Str(t)) => match Jv::parse(&String::from_utf16_lossy(t)) {
            Some(Jv::Arr(l)) => l,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for x in &list {
        if !matches!(x, Jv::Obj(_)) || !truthy(get(Some(x), "kind")?) {
            continue;
        }
        let mut entry = x.spread();
        let n = carried(entry.get("attempts"));
        if n > 0.0 {
            entry.set("attempts", Jv::Num(n));
        } else {
            entry.remove("attempts");
        }
        let until = match def(entry.remove("triesUntil").as_ref()) {
            Some(Jv::Num(t)) if t.is_finite() => Jv::Num(*t),
            _ => Jv::Null,
        };
        out.push(obj(vec![("item", Jv::Obj(entry)), ("until", until)]));
    }
    Ok(Jv::Arr(out))
}

/// The ask source (1816): every entry with a receipt id, as `{kind, id}`.
pub fn ask_items(a: &Jv) -> R<Jv> {
    let mut out = Vec::new();
    for o in orders(a)? {
        let e = item(Some(&o))?;
        if let Some(Jv::Str(id)) = get(Some(&e), "ackId")? {
            if !id.is_empty() {
                out.push(obj(vec![("kind", row_jv(get(Some(&e), "kind")?)), ("id", Jv::Str(id.clone()))]));
            }
        }
    }
    Ok(Jv::Arr(out))
}

/// The receipt id an entry goes out with towards this peer (`receiptIdToward`).
fn receipt_toward(r: &str, ack: Option<&Jv>, acks: bool) -> Jv {
    let Some(kind) = known_kind(Some(r)) else { return Jv::Null };
    match def(ack) {
        Some(Jv::Str(s)) if !s.is_empty() && receipt_id_toward(kind, Some("x"), acks).is_some() => Jv::Str(s.clone()),
        _ => Jv::Null,
    }
}

/// What the flush does with one entry (before who may deliver, the brake
/// and the spacing, which are the web's): `ended` (its trying is over — the
/// entry stays, its send history goes, 1831), `stop` (a sort this version
/// does not know: the room's chain stops, FIFO), or `send` (the way, the
/// row, the key, the packet, the receipt id towards this peer).
pub fn step(cx: &Context, a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let kind = kind_of(item)?;
    if is_kind(kind.as_ref(), FORMER) {
        return Ok(obj(vec![("do", Jv::s("former"))]));
    }
    let until = match get(item, "triesUntil")? {
        Some(Jv::Num(t)) => Some(*t),
        _ => None,
    };
    if trying_ended(until, cx.clock.now()) {
        return Ok(obj(vec![("do", Jv::s("ended")), ("key", or_undef(key(item)?))]));
    }
    let Some((_, r, way)) = sort_of(kind.as_ref()) else { return Ok(obj(vec![("do", Jv::s("stop"))])) };
    let acks = matches!(arg(a, "acks"), Some(Jv::Bool(true)));
    Ok(obj(vec![
        ("do", Jv::s("send")),
        ("way", Jv::s(way)),
        ("row", Jv::s(r)),
        ("key", or_undef(key(item)?)),
        ("msg", or_undef(get(item, "msg")?.cloned())),
        ("receipt", receipt_toward(r, get(item, "ackId")?, acks)),
    ]))
}

/// After a send the line took: `bump` (it waits for this peer's receipt) or
/// `remove` (its own send success clears it — an older peer or an entry
/// without a receipt id, 1975, **S15**).
pub fn after(a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let waits = match row(kind_of(item)?.as_ref()) {
        Some(r) => !matches!(receipt_toward(r, get(item, "ackId")?, matches!(arg(a, "acks"), Some(Jv::Bool(true)))), Jv::Null),
        None => false,
    };
    Ok(Jv::s(if waits { "bump" } else { "remove" }))
}

/// The cap (1831): at `n` unacknowledged runs the trying ends, the entry
/// stays; `{end, key}`.
pub fn capped(a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let n = match arg(a, "n") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    let cap = row(kind_of(item)?.as_ref()).and_then(|r| known_kind(Some(r))).and_then(quiet_after_for);
    match cap {
        Some(c) if n >= c as f64 => Ok(obj(vec![("end", Jv::Bool(true)), ("key", or_undef(key(item)?))])),
        _ => Ok(obj(vec![("end", Jv::Bool(false))])),
    }
}

// ── what only the web knows ─────────────────────────────────────────────────

fn need_of(k: &str, t: Jv) -> Jv {
    obj(vec![("k", Jv::s(k)), ("t", t)])
}

fn need(n: Vec<Jv>) -> Jv {
    obj(vec![("need", Jv::Arr(n))])
}

/// The facts the web handed in (`facts.<name>[t]`).
fn fact<'a>(a: &'a Jv, name: &str, t: &[u16]) -> Option<&'a Jv> {
    let facts = arg(a, "facts")?;
    let Jv::Obj(m) = def(facts.get(name))? else { return None };
    def(m.get(&String::from_utf16_lossy(t)))
}

/// `peerStillInvolved(members, peer)` — a member device itself, or one of
/// the peer's account as the delivery index says (`same`, 1561).
fn involved_in(a: &Jv, members: Option<&Jv>, peer: Option<&Jv>, asks: &mut Vec<Jv>) -> R<bool> {
    let list = match def(members) {
        None | Some(Jv::Null) => return Ok(false),
        Some(Jv::Arr(l)) if l.is_empty() => return Ok(false),
        Some(Jv::Arr(l)) => l.clone(),
        Some(m) if !truthy(Some(m)) => return Ok(false),
        Some(_) => return Err(type_error("members.some is not a function")),
    };
    for m in &list {
        if same(get(Some(m), "deviceId")?, peer) {
            return Ok(true);
        }
    }
    for m in &list {
        let id = to_str(get(Some(m), "deviceId")?);
        match fact(a, "same", &id) {
            Some(Jv::Bool(true)) => return Ok(true),
            Some(_) => {}
            None => {
                let t = Jv::Str(id);
                if !asks.iter().any(|x| same(x.get("t"), Some(&t))) {
                    asks.push(need_of("same", t));
                }
            }
        }
    }
    Ok(false)
}

/// `peerStillInvolved` as a question: `true`/`false`, or `{need}`.
pub fn involved(a: &Jv) -> R<Jv> {
    let mut asks = Vec::new();
    let yes = involved_in(a, arg(a, "members"), arg(a, "peer"), &mut asks)?;
    Ok(if !yes && !asks.is_empty() { need(asks) } else { Jv::Bool(yes) })
}

/// `isTaskInviteConsistent(msg)` (2944e #1): the envelope and the task name
/// the same id, and the task has one.
pub fn consistent(msg: Option<&Jv>) -> R<bool> {
    let id = get(msg, "taskId")?;
    let task = get(msg, "task")?;
    Ok(matches!(id, Some(Jv::Str(s)) if !s.is_empty())
        && truthy(task)
        && matches!(task, Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
        && same(get(task, "id")?, id))
}

// ── the contact rebuilders ──────────────────────────────────────────────────

/// V8's sort (`Array.prototype.sort`: a run, then binary insertion), so an
/// order that breaks on NaN breaks as the web's did.
fn v8_sort<T: Clone>(v: &mut [T], mut cmp: impl FnMut(&T, &T) -> f64) {
    let n = v.len();
    if n < 2 {
        return;
    }
    let mut run = 2;
    let descending = cmp(&v[1], &v[0]) < 0.0;
    while run < n {
        let order = cmp(&v[run], &v[run - 1]);
        if (descending && order >= 0.0) || (!descending && order < 0.0) {
            break;
        }
        run += 1;
    }
    if descending {
        v[..run].reverse();
    }
    for start in run..n {
        let pivot = v[start].clone();
        let (mut left, mut right) = (0, start);
        while left < right {
            let mid = left + ((right - left) >> 1);
            if cmp(&pivot, &v[mid]) < 0.0 {
                right = mid;
            } else {
                left = mid + 1;
            }
        }
        v[left..=start].rotate_right(1);
    }
}

/// `Object.entries(x)` of a value the store holds.
fn entries(v: Option<&Jv>) -> Vec<(U16, Jv)> {
    match def(v) {
        Some(Jv::Obj(o)) => o.iter().map(|(k, x)| (u16s(k), x.clone())).collect(),
        Some(Jv::Arr(a)) => a.iter().enumerate().map(|(i, x)| (u16s(&i.to_string()), x.clone())).collect(),
        Some(Jv::Str(s)) => s.iter().enumerate().map(|(i, c)| (u16s(&i.to_string()), Jv::Str(vec![*c]))).collect(),
        _ => Vec::new(),
    }
}

fn find_by(list: &[Jv], pred: impl Fn(&Jv) -> R<bool>) -> R<Option<Jv>> {
    for x in list {
        if pred(x)? {
            return Ok(Some(x.clone()));
        }
    }
    Ok(None)
}

/// `members?.find(m => m.deviceId === me)`.
fn own_member(members: Option<&Jv>, me: Option<&Jv>) -> R<Option<Jv>> {
    match def(members) {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Arr(l)) => find_by(l, |m| Ok(same(get(Some(m), "deviceId")?, me))),
        Some(_) => Err(type_error("members.find is not a function")),
    }
}

/// A state's key back into the task's id and, of a series, its day.
fn of_day(key: Option<&Jv>) -> R<(Jv, Option<Jv>)> {
    let text = key.filter(|k| matches!(k, Jv::Str(_)));
    Ok(match if text.is_some() { super::tasks::parse_occ(text)? } else { None } {
        Some((id, d)) => (Jv::Str(id), Some(Jv::Str(d))),
        None => (or_undef(key.cloned()), None),
    })
}

/// My state as its packet carries it: of a series that day's mark (6659l) —
/// before, the task-wide „open" went out and the done was missing over there.
/// Where one person is enough an „open" is everybody's; its stamp keeps it
/// from taking back a done said after it.
fn state_of(m: &mut Vec<(&str, Jv)>, task: &Jv, mine: &Jv, day: Option<&Jv>) -> R<()> {
    let mark = match day {
        Some(d) => super::tasks::opt_index(get(Some(mine), "occurrences")?, &super::tasks::key_text(Some(d)))?.filter(|x| matches!(x, Jv::Obj(_))),
        None => None,
    };
    let said = mark.as_ref().unwrap_or(mine);
    let status = get(Some(said), "status")?.cloned();
    m.push(("status", if day.is_some() && mark.is_none() { Jv::s("open") } else { or_undef(status.clone()) }));
    m.push(("updatedAt", or_undef(get(Some(said), "updatedAt")?.cloned())));
    if let Some(d) = day {
        m.push(("date", d.clone()));
    }
    if let (Some(k), Some(until)) = (&mark, match &mark { Some(k) => get(Some(k), "snoozedUntil")?.cloned(), None => None }) {
        if get(Some(k), "status")?.is_some_and(|s| s.is_str("snoozed")) {
            m.push(("snoozedUntil", until));
        }
    }
    let open = status.is_some_and(|s| s.is_str("open")) && (day.is_none() || mark.is_some());
    if open && super::task_together::one_enough(Some(task))? {
        m.push(("everyone", Jv::Bool(true)));
    }
    Ok(())
}

/// A contact rebuilder (802): on a `delivery_state_request` the packet built
/// from the CURRENT store, `{gone}` (the entity is gone or the peer no
/// longer in it), or `{need}`. The own name (`senderName`, `name`) stays an
/// `undefined` place: the web's own name gate fills it per recipient (3005e).
pub fn rebuild(cx: &Context, a: &Jv) -> R<Jv> {
    let facts = arg(a, "facts");
    let mut s = Session::new(cx, Clock::read(facts));
    let (kind, dom, peer, me) = (arg(a, "kind"), arg(a, "domKey"), arg(a, "peer"), arg(a, "me"));
    let mut asks = Vec::new();
    let gone = || obj(vec![("gone", Jv::Bool(true))]);
    let msg = if is_kind(kind, "task_invite") {
        let tasks = s.load()?;
        let Some(task) = find_by(&tasks, |t| Ok(same(get(Some(t), "id")?, dom)))? else { return Ok(gone()) };
        let members = get(Some(&task), "invitedMembers")?.cloned();
        let Some(viewer) = reached_as(a, &task, members.as_ref(), peer, me, &mut asks)? else {
            return Ok(if asks.is_empty() { gone() } else { need(asks) });
        };
        let members = match members {
            None | Some(Jv::Null) => Jv::Arr(Vec::new()),
            Some(m) => m,
        };
        let mut m = vec![
            ("_t", Jv::s("task_invite")),
            ("taskId", or_undef(get(Some(&task), "id")?.cloned())),
            ("senderDeviceId", or_undef(me.cloned())),
            ("senderName", undef()),
            ("task", unviewed(&task)),
            ("members", members),
        ];
        if viewer {
            m.push(("viewer", Jv::Bool(true)));
        }
        obj(m)
    } else if is_kind(kind, "task_status_update") {
        let tasks = s.load()?;
        let (id, day) = of_day(dom)?;
        let Some(task) = find_by(&tasks, |t| Ok(same(get(Some(t), "id")?, Some(&id))))? else { return Ok(gone()) };
        let members = get(Some(&task), "invitedMembers")?.cloned();
        let Some(mine) = own_member(members.as_ref(), me)? else { return Ok(gone()) };
        if !involved_in(a, members.as_ref(), peer, &mut asks)? {
            return Ok(if asks.is_empty() { gone() } else { need(asks) });
        }
        // 3300n: my latest call-off (or lift) of this task travels along — of
        // a series' day only that day's.
        let mut marks = Vec::new();
        for (k, m) in entries(get(Some(&task), "cancelMarks")?) {
            if day.as_ref().is_none_or(|d| same(Some(d), Some(&Jv::Str(k.clone())))) && same(get(Some(&m), "by")?, me) {
                marks.push((k, m));
            }
        }
        let mut at = Vec::with_capacity(marks.len());
        for (_, m) in &marks {
            at.push(s.clock.parse(&to_str(get(Some(m), "at")?)));
        }
        let mut idx: Vec<usize> = (0..marks.len()).collect();
        v8_sort(&mut idx, |x, y| at[*y] - at[*x]);
        let mut m = vec![
            ("_t", Jv::s("task_status_update")),
            ("taskId", or_undef(get(Some(&task), "id")?.cloned())),
            ("deviceId", or_undef(me.cloned())),
            ("name", undef()),
        ];
        state_of(&mut m, &task, &mine, day.as_ref())?;
        if let Some(&i) = idx.first() {
            let (k, mark) = &marks[i];
            m.push(("cancel", Jv::s(if truthy(get(Some(mark), "lifted")?) { "lift" } else { "set" })));
            m.push(("cancelAt", or_undef(get(Some(mark), "at")?.cloned())));
            if day.is_none() && k.as_slice() != u16s(ONE_OFF).as_slice() {
                m.push(("date", Jv::Str(k.clone())));
            }
        }
        obj(m)
    } else if is_kind(kind, "task_list_invite") {
        let lists = s.lists_full()?;
        let Some(list) = find_by(&lists, |l| Ok(same(get(Some(l), "id")?, dom)))? else { return Ok(gone()) };
        let members = get(Some(&list), "invitedMembers")?.cloned();
        let Some(viewer) = reached_as(a, &list, members.as_ref(), peer, me, &mut asks)? else {
            return Ok(if asks.is_empty() { gone() } else { need(asks) });
        };
        let mut m = vec![
            ("_t", Jv::s("task_list_invite")),
            ("listId", or_undef(get(Some(&list), "id")?.cloned())),
            ("senderDeviceId", or_undef(me.cloned())),
            ("senderName", undef()),
            ("list", unviewed(&list)),
        ];
        if viewer {
            m.push(("viewer", Jv::Bool(true)));
        }
        obj(m)
    } else if is_kind(kind, "task_list_item_status") {
        let d = to_str(dom);
        let Some(sep) = index_of(&d, b':' as u16) else { return Ok(gone()) };
        let (task_id, day) = of_day(Some(&Jv::Str(d[sep + 1..].to_vec())))?;
        let list_id = Jv::Str(d[..sep].to_vec());
        let tasks = s.load()?;
        let hit = find_by(&tasks, |t| Ok(same(get(Some(t), "id")?, Some(&task_id)) && same(get(Some(t), "listId")?, Some(&list_id))))?;
        let Some(task) = hit else { return Ok(gone()) };
        let members = get(Some(&task), "invitedMembers")?.cloned();
        let Some(mine) = own_member(members.as_ref(), me)? else { return Ok(gone()) };
        if !involved_in(a, members.as_ref(), peer, &mut asks)? {
            return Ok(if asks.is_empty() { gone() } else { need(asks) });
        }
        let mut m = vec![
            ("_t", Jv::s("task_list_item_status")),
            ("listId", list_id),
            ("taskId", task_id),
            ("deviceId", or_undef(me.cloned())),
            ("name", undef()),
        ];
        state_of(&mut m, &task, &mine, day.as_ref())?;
        obj(m)
    } else {
        return Err(CoreError::Format("day taskinvites rebuild: unknown kind".into()));
    };
    let mut asks = asks;
    for (k, t) in &s.clock.need {
        asks.push(need_of(k, Jv::Str(t.clone())));
    }
    Ok(if asks.is_empty() { obj(vec![("msg", msg)]) } else { need(asks) })
}

// ── the receivers ───────────────────────────────────────────────────────────

/// One receiver's run: the session over the task stores with the web's facts
/// (`provens`, `parses`) and the line.
struct Receive<'a> {
    s: Session<'a>,
    line: Option<Jv>,
}

impl Receive<'_> {
    /// `isSenderAccountProven(id, line)`: never without an id and a line.
    fn proven(&mut self, id: Option<&Jv>) -> bool {
        if !truthy(id) || !truthy(self.line.as_ref()) {
            return false;
        }
        self.s.clock.proven(&to_str(id))
    }

    fn task(&mut self, id: Option<&Jv>) -> R<Option<Jv>> {
        let tasks = self.s.load()?;
        find_by(&tasks, |t| Ok(same(get(Some(t), "id")?, id)))
    }

    /// `approvalGuardAllowsDone` (5.60): on an approval task only the owner's
    /// account sets `done` directly.
    fn guard(&mut self, task_id: Option<&Jv>) -> R<bool> {
        let task = self.task(task_id)?;
        if !truthy(get(task.as_ref(), "requiresApproval").ok().flatten()) {
            return Ok(true);
        }
        let by = get(task.as_ref(), "invitedBy")?.cloned();
        Ok(truthy(by.as_ref()) && self.proven(by.as_ref()))
    }

    /// `mayCancelTask` (3300n): a member or the owner, bound to the line.
    fn may_cancel(&mut self, task: &Jv, claimed: Option<&Jv>) -> R<bool> {
        let mut ids = Vec::new();
        match def(get(Some(task), "invitedMembers")?) {
            None | Some(Jv::Null) => {}
            Some(Jv::Arr(l)) => {
                for m in l {
                    ids.push(get(Some(m), "deviceId")?.cloned());
                }
            }
            Some(_) => return Err(type_error("(task.invitedMembers ?? []).map is not a function")),
        }
        if let Some(by) = get(Some(task), "invitedBy")? {
            if truthy(Some(by)) {
                ids.push(Some(by.clone()));
            }
        }
        for id in &ids {
            if same(id.as_ref(), claimed) || self.proven(id.as_ref()) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `Date.parse(x)`.
    fn parse(&mut self, x: Option<&Jv>) -> f64 {
        self.s.clock.parse(&to_str(x))
    }
}

fn ret(v: bool) -> Jv {
    obj(vec![("ret", Jv::Bool(v))])
}

/// A store write of part `tasks` the web runs (`tasks.ts`), and what the
/// receiver answers after it: `true`, its return value (`ret`), or its return
/// value or a held share withdrawn (`orHeld`, 2076bf).
fn call(q: &str, args: Vec<(&str, Jv)>, then: &str) -> Jv {
    obj(vec![("call", obj(vec![("q", Jv::s(q)), ("args", obj(args))])), ("then", Jv::s(then))])
}

fn held(kind: &str, id: Option<&Jv>) -> Jv {
    obj(vec![("held", obj(vec![("kind", Jv::s(kind)), ("id", or_undef(id.cloned()))]))])
}

/// A received task packet (`handleTask*`): `{ret}`, `{held}` (the consent
/// queue may still hold it, 2076bf), `{call, then[, held]}`, or `{need}`.
pub fn handle(cx: &Context, a: &Jv) -> R<Jv> {
    let mut r = Receive { s: Session::new(cx, Clock::read(arg(a, "facts"))), line: arg(a, "line").cloned() };
    let answer = receive(&mut r, a)?;
    if r.s.clock.need.is_empty() {
        return Ok(answer);
    }
    Ok(need(r.s.clock.need.iter().map(|(k, t)| need_of(k, Jv::Str(t.clone()))).collect()))
}

fn receive(r: &mut Receive, a: &Jv) -> R<Jv> {
    let msg = arg(a, "msg");
    let ty = arg(a, "type");
    let me = arg(a, "me");
    let m = |n: &str| get(msg, n).map(|v| v.cloned());
    let line = or_undef(r.line.clone());
    let status_args = || -> R<Vec<(&str, Jv)>> {
        Ok(vec![
            ("taskId", or_undef(m("taskId")?)),
            (
                "member",
                obj(vec![
                    ("deviceId", or_undef(m("deviceId")?)),
                    ("name", or_undef(m("name")?)),
                    ("status", or_undef(m("status")?)),
                    ("updatedAt", or_undef(m("updatedAt")?)),
                ]),
            ),
            ("peer", line.clone()),
            ("occDate", or_undef(m("date")?)),
            ("snoozedUntil", or_undef(m("snoozedUntil")?)),
            ("everyone", Jv::Bool(matches!(m("everyone")?, Some(Jv::Bool(true))))),
        ])
    };
    if is_kind(ty, "task_invite") {
        // 4115t: the viewer mark is a boolean or nothing — anything else is no
        // packet of this app.
        let Some(viewer) = viewer_mark(msg) else { return Ok(ret(false)) };
        let sender = m("senderDeviceId")?;
        if !r.proven(sender.as_ref()) || !consistent(msg)? {
            return Ok(ret(false));
        }
        let task = m("task")?;
        let id = get(task.as_ref(), "id")?.cloned();
        let by = get(task.as_ref(), "invitedBy")?.cloned();
        let owner = r.s.established_owner(id.as_ref(), by.as_ref(), me)?;
        let sio = truthy(owner.as_ref()) && r.proven(owner.as_ref());
        let mut args = vec![
            ("incoming", or_undef(task)),
            ("myDeviceId", or_undef(me.cloned())),
            ("senderDeviceId", or_undef(sender)),
            ("senderIsOwner", Jv::Bool(sio)),
        ];
        if viewer {
            args.push(("viewer", Jv::Bool(true)));
        }
        return Ok(call("receivedInvite", args, "true"));
    }
    if is_kind(ty, "task_status_update") || is_kind(ty, "task_list_item_status") {
        let dev = m("deviceId")?;
        if !r.proven(dev.as_ref()) {
            return Ok(ret(false));
        }
        let cancel = m("cancel")?;
        if is_kind(ty, "task_status_update") && (is_kind(cancel.as_ref(), "set") || is_kind(cancel.as_ref(), "lift")) {
            let Some(task) = r.task(m("taskId")?.as_ref())? else { return Ok(ret(true)) };
            if !r.may_cancel(&task, dev.as_ref())? {
                return Ok(ret(false));
            }
            let at = m("cancelAt")?;
            let at = match &at {
                Some(Jv::Str(_)) if r.parse(at.as_ref()).is_finite() => at.clone().unwrap(),
                _ => return Ok(ret(true)),
            };
            let key = if truthy(get(Some(&task), "recurrence")?) { m("date")? } else { Some(Jv::s(ONE_OFF)) };
            if !truthy(key.as_ref()) {
                return Ok(ret(true));
            }
            let mut mark = vec![("by", or_undef(dev)), ("name", or_undef(m("name")?)), ("at", at)];
            if is_kind(cancel.as_ref(), "lift") {
                mark.push(("lifted", Jv::Bool(true)));
            }
            return Ok(call(
                "cancelMark",
                vec![("taskId", or_undef(get(Some(&task), "id")?.cloned())), ("key", key.unwrap()), ("mark", obj(mark))],
                "true",
            ));
        }
        if is_kind(m("status")?.as_ref(), "done") && !r.guard(m("taskId")?.as_ref())? {
            return Ok(ret(false));
        }
        return Ok(call("remoteStatus", status_args()?, "true"));
    }
    if is_kind(ty, "task_approval_report") {
        if !r.proven(m("deviceId")?.as_ref()) {
            return Ok(ret(false));
        }
        return Ok(call(
            "remoteReport",
            vec![
                ("taskId", or_undef(m("taskId")?)),
                ("member", obj(vec![("deviceId", or_undef(m("deviceId")?)), ("name", or_undef(m("name")?)), ("updatedAt", or_undef(m("updatedAt")?))])),
                (
                    "report",
                    obj(vec![
                        ("reportedAt", or_undef(m("reportedAt")?)),
                        ("attachmentId", or_undef(m("attachmentId")?)),
                        ("attachmentMime", or_undef(m("attachmentMime")?)),
                    ]),
                ),
                ("peer", line),
                ("occDate", or_undef(m("date")?)),
            ],
            "ret",
        ));
    }
    if is_kind(ty, "task_approval_decision") {
        if !r.proven(m("senderDeviceId")?.as_ref()) {
            return Ok(ret(false));
        }
        return Ok(call(
            "remoteDecision",
            vec![
                ("taskId", or_undef(m("taskId")?)),
                ("peer", line),
                ("memberDeviceId", or_undef(m("memberDeviceId")?)),
                ("decision", or_undef(m("decision")?)),
                ("updatedAt", or_undef(m("updatedAt")?)),
                ("occDate", or_undef(m("date")?)),
            ],
            "ret",
        ));
    }
    if is_kind(ty, "task_list_invite") {
        let Some(viewer) = viewer_mark(msg) else { return Ok(ret(false)) };
        let sender = m("senderDeviceId")?;
        if !r.proven(sender.as_ref()) {
            return Ok(ret(false));
        }
        let mut args = vec![("incoming", or_undef(m("list")?)), ("myDeviceId", or_undef(me.cloned())), ("senderDeviceId", or_undef(sender))];
        if viewer {
            args.push(("viewer", Jv::Bool(true)));
        }
        return Ok(call("receivedListInvite", args, "true"));
    }
    if is_kind(ty, "task_list_invite_revoke") {
        if !r.proven(m("senderDeviceId")?.as_ref()) {
            return Ok(ret(false));
        }
        let list_id = m("listId")?;
        let owner = r.s.list_owner(list_id.as_ref())?;
        if !truthy(owner.as_ref()) {
            return Ok(held("task_list", list_id.as_ref()));
        }
        if !r.proven(owner.as_ref()) {
            return Ok(ret(false));
        }
        let at = deleted_at(r, m("deletedAt")?.as_ref());
        return Ok(call(
            "listInviteRevoke",
            vec![("listId", or_undef(list_id)), ("origin", or_undef(m("origin")?)), ("deletedAtMs", Jv::Num(at))],
            "ret",
        ));
    }
    if is_kind(ty, "task_invite_revoke") {
        if !r.proven(m("senderDeviceId")?.as_ref()) {
            return Ok(ret(false));
        }
        let origin = match m("origin")? {
            None | Some(Jv::Null) => Jv::s("deleted"),
            Some(o) => o,
        };
        let at = deleted_at(r, m("deletedAt")?.as_ref());
        let task_id = m("taskId")?;
        let mut answer = call(
            "inviteRevoke",
            vec![("taskId", or_undef(task_id.clone())), ("peer", line), ("origin", origin), ("deletedAtMs", Jv::Num(at))],
            "orHeld",
        );
        // Only where no such task is here (4477adi): one that is, from a line
        // not proven yet, waits for the proof and is not filed.
        if r.task(task_id.as_ref())?.is_none() {
            if let (Jv::Obj(o), Jv::Obj(h)) = (&mut answer, held("task", task_id.as_ref())) {
                o.set("held", h.get("held").cloned().unwrap_or(Jv::Null));
            }
        }
        return Ok(answer);
    }
    if is_kind(ty, "task_invite_decline") {
        if !r.proven(m("deviceId")?.as_ref()) {
            return Ok(ret(false));
        }
        return Ok(call(
            "inviteDecline",
            vec![("taskId", or_undef(m("taskId")?)), ("deviceId", or_undef(m("deviceId")?)), ("updatedAt", or_undef(m("updatedAt")?)), ("peer", line)],
            "ret",
        ));
    }
    Err(CoreError::Format("day taskinvites handle: unknown type".into()))
}

/// `Date.parse(msg.deletedAt) || Date.now()`.
fn deleted_at(r: &mut Receive, at: Option<&Jv>) -> f64 {
    let ms = r.parse(at);
    if ms.is_nan() || ms == 0.0 {
        r.s.now_ms()
    } else {
        ms
    }
}

// ── the viewers of a group task or list (4115t) ─────────────────────────────

/// `item.k` that never throws: a missing or foreign item has no member.
fn field<'a>(item: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match def(item) {
        Some(Jv::Obj(o)) => def(o.get(k)),
        _ => None,
    }
}

/// The ids of the item's members (`invitedMembers[].deviceId`) that are set.
fn member_ids(item: Option<&Jv>) -> Vec<Jv> {
    match field(item, "invitedMembers") {
        Some(Jv::Arr(l)) => l.iter().filter_map(|m| field(Some(m), "deviceId")).filter(|id| truthy(Some(id))).cloned().collect(),
        _ => Vec::new(),
    }
}

/// The group members who may look at the item without being invited: its
/// `viewers` that are no member and not its owner, each once, without `me`
/// and my own devices (`own`). An absent or foreign field is none.
pub(super) fn viewer_ids(item: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> Vec<Jv> {
    let Some(Jv::Arr(l)) = field(item, "viewers") else { return Vec::new() };
    let invited = member_ids(item);
    let owner = field(item, "invitedBy");
    let mut out: Vec<Jv> = Vec::new();
    for v in l {
        if !matches!(v, Jv::Str(s) if !s.is_empty()) {
            continue;
        }
        let x = Some(v);
        if same(x, me) || same(x, owner) || own.iter().any(|o| same(Some(o), x)) || invited.iter().any(|i| same(Some(i), x)) || out.iter().any(|o| same(Some(o), x)) {
            continue;
        }
        out.push(v.clone());
    }
    out
}

/// `taskViewerTargets(item, me)`: who gets the item only to look at.
pub fn viewers(a: &Jv) -> Jv {
    let own = match arg(a, "own") {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    };
    Jv::Arr(viewer_ids(arg(a, "item"), arg(a, "me"), &own))
}

/// The item as it travels: who else may look at it stays home — the item's
/// `viewers` and those of a list's items are dropped — and so does the day
/// from which a series still stands here (`pastCut`, 7048).
fn unviewed(item: &Jv) -> Jv {
    let Jv::Obj(o) = item else { return item.clone() };
    let mut o = o.clone();
    o.remove("viewers");
    o.remove("pastCut");
    if let Some(Jv::Arr(items)) = def(o.get("items")).cloned() {
        let items = items
            .into_iter()
            .map(|it| match it {
                Jv::Obj(mut x) => {
                    x.remove("viewers");
                    x.remove("pastCut");
                    Jv::Obj(x)
                }
                x => x,
            })
            .collect();
        o.set("items", Jv::Arr(items));
    }
    Jv::Obj(o)
}

/// `taskInviteFor(msg, to)`: a task or list invite as it goes to `to` — to a
/// viewer marked `viewer` (the whole item, nothing to answer), to anybody else
/// without the mark; never with the list of viewers.
pub fn wire(a: &Jv) -> Jv {
    let msg = arg(a, "msg");
    let Some(Jv::Obj(m)) = msg else { return or_undef(msg.cloned()) };
    let mut out = m.clone();
    out.remove("viewer");
    let key = ["task", "list"].into_iter().find(|k| matches!(def(m.get(k)), Some(Jv::Obj(_))));
    if let Some(k) = key {
        let item = def(m.get(k)).cloned().unwrap();
        let viewer = viewer_ids(Some(&item), None, &[]).iter().any(|v| same(Some(v), arg(a, "to")));
        out.set(k, unviewed(&item));
        if viewer {
            out.set("viewer", Jv::Bool(true));
        }
    }
    Jv::Obj(out)
}

/// The viewer mark of a received invite: `Some(false)` without it, `None` for
/// a mark that is no boolean (refused, the shape of the appointment's wire).
fn viewer_mark(msg: Option<&Jv>) -> Option<bool> {
    match field(msg, "viewer") {
        None => Some(false),
        Some(Jv::Bool(b)) => Some(*b),
        Some(_) => None,
    }
}

/// Whether the peer is reached by the item for a rebuild: `Some(false)` as a
/// member, `Some(true)` as a viewer (only once no member's fact is still
/// open — a sibling device of a member stays a member), `None` not at all.
fn reached_as(a: &Jv, item: &Jv, members: Option<&Jv>, peer: Option<&Jv>, me: Option<&Jv>, asks: &mut Vec<Jv>) -> R<Option<bool>> {
    if involved_in(a, members, peer, asks)? {
        return Ok(Some(false));
    }
    let rows: Vec<Jv> = viewer_ids(Some(item), me, &[]).into_iter().map(|v| obj(vec![("deviceId", v)])).collect();
    if rows.is_empty() || !involved_in(a, Some(&Jv::Arr(rows)), peer, asks)? || !asks.is_empty() {
        return Ok(None);
    }
    Ok(Some(true))
}

/// `taskViewOnly(item)`: a task or list I may only look at.
pub fn view_only(item: Option<&Jv>) -> bool {
    matches!(field(item, "viewer"), Some(Jv::Bool(true)))
}

/// `taskAnswerSilenced(kind, task, list)`: a viewer's own state, report or
/// leave never goes out — nobody asked one of them, and the members' doors
/// would refuse a sender who is none of theirs.
pub fn silent(a: &Jv) -> bool {
    let own = ["task_status_update", "task_list_item_status", "task_approval_report", "task_invite_decline"];
    own.iter().any(|k| is_kind(arg(a, "kind"), k)) && (view_only(arg(a, "task")) || view_only(arg(a, "list")))
}

// ── the questions of the part ───────────────────────────────────────────────

/// A question of part `taskinvites` (the part has no actions: every write
/// is the web's queue or part `tasks`).
pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "key" => key(g("item"))?,
        "row" => row(g("kind")).map(Jv::s),
        "sending" => Some(sending(g("item"))?),
        "view" => Some(Jv::Arr(orders(a)?.iter().map(|o| item(Some(o))).collect::<R<Vec<_>>>()?)),
        "item" => Some(item(g("order"))?),
        "park" => Some(park(a)?),
        "match" => Some(matching(a)?),
        "acked" => Some(acked(a)?),
        "reached" => Some(reached(a)?),
        "legacy" => Some(legacy(a)?),
        "askItems" => Some(ask_items(a)?),
        "step" => Some(step(cx, a)?),
        "after" => Some(after(a)?),
        "capped" => Some(capped(a)?),
        "involved" => Some(involved(a)?),
        "consistent" => Some(Jv::Bool(consistent(g("msg"))?)),
        "rebuild" => Some(rebuild(cx, a)?),
        "handle" => Some(handle(cx, a)?),
        "viewers" => Some(viewers(a)),
        "wire" => Some(wire(a)),
        "viewOnly" => Some(Jv::Bool(view_only(g("item")))),
        "silent" => Some(Jv::Bool(silent(a))),
        "removal" => Some(super::task_messages::removal(a)?),
        "listRevoke" => Some(super::task_messages::list_revoke(a)?),
        "groups" => Some(super::task_messages::groups(a)?),
        "listPeerIds" => Some(super::task_messages::list_peer_ids(a)?),
        "declineFiled" => Some(Jv::Bool(super::task_messages::decline_filed(a))),
        "nudge" => Some(super::task_messages::nudge(a)?),
        other => return Err(CoreError::Format(format!("day taskinvites question: unknown variant `{other}`"))),
    })
}
