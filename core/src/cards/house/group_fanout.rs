//! The circle's group event fan-out and the attachment ids, slice e (card 6
//! 6.141 part 7e, for card 11; 4014e) — `group-fanout.ts` (1188/1484/3005)
//! and the record rules left in `group-attachments.ts`.
//!
//! * **What an event to the members sends**, in order: the frame around the
//!   caller's part (`_t: group_event`, the group, my device, my name, the
//!   time — the caller's part laid over it as the web spread it), for
//!   `member_added` the full invitation to the new member (`group_announce`
//!   with the group's meta and the member list as id, name, avatar and role —
//!   not waited for, the others must not wait for him) and the event to the
//!   rest; each event split by whether its recipient may see my name (3005:
//!   asked of the web as `mayCarry`, per recipient) — who may not gets it with
//!   an empty name. The recipients are read before anything is awaited
//!   (1484) — on the web, which hands them in.
//! * **Whether every recipient is served** by the delivery door's outcome
//!   (1414s/1758m): it had a target, and when it is still pending its parking
//!   held.
//! * **An attachment id** `att-` + ten random bytes in lower hex, and what
//!   the orphan run lists of one stored blob (its container and kind).
//!
//! The sending, the founder proof's refresh (1380), the blob store, and the
//! queues and the orphan record (card 11's `circle/attachments.rs`) stay
//! where they are.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::includes;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["groupEventSends", "nameGateParts", "groupFanoutServed", "attachmentIdOf", "attachmentListingEntry"];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn part(evt: Jv, to: Vec<Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("evt", Some(evt)).set("to", Some(Jv::Arr(to)));
    o.done()
}

/// `nameGateParts(evt, recipients)`.
fn name_gate(r: &mut Run, evt: &Jv, recipients: &[Jv]) -> S<Vec<Jv>> {
    if !truthy(dot(Some(evt), "senderName")?.as_ref()) {
        return Ok(vec![part(evt.clone(), recipients.to_vec())]);
    }
    let mut named = Vec::new();
    let mut unnamed = Vec::new();
    for t in recipients {
        let id = dot(Some(t), "deviceId")?;
        if r.check("mayCarry", vec![arg_text(id.as_ref())]) {
            named.push(t.clone());
        } else {
            unnamed.push(t.clone());
        }
    }
    let mut parts = Vec::new();
    if !named.is_empty() {
        parts.push(part(evt.clone(), named));
    }
    if !unnamed.is_empty() {
        let mut e = Lit::new();
        e.spread(Some(evt));
        e.set("senderName", Some(s("")));
        parts.push(part(e.done(), unnamed));
    }
    Ok(parts)
}

fn send(wait: bool, parts: Vec<Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("wait", Some(Jv::Bool(wait))).set("parts", Some(Jv::Arr(parts)));
    o.done()
}

/// `groupEventSends(me, groupId, partial, recipients, ts, members, groupMeta)`.
fn sends(r: &mut Run, me: Option<&Jv>, group: Option<Jv>, partial: Option<&Jv>, recipients: Option<&Jv>, ts: Option<Jv>, members: Option<&Jv>, meta: Option<Jv>) -> S<Jv> {
    let list = elements(recipients)?.clone();
    if list.is_empty() {
        return Ok(Jv::Arr(Vec::new()));
    }
    let mut base = Lit::new();
    base.set("_t", Some(s("group_event")))
        .set("groupId", group)
        .set("senderDeviceId", dot(me, "deviceId")?)
        .set("senderName", dot(me, "displayName")?)
        .set("ts", ts);
    let base = base.done();
    let with_partial = || {
        let mut e = Lit::new();
        e.spread(Some(&base));
        e.spread(partial);
        e.done()
    };
    let mut out = Vec::new();
    let added = if matches!(dot(partial, "action")?, Some(Jv::Str(t)) if t == u16s("member_added")) {
        dot(partial, "member")?.filter(|m| m.truthy())
    } else {
        None
    };
    if let Some(member) = added {
        let id = dot(Some(&member), "deviceId")?;
        let same = |t: &Jv| -> S<bool> { Ok(matches!((dot(Some(t), "deviceId")?, id.as_ref()), (Some(a), Some(b)) if a.strict_eq(b)) || (dot(Some(t), "deviceId")?.is_none() && id.is_none())) };
        let mut to_added = Vec::new();
        let mut to_rest = Vec::new();
        for t in &list {
            if same(t)? {
                to_added.push(t.clone());
            } else {
                to_rest.push(t.clone());
            }
        }
        if !to_added.is_empty() {
            let mut wire = Vec::new();
            for m in elements(members)? {
                let mut w = Lit::new();
                for k in ["deviceId", "displayName", "avatar", "role"] {
                    w.set(k, dot(Some(m), k)?);
                }
                wire.push(w.done());
            }
            let mut e = Lit::new();
            e.spread(Some(&base));
            e.set("action", Some(s("group_announce"))).set("groupMeta", meta).set("members", Some(Jv::Arr(wire)));
            let parts = name_gate(r, &e.done(), &to_added)?;
            out.push(send(false, parts));
        }
        if !to_rest.is_empty() {
            let parts = name_gate(r, &with_partial(), &to_rest)?;
            out.push(send(true, parts));
        }
        return Ok(Jv::Arr(out));
    }
    let parts = name_gate(r, &with_partial(), &list)?;
    out.push(send(true, parts));
    Ok(Jv::Arr(out))
}

/// `groupFanoutServed(recipients, outcome)`.
fn served(recipients: Option<&Jv>, outcome: Option<&Jv>) -> S<bool> {
    let targets = dot(outcome, "targets")?;
    let pending = dot(outcome, "pendingDeviceIds")?.unwrap_or(Jv::Null);
    let parked = dot(outcome, "parkedDeviceIds")?.unwrap_or(Jv::Null);
    for rcp in elements(recipients)? {
        let id = dot(Some(rcp), "deviceId")?;
        let mut hit = false;
        for t in elements(targets.as_ref())? {
            if matches!((dot(Some(t), "deviceId")?, id.as_ref()), (Some(a), Some(b)) if a.strict_eq(b)) {
                hit = true;
                break;
            }
        }
        if !hit || (includes(&pending, id.as_ref())? && !includes(&parked, id.as_ref())?) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `attachmentIdOf(random)`: `att-` + the bytes in lower hex.
fn attachment_id(random: Option<&Jv>) -> S<Jv> {
    let mut out = String::from("att-");
    for b in elements(random)? {
        match b {
            Jv::Num(n) if n.fract() == 0.0 && (0.0..=255.0).contains(n) => out.push_str(&format!("{:02x}", *n as u8)),
            _ => return Err(super::bad("attachmentIdOf: a byte out of range".into()).into()),
        }
    }
    Ok(s(&out))
}

/// `attachmentListingEntry(key, blob)`.
fn listing(key: Option<&Jv>, blob: Option<&Jv>) -> S<Jv> {
    let get = |k: &str| match blob {
        None | Some(Jv::Null) => Ok(None),
        b => dot(b, k),
    };
    let container = match get("groupId")? {
        Some(v @ Jv::Str(_)) => v,
        _ => s(""),
    };
    let scope = if matches!(get("scope")?, Some(Jv::Str(t)) if t == u16s("task")) { "task" } else { "group" };
    let mut o = Lit::new();
    o.set("id", Some(Jv::Str(js::string_of(key)))).set("container", Some(container)).set("scope", Some(s(scope)));
    Ok(o.done())
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "groupEventSends" => {
            let (me, g, p, rc, ts, mb, meta) = (a("me")?, a("groupId")?, a("partial")?, a("recipients")?, a("ts")?, a("members")?, a("groupMeta")?);
            sends(r, me.as_ref(), g, p.as_ref(), rc.as_ref(), ts, mb.as_ref(), meta)?
        }
        "nameGateParts" => {
            let (evt, rc) = (a("evt")?, a("recipients")?);
            let list = elements(rc.as_ref())?.clone();
            Jv::Arr(name_gate(r, evt.as_ref().ok_or_else(|| super::bad("nameGateParts: no evt".into()))?, &list)?)
        }
        "groupFanoutServed" => {
            let (rc, out) = (a("recipients")?, a("outcome")?);
            Jv::Bool(served(rc.as_ref(), out.as_ref())?)
        }
        "attachmentIdOf" => attachment_id(a("random")?.as_ref())?,
        "attachmentListingEntry" => {
            let (k, b) = (a("key")?, a("blob")?);
            listing(k.as_ref(), b.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
