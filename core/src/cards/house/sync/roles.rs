//! A member's roles (`spaces-domain.ts`, 187i/181c/1170a/2702cc; moved into
//! the core in 5327): the role list read (`memberRoleList`,
//! `memberHasRole`), a role given, taken, set (`addMemberRole`,
//! `removeMemberRole`, `setMemberRole`) and what setting one would take
//! (`rolesDroppedBySet`, `assignNeedsConfirm`), the founder handed over in
//! the roster (`applyFounderHandover`), a custom role renamed or removed
//! across a house (`renameRoleInSpace`, `removeRoleFromSpace`), and who sees
//! the settings tile or may switch a feature (`memberSeesAnySettings`,
//! `canToggleFeature`), and who sees a house's content and chats and who
//! writes in a chat (`canSeeContent`, `canSeeChannel`, `canWriteChannel`,
//! 5328 — the same rules the sync filters read).
//!
//! The rules in words:
//!
//! * `roles` is the truth, `role` the primary role derived from it
//!   (founder > admin > the first custom role > guest, `store.rs`). A member
//!   without `roles` reads as `[role]`, without either as `[]`.
//! * A list never turns empty: whoever loses their last role is `guest`.
//!   Setting a role makes it the only one; `""`/no role sets `guest`.
//! * Setting a role asks first only when the member holds more than one
//!   role and the set would take one of them.
//! * Handing the founder over: the new founder holds `["founder"]`, the old
//!   one `["admin"]` — the old one only when it really holds the founder
//!   role; `stamp` (when given) becomes both members' `updatedAt`.
//! * A renamed custom role is renamed in every member's list (doubles fall
//!   together), in the house's chats and in every room's chats; a removed one
//!   is struck from all of them, a member left without a role is `guest`.
//! * The settings tile shows for founder and admin, and for a custom role
//!   with the right to invite, to manage chats or roles, or to see settings
//!   with at least one section picked.
//! * A feature switch is for the founder (by id) and for founder and admin
//!   (by `role`).
//! * Content (posts, tasks): founder and admin see all, `public` is for
//!   everyone, a plain guest sees nothing else, any other role by
//!   `readRoles` and all where that is empty.
//! * A chat is seen when global or public, else only by `readRoles` (empty
//!   = nobody, no founder/admin bypass); written in only by `writeRoles`
//!   (empty = nobody). A role argument is one role or a list of them
//!   (any of them may), `null`/none is no role.
//!
//! The lines drawn: the web sends a member's `role`/`roles` (and `deviceId`
//! where it is read) and not the whole member; a changed member is answered
//! as its changed members only (`{roles, role}`, the handover's
//! `{role, roles, updatedAt}`), `null` for an unchanged one — the web spreads
//! them onto its own object, as the code did. The same for a house: the
//! answer carries the members' changes, the house's chats and every room's
//! chats; `null` answers a rename to the same name (the web hands back its
//! own house). `undefined` inside a list crosses as `null`.

use serde_json::Value;

use super::super::js::R;
use super::ask::Run;
use super::members::{self as mb, dot, elements, includes, length, or_empty, same, truthy};
use super::{arg, text};
use crate::cards::people::js::type_err;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

/// The ops of this part (`None` = not one of them).
pub fn run(op: &str, m: &mut Members) -> Option<Run<Value>> {
    match dispatch(op, m) {
        Ok(None) => None,
        Ok(Some(v)) => Some(Ok(v)),
        Err(e) => Some(Err(e)),
    }
}

fn dispatch(op: &str, m: &mut Members) -> Run<Option<Value>> {
    let member = |m: &mut Members| -> R<Jv> { Ok(arg(m, "member")?.unwrap_or(Jv::Null)) };
    Ok(Some(match op {
        "memberRoleList" => text(mb::role_list(&member(m)?)?),
        "memberHasRole" => {
            let (mm, r) = (member(m)?, arg(m, "roleId")?);
            text(Jv::Bool(mb::has_role(&mm, r.as_ref())?))
        }
        "addMemberRole" => {
            let (mm, r) = (member(m)?, arg(m, "roleId")?);
            text(add(&mm, r)?)
        }
        "removeMemberRole" => {
            let (mm, r) = (member(m)?, arg(m, "roleId")?);
            text(remove(&mm, r.as_ref())?)
        }
        "setMemberRole" => text(set(arg(m, "roleId")?)?),
        "rolesDroppedBySet" => {
            let (mm, r) = (member(m)?, arg(m, "roleId")?);
            text(Jv::Arr(dropped(&mm, r.as_ref())?))
        }
        "assignNeedsConfirm" => {
            let (mm, r) = (member(m)?, arg(m, "roleId")?);
            text(Jv::Bool(needs_confirm(&mm, r.as_ref())?))
        }
        "applyFounderHandover" => {
            let (ms, a) = (arg(m, "members")?, arg(m, "args")?);
            text(Jv::Arr(handover(ms.as_ref(), a.as_ref())?))
        }
        "renameRoleInSpace" => {
            let (sp, from, to) = (arg(m, "space")?, arg(m, "oldName")?, arg(m, "newName")?);
            if same(from.as_ref(), to.as_ref()) {
                Value::Null
            } else {
                text(in_space(sp.as_ref(), from.as_ref(), to.as_ref(), false)?)
            }
        }
        "removeRoleFromSpace" => {
            let (sp, name) = (arg(m, "space")?, arg(m, "name")?);
            text(in_space(sp.as_ref(), name.as_ref(), Some(&Jv::Null), true)?)
        }
        "memberSeesAnySettings" => {
            let (mm, cr) = (arg(m, "member")?, arg(m, "customRoles")?);
            text(Jv::Bool(sees_any_settings(mm.as_ref(), cr.as_ref())?))
        }
        "canToggleFeature" => {
            let (sp, mm) = (arg(m, "space")?, arg(m, "member")?);
            text(Jv::Bool(can_toggle_feature(sp.as_ref(), mm.as_ref())?))
        }
        "canSeeContent" | "canSeeChannel" | "canWriteChannel" => {
            let role = arg(m, "role")?;
            let subject = arg(m, if op == "canSeeContent" { "content" } else { "channel" })?.unwrap_or(Jv::Null);
            let rule = match op {
                "canSeeContent" => mb::can_see_content,
                "canSeeChannel" => mb::can_see_channel,
                _ => mb::can_write_channel,
            };
            text(Jv::Bool(rule(role.as_ref(), &subject)?))
        }
        _ => return Ok(None),
    }))
}

/// `undefined` in a list as JSON writes it.
fn listed(v: Option<Jv>) -> Jv {
    v.unwrap_or(Jv::Null)
}

/// `{ roles, role: primaryRole(roles) }` — the changed members of a member.
#[inline(never)]
fn roles_patch(roles: Jv) -> R<Jv> {
    let role = mb::primary_role(&roles)?;
    let mut o = JsObject::new();
    o.set("roles", roles);
    o.set("role", role);
    Ok(Jv::Obj(o))
}

/// `list.filter(r => r !== x)`.
#[inline(never)]
fn without(list: &Jv, x: Option<&Jv>) -> R<Vec<Jv>> {
    Ok(elements(Some(list))?.iter().filter(|r| !same(Some(r), x)).cloned().collect())
}

/// An emptied list is `["guest"]`.
fn or_guest(list: Vec<Jv>) -> Jv {
    if list.is_empty() {
        mb::guest_roles()
    } else {
        Jv::Arr(list)
    }
}

/// `addMemberRole(member, roleId)`: the role added once.
#[inline(never)]
fn add(member: &Jv, role: Option<Jv>) -> R<Jv> {
    let roles = mb::role_list(member)?;
    if includes(&roles, role.as_ref())? {
        return roles_patch(roles);
    }
    let mut next = mb::iterate(&roles)?;
    next.push(listed(role));
    roles_patch(Jv::Arr(next))
}

/// `removeMemberRole(member, roleId)`: the role struck, never an empty list.
#[inline(never)]
fn remove(member: &Jv, role: Option<&Jv>) -> R<Jv> {
    roles_patch(or_guest(without(&mb::role_list(member)?, role)?))
}

/// `setMemberRole(member, roleId)`: exactly this role (`guest` for none).
#[inline(never)]
fn set(role: Option<Jv>) -> R<Jv> {
    let role = if truthy(role.as_ref()) { role.unwrap() } else { Jv::Str(u16s("guest")) };
    roles_patch(Jv::Arr(vec![role]))
}

/// `rolesDroppedBySet(member, roleId)`.
#[inline(never)]
fn dropped(member: &Jv, role: Option<&Jv>) -> R<Vec<Jv>> {
    without(&mb::role_list(member)?, role)
}

/// `assignNeedsConfirm(member, roleId)`: more than one role, and one goes.
#[inline(never)]
fn needs_confirm(member: &Jv, role: Option<&Jv>) -> R<bool> {
    let roles = mb::role_list(member)?;
    Ok(length(Some(&roles))? > 1.0 && !dropped(member, role)?.is_empty())
}

/// `applyFounderHandover(members, args)`: per member its changes, `null`
/// for one left as it is.
#[inline(never)]
fn handover(members: Option<&Jv>, args: Option<&Jv>) -> R<Vec<Jv>> {
    let (new_id, old_id, stamp) = (dot(args, "newFounderId")?, dot(args, "oldFounderId")?, dot(args, "stamp")?);
    let patch = |role: &str| {
        let mut o = JsObject::new();
        o.set("role", Jv::Str(u16s(role)));
        o.set("roles", Jv::Arr(vec![Jv::Str(u16s(role))]));
        if truthy(stamp.as_ref()) {
            o.set("updatedAt", stamp.clone().unwrap());
        }
        Jv::Obj(o)
    };
    let founder = Jv::Str(u16s("founder"));
    let mut out = Vec::new();
    for m in elements(members)? {
        let id = dot(Some(m), "deviceId")?;
        out.push(if same(id.as_ref(), new_id.as_ref()) {
            patch("founder")
        } else if truthy(old_id.as_ref()) && same(id.as_ref(), old_id.as_ref()) && mb::has_role(m, Some(&founder))? {
            patch("admin")
        } else {
            Jv::Null
        });
    }
    Ok(out)
}

/// `remapRoleInList(list, from, to)`: `from` becomes `to` without doubles;
/// `to === null` strikes it (`undefined` stays a value of its own).
#[inline(never)]
fn remap_list(list: Option<&Jv>, from: Option<&Jv>, to: Option<&Jv>) -> R<Jv> {
    match list {
        Some(l) => remap(l, from, to, true),
        None => Err(type_err()),
    }
}

/// `for (const r of list)`: `from` becomes `to`, each value once; `nulls`
/// drops every `null`.
#[inline(never)]
fn remap(list: &Jv, from: Option<&Jv>, to: Option<&Jv>, nulls: bool) -> R<Jv> {
    let mut out: Vec<Option<Jv>> = Vec::new();
    for r in mb::iterate(list)? {
        let next = if same(Some(&r), from) { to.cloned() } else { Some(r) };
        if nulls && matches!(next, Some(Jv::Null)) {
            continue;
        }
        if !out.iter().any(|x| same(x.as_ref(), next.as_ref())) {
            out.push(next);
        }
    }
    Ok(Jv::Arr(out.into_iter().map(listed).collect()))
}

/// `remapChannelRoles(ch, from, to)`.
#[inline(never)]
fn remap_channel(ch: &Jv, from: Option<&Jv>, to: Option<&Jv>) -> R<Jv> {
    let mut o = ch.spread();
    let read = remap_list(dot(Some(ch), "readRoles")?.as_ref(), from, to)?;
    let write = remap_list(dot(Some(ch), "writeRoles")?.as_ref(), from, to)?;
    o.set("readRoles", read);
    o.set("writeRoles", write);
    Ok(Jv::Obj(o))
}

/// A member's list with `from` renamed to `to` (doubles fall together) or,
/// when `strike`, struck (an emptied list is `guest`); `None` when the
/// member does not hold `from`.
#[inline(never)]
fn member_roles(m: &Jv, from: Option<&Jv>, to: Option<&Jv>, strike: bool) -> R<Option<Jv>> {
    let roles = mb::role_list(m)?;
    if !includes(&roles, from)? {
        return Ok(None);
    }
    if strike {
        return Ok(Some(or_guest(without(&roles, from)?)));
    }
    // `Array.from(new Set(roles.map(r => r === from ? to : r)))`: a list
    // only, and a `null` stays.
    elements(Some(&roles))?;
    Ok(Some(remap(&roles, from, to, false)?))
}

/// `renameRoleInSpace` (`to` the new name) and `removeRoleFromSpace`
/// (`strike`, `to === null`): `{members, channels, rooms}` — every member's
/// changes (`null` = unchanged), the house's chats, every room's chats.
#[inline(never)]
fn in_space(space: Option<&Jv>, from: Option<&Jv>, to: Option<&Jv>, strike: bool) -> R<Jv> {
    let mut members = Vec::new();
    for m in elements(dot(space, "members")?.as_ref())? {
        members.push(match member_roles(m, from, to, strike)? {
            Some(roles) => roles_patch(roles)?,
            None => Jv::Null,
        });
    }
    let mut channels = Vec::new();
    for ch in elements(dot(space, "channels")?.as_ref())? {
        channels.push(remap_channel(ch, from, to)?);
    }
    let mut rooms = Vec::new();
    for rm in or_empty(dot(space, "rooms")?.as_ref())? {
        let mut list = Vec::new();
        for ch in elements(dot(Some(&rm), "channels")?.as_ref())? {
            list.push(remap_channel(ch, from, to)?);
        }
        rooms.push(Jv::Arr(list));
    }
    let mut o = JsObject::new();
    o.set("members", Jv::Arr(members));
    o.set("channels", Jv::Arr(channels));
    o.set("rooms", Jv::Arr(rooms));
    Ok(Jv::Obj(o))
}

/// `memberSeesAnySettings(member, customRoles)` (2702cc): founder or admin,
/// or a custom role of theirs with a right that opens a section.
#[inline(never)]
fn sees_any_settings(member: Option<&Jv>, custom: Option<&Jv>) -> R<bool> {
    if !truthy(member) {
        return Ok(false);
    }
    let roles = mb::role_list(member.unwrap())?;
    if includes(&roles, Some(&Jv::Str(u16s("founder"))))? || includes(&roles, Some(&Jv::Str(u16s("admin"))))? {
        return Ok(true);
    }
    let mut mine = Vec::new();
    for cr in or_empty(custom)? {
        if includes(&roles, dot(Some(&cr), "name")?.as_ref())? {
            mine.push(cr);
        }
    }
    for cr in &mine {
        let p = dot(Some(cr), "permissions")?;
        let on = |k: &str| -> R<bool> { Ok(truthy(dot(p.as_ref(), k)?.as_ref())) };
        if on("inviteMembers")? || on("manageChats")? || on("manageRoles")? {
            return Ok(true);
        }
        if on("viewSettings")? {
            let sections = dot(p.as_ref(), "visibleSettingsSections")?;
            let n = match sections {
                None | Some(Jv::Null) => 0.0,
                s => length(s.as_ref())?,
            };
            if n > 0.0 {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// `canToggleFeature(space, member)` (1170a): the founder by id, founder and
/// admin by `role`.
#[inline(never)]
fn can_toggle_feature(space: Option<&Jv>, member: Option<&Jv>) -> R<bool> {
    if !truthy(member) {
        return Ok(false);
    }
    let founder = dot(space, "founderId")?;
    if truthy(founder.as_ref()) && same(dot(member, "deviceId")?.as_ref(), founder.as_ref()) {
        return Ok(true);
    }
    let role = dot(member, "role")?;
    Ok(role.as_ref().is_some_and(|r| r.is_str("founder") || r.is_str("admin")))
}
