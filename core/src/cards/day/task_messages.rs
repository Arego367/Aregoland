//! The task messages card 5 decided on the web until 4460au (cover 4460;
//! card 5 5.41, 5.60, 817b, 1967f, 2076, 3301, 4115t, 5314), questions of
//! part `taskinvites`:
//!
//! * `removal` — a deleted shared task (`tasks.ts`' removal messages): nothing
//!   when it has no members and no viewers, or when I only looked at it; the
//!   roles are thought ACCOUNT-wide (my device and my own devices `own`): a
//!   task another account invited me to is left with a decline as the member
//!   entry that stands for my account, to its creator and the other members;
//!   my own task is withdrawn from the members and its viewers, sent as its
//!   `invitedBy` (the id the copies hold), with the withdrawal's display
//!   snapshot. The adapter stamps, names (`nameOf`, the own shareable name),
//!   notes the echo and sends.
//! * `listRevoke` — a deleted shared list: only its creator withdraws it, to
//!   the given ids without my own; the snapshot only for `deleted`.
//! * `groups` — one invite's recipients in their two groups (invitees,
//!   viewers), each with the packet as it goes to them.
//! * `listPeerIds` — whose proof makes the line a list's peer (owner first,
//!   then the members, up to the first unreadable one: `broken`).
//! * `declineFiled` — whether a leave's outcome is an end state.
//! * `nudge` — what a received task does to its nudge: an open one gets a
//!   fresh plan, a closed one-off loses it, a closed series keeps it.

use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv};

use super::js::{def, get, iterate, or_undef, same, same_value_zero, truthy, R};
use super::task_invitations::{viewer_ids, wire};

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn none() -> Jv {
    obj(vec![("way", Jv::s("none"))])
}

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

/// `Set.has` over `[me, ...own]`.
fn mine(ids: &[Jv], v: Option<&Jv>) -> bool {
    let v = or_undef(v.cloned());
    ids.iter().any(|i| same_value_zero(i, &v))
}

fn my_ids(a: &Jv) -> Vec<Jv> {
    let mut ids = vec![or_undef(arg(a, "me").cloned())];
    if let Some(Jv::Arr(l)) = arg(a, "own") {
        ids.extend(l.iter().cloned());
    }
    ids
}

/// `x?.length` as the web read it.
fn length(v: Option<&Jv>) -> R<Option<Jv>> {
    Ok(match def(v) {
        None | Some(Jv::Null) => None,
        Some(Jv::Arr(l)) => Some(Jv::Num(l.len() as f64)),
        Some(Jv::Str(s)) => Some(Jv::Num(s.len() as f64)),
        Some(x) => get(Some(x), "length")?.cloned(),
    })
}

/// `new Set(...)`'s order: each value once, strings looked up by hash.
struct Unique {
    out: Vec<Jv>,
    seen: std::collections::HashSet<Vec<u16>>,
}

impl Unique {
    fn new() -> Self {
        Unique { out: Vec::new(), seen: std::collections::HashSet::new() }
    }
    fn has(&self, v: &Jv) -> bool {
        match v {
            Jv::Str(s) => self.seen.contains(s),
            _ => self.out.iter().any(|o| same_value_zero(o, v)),
        }
    }
    fn push(&mut self, v: Jv) {
        if self.has(&v) {
            return;
        }
        if let Jv::Str(s) = &v {
            self.seen.insert(s.clone());
        }
        self.out.push(v);
    }
}

/// `a ?? b`.
fn nullish_or(v: Option<&Jv>, b: Jv) -> Jv {
    match def(v) {
        None | Some(Jv::Null) => b,
        Some(x) => x.clone(),
    }
}

/// The removal messages of a deleted task (`task`, `me`, `own`).
pub fn removal(a: &Jv) -> R<Jv> {
    let task = arg(a, "task");
    let me = arg(a, "me");
    let raw = get(task, "invitedMembers")?;
    let members_v = nullish_or(raw, Jv::Arr(Vec::new()));
    let len = length(Some(&members_v))?;
    if same(len.as_ref(), Some(&Jv::Num(0.0))) && !truthy(length(get(task, "viewers")?)?.as_ref()) {
        return Ok(none());
    }
    // 4115t: I only looked at it — nothing of mine goes out.
    if matches!(get(task, "viewer")?, Some(Jv::Bool(true))) {
        return Ok(none());
    }
    let members = match &members_v {
        Jv::Arr(l) => l.clone(),
        _ => return Err(type_error("members.map is not a function")),
    };
    let ids = my_ids(a);
    let mut others: Vec<Jv> = Vec::new();
    for m in &members {
        let d = get(Some(m), "deviceId")?;
        if truthy(d) && !mine(&ids, d) {
            others.push(or_undef(d.cloned()));
        }
    }
    let by = get(task, "invitedBy")?;
    if truthy(by) && !mine(&ids, by) {
        let mut entry = None;
        for m in &members {
            if mine(&ids, get(Some(m), "deviceId")?) {
                entry = Some(m);
                break;
            }
        }
        let entry_id = match entry {
            Some(m) => get(Some(m), "deviceId")?.cloned(),
            None => None,
        };
        let device = nullish_or(entry_id.as_ref(), or_undef(me.cloned()));
        let name = match entry {
            Some(m) => get(Some(m), "name")?.filter(|n| !matches!(n, Jv::Null)).cloned(),
            None => None,
        };
        let mut recipients = Unique::new();
        recipients.push(or_undef(by.cloned()));
        for o in others {
            recipients.push(o);
        }
        let recipients = recipients.out;
        let mut out = vec![("way", Jv::s("decline")), ("deviceId", device)];
        match name {
            Some(n) => out.push(("name", n)),
            None => out.push(("nameOf", or_undef(entry_id))),
        }
        out.push(("recipients", Jv::Arr(recipients)));
        return Ok(obj(out));
    }
    let own = match arg(a, "own") {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    };
    // `others.push(...viewers.filter(v => !others.includes(v)))`: the members
    // stay as they are (a double stays double), a viewer comes once.
    let mut known = Unique::new();
    for o in &others {
        known.push(o.clone());
    }
    for v in viewer_ids(task, me, &own) {
        if !known.has(&v) {
            others.push(v);
        }
    }
    if others.is_empty() {
        return Ok(none());
    }
    let echo = obj(vec![
        ("listId", or_undef(get(task, "listId")?.cloned())),
        ("dueDate", or_undef(get(task, "dueDate")?.cloned())),
        ("recurring", Jv::Bool(truthy(get(task, "recurrence")?))),
        ("color", or_undef(get(task, "color")?.cloned())),
    ]);
    Ok(obj(vec![
        ("way", Jv::s("revoke")),
        ("senderDeviceId", nullish_or(by, or_undef(me.cloned()))),
        ("recipients", Jv::Arr(others)),
        ("echo", echo),
    ]))
}

/// The withdrawal of a deleted list (`list`, `origin`, `ids`, `me`, `own`).
pub fn list_revoke(a: &Jv) -> R<Jv> {
    let list = arg(a, "list");
    let ids = my_ids(a);
    let by = get(list, "invitedBy")?;
    if truthy(by) && !mine(&ids, by) {
        return Ok(none());
    }
    let mut others = Vec::new();
    for d in iterate(arg(a, "ids"))? {
        if truthy(Some(&d)) && !mine(&ids, Some(&d)) {
            others.push(d);
        }
    }
    if others.is_empty() {
        return Ok(none());
    }
    Ok(obj(vec![
        ("way", Jv::s("revoke")),
        ("senderDeviceId", nullish_or(by, or_undef(arg(a, "me").cloned()))),
        ("recipients", Jv::Arr(others)),
        ("echo", Jv::Bool(same(arg(a, "origin"), Some(&Jv::s("deleted"))))),
    ]))
}

/// One invite's recipients in their groups (`msg`, `recipients`): a group's
/// mark and the packet's are read only while there is a group to hold it to
/// (`groups.find(x => !!x.msg.viewer === !!wire.viewer)`).
pub fn groups(a: &Jv) -> R<Jv> {
    let msg = or_undef(arg(a, "msg").cloned());
    let mut groups: Vec<(Jv, Vec<Jv>)> = Vec::new();
    for to in iterate(arg(a, "recipients"))? {
        let w = wire(&obj(vec![("msg", msg.clone()), ("to", to.clone())]));
        let mut at = None;
        for (i, g) in groups.iter().enumerate() {
            let x = truthy(get(Some(&g.0), "viewer")?);
            if x == truthy(get(Some(&w), "viewer")?) {
                at = Some(i);
                break;
            }
        }
        match at {
            Some(i) => groups[i].1.push(to),
            None => groups.push((w, vec![to])),
        }
    }
    Ok(Jv::Arr(groups.into_iter().map(|(m, to)| obj(vec![("msg", m), ("recipientDeviceIds", Jv::Arr(to))])).collect()))
}

/// Whose proof makes the line a list's peer (`list`, `peer`).
pub fn list_peer_ids(a: &Jv) -> R<Jv> {
    let list = arg(a, "list");
    let mut ids = Vec::new();
    if !truthy(list) || !truthy(arg(a, "peer")) {
        return Ok(obj(vec![("ids", Jv::Arr(ids))]));
    }
    let by = get(list, "invitedBy")?;
    if truthy(by) {
        ids.push(or_undef(by.cloned()));
    }
    let members = nullish_or(get(list, "invitedMembers")?, Jv::Arr(Vec::new()));
    let Jv::Arr(members) = members else {
        return Ok(obj(vec![("ids", Jv::Arr(ids)), ("broken", Jv::Bool(true))]));
    };
    for m in &members {
        match get(Some(m), "deviceId") {
            Ok(d) => ids.push(or_undef(d.cloned())),
            Err(_) => return Ok(obj(vec![("ids", Jv::Arr(ids)), ("broken", Jv::Bool(true))])),
        }
    }
    Ok(obj(vec![("ids", Jv::Arr(ids))]))
}

/// Whether a leave's outcome is an end state the receipt may confirm (5314).
pub fn decline_filed(a: &Jv) -> bool {
    let o = arg(a, "outcome");
    !same(o, Some(&Jv::s("unproven"))) && !same(o, Some(&Jv::s("absent")))
}

/// What a received task does to its nudge: `schedule`, `cancel` or `keep`.
pub fn nudge(a: &Jv) -> R<Jv> {
    let task = arg(a, "task");
    Ok(Jv::s(if same(get(task, "status")?, Some(&Jv::s("open"))) {
        "schedule"
    } else if !truthy(get(task, "recurrence")?) {
        "cancel"
    } else {
        "keep"
    }))
}
