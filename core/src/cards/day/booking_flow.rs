//! The booking flow card 5 decided on the web until 4460av (cover 4460; card
//! 6 6.12, 190b, 379c, 3005x, 4720c, 4882f, 4913e), in part `bookings`:
//!
//! * `settleCounter` (act) — a booking on exactly the slot the moderator
//!   offered a member as a counter proposal accepts that request, only when
//!   the slot now is that member's;
//! * `cancelRequestOfSlot` (act) — a cancelled booking ends the request it
//!   came from: the accepted request bound to that slot, else the first one
//!   without a slot only while the member holds no booking in the template;
//! * `counterSlot` — the slot a counter proposal offers, or none;
//! * `deviceMembers` — a Haus's members that have a device id;
//! * `memberSigs` / `changed` — a member's role signature and whose view is
//!   due (new members and changed roles, never me; nothing at the first look);
//! * `emptyView` / `forViewers` — a Gast gets the empty view, not nothing;
//! * `relayTo` — never to the house's placeholder member;
//! * `moderates` — whether I am the template's moderator;
//! * `relayPlan` — what an incoming relay message does: a sync is taken in,
//!   a pull is answered only to a member of the Haus (empty to a Gast), a
//!   Gast's booking or request only gets the (empty) view back, the rest is
//!   applied with its follow-up. Card 6's facts (member, may see) are asked
//!   with `{need}`.

use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv, U16};
use crate::viewmodel::Context;

use super::bookings::{actor, filter, is, list, position};
use super::js::{def, get, or_undef, same, to_str, truthy, R};
use super::arg;
use crate::doors::keys;

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn templates(cx: &Context) -> Jv {
    super::bookings::load(cx, &keys::AREGOLAND_BOOKING_TEMPLATES)
}

fn requests(cx: &Context) -> Jv {
    super::bookings::load(cx, &keys::AREGOLAND_BOOKING_REQUESTS)
}

fn find(a: &[Jv], f: impl FnMut(&Jv) -> R<bool>) -> R<Option<Jv>> {
    Ok(position(a, f)?.map(|i| a[i].clone()))
}

fn lit(v: Option<&Jv>, s: &str) -> bool {
    same(v, Some(&Jv::s(s)))
}

/// `settleCounterRequest(templateId, slotId, memberId)`.
pub fn settle_counter(cx: &Context, tid: Option<&Jv>, sid: Option<&Jv>, mid: Option<&Jv>) -> R<bool> {
    let all = templates(cx);
    let Some(tmpl) = find(list(&all, "find")?, |t| is(t, "id", tid))? else { return Ok(false) };
    let slots = or_undef(get(Some(&tmpl), "slots")?.cloned());
    let Some(slot) = find(list(&slots, "find")?, |s| is(s, "id", sid))? else { return Ok(false) };
    if !lit(get(Some(&slot), "status")?, "booked") || !is(&slot, "bookedBy", mid)? {
        return Ok(false);
    }
    let reqs = requests(cx);
    let req = find(list(&reqs, "find")?, |r| {
        Ok(is(r, "templateId", tid)? && is(r, "requestedBy", mid)? && lit(get(Some(r), "status")?, "counter") && is(r, "counterSlotId", sid)?)
    })?;
    let Some(req) = req else { return Ok(false) };
    set_status(cx, get(Some(&req), "id")?, "accepted")?;
    Ok(true)
}

/// `updateRequestStatus(id, status)`: the first request of that id.
fn set_status(cx: &Context, id: Option<&Jv>, status: &str) -> R<()> {
    let mut all = requests(cx);
    if let Jv::Arr(a) = &mut all {
        if let Some(i) = position(a, |r| is(r, "id", id))? {
            match &mut a[i] {
                Jv::Obj(o) => o.set("status", Jv::s(status)),
                _ => return Err(type_error("Cannot create property 'status' on a primitive")),
            }
            super::bookings::save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &all);
        }
        return Ok(());
    }
    list(&all, "findIndex").map(|_| ())
}

/// `cancelRequestOfSlot(templateId, slotId, memberId)`.
pub fn cancel_request_of_slot(cx: &Context, tid: Option<&Jv>, sid: Option<&Jv>, mid: Option<&Jv>) -> R<bool> {
    let all = requests(cx);
    let accepted = filter(list(&all, "filter")?, |r| {
        Ok(is(r, "templateId", tid)? && is(r, "requestedBy", mid)? && lit(get(Some(r), "status")?, "accepted"))
    })?;
    let mut target = find(&accepted, |r| is(r, "counterSlotId", sid))?;
    if target.is_none() {
        let ts = templates(cx);
        let tmpl = find(list(&ts, "find")?, |t| is(t, "id", tid))?;
        let holds = match &tmpl {
            None => false,
            Some(t) => {
                let slots = or_undef(get(Some(t), "slots")?.cloned());
                position(list(&slots, "some")?, |s| Ok(lit(get(Some(s), "status")?, "booked") && is(s, "bookedBy", mid)?))?.is_some()
            }
        };
        let unbound = filter(&accepted, |r| Ok(!truthy(get(Some(r), "counterSlotId")?)))?;
        if !holds && !unbound.is_empty() {
            target = Some(unbound[0].clone());
        }
    }
    let Some(target) = target else { return Ok(false) };
    let id = get(Some(&target), "id")?.cloned();
    let mut out = Vec::new();
    for r in list(&all, "map")? {
        if is(r, "id", id.as_ref())? {
            let mut o = r.spread();
            o.set("status", Jv::s("cancelled"));
            out.push(Jv::Obj(o));
        } else {
            out.push(r.clone());
        }
    }
    super::bookings::save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &Jv::Arr(out));
    Ok(true)
}

/// `takeCounterProposal`'s gate: the offered slot, or `null`.
pub fn counter_slot(req: Option<&Jv>) -> R<Jv> {
    if !lit(get(req, "status")?, "counter") {
        return Ok(Jv::Null);
    }
    let slot = get(req, "counterSlotId")?;
    Ok(if truthy(slot) { slot.unwrap().clone() } else { Jv::Null })
}

fn has_device(m: &Jv) -> bool {
    match m {
        Jv::Obj(o) => matches!(def(o.get("deviceId")), Some(Jv::Str(s)) if !s.is_empty()),
        _ => false,
    }
}

/// `(members ?? []).filter(m => typeof m?.deviceId === "string" && m.deviceId)`.
pub fn device_members(members: Option<&Jv>) -> R<Jv> {
    match def(members) {
        None | Some(Jv::Null) => Ok(Jv::Arr(Vec::new())),
        Some(Jv::Arr(l)) => Ok(Jv::Arr(l.iter().filter(|m| has_device(m)).cloned().collect())),
        Some(_) => Err(type_error("members.filter is not a function")),
    }
}

/// `String(m.role ?? "")|roles sorted, joined`.
fn signature(m: &Jv) -> U16 {
    let role = match m {
        Jv::Obj(o) => def(o.get("role")).filter(|r| !matches!(r, Jv::Null)).cloned(),
        _ => None,
    };
    let mut out = match role {
        Some(r) => to_str(Some(&r)),
        None => Vec::new(),
    };
    out.push(u16::from(b'|'));
    if let Jv::Obj(o) = m {
        if let Some(Jv::Arr(roles)) = def(o.get("roles")) {
            let mut rs: Vec<U16> = roles.iter().map(|r| to_str(Some(r))).collect();
            rs.sort();
            for (i, r) in rs.iter().enumerate() {
                if i > 0 {
                    out.push(u16::from(b','));
                }
                out.extend(r);
            }
        }
    }
    out
}

/// The members' signatures as `[[deviceId, signature], …]` (`Map` order: a
/// device's first place, its last signature).
pub fn member_sigs(members: Option<&Jv>) -> Jv {
    let mut out: Vec<(U16, U16)> = Vec::new();
    let mut at: std::collections::HashMap<U16, usize> = std::collections::HashMap::new();
    if let Some(Jv::Arr(l)) = def(members) {
        for m in l {
            if !has_device(m) {
                continue;
            }
            let Jv::Obj(o) = m else { continue };
            let Some(Jv::Str(id)) = def(o.get("deviceId")) else { continue };
            let sig = signature(m);
            match at.get(id) {
                Some(&i) => out[i].1 = sig,
                None => {
                    at.insert(id.clone(), out.len());
                    out.push((id.clone(), sig));
                }
            }
        }
    }
    Jv::Arr(out.into_iter().map(|(id, sig)| Jv::Arr(vec![Jv::Str(id), Jv::Str(sig)])).collect())
}

fn pairs(v: Option<&Jv>) -> Vec<(Jv, Jv)> {
    match def(v) {
        Some(Jv::Arr(l)) => l
            .iter()
            .filter_map(|p| match p {
                Jv::Arr(x) if x.len() == 2 => Some((x[0].clone(), x[1].clone())),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// `changedMembers(before, now, myId)` over `[[id, sig], …]`; `before`
/// `null` is the first look.
pub fn changed(before: Option<&Jv>, now: Option<&Jv>, my: Option<&Jv>) -> Jv {
    let Some(b) = def(before).filter(|b| !matches!(b, Jv::Null)) else { return Jv::Arr(Vec::new()) };
    let mut seen: std::collections::HashMap<U16, Jv> = std::collections::HashMap::new();
    for (id, sig) in pairs(Some(b)) {
        if let Jv::Str(s) = id {
            seen.insert(s, sig);
        }
    }
    let mut out = Vec::new();
    for (id, sig) in pairs(now) {
        if same(Some(&id), my) {
            continue;
        }
        let old = match &id {
            Jv::Str(s) => seen.get(s),
            _ => None,
        };
        if !matches!(old, Some(o) if same(Some(o), Some(&sig))) {
            out.push(id);
        }
    }
    Jv::Arr(out)
}

/// A Gast's view: a sync of nothing.
pub fn empty_view(space: Option<&Jv>, moderator: Option<&Jv>) -> Jv {
    obj(vec![
        ("kind", Jv::s("sync")),
        ("spaceId", or_undef(space.cloned())),
        ("senderId", or_undef(moderator.cloned())),
        ("templates", Jv::Arr(Vec::new())),
        ("requests", Jv::Arr(Vec::new())),
    ])
}

/// `forViewers`: each message as it may go (`visible[i]` from card 6).
pub fn for_viewers(a: &Jv) -> R<Jv> {
    let msgs = or_undef(arg(a, "msgs").cloned());
    let visible = match arg(a, "visible") {
        Some(Jv::Arr(v)) => v.clone(),
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for (i, m) in list(&msgs, "map")?.iter().enumerate() {
        if matches!(visible.get(i), Some(Jv::Bool(true))) {
            out.push(m.clone());
        } else {
            out.push(obj(vec![("to", or_undef(get(Some(m), "to")?.cloned())), ("message", empty_view(arg(a, "spaceId"), arg(a, "moderatorId")))]));
        }
    }
    Ok(Jv::Arr(out))
}

/// Whether a relay may go to `target`: never the house's placeholder member.
pub fn relay_to(target: Option<&Jv>) -> bool {
    !lit(target, "aregoland")
}

/// `template.createdBy === memberId`.
pub fn moderates(template: Option<&Jv>, member: Option<&Jv>) -> R<bool> {
    Ok(same(get(template, "createdBy")?, member))
}

/// What an incoming relay message does (`msg`, card 6's `member` and `visible`).
pub fn relay_plan(a: &Jv) -> R<Jv> {
    let msg = arg(a, "msg");
    let kind = get(msg, "kind")?;
    let plan = |d: &str| obj(vec![("do", Jv::s(d))]);
    let need = |id: Jv, facts: &[&str]| obj(vec![("need", id), ("facts", Jv::Arr(facts.iter().map(|f| Jv::s(f)).collect()))]);
    if lit(kind, "sync") {
        return Ok(plan("incoming"));
    }
    if lit(kind, "request_sync") {
        let Some(member) = arg(a, "member") else { return Ok(need(or_undef(get(msg, "requesterId")?.cloned()), &["member", "visible"])) };
        if !truthy(Some(member)) {
            return Ok(plan("none"));
        }
        return Ok(obj(vec![("do", Jv::s("answer")), ("empty", Jv::Bool(!truthy(arg(a, "visible"))))]));
    }
    if lit(kind, "book_slot") || lit(kind, "submit_request") {
        let Some(visible) = arg(a, "visible") else { return Ok(need(actor(msg), &["visible"])) };
        if !truthy(Some(visible)) {
            return Ok(plan("distribute"));
        }
    }
    let mut out = vec![("do", Jv::s("apply"))];
    if lit(kind, "book_slot") {
        out.push(("follow", Jv::s("settle")));
    } else if lit(kind, "cancel_slot") {
        out.push(("follow", Jv::s("cancelRequest")));
    }
    Ok(obj(out))
}
