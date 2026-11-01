//! A circle invitation's records on this device (4012a, card 6 6.141 part
//! 5a, for card 11): an invitation this device could not check
//! (`group-invite-uncheckable.ts`, 2038), what the inviter learns of the own
//! sending (`group-invite-status.ts`, 1950/2038) and a held invitation that
//! went through and became no group (`group-invitation-done.ts`).
//!
//! THE UNCHECKABLE ONES (`aregoland_group_invites_uncheckable`) keep the
//! sender's device id and a time — nothing from the line, no name, no group
//! id (S13/S17). One row per sender: a second refused invitation replaces
//! the row. The cap of [`MAX_UNCHECKABLE`] is the second bolt; at it the
//! OLDEST goes. Whether it was the clock and whether the sender has a row is
//! the caller's answer, not this file's.
//!
//! THE INVITE RESULT (`aregoland_group_invite_result`) is one `{supplied,
//! at}` per group. The state read off it is `lost` (not every member was
//! supplied) before `stopped` before `on-the-way` before `arrived` — the
//! outbox's state is asked of the web (`pending(groupId)`:
//! `pendingGroupEventState(groupId, "group_announce")`), and only when the
//! result says every member was supplied. The event fires even when the
//! store refused the write — then the older answer stands.
//!
//! THE DONE ONES (`aregoland_group_invitations_done`) are `{groupId, at}`;
//! an entry without a text id is none. Which group is over for the group
//! store's one write is asked of the web (`isOver(groupId)`).
//!
//! All three read the way `readLocal` reads: a write a full device refused
//! waits on the shelf and is read from there. The events stay on the web —
//! a writer's answer says whether to fire.

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::{keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 11] = [
    "loadUncheckableInvitations", "noteUncheckableInvitation", "dropUncheckableInvitation",
    "noteGroupInviteResult", "dropGroupInviteResult", "groupInviteStatus",
    "loadDoneGroupInvitations", "noteDoneGroupInvitation", "clearDoneGroupInvitation", "clearDoneGroupInvitationsWhere", "dismissDoneGroupInvitation",
];
/// The writers: their last round is an action.
pub const WRITERS: [&str; 8] = [
    "noteUncheckableInvitation", "dropUncheckableInvitation", "noteGroupInviteResult", "dropGroupInviteResult",
    "noteDoneGroupInvitation", "clearDoneGroupInvitation", "clearDoneGroupInvitationsWhere", "dismissDoneGroupInvitation",
];

/// `MAX_UNCHECKABLE`: the second bolt, not the first.
pub const MAX_UNCHECKABLE: usize = 20;

/// `readLocalList(key)`: the list, `[]` for none, broken JSON or no list.
fn read_list(r: &Run, key: &LocalKey) -> Vec<Jv> {
    match pjs::read(r.cx, key).filter(|t| !t.is_empty()).as_deref().map(Jv::parse) {
        Some(Some(Jv::Arr(a))) => a,
        _ => Vec::new(),
    }
}

/// `writeLocalList(key, items)`: an empty list drops the key; `false` = the
/// store did not take it (a full device: it waits on the shelf).
fn write_list(r: &Run, key: &LocalKey, items: Vec<Jv>) -> bool {
    if !r.write || r.ask.needs() {
        return true;
    }
    if items.is_empty() {
        pjs::drop(r.cx, key);
        return true;
    }
    pjs::write(r.cx, key, &Jv::Arr(items).text())
}

/// `{ret, changed}` — the web fires its event on `changed`.
fn told(ret: bool, changed: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("ret", Jv::Bool(ret));
    o.set("changed", Jv::Bool(changed));
    Jv::Obj(o)
}

/// `ret` and `changed` of a list write that took place.
fn stored(ok: bool) -> Jv {
    told(ok, ok)
}

// ── an invitation this device could not check ──────────────────────────────

fn uncheckable_row(sender: Jv, at: Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("senderDeviceId", sender);
    o.set("at", at);
    Jv::Obj(o)
}

/// `loadUncheckableInvitations()`: a row is an object with a text sender id
/// that is not empty; its time is `Number(at) || 0`.
fn load_uncheckable(r: &Run) -> S<Vec<Jv>> {
    let mut out = Vec::new();
    for e in read_list(r, &keys::AREGOLAND_GROUP_INVITES_UNCHECKABLE) {
        if !e.truthy() || !js::is_object(Some(&e)) {
            continue;
        }
        let Some(sender @ Jv::Str(_)) = dot(Some(&e), "senderDeviceId")? else { continue };
        if !sender.truthy() {
            continue;
        }
        let n = pjs::number(dot(Some(&e), "at")?.as_ref());
        out.push(uncheckable_row(sender, Jv::Num(if n.is_nan() || n == 0.0 { 0.0 } else { n })));
    }
    Ok(out)
}

/// `(a, b) => a.at - b.at` as an order (NaN reads as equal: a stable sort keeps them).
fn by_at(a: &Jv, b: &Jv) -> std::cmp::Ordering {
    let at = |x: &Jv| pjs::number(x.get("at"));
    (at(a) - at(b)).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
}

/// `noteUncheckableInvitation(senderDeviceId, now)`.
fn note_uncheckable(r: &Run, sender: Option<&Jv>, now: Option<Jv>) -> S<bool> {
    if !truthy(sender) {
        return Ok(false);
    }
    let sender = sender.unwrap();
    let mut rest: Vec<Jv> = load_uncheckable(r)?.into_iter().filter(|e| !same(e.get("senderDeviceId"), Some(sender))).collect();
    rest.push(uncheckable_row(sender.clone(), now.unwrap_or(Jv::Num(r.at))));
    let list = if rest.len() > MAX_UNCHECKABLE {
        // At the cap the OLDEST goes: the freshest word is the one still of use.
        let n = rest.len();
        let mut sorted = rest;
        sorted.sort_by(by_at);
        sorted.split_off(n - MAX_UNCHECKABLE)
    } else {
        rest
    };
    Ok(write_list(r, &keys::AREGOLAND_GROUP_INVITES_UNCHECKABLE, list))
}

/// `dropUncheckableInvitation(senderDeviceId)`.
fn drop_uncheckable(r: &Run, sender: Option<&Jv>) -> S<Jv> {
    let list = load_uncheckable(r)?;
    let n = list.len();
    let rest: Vec<Jv> = list.into_iter().filter(|e| !same(e.get("senderDeviceId"), sender)).collect();
    if rest.len() == n {
        return Ok(told(true, false));
    }
    Ok(stored(write_list(r, &keys::AREGOLAND_GROUP_INVITES_UNCHECKABLE, rest)))
}

// ── the inviter's own sending ──────────────────────────────────────────────

/// `loadResults()`: the stored object, or `{}` (nothing, no JSON, an array, a primitive).
fn results(r: &Run) -> Jv {
    let raw = pjs::read(r.cx, &keys::AREGOLAND_GROUP_INVITE_RESULT).unwrap_or_default();
    match pjs::parse_stored(&raw) {
        Some(v @ Jv::Obj(_)) => v,
        _ => Jv::Obj(JsObject::new()),
    }
}

/// `writeLocal(RESULT_KEY, …)` — its answer is not looked at.
fn keep_results(r: &Run, all: &Jv) {
    if r.write && !r.ask.needs() {
        pjs::write(r.cx, &keys::AREGOLAND_GROUP_INVITE_RESULT, &all.text());
    }
}

/// `noteGroupInviteResult(groupId, supplied)`: `true` = the event fires
/// (also when the store refused the write).
fn note_result(r: &Run, group: Option<&Jv>, supplied: Option<Jv>) -> S<bool> {
    if !truthy(group) {
        return Ok(false);
    }
    let mut all = results(r);
    let mut o = Jv::obj();
    // `supplied: undefined` is a member JSON leaves out.
    if let Some(s) = supplied {
        o.set("supplied", s);
    }
    o.set("at", Jv::Num(r.at));
    js::assign(&mut all, &pjs::key_of(group), Jv::Obj(o))?;
    keep_results(r, &all);
    Ok(true)
}

/// `dropGroupInviteResult(groupId)`: `groupId in results` — a name of the
/// object prototype is in every object, and its `delete` takes nothing.
fn drop_result(r: &Run, group: Option<&Jv>) -> S<bool> {
    let key = pjs::key_of(group);
    let mut all = results(r);
    if !pjs::has_in(&all, &key)? {
        return Ok(false);
    }
    js::delete(&mut all, &key)?;
    keep_results(r, &all);
    Ok(true)
}

/// `groupInviteStatus(groupId)`: `lost` before `stopped` before `on-the-way`
/// before `arrived`; `null` = no invitation went out from this device.
fn status(r: &mut Run, group: Option<&Jv>) -> S<Jv> {
    let key = pjs::key_of(group);
    let all = results(r);
    let noted = match &all {
        Jv::Obj(o) => o.get(&key).cloned(),
        _ => None,
    };
    let supplied = match noted {
        Some(n) if !n.truthy() => return Ok(Jv::Null),
        Some(n) => dot(Some(&n), "supplied")?,
        // A name of the prototype reads a function or the prototype itself:
        // truthy, and without `supplied`.
        None if pjs::has_in(&all, &key)? => None,
        None => return Ok(Jv::Null),
    };
    if !truthy(supplied.as_ref()) {
        return Ok(js::s("lost"));
    }
    let state = r.ask.rule("pending", vec![arg_text(group)]).ok_or(Stop::Wait)?;
    Ok(js::s(match state.as_str() {
        Some("stopped") => "stopped",
        Some("trying") => "on-the-way",
        _ => "arrived",
    }))
}

// ── a held invitation that went through and became no group ────────────────

fn done_there(r: &Run) -> bool {
    pjs::read(r.cx, &keys::AREGOLAND_GROUP_INVITATIONS_DONE).is_some_and(|t| !t.is_empty())
}

/// `loadDoneGroupInvitations()`: an entry is one with a text id that is not
/// empty; its time is a finite number or `0`.
fn load_done(r: &Run) -> S<Vec<Jv>> {
    if !done_there(r) {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for d in read_list(r, &keys::AREGOLAND_GROUP_INVITATIONS_DONE) {
        if !d.truthy() {
            continue;
        }
        let Some(group @ Jv::Str(_)) = dot(Some(&d), "groupId")? else { continue };
        if !group.truthy() {
            continue;
        }
        let at = match dot(Some(&d), "at")? {
            Some(Jv::Num(n)) if n.is_finite() => n,
            _ => 0.0,
        };
        let mut o = Jv::obj();
        o.set("groupId", group);
        o.set("at", Jv::Num(at));
        out.push(Jv::Obj(o));
    }
    Ok(out)
}

/// `noteDoneGroupInvitation(groupId)`: once per group.
fn note_done(r: &Run, group: Option<&Jv>) -> S<Jv> {
    let mut list = load_done(r)?;
    if list.iter().any(|d| same(d.get("groupId"), group)) {
        return Ok(told(true, false));
    }
    let mut o = Jv::obj();
    // `groupId: undefined` is a member JSON leaves out.
    if let Some(g) = group {
        o.set("groupId", g.clone());
    }
    o.set("at", Jv::Num(r.at));
    list.push(Jv::Obj(o));
    Ok(stored(write_list(r, &keys::AREGOLAND_GROUP_INVITATIONS_DONE, list)))
}

/// `clearDoneGroupInvitationsWhere(isOver)`: `true` = changed and stored
/// (the event). `over` answers for each row's group.
fn clear_where(r: &mut Run, over: &mut dyn FnMut(&mut Run, &Jv) -> bool) -> S<bool> {
    if !done_there(r) {
        return Ok(false);
    }
    let list = load_done(r)?;
    let n = list.len();
    let mut rest = Vec::new();
    for d in list {
        let g = d.get("groupId").cloned().unwrap_or(Jv::Null);
        if !over(r, &g) {
            rest.push(d);
        }
    }
    if rest.len() == n {
        return Ok(false);
    }
    Ok(write_list(r, &keys::AREGOLAND_GROUP_INVITATIONS_DONE, rest))
}

/// `dismissDoneGroupInvitation(groupId)`.
fn dismiss_done(r: &Run, group: Option<&Jv>) -> S<Jv> {
    if !truthy(group) {
        return Ok(told(false, false));
    }
    let list = load_done(r)?;
    let n = list.len();
    let rest: Vec<Jv> = list.into_iter().filter(|d| !same(d.get("groupId"), group)).collect();
    if rest.len() == n {
        return Ok(told(true, false));
    }
    Ok(stored(write_list(r, &keys::AREGOLAND_GROUP_INVITATIONS_DONE, rest)))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "loadUncheckableInvitations" => Jv::Arr(load_uncheckable(r)?),
        "noteUncheckableInvitation" => {
            let (sender, now) = (a("senderDeviceId")?, a("now")?);
            Jv::Bool(note_uncheckable(r, sender.as_ref(), now)?)
        }
        "dropUncheckableInvitation" => drop_uncheckable(r, a("senderDeviceId")?.as_ref())?,
        "noteGroupInviteResult" => {
            let (g, supplied) = (a("groupId")?, a("supplied")?);
            Jv::Bool(note_result(r, g.as_ref(), supplied)?)
        }
        "dropGroupInviteResult" => Jv::Bool(drop_result(r, a("groupId")?.as_ref())?),
        "groupInviteStatus" => status(r, a("groupId")?.as_ref())?,
        "loadDoneGroupInvitations" => Jv::Arr(load_done(r)?),
        "noteDoneGroupInvitation" => note_done(r, a("groupId")?.as_ref())?,
        "clearDoneGroupInvitation" => {
            let g = a("groupId")?;
            if !truthy(g.as_ref()) {
                Jv::Bool(false)
            } else {
                Jv::Bool(clear_where(r, &mut |_, id| same(Some(id), g.as_ref()))?)
            }
        }
        "clearDoneGroupInvitationsWhere" => Jv::Bool(clear_where(r, &mut |r, id| r.check("isOver", vec![arg_text(Some(id))]))?),
        "dismissDoneGroupInvitation" => dismiss_done(r, a("groupId")?.as_ref())?,
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_oldest_leaves_at_the_cap() {
        let row = |at: f64| uncheckable_row(js::s("x"), Jv::Num(at));
        let mut v = vec![row(3.0), row(1.0), row(2.0)];
        v.sort_by(by_at);
        assert_eq!(v.iter().map(|x| pjs::number(x.get("at"))).collect::<Vec<_>>(), vec![1.0, 2.0, 3.0]);
    }

    #[test]
    fn a_result_and_a_mark_say_whether_to_fire() {
        assert_eq!(told(true, false).text(), r#"{"ret":true,"changed":false}"#);
        assert_eq!(stored(false).text(), r#"{"ret":false,"changed":false}"#);
    }
}
