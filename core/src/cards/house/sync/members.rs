//! The member and sight rules the house sync stands on (`spaces-domain.ts`,
//! 1221/187i/1173b): the member behind a device id (its own id or one of its
//! proven sibling devices; whether two ids are one person, how many people
//! absence reports cover, a stub house still waiting for its founder —
//! 5326), the role list, and who may see a post or a
//! channel. The sync's filters and merges read them on records that came
//! from the line, so each reads any JSON the way the web code did: a member
//! of `null` throws, a string answers `includes` by searching itself, a value
//! with no `find`/`some`/`map` throws (TypeError).
//!
//! **One line drawn.** JavaScript compares objects by identity; JSON gives
//! every object and list its own. Where the web code met the SAME object
//! twice — a member whose `deviceId` is itself an object, found again through
//! a second set — the core sees two equal-looking values that are never the
//! same. No device writes such an id (`deviceId` is a string everywhere), and
//! the outcome is the stricter one (not found, not sent). A room whose `id`
//! is an object is the one case the core keeps (`audience::RoomKey`).

use super::super::js::R;
use super::ask::{arg_text, Ask};
use crate::cards::cooking::jsx;
use crate::cards::house::store;
use crate::cards::people::js::{self as pjs, type_err};
use crate::jsv::jv::{u16s, Jv};

/// `v.k` — `null`/`undefined` throw; a string or a list answers `length` and
/// its indices.
pub fn dot(v: Option<&Jv>, k: &str) -> R<Option<Jv>> {
    pjs::index(v, k)
}

/// `v?.k`.
pub fn opt(v: Option<&Jv>, k: &str) -> R<Option<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        _ => pjs::index(v, k),
    }
}

/// `a === b` (`undefined` is `None`).
pub fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    pjs::same(a, b)
}

/// `!!v`.
pub fn truthy(v: Option<&Jv>) -> bool {
    pjs::truthy(v)
}

/// `v.length` as a number (`v.length > 0`, `!v.length`): `null`/`undefined`
/// throw, anything without one is `NaN`.
pub fn length(v: Option<&Jv>) -> R<f64> {
    Ok(pjs::number(dot(v, "length")?.as_ref()))
}

/// `v.length === 0`.
pub fn length_is_zero(v: Option<&Jv>) -> R<bool> {
    Ok(matches!(dot(v, "length")?, Some(Jv::Num(n)) if n == 0.0))
}

/// The elements a list method (`find`, `some`, `map`, `filter`, `every`)
/// walks: a list's; anything else has no such method and throws.
pub fn elements(v: Option<&Jv>) -> R<&Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(type_err()),
    }
}

/// `for (const x of v)` / `new Set(v)` / `[...v]`: a list's elements, a
/// string's code points; anything else is not iterable and throws.
pub fn iterate(v: &Jv) -> R<Vec<Jv>> {
    v.iterate().map_err(|_| type_err())
}

/// `list.includes(x)` (a string searches `String(x)` in itself).
pub fn includes(list: &Jv, x: Option<&Jv>) -> R<bool> {
    pjs::includes(list, x)
}

/// `(v ?? [])` for a list method: nullish is none.
pub fn or_empty(v: Option<&Jv>) -> R<Vec<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        other => elements(other).cloned(),
    }
}

/// `memberHasDevice(member, deviceId)`.
pub fn has_device(member: &Jv, device: Option<&Jv>) -> R<bool> {
    if !truthy(device) {
        return Ok(false);
    }
    if same(dot(Some(member), "deviceId")?.as_ref(), device) {
        return Ok(true);
    }
    let devices = opt(dot(Some(member), "memberDevices")?.as_ref(), "devices")?;
    match devices {
        None | Some(Jv::Null) => Ok(false),
        d => {
            for x in elements(d.as_ref())? {
                if same(opt(Some(x), "deviceId")?.as_ref(), device) {
                    return Ok(true);
                }
            }
            Ok(false)
        }
    }
}

/// `memberNameInfo(member)` (5330, card 6 6.141): which name a house member
/// shows, `None` = none known (the web shows its placeholder). In order: my
/// own local nickname of the contact (asked `nick`, `""` when none); the
/// member's own name (trimmed) unless it is a device id; for a device of one
/// of my OTHER identities (not this page's own, `me`) that identity's name
/// (asked `ownName`, `null` when none); the name the device knows (asked
/// `known`, `null` when none); the member's AL-ID (trimmed). A name or AL-ID
/// that is no string throws (`.trim` is no function). Each look-up is asked
/// only when the ones before gave nothing; a missing answer reads as none.
pub fn name_info(member: Option<&Jv>, me: Option<&Jv>, ask: &mut Ask) -> R<Option<Jv>> {
    fn trimmed(v: Option<Jv>) -> R<Option<Jv>> {
        match v {
            None | Some(Jv::Null) => Ok(None),
            Some(Jv::Str(s)) => Ok(Some(Jv::Str(pjs::trim(&s))).filter(|t| truthy(Some(t)))),
            Some(_) => Err(type_err()),
        }
    }
    let own = trimmed(dot(member, "displayName")?)?;
    let device = dot(member, "deviceId")?;
    let mut look = |f: &str, me: Option<&Jv>| {
        let mut args = vec![arg_text(device.as_ref())];
        args.extend(me.map(|m| arg_text(Some(m))));
        ask.rule(f, args).map(|v| Jv::from_value(&v)).filter(|v| !matches!(v, Jv::Null))
    };
    if let Some(nick) = look("nick", None).filter(|n| truthy(Some(n))) {
        return Ok(Some(nick));
    }
    if let Some(Jv::Str(o)) = &own {
        if !crate::formats::account::is_device_id(&crate::jsv::jv::lossy(o)) {
            return Ok(own);
        }
    }
    if !same(device.as_ref(), me) {
        if let Some(name) = look("ownName", None) {
            return Ok(Some(name));
        }
    }
    let best = match look("known", Some(me.unwrap_or(&Jv::Null))) {
        Some(k) => Some(k),
        None => trimmed(dot(member, "alId")?)?,
    };
    Ok(best.filter(|b| truthy(Some(b))))
}

/// `findSpaceMember(members, deviceId)`: the member's own id first, then a
/// member listing it as a proven sibling device.
pub fn find(members: Option<&Jv>, device: Option<&Jv>) -> R<Option<Jv>> {
    Ok(match find_at(members, device)? {
        Some(i) => Some(elements(members)?[i].clone()),
        None => None,
    })
}

/// [`find`] as the place of the member in `members` — the web hands back
/// its own object (5326), the core never copies it.
pub fn find_at(members: Option<&Jv>, device: Option<&Jv>) -> R<Option<usize>> {
    if !truthy(device) {
        return Ok(None);
    }
    let list = match members {
        None | Some(Jv::Null) => return Ok(None),
        other => elements(other)?,
    };
    for (i, m) in list.iter().enumerate() {
        if same(dot(Some(m), "deviceId")?.as_ref(), device) {
            return Ok(Some(i));
        }
    }
    for (i, m) in list.iter().enumerate() {
        if has_device(m, device)? {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `isSpaceMemberDevice(members, deviceId)`.
pub fn is_member_device(members: Option<&Jv>, device: Option<&Jv>) -> R<bool> {
    Ok(find_at(members, device)?.is_some())
}

/// `isSameSpacePerson(members, a, b)` (1221): two device ids are the same
/// person when they are equal, or when the member behind `a` also holds
/// `b`. Two unknown ids are the same only when equal; an empty one never.
pub fn same_person(members: Option<&Jv>, a: Option<&Jv>, b: Option<&Jv>) -> R<bool> {
    if !truthy(a) || !truthy(b) {
        return Ok(false);
    }
    if same(a, b) {
        return Ok(true);
    }
    match find(members, a)? {
        Some(m) => has_device(&m, b),
        None => Ok(false),
    }
}

/// `countAbsentPeople(absences, members)` (3382cg): how many PEOPLE the
/// absence reports cover — each report counts as the member id of the
/// member behind its `memberId`, or as that id itself when no member holds
/// it (left the house); each once (a `Set`, `undefined` included).
pub fn count_absent(absences: &Jv, members: Option<&Jv>) -> R<usize> {
    let mut people: Vec<Option<Jv>> = Vec::new();
    for a in iterate(absences)? {
        let id = dot(Some(&a), "memberId")?;
        let own = match find(members, id.as_ref())? {
            Some(m) => dot(Some(&m), "deviceId")?,
            None => None,
        };
        let person = match own {
            None | Some(Jv::Null) => id,
            some => some,
        };
        if !people.iter().any(|p| same(p.as_ref(), person.as_ref())) {
            people.push(person);
        }
    }
    Ok(people.len())
}

/// `spaceAwaitsFounder(space, myDeviceId)` (1291k): a house whose founder
/// this device knows but whose roster lacks them — the stub a join answer
/// leaves until the founder's first roster. Never my own house, never
/// without my own id (nothing then is claimed).
pub fn awaits_founder(space: Option<&Jv>, me: Option<&Jv>) -> R<bool> {
    let founder = opt(space, "founderId")?;
    if !truthy(founder.as_ref()) || !truthy(me) || same(founder.as_ref(), me) {
        return Ok(false);
    }
    Ok(!is_member_device(opt(space, "members")?.as_ref(), founder.as_ref())?)
}

/// `memberDeviceIds(member)`: its member id first, then its proven siblings
/// (`None` = `undefined`).
pub fn device_ids(member: &Jv) -> R<Vec<Option<Jv>>> {
    let own = dot(Some(member), "deviceId")?;
    let extra = match opt(dot(Some(member), "memberDevices")?.as_ref(), "devices")? {
        None | Some(Jv::Null) => return Ok(vec![own]),
        Some(e) => e,
    };
    if !truthy(dot(Some(&extra), "length")?.as_ref()) {
        return Ok(vec![own]);
    }
    let mut out = vec![own.clone()];
    for d in elements(Some(&extra))? {
        let id = opt(Some(d), "deviceId")?;
        if truthy(id.as_ref()) && !same(id.as_ref(), own.as_ref()) {
            out.push(id);
        }
    }
    Ok(out)
}

/// `spaceMemberDeviceIds(members)`: every member's device ids
/// ([`device_ids`]) in order, each once (a `Set`: SameValueZero), empty ones
/// dropped — a house's delivery set. `null`/`undefined` is none; a text walks
/// its code points (each a member without ids).
pub fn space_device_ids(members: Option<&Jv>) -> R<Vec<Jv>> {
    let list = match members {
        None | Some(Jv::Null) => return Ok(Vec::new()),
        Some(v) => iterate(v)?,
    };
    let mut out: Vec<Jv> = Vec::new();
    for m in &list {
        for id in device_ids(m)?.into_iter().flatten() {
            if !truthy(Some(&id)) || out.iter().any(|x| x.strict_eq(&id)) {
                continue;
            }
            out.push(id);
        }
    }
    Ok(out)
}

/// `memberRoleList(member)`: `roles` when it has a length above 0, else
/// `[role]` when set, else `[]`.
pub fn role_list(member: &Jv) -> R<Jv> {
    let roles = dot(Some(member), "roles")?;
    if truthy(roles.as_ref()) && length(roles.as_ref())? > 0.0 {
        return Ok(roles.unwrap());
    }
    let role = dot(Some(member), "role")?;
    Ok(if truthy(role.as_ref()) { Jv::Arr(vec![role.unwrap()]) } else { Jv::Arr(Vec::new()) })
}

/// `memberHasRole(member, roleId)`.
pub fn has_role(member: &Jv, role: Option<&Jv>) -> R<bool> {
    includes(&role_list(member)?, role)
}

/// `primaryRole(roles)` on what `memberRoleList` gave. Since 3901b the web's
/// `primaryRole` is card 6's own and takes a list only; anything else is the
/// adapter's error it has always been (a plain `Error`).
pub fn primary_role(roles: &Jv) -> R<Jv> {
    match roles {
        Jv::Arr(a) => Ok(store::primary_role(a)),
        _ => Err(crate::cards::house::bad("house store: `roles` is no list".into())),
    }
}

/// The `role` argument of `canSeeContent`/`canSeeChannel`/`canWriteChannel` as its list:
/// `null`/`undefined` none, a list itself, anything else alone.
fn roles_arg(role: Option<&Jv>) -> Vec<Jv> {
    match role {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(r) => vec![r.clone()],
    }
}

fn has(list: &[Jv], s: &str) -> bool {
    list.iter().any(|r| r.is_str(s))
}

/// `content.readRoles && content.readRoles.length > 0`, then whether any
/// of `roles` is in it.
fn read_roles_hit(content: &Jv, roles: &[Jv]) -> R<Option<bool>> {
    let read = dot(Some(content), "readRoles")?;
    if !truthy(read.as_ref()) || !(length(read.as_ref())? > 0.0) {
        return Ok(None);
    }
    let read = read.unwrap();
    for r in roles {
        if includes(&read, Some(r))? {
            return Ok(Some(true));
        }
    }
    Ok(Some(false))
}

/// `canSeeContent(role, content)` (1171a/187i): founder and admin see all,
/// `public` is for everyone, a plain guest sees nothing else; other roles
/// by `readRoles`, open where it is empty.
pub fn can_see_content(role: Option<&Jv>, content: &Jv) -> R<bool> {
    let roles = roles_arg(role);
    if roles.is_empty() {
        return Ok(false);
    }
    if has(&roles, "founder") || has(&roles, "admin") {
        return Ok(true);
    }
    if matches!(dot(Some(content), "public")?, Some(Jv::Bool(true))) {
        return Ok(true);
    }
    let non_guest: Vec<Jv> = roles.into_iter().filter(|r| !r.is_str("guest")).collect();
    if non_guest.is_empty() {
        return Ok(false);
    }
    Ok(read_roles_hit(content, &non_guest)?.unwrap_or(true))
}

/// `canSeeChannel(role, channel)` (1173b): global and public channels for
/// everyone, any other only by `readRoles` — no founder/admin bypass.
pub fn can_see_channel(role: Option<&Jv>, channel: &Jv) -> R<bool> {
    let roles = roles_arg(role);
    if roles.is_empty() {
        return Ok(false);
    }
    if matches!(dot(Some(channel), "isGlobal")?, Some(Jv::Bool(true))) {
        return Ok(true);
    }
    if matches!(dot(Some(channel), "public")?, Some(Jv::Bool(true))) {
        return Ok(true);
    }
    // `readRoles` read as the content rule reads it (`length > 0`): a
    // `readRoles` without a length is nobody. The web's own copy went on to
    // `includes` and threw there; since 5328 the web asks this rule and
    // answers `false` too — a sync filter never throws on such a chat.
    Ok(read_roles_hit(channel, &roles)?.unwrap_or(false))
}

/// `!list || list.length === 0 ? false : roles.some(r => list.includes(r))`.
fn listed_in(list: Option<Jv>, roles: &[Jv]) -> R<bool> {
    if !truthy(list.as_ref()) || length_is_zero(list.as_ref())? {
        return Ok(false);
    }
    let list = list.unwrap();
    for r in roles {
        if includes(&list, Some(r))? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `canWriteChannel(role, channel)` (182c/187i): only by `writeRoles` — an
/// empty or missing list lets nobody write, no founder/admin bypass.
pub fn can_write_channel(role: Option<&Jv>, channel: &Jv) -> R<bool> {
    let roles = roles_arg(role);
    if roles.is_empty() {
        return Ok(false);
    }
    listed_in(dot(Some(channel), "writeRoles")?, &roles)
}

/// `String(v)`.
pub fn string_of(v: Option<&Jv>) -> Jv {
    Jv::Str(jsx::to_js_string(v))
}

/// The text `"guest"` as the one-role list a non-member gets.
pub fn guest_roles() -> Jv {
    Jv::Arr(vec![Jv::Str(u16s("guest"))])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const ID: &str = "a1a1a1a1a1a1";

    fn key(f: &str, me: Option<&str>) -> String {
        let mut k = vec![json!(f), json!(format!("\"{ID}\""))];
        k.extend(me.map(|m| json!(m)));
        Value::Array(k).to_string()
    }

    fn member(name: Option<&str>, al_id: Option<&str>) -> Jv {
        let mut o = crate::js::JsObject::new();
        o.set("deviceId", Jv::s(ID));
        name.map(|n| o.set("displayName", Jv::s(n)));
        al_id.map(|a| o.set("alId", Jv::s(a)));
        Jv::Obj(o)
    }

    fn info(m: &Jv, me: Option<&str>, answers: Value) -> (Option<Jv>, bool) {
        let mut ask = Ask::new(Some(answers)).unwrap();
        let got = name_info(Some(m), me.map(Jv::s).as_ref(), &mut ask).unwrap();
        (got, ask.needs())
    }

    #[test]
    fn a_good_own_name_asks_no_further() {
        let (got, more) = info(&member(Some(" Roster "), None), None, json!({ key("nick", None): "" }));
        assert_eq!((got, more), (Some(Jv::s("Roster")), false));
    }

    #[test]
    fn this_page_s_own_device_is_never_another_identity() {
        let none = json!({ key("nick", None): "", key("ownName", None): "Zweitprofil", key("known", Some("null")): "Ich" });
        assert_eq!(info(&member(None, None), None, none.clone()), (Some(Jv::s("Zweitprofil")), false));
        let mut mine = none.as_object().unwrap().clone();
        mine.insert(key("known", Some(&format!("\"{ID}\""))), json!("Ich"));
        assert_eq!(info(&member(None, None), Some(ID), Value::Object(mine)), (Some(Jv::s("Ich")), false));
    }

    #[test]
    fn an_empty_known_name_is_none_and_skips_the_al_id() {
        let a = json!({ key("nick", None): "", key("ownName", None): null, key("known", Some("null")): "" });
        assert_eq!(info(&member(None, Some("AL-1")), None, a), (None, false));
        let b = json!({ key("nick", None): "", key("ownName", None): null, key("known", Some("null")): null });
        assert_eq!(info(&member(None, Some(" AL-1 ")), None, b), (Some(Jv::s("AL-1")), false));
    }
}
