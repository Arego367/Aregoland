//! The one-time stub-house rollback and the access notices of a full sync
//! (4012h, card 6 6.141 part 5h) — `group-to-space-rollback.ts` (1167a) and
//! `space-access-notify.ts` (187l/2945).
//!
//! THE ROLLBACK removes, once per device, the stub houses an old migration
//! (1160c) made from group chats: only a house with `isImplicit === true` and
//! at most one member goes — a two-member implicit house stays (the safety
//! net). The marker `aregoland_group_to_space_rollback_v1_done` (a timestamp)
//! is set when the run went through; a store that cannot be read as a list of
//! houses that all have members to read leaves everything as it was, marker
//! included, so the next start tries again. The spaces event and the log
//! lines stay on the web (the answer says what to fire and to log).
//!
//! THE NOTICES compare this device's old and new state of a house after a
//! full sync and say what changed FOR ME: a room that became visible (through
//! a role, if one of mine names it) or hidden, a role gained or lost — never
//! `guest` on its own (the floor), never a role a room notice already names,
//! nothing on a first sync and nothing for a brand-new room. They come as
//! `{key, values}`; a value the translator must turn into text comes as
//! `{t: key}` (a built-in role's label, the fallback room name). Whether I may
//! see a room is the room module's (`canAccessRoom`) and asked of the web.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 2] = ["runGroupToSpaceRollbackOnce", "computeAccessChangeNotices"];
/// The writer: its last round is an action.
pub const WRITERS: [&str; 1] = ["runGroupToSpaceRollbackOnce"];

const BUILTIN_ROLES: [&str; 3] = ["founder", "admin", "guest"];

fn s(text: &str) -> Jv {
    Jv::Str(u16s(text))
}

fn list(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        _ => Err(pjs::type_err().into()),
    }
}

/// `v ?? fallback`.
fn or(v: Option<Jv>, fallback: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => fallback,
        Some(v) => v,
    }
}

// ── the rollback ────────────────────────────────────────────────────────────

/// `{changed, removed, kept}`, or `{failed: true}` when the store could not be read.
fn answer(changed: bool, removed: usize, kept: usize) -> Jv {
    let mut o = Jv::obj();
    o.set("changed", Jv::Bool(changed));
    o.set("removed", Jv::Num(removed as f64));
    o.set("kept", Jv::Num(kept as f64));
    Jv::Obj(o)
}

fn failed() -> Jv {
    let mut o = Jv::obj();
    o.set("failed", Jv::Bool(true));
    Jv::Obj(o)
}

fn mark(r: &Run) {
    if r.write && !r.ask.needs() {
        let at = crate::transport::sync::json::iso(r.at as i64);
        pjs::write(r.cx, &keys::AREGOLAND_GROUP_TO_SPACE_ROLLBACK_V1_DONE, &at);
    }
}

/// `runGroupToSpaceRollbackOnce()`.
fn rollback(r: &Run) -> S<Option<Jv>> {
    if pjs::committed(r.cx, &keys::AREGOLAND_GROUP_TO_SPACE_ROLLBACK_V1_DONE).is_some_and(|t| !t.is_empty()) {
        return Ok(Some(answer(false, 0, 0)));
    }
    let raw = pjs::committed(r.cx, &keys::AREGOLAND_SPACES).unwrap_or_default();
    if raw.is_empty() {
        mark(r);
        return Ok(Some(answer(false, 0, 0)));
    }
    let Some(all) = Jv::parse(&raw) else { return Ok(Some(failed())) };
    let houses = match all {
        Jv::Arr(a) if !a.is_empty() => a,
        _ => {
            mark(r);
            return Ok(Some(answer(false, 0, 0)));
        }
    };
    let (mut removed, mut kept) = (0usize, 0usize);
    let mut remaining = Vec::with_capacity(houses.len());
    for sp in houses {
        // `sp.isImplicit` of a `null` entry throws — the whole run is left.
        let Ok(implicit) = dot(Some(&sp), "isImplicit") else { return Ok(Some(failed())) };
        if !matches!(implicit, Some(Jv::Bool(true))) {
            remaining.push(sp);
            continue;
        }
        let count = match dot(Some(&sp), "members") {
            Ok(Some(Jv::Arr(m))) => m.len(),
            _ => 0,
        };
        if count <= 1 {
            removed += 1;
        } else {
            kept += 1;
            remaining.push(sp);
        }
    }
    if removed > 0 && r.write && !r.ask.needs() {
        pjs::write(r.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(remaining).text());
    }
    mark(r);
    Ok(Some(answer(removed > 0, removed, kept)))
}

// ── the notices ─────────────────────────────────────────────────────────────

/// `memberHasDevice(member, myId)`.
fn has_device(member: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    if !truthy(me) {
        return Ok(false);
    }
    if same(dot(member, "deviceId")?.as_ref(), me) {
        return Ok(true);
    }
    let devices = opt(opt(member, "memberDevices")?.as_ref(), "devices")?;
    match devices {
        None | Some(Jv::Null) => Ok(false),
        Some(Jv::Arr(all)) => {
            for d in &all {
                if same(opt(Some(d), "deviceId")?.as_ref(), me) {
                    return Ok(true);
                }
            }
            Ok(false)
        }
        Some(_) => Err(pjs::type_err().into()),
    }
}

/// `memberRoleList(member)`: the roles when there are any, else the one role.
fn role_list(member: Option<&Jv>) -> S<Vec<Jv>> {
    let roles = dot(member, "roles")?;
    if truthy(roles.as_ref()) && pjs::number(dot(roles.as_ref(), "length")?.as_ref()) > 0.0 {
        return list(roles.as_ref());
    }
    let role = dot(member, "role")?;
    Ok(if truthy(role.as_ref()) { vec![role.unwrap()] } else { Vec::new() })
}

fn holds(all: &[Jv], x: &Jv) -> bool {
    all.iter().any(|e| same(Some(e), Some(x)))
}

/// `roleLabel(role)`: a built-in role's label is the translator's.
fn label(role: &Jv) -> Jv {
    match role {
        Jv::Str(t) if BUILTIN_ROLES.iter().any(|b| u16s(b) == *t) => {
            let mut o = Jv::obj();
            o.set("t", Jv::Str([u16s("spaces.role_"), t.clone()].concat()));
            Jv::Obj(o)
        }
        other => other.clone(),
    }
}

fn notice(key: &str, values: Vec<(&str, Jv)>) -> Jv {
    let mut v = Jv::obj();
    for (k, x) in values {
        v.set(k, x);
    }
    let mut o = Jv::obj();
    o.set("key", s(&format!("spaces.accessNotice.{key}")));
    o.set("values", Jv::Obj(v));
    Jv::Obj(o)
}

/// `canAccessRoom(rooms, room, myId, members)` — the room module's, asked; a
/// pure check, so every room's question goes out in one batch (`false` stands
/// in while an answer is missing, and that round's result is not used).
fn can_access(r: &mut Run, rooms: &[Jv], room: &Jv, me: Option<&Jv>, members: &[Jv]) -> S<bool> {
    let args = vec![arg_text(Some(&Jv::Arr(rooms.to_vec()))), arg_text(Some(room)), arg_text(me), arg_text(Some(&Jv::Arr(members.to_vec())))];
    Ok(r.check("canAccessRoom", args))
}

/// `computeAccessChangeNotices(oldSpace, newSpace, myId)`.
fn notices(r: &mut Run, old: Option<&Jv>, new: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(old) || !truthy(me) {
        return Ok(Some(Jv::Arr(Vec::new())));
    }
    let old_members = list(Some(&or(dot(old, "members")?, Jv::Arr(Vec::new()))))?;
    let new_members = list(Some(&or(dot(new, "members")?, Jv::Arr(Vec::new()))))?;
    let find = |all: &[Jv]| -> S<Option<Jv>> {
        for m in all {
            if has_device(Some(m), me)? {
                return Ok(Some(m.clone()));
            }
        }
        Ok(None)
    };
    let old_member = find(&old_members)?;
    let new_member = find(&new_members)?;
    let old_roles = if old_member.is_some() { role_list(old_member.as_ref())? } else { Vec::new() };
    let new_roles = if new_member.is_some() { role_list(new_member.as_ref())? } else { Vec::new() };
    let gained: Vec<Jv> = new_roles.iter().filter(|x| !holds(&old_roles, x)).cloned().collect();
    let lost: Vec<Jv> = old_roles.iter().filter(|x| !holds(&new_roles, x)).cloned().collect();

    let rooms_of = |sp: Option<&Jv>| -> S<Vec<Jv>> {
        let rooms = match dot(sp, "rooms")? {
            None | Some(Jv::Null) => or(dot(sp, "subrooms")?, Jv::Arr(Vec::new())),
            Some(v) => v,
        };
        list(Some(&rooms))
    };
    let old_rooms = rooms_of(old)?;
    let new_rooms = rooms_of(new)?;

    let mut visible = Vec::new();
    let mut hidden = Vec::new();
    for nr in &new_rooms {
        let id = dot(Some(nr), "id")?;
        let mut before: Option<Jv> = None;
        for o in &old_rooms {
            if same(dot(Some(o), "id")?.as_ref(), id.as_ref()) {
                before = Some(o.clone());
                break;
            }
        }
        let Some(or_) = before else { continue };
        let was = can_access(r, &old_rooms, &or_, me, &old_members)?;
        let is = can_access(r, &new_rooms, nr, me, &new_members)?;
        if is && !was {
            visible.push(nr.clone());
        } else if !is && was {
            hidden.push(nr.clone());
        }
    }

    let room_name = |room: &Jv| -> S<Jv> {
        let mut fallback = Jv::obj();
        fallback.set("t", s("spaces.accessNotice.roomFallback"));
        Ok(or(dot(Some(room), "name")?, Jv::Obj(fallback)))
    };
    let visible_roles = |room: &Jv| -> S<Vec<Jv>> { list(Some(&or(dot(Some(room), "visibleRoles")?, Jv::Arr(Vec::new())))) };
    let mut out = Vec::new();
    for room in &visible {
        let roles = visible_roles(room)?;
        // `find(…) ?? find(…)`: a found `null` falls through as well.
        let via = match roles.iter().find(|x| holds(&gained, x)) {
            None | Some(Jv::Null) => roles.iter().find(|x| holds(&new_roles, x)),
            first => first,
        }
        .cloned();
        out.push(match via.filter(|v| truthy(Some(v))) {
            Some(v) => notice("roomVisibleViaRole", vec![("room", room_name(room)?), ("role", label(&v))]),
            None => notice("roomVisible", vec![("room", room_name(room)?)]),
        });
    }
    for room in &hidden {
        out.push(notice("roomHidden", vec![("room", room_name(room)?)]));
    }
    // A role a room notice already explains is not named again; `guest` never alone.
    let mut room_roles: Vec<Jv> = Vec::new();
    for room in visible.iter().chain(hidden.iter()) {
        match or(dot(Some(room), "visibleRoles")?, Jv::Arr(Vec::new())) {
            Jv::Arr(a) => room_roles.extend(a),
            other => room_roles.push(other),
        }
    }
    let guest = s("guest");
    for role in &gained {
        if !same(Some(role), Some(&guest)) && !holds(&room_roles, role) {
            out.push(notice("roleGained", vec![("role", label(role))]));
        }
    }
    for role in &lost {
        if !same(Some(role), Some(&guest)) && !holds(&room_roles, role) {
            out.push(notice("roleLost", vec![("role", label(role))]));
        }
    }
    Ok(Some(Jv::Arr(out)))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    match op {
        "runGroupToSpaceRollbackOnce" => rollback(r),
        "computeAccessChangeNotices" => {
            let (old, new, me) = (js::arg(m, "oldSpace")?, js::arg(m, "newSpace")?, js::arg(m, "myId")?);
            notices(r, old.as_ref(), new.as_ref(), me.as_ref())
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_builtin_role_is_the_translators() {
        assert_eq!(label(&s("admin")).text(), r#"{"t":"spaces.role_admin"}"#);
        assert_eq!(label(&s("Helfer")), s("Helfer"));
    }
}
