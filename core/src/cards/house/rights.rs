//! The small rules of a house's members and rights (card 6 part 3a, 4010a;
//! `Doku/6 Spaces Module.md` 6.141):
//!
//! * the reader lists a founder publishes for a house (`space-acl.ts`
//!   `founderAclsOf`; the five lists of `spaces-domain.ts` and
//!   `space-helper.ts` it is made of): each restricted channel's readers
//!   (182k), the call's members `__call__` (202g), its moderators
//!   `__call_mod__` (202k), who may block and ban besides the founder
//!   `__moderate__` (2912am, read fail-closed by the server) and the helper
//!   devices `__helper__` (2957 B2). The decision falls on the MEMBER (role,
//!   exclusion), the lists name its DEVICES (1221).
//! * the presence watch list of house members (`house-member-watch.ts`,
//!   2802i): the first naming of a member wins, at most fifty.
//! * the sender check of a circle message (`group-message-guard.ts`, 860):
//!   the claimed sender is the device at the other end of the line, and a
//!   member of the known circle — or, for an unknown circle, of the list the
//!   message brought, unless the caller bars that bootstrap.
//! * the guardians this device knows of a child (`space-child-guardians.ts`,
//!   3404): on the child's own device its guardians, on a guardian's device
//!   itself and the family round's co-guardians, anywhere else none.
//!
//! What only other files know is asked one thing at a time, in the order the
//! web code read it ([`super::sync::ask`]): the role matrix's admin switch
//! (`adminAllows(flag)`), a caller's own mapping of a device to a member
//! (`matches(memberDeviceId, senderDeviceId)`), and the facts of a child —
//! this device's id (`me`), the child's other devices (`aliases(childId)`),
//! the own guardians (`verwalter`), the linked children's ids (`linked`), the
//! family round's guardians (`round(childId)`, `null` = no round).

use serde_json::Value;

use super::js::{self, R};
use super::sync::ask::{arg_text, Ask, Halt};
use super::sync::members::{self, dot, elements, includes, opt, same, truthy};
use crate::cards::people::js::{self as pjs, type_err};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The sentinel channels of the lists — bit-identical to the server's
/// constants (`signaling-server/server.js`).
pub const CALL_ACL_CHANNEL: &str = "__call__";
pub const CALL_MOD_ACL_CHANNEL: &str = "__call_mod__";
pub const MODERATE_ACL_CHANNEL: &str = "__moderate__";
pub const HELPER_ACL_CHANNEL: &str = "__helper__";

/// `HOUSE_MEMBER_WATCH_MAX`: the server takes 200 ids; a big house must not
/// push the contacts off the list for good.
pub const HOUSE_MEMBER_WATCH_MAX: usize = 50;

/// A step to the web not answered yet: the run ends and asks.
struct Wait;

type Step<T> = Result<T, Step2>;

enum Step2 {
    Wait,
    Err(CoreError),
}

impl From<CoreError> for Step2 {
    fn from(e: CoreError) -> Step2 {
        Step2::Err(e)
    }
}

impl From<Wait> for Step2 {
    fn from(_: Wait) -> Step2 {
        Step2::Wait
    }
}

/// The web's answer to `f(args)`; `Wait` while it is missing.
fn web(ask: &mut Ask, f: &str, args: Vec<Value>) -> Result<Value, Wait> {
    if ask.needs() {
        return Err(Wait);
    }
    ask.rule(f, args).ok_or(Wait)
}

/// A JSON answer as a value (`null` = `undefined` came back as `null`).
fn jv(v: &Value) -> Jv {
    Jv::parse(&v.to_string()).unwrap_or(Jv::Null)
}

pub fn query(_cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    let answers = m.opt_value("answers").map_err(super::bad)?;
    let mut ask = Ask::new(answers).map_err(super::bad)?;
    let out = run(&mut ask, op, m);
    match out {
        Ok(v) => ask.finish(Ok(v)),
        Err(Step2::Wait) => ask.finish(Ok(Value::Null)),
        Err(Step2::Err(e)) => ask.finish(Err(Halt::Err(e))),
    }
}

fn answer(v: Jv) -> Step<Value> {
    Ok(js::answer(Some(v)))
}

fn run(ask: &mut Ask, op: &str, m: &mut Members) -> Step<Value> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "founderAcls" => {
            let space = a("space")?;
            answer(founder_acls(ask, space.as_ref())?)
        }
        "restrictedChannelAcls" => {
            let (mm, cc) = (a("members")?, a("channels")?);
            answer(Jv::Arr(restricted(mm.as_ref(), cc.as_ref())?))
        }
        "callAcl" => {
            let mm = a("members")?;
            answer(list(CALL_ACL_CHANNEL, device_ids(mm.as_ref())?))
        }
        "callModeratorAcl" => {
            let (mm, cr) = (a("members")?, a("customRoles")?);
            answer(call_moderators(mm.as_ref(), cr.as_ref())?)
        }
        "moderateAcl" => {
            let (mm, cr, admin) = (a("members")?, a("customRoles")?, a("adminAllowed")?);
            answer(moderate(mm.as_ref(), cr.as_ref(), truthy(admin.as_ref()))?)
        }
        "helperAcl" => {
            let mm = a("members")?;
            answer(helpers(mm.as_ref())?)
        }
        "memberCanModerateCalls" => {
            let (mem, cr) = (a("member")?, a("customRoles")?);
            answer(Jv::Bool(may_moderate_calls(mem.as_ref(), cr.as_ref())?))
        }
        "memberCanModerateBlocks" => {
            let (mem, cr, admin) = (a("member")?, a("customRoles")?, a("adminAllowed")?);
            answer(Jv::Bool(may_moderate_blocks(mem.as_ref(), cr.as_ref(), truthy(admin.as_ref()))?))
        }
        "memberWatch" => {
            let lists = a("lists")?;
            answer(member_watch(lists.as_ref())?)
        }
        "messageGuard" => {
            let g = Guard {
                peer: a("transportPeer")?,
                sender: a("senderDeviceId")?,
                prior: a("priorMembers")?,
                brought: a("broughtMembers")?,
                bootstrap: a("allowBootstrap")?,
                matches: truthy(a("matches")?.as_ref()),
            };
            answer(Jv::Bool(message_guard(ask, &g)?))
        }
        "guardiansOf" => {
            let child = a("childId")?;
            answer(Jv::Arr(guardians_of(ask, child.as_ref())?.into_iter().map(Jv::Str).collect()))
        }
        "isOwnChildData" => {
            let child = a("childId")?;
            answer(Jv::Bool(own_child_data(ask, child.as_ref())?))
        }
        "isMyChild" => {
            let child = a("childId")?;
            answer(Jv::Bool(my_child(ask, child.as_ref())?))
        }
        _ => Err(super::unknown("rights", op).into()),
    }
}

// ── the reader lists ────────────────────────────────────────────────────────

/// `{ channel_id, reader_ids }`.
fn list(channel: &str, ids: Vec<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("channel_id", js::s(channel));
    o.set("reader_ids", Jv::Arr(ids));
    Jv::Obj(o)
}

/// `spaceMemberDeviceIds(members)`: every device of every member, the first
/// naming first, no empty and no double id.
pub fn device_ids(list: Option<&Jv>) -> R<Vec<Jv>> {
    let all = match list {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => members::iterate(v)?,
    };
    let mut out: Vec<Jv> = Vec::new();
    for m in &all {
        for id in members::device_ids(m)? {
            let Some(id) = id.filter(Jv::truthy) else { continue };
            if out.iter().any(|x| x.strict_eq(&id)) {
                continue;
            }
            out.push(id);
        }
    }
    Ok(out)
}

/// `members.filter(keep)`: the list's members the rule keeps.
fn filtered(list: Option<&Jv>, mut keep: impl FnMut(&Jv) -> R<bool>) -> R<Jv> {
    let mut out = Vec::new();
    for m in elements(list)? {
        if keep(m)? {
            out.push(m.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// `computeRestrictedChannelAcls(members, channels)` (182k): one list per
/// channel that is neither global nor public — its readers by the member's
/// exclusion and role (`canSeeChannel`, 187i: any role of the member).
pub fn restricted(list: Option<&Jv>, channels: Option<&Jv>) -> R<Vec<Jv>> {
    let Some(channels) = channels else { return Err(type_err()) };
    let mut out = Vec::new();
    for ch in members::iterate(channels)? {
        if same(dot(Some(&ch), "isGlobal")?.as_ref(), Some(&Jv::Bool(true))) || same(dot(Some(&ch), "public")?.as_ref(), Some(&Jv::Bool(true))) {
            continue;
        }
        let excluded = opt(Some(&ch), "excludedMemberIds")?;
        let readers = filtered(list, |m| {
            if let Some(ex) = excluded.as_ref().filter(|e| !matches!(e, Jv::Null)) {
                if includes(ex, dot(Some(m), "deviceId")?.as_ref())? {
                    return Ok(false);
                }
            }
            members::can_see_channel(Some(&members::role_list(m)?), &ch)
        })?;
        out.push(list_of(dot(Some(&ch), "id")?, device_ids(Some(&readers))?));
    }
    Ok(out)
}

/// A channel's list: its id as it stands (`undefined` leaves it out).
fn list_of(id: Option<Jv>, ids: Vec<Jv>) -> Jv {
    let mut o = Jv::obj();
    if let Some(id) = id {
        o.set("channel_id", id);
    }
    o.set("reader_ids", Jv::Arr(ids));
    Jv::Obj(o)
}

/// `customRoles.find(cr => cr.name === r)?.permissions.<flag>`.
fn custom_flag(custom: Option<&Jv>, role: &Jv, flag: &str) -> R<Option<Jv>> {
    for cr in elements(custom)? {
        if same(dot(Some(cr), "name")?.as_ref(), Some(role)) {
            return dot(dot(Some(cr), "permissions")?.as_ref(), flag);
        }
    }
    Ok(None)
}

/// `roles.some(f)` of what `memberRoleList` gave.
fn some_role(roles: &Jv, mut f: impl FnMut(&Jv) -> R<bool>) -> R<bool> {
    for r in elements(Some(roles))? {
        if f(r)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn has(roles: &Jv, role: &str) -> R<bool> {
    includes(roles, Some(&js::s(role)))
}

/// `memberCanModerateCalls(member, customRoles)` (202k): founder and admin
/// always, else any custom role with `moderateCalls`.
pub fn may_moderate_calls(member: Option<&Jv>, custom: Option<&Jv>) -> R<bool> {
    let Some(member) = member else { return Err(type_err()) };
    let roles = members::role_list(member)?;
    if has(&roles, "founder")? || has(&roles, "admin")? {
        return Ok(true);
    }
    some_role(&roles, |r| Ok(truthy(custom_flag(custom, r, "moderateCalls")?.as_ref())))
}

/// `memberCanModerateBlocks(member, customRoles, adminAllowed)` (2912am,
/// 3005d, 863f): the founder always; a role from a delegate's grant never;
/// the admin role only with the founder's switch; a custom role (never one
/// named like a built-in) only with `moderateBlocks === true`.
pub fn may_moderate_blocks(member: Option<&Jv>, custom: Option<&Jv>, admin_allowed: bool) -> R<bool> {
    let Some(member) = member else { return Err(type_err()) };
    let roles = members::role_list(member)?;
    if has(&roles, "founder")? {
        return Ok(true);
    }
    if truthy(opt(dot(Some(member), "roleGrant")?.as_ref(), "issuer_id")?.as_ref()) {
        return Ok(false);
    }
    if admin_allowed && has(&roles, "admin")? {
        return Ok(true);
    }
    some_role(&roles, |r| {
        if r.is_str("admin") || r.is_str("founder") || r.is_str("guest") {
            return Ok(false);
        }
        Ok(same(custom_flag(custom, r, "moderateBlocks")?.as_ref(), Some(&Jv::Bool(true))))
    })
}

pub fn call_moderators(list: Option<&Jv>, custom: Option<&Jv>) -> R<Jv> {
    let keep = filtered(list, |m| may_moderate_calls(Some(m), custom))?;
    Ok(self::list(CALL_MOD_ACL_CHANNEL, device_ids(Some(&keep))?))
}

pub fn moderate(list: Option<&Jv>, custom: Option<&Jv>, admin_allowed: bool) -> R<Jv> {
    let keep = filtered(list, |m| may_moderate_blocks(Some(m), custom, admin_allowed))?;
    Ok(self::list(MODERATE_ACL_CHANNEL, device_ids(Some(&keep))?))
}

/// `computeHelperAcl(members)` (2957 B2): every device of every founder or
/// admin member.
pub fn helpers(list: Option<&Jv>) -> R<Jv> {
    let keep = filtered(list, |m| Ok(members::has_role(m, Some(&js::s("founder")))? || members::has_role(m, Some(&js::s("admin")))?))?;
    Ok(self::list(HELPER_ACL_CHANNEL, device_ids(Some(&keep))?))
}

/// `founderAclsOf(space)`: the channels' lists, then the call's, its
/// moderators', who may moderate (the admin switch asked of the role
/// matrix) and the helpers'.
fn founder_acls(ask: &mut Ask, space: Option<&Jv>) -> Step<Jv> {
    let g = |k: &str| dot(space, k);
    let mut out = restricted(g("members")?.as_ref(), g("channels")?.as_ref())?;
    out.push(list(CALL_ACL_CHANNEL, device_ids(g("members")?.as_ref())?));
    let custom = js::or(g("customRoles")?.as_ref(), Jv::Arr(vec![]));
    out.push(call_moderators(g("members")?.as_ref(), Some(&custom))?);
    let custom = js::or(g("customRoles")?.as_ref(), Jv::Arr(vec![]));
    let allows = web(ask, "adminAllows", vec![arg_text(Some(&js::s("moderateBlocks")))])?;
    out.push(moderate(g("members")?.as_ref(), Some(&custom), matches!(allows, Value::Bool(true)))?);
    out.push(helpers(g("members")?.as_ref())?);
    Ok(Jv::Arr(out))
}

// ── the presence watch list ─────────────────────────────────────────────────

/// `houseMemberWatch()` over what each source named (the sources that threw
/// are left out by the web): the first naming of a member wins, at most
/// [`HOUSE_MEMBER_WATCH_MAX`]. A name the plain object `out` answers through
/// its prototype (`constructor`, `__proto__`, …) reads as already named.
fn member_watch(lists: Option<&Jv>) -> R<Jv> {
    let mut out = Jv::obj();
    let mut count = 0;
    for named in members::or_empty(lists)? {
        // `Object.entries(named)`: `null`/`undefined` throw.
        if matches!(named, Jv::Null) {
            return Err(type_err());
        }
        let entries = named.spread();
        for (id, space) in entries.iter() {
            if count >= HOUSE_MEMBER_WATCH_MAX {
                return Ok(Jv::Obj(out));
            }
            if id.is_empty() || !space.truthy() || out.contains(id) || pjs::has_in(&Jv::Obj(Jv::obj()), id)? {
                continue;
            }
            out.set(id, space.clone());
            count += 1;
        }
    }
    Ok(Jv::Obj(out))
}

// ── the sender of a circle message ──────────────────────────────────────────

struct Guard {
    peer: Option<Jv>,
    sender: Option<Jv>,
    prior: Option<Jv>,
    brought: Option<Jv>,
    bootstrap: Option<Jv>,
    /// The caller passed its own `matches`: each pairing is asked.
    matches: bool,
}

/// `matches(memberDeviceId, sender)`: exact device equality, or the caller's
/// own answer (its truthiness, as `some` reads it).
fn matched(ask: &mut Ask, g: &Guard, member: &Jv, sender: &Jv) -> Step<bool> {
    let id = dot(Some(member), "deviceId")?;
    if !g.matches {
        return Ok(same(id.as_ref(), Some(sender)));
    }
    let a = web(ask, "matches", vec![arg_text(id.as_ref()), arg_text(Some(sender))])?;
    Ok(jv(&a).truthy())
}

/// `isGroupMessageSenderAuthorized(args)` (860): (1) the claimed sender is
/// exactly the line's verified peer, (2) a member of the known circle, or of
/// the list an unknown circle's first message brought — unless the caller
/// bars that bootstrap (`allowBootstrap: false`).
fn message_guard(ask: &mut Ask, g: &Guard) -> Step<bool> {
    let Some(sender) = g.sender.clone().filter(Jv::truthy) else { return Ok(false) };
    if !truthy(g.peer.as_ref()) || !same(g.peer.as_ref(), Some(&sender)) {
        return Ok(false);
    }
    if members::length(g.prior.as_ref())? > 0.0 {
        for m in elements(g.prior.as_ref())?.clone() {
            if matched(ask, g, &m, &sender)? {
                return Ok(true);
            }
        }
        return Ok(false);
    }
    if same(g.bootstrap.as_ref(), Some(&Jv::Bool(false))) {
        return Ok(false);
    }
    let brought = match g.brought.as_ref() {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    for m in brought {
        if matched(ask, g, &m, &sender)? {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── the guardians of a child ────────────────────────────────────────────────

/// A list of strings the web answered.
fn texts(v: &Value) -> Vec<U16> {
    match v {
        Value::Array(a) => a.iter().filter_map(Value::as_str).map(u16s).collect(),
        _ => Vec::new(),
    }
}

/// `childIdsOf(childId)`: the child's id and its other devices.
fn child_ids(ask: &mut Ask, child: &[u16]) -> Step<Vec<U16>> {
    let mut out = vec![child.to_vec()];
    for a in texts(&web(ask, "aliases", vec![arg_text(Some(&Jv::Str(child.to_vec())))])?) {
        if !out.contains(&a) {
            out.push(a);
        }
    }
    Ok(out)
}

/// `loadIdentity()?.deviceId` (`None` = none, or not a string).
fn me(ask: &mut Ask) -> Step<Option<U16>> {
    Ok(match web(ask, "me", vec![])? {
        Value::String(s) => Some(u16s(&s)),
        _ => None,
    })
}

/// `isMe(childId, myId)`.
fn is_me(ask: &mut Ask, child: &[u16], my: Option<&U16>) -> Step<bool> {
    let Some(my) = my.filter(|m| !m.is_empty()) else { return Ok(false) };
    Ok(child_ids(ask, child)?.contains(my))
}

/// The child id as the functions take it: a string (the web's type).
fn child_of(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(s)) => Some(s.clone()),
        _ => None,
    }
}

/// `isMyChild(childId)`: a linked child by any of its devices.
fn my_child(ask: &mut Ask, child: Option<&Jv>) -> Step<bool> {
    let child = child_of(child).unwrap_or_default();
    let ids = child_ids(ask, &child)?;
    let linked = web(ask, "linked", vec![])?;
    Ok(texts(&linked).iter().any(|c| ids.contains(c)))
}

/// `localGuardiansOfChild(childId)`, in the order the set was filled.
fn guardians_of(ask: &mut Ask, child: Option<&Jv>) -> Step<Vec<U16>> {
    let Some(c) = child_of(child).filter(|c| !c.is_empty()) else { return Ok(Vec::new()) };
    let my = me(ask)?;
    let mut out: Vec<U16> = Vec::new();
    let mut add = |id: U16| {
        if !out.contains(&id) {
            out.push(id);
        }
    };
    if is_me(ask, &c, my.as_ref())? {
        for g in texts(&web(ask, "verwalter", vec![])?) {
            add(g);
        }
        return Ok(out);
    }
    if !my_child(ask, child)? {
        return Ok(Vec::new());
    }
    for g in texts(&web(ask, "round", vec![arg_text(child)])?) {
        add(g);
    }
    if let Some(my) = my.filter(|m| !m.is_empty()) {
        add(my);
    }
    Ok(out)
}

/// `isOwnChildData(childId)`: I am the child, or one of its guardians.
fn own_child_data(ask: &mut Ask, child: Option<&Jv>) -> Step<bool> {
    let Some(c) = child_of(child).filter(|c| !c.is_empty()) else { return Ok(false) };
    let my = me(ask)?;
    Ok(is_me(ask, &c, my.as_ref())? || my_child(ask, child)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_ids_skip_empty_and_doubles() {
        let m = Jv::parse(r#"[{"deviceId":"a","memberDevices":{"devices":[{"deviceId":"b"},{"deviceId":"a"},{"deviceId":""}]}},{"deviceId":"b"}]"#).unwrap();
        assert_eq!(device_ids(Some(&m)).unwrap(), vec![js::s("a"), js::s("b")]);
    }

    #[test]
    fn watch_caps_at_fifty() {
        let mut o = Jv::obj();
        for i in 0..60 {
            o.set(&format!("m{i}"), js::s("s"));
        }
        let Jv::Obj(out) = member_watch(Some(&Jv::Arr(vec![Jv::Obj(o)]))).unwrap() else { panic!() };
        assert_eq!(out.iter().count(), HOUSE_MEMBER_WATCH_MAX);
    }
}
