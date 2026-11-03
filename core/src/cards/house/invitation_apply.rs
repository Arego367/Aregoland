//! A circle invitation taken in on this device (4012e, card 6 6.141 part 5e,
//! for card 11): whether my guardian's own invitation (3329ar) or his group
//! message (3005x) lets a group in, the parking of an invitation that may not
//! be taken in yet and the question to the guardians (1730/1950/2025), asking
//! again about a held roster (2950x), what applying a held invitation writes
//! and in which order (2950e/2950s/3509s/3382ap) and the drain over every held
//! invitation (3347q/2170) — `group-invitation-apply.ts`.
//!
//! THE ORDER IS THE RULE. These functions decide nothing of their own about a
//! group's content: they decide WHICH store of which module is read or
//! written, WHEN, and with WHAT — the question to the guardians only on the
//! guardian level and as the fact of its answer, a dismissal lifted only by an
//! invitation, the founder proof checked again before anything is written,
//! the meta before the mirror before the chat card before the areas, a store
//! that refused a write keeping the invitation held, a yes stored by this very
//! run taken back when the proof no longer holds.
//!
//! EVERY READ AND WRITE of another module is asked of the web, one at a time,
//! in the order the web function made it (`GroupInvitationDeps`). Each ask
//! carries the number of writes asked before it as its last argument (the
//! turn): a read asked again after a write is a new question, a read repeated
//! within a turn is one, and every write is asked exactly once. Answers come
//! as JSON text (the member order of a record stays as the web holds it).

use serde_json::Value;

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 6] = [
    "admitIfInvitedByGuardian", "admitIfGroupMessageFromInvitingGuardian", "parkGroupInvitation",
    "reaskGuardianForHeldInvitation", "applyHeldGroupInvitation", "drainHeldGroupInvitations",
];

/// `INVITATION_NOT_STORED`: the store did not take what the invitation writes.
pub const INVITATION_NOT_STORED: &str = "not_stored";

/// The asks and their turn.
struct D<'r, 'a> {
    r: &'r mut Run<'a>,
    turn: u32,
}

fn t(v: &Jv) -> Value {
    arg_text(Some(v))
}

fn s(text: &str) -> Jv {
    Jv::Str(u16s(text))
}

impl D<'_, '_> {
    fn ask(&mut self, f: &str, mut args: Vec<Value>) -> S<Option<Jv>> {
        args.push(t(&Jv::Num(self.turn as f64)));
        match self.r.ask.rule(f, args).ok_or(Stop::Wait)? {
            Value::Null => Ok(None),
            Value::String(text) => Ok(Some(Jv::parse(&text).unwrap_or(Jv::Null))),
            other => Ok(Some(Jv::from_value(&other))),
        }
    }

    /// A read of another module.
    fn read(&mut self, f: &str, args: Vec<Value>) -> S<Option<Jv>> {
        self.ask(f, args)
    }

    /// A write of another module: the turn moves on.
    fn write(&mut self, f: &str, args: Vec<Value>) -> S<Option<Jv>> {
        let out = self.ask(f, args)?;
        self.turn += 1;
        Ok(out)
    }
}

/// `{...}` with an optional member: `undefined` leaves it out, as JSON does.
fn put(o: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    match v {
        Some(v) => o.set(k, v),
        None => {
            o.remove(k);
        }
    }
}

/// `v ?? fallback`.
fn or(v: Option<Jv>, fallback: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => fallback,
        Some(v) => v,
    }
}

/// The elements `list.filter`/`list.find` walk: only a list has them.
fn list(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        _ => Err(pjs::type_err().into()),
    }
}

/// What `for (const x of v)` walks: a list's elements, a text's code points.
fn iterable(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(Jv::Str(units)) => {
            let mut out = Vec::new();
            let mut i = 0;
            while i < units.len() {
                let hi = units[i];
                let pair = (0xD800..0xDC00).contains(&hi) && units.get(i + 1).is_some_and(|lo| (0xDC00..0xE000).contains(lo));
                let n = if pair { 2 } else { 1 };
                out.push(Jv::Str(units[i..i + n].to_vec()));
                i += n;
            }
            Ok(out)
        }
        _ => Err(pjs::type_err().into()),
    }
}

/// `list.filter((m) => m.deviceId !== me)`.
fn without(members: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for m in list(members)? {
        if !same(dot(Some(&m), "deviceId")?.as_ref(), me) {
            out.push(m);
        }
    }
    Ok(Jv::Arr(out))
}

/// `list.find((m) => m.deviceId === id)?.displayName ?? NO_NAME`.
fn name_of(members: Option<&Jv>, id: Option<&Jv>) -> S<Jv> {
    for m in list(members)? {
        if same(dot(Some(&m), "deviceId")?.as_ref(), id) {
            return Ok(or(opt(Some(&m), "displayName")?, s("")));
        }
    }
    Ok(s(""))
}

/// `admitIfInvitedByGuardian(groupId, senderDeviceId, transportPeer)`.
fn admit(d: &mut D, group: Option<&Jv>, sender: Option<&Jv>, peer: Option<&Jv>) -> S<Option<Jv>> {
    if truthy(d.read("mayJoin", vec![arg_text(group)])?.as_ref()) {
        return Ok(Some(Jv::Bool(true)));
    }
    let level = d.read("admission", vec![])?;
    if !same(level.as_ref(), Some(&s("guardian"))) || !truthy(sender) {
        return Ok(Some(Jv::Bool(false)));
    }
    if !truthy(d.read("myGuardian", vec![arg_text(sender), arg_text(peer)])?.as_ref()) {
        return Ok(Some(Jv::Bool(false)));
    }
    d.write("markAdmitted", vec![arg_text(group)])
}

/// `admitIfGroupMessageFromInvitingGuardian(groupId, senderDeviceId, transportPeer, broughtMembers)`.
fn admit_message(d: &mut D, group: Option<&Jv>, sender: Option<&Jv>, peer: Option<&Jv>, brought: Option<&Jv>) -> S<Option<Jv>> {
    if truthy(d.read("mayJoin", vec![arg_text(group)])?.as_ref()) {
        return Ok(Some(Jv::Bool(true)));
    }
    let held = d.read("held", vec![arg_text(group)])?;
    // `broughtMembers.find((m) => m?.role === "owner" && typeof m.deviceId === "string")`
    let mut owner: Option<Jv> = None;
    if let Some(Jv::Arr(all)) = brought {
        for m in all {
            if same(opt(Some(m), "role")?.as_ref(), Some(&s("owner"))) && matches!(dot(Some(m), "deviceId")?, Some(Jv::Str(_))) {
                owner = Some(m.clone());
                break;
            }
        }
    }
    let inviter = if truthy(held.as_ref()) { dot(held.as_ref(), "senderDeviceId")? } else { opt(owner.as_ref(), "deviceId")? };
    if !truthy(inviter.as_ref()) || !truthy(peer) || !truthy(d.read("accountProven", vec![arg_text(inviter.as_ref()), arg_text(peer)])?.as_ref()) {
        return Ok(Some(Jv::Bool(false)));
    }
    admit(d, group, sender, peer)
}

/// `parkGroupInvitation(inv, opts)`.
fn park(d: &mut D, inv: Option<&Jv>, opts: Option<&Jv>) -> S<Option<Jv>> {
    let group = dot(inv, "groupId")?;
    if truthy(dot(inv, "fromInvitation")?.as_ref()) {
        d.write("undismiss", vec![arg_text(group.as_ref())])?;
    } else if truthy(d.read("dismissed", vec![arg_text(group.as_ref())])?.as_ref()) {
        return Ok(None);
    }
    let asks = same(d.read("admission", vec![])?.as_ref(), Some(&s("guardian")));
    let asked = if asks {
        let me = dot(opts, "me")?;
        let mut req = Jv::obj();
        put(&mut req, "groupId", dot(inv, "groupId")?);
        put(&mut req, "groupName", dot(inv, "name")?);
        put(&mut req, "inviterId", dot(inv, "senderDeviceId")?);
        put(&mut req, "inviterName", dot(opts, "inviterName")?);
        req.set("members", without(dot(inv, "members")?.as_ref(), me.as_ref())?);
        // 2950e: the guardian's yes is bound to exactly this roster (card 11.34).
        let digest = d.read("digest", vec![arg_text(inv), arg_text(me.as_ref())])?;
        put(&mut req, "rosterDigest", digest);
        d.write("askGuardian", vec![t(&Jv::Obj(req))])?
    } else {
        Some(Jv::Bool(false))
    };
    let mut held = inv.map(Jv::spread).unwrap_or_default();
    put(&mut held, "guardianAsked", asked);
    d.write("hold", vec![t(&Jv::Obj(held))])?;
    Ok(None)
}

/// `reaskGuardianForHeldInvitation(groupId, me)`.
fn reask(d: &mut D, group: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    let held = d.read("held", vec![arg_text(group)])?;
    if !truthy(held.as_ref()) || !same(d.read("admission", vec![])?.as_ref(), Some(&s("guardian"))) {
        return Ok(Some(Jv::Bool(false)));
    }
    let h = held.as_ref();
    let digest = d.read("digest", vec![arg_text(h), arg_text(me)])?;
    if same(dot(h, "reaskedFor")?.as_ref(), digest.as_ref()) {
        return Ok(Some(Jv::Bool(false)));
    }
    let mut req = Jv::obj();
    put(&mut req, "groupId", dot(h, "groupId")?);
    put(&mut req, "groupName", dot(h, "name")?);
    let sender = dot(h, "senderDeviceId")?;
    put(&mut req, "inviterId", sender.clone());
    let members = dot(h, "members")?;
    req.set("inviterName", name_of(members.as_ref(), sender.as_ref())?);
    req.set("members", without(members.as_ref(), me)?);
    put(&mut req, "rosterDigest", digest.clone());
    let asked = d.write("askGuardian", vec![t(&Jv::Obj(req))])?;
    if !truthy(asked.as_ref()) {
        return Ok(Some(Jv::Bool(false)));
    }
    let mut next = h.map(Jv::spread).unwrap_or_default();
    next.set("guardianAsked", Jv::Bool(true));
    put(&mut next, "reaskedFor", digest);
    d.write("hold", vec![t(&Jv::Obj(next))])?;
    Ok(Some(Jv::Bool(true)))
}

/// `applyHeldGroupInvitation(inv, me)`: `null` = nothing written, `"not_stored"`
/// = the store refused a write, else `{name, avatar, chatWasNew}`.
fn apply(d: &mut D, inv: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    let group = dot(inv, "groupId")?;
    let g = arg_text(group.as_ref());
    if truthy(d.read("removedByMe", vec![g.clone()])?.as_ref()) && !truthy(dot(inv, "fromInvitation")?.as_ref()) {
        return Ok(Some(Jv::Null));
    }
    let mut args = Jv::obj();
    put(&mut args, "groupId", group.clone());
    put(&mut args, "members", dot(inv, "members")?);
    put(&mut args, "proof", dot(inv, "founderProof")?);
    let meta = d.read("meta", vec![g.clone()])?;
    args.set("localProofAt", or(opt(meta.as_ref(), "founderProofAt")?, Jv::Num(0.0)));
    let meta = d.read("meta", vec![g.clone()])?;
    put(&mut args, "knownHandover", opt(opt(meta.as_ref(), "founderProof")?.as_ref(), "owner_handover")?);
    let verdict = d.read("binding", vec![t(&Jv::Obj(args))])?;
    if same(dot(verdict.as_ref(), "kind")?.as_ref(), Some(&s("reject"))) {
        return Ok(Some(Jv::Null));
    }
    let before = d.read("rejections", vec![])?;
    let me_id = || dot(me, "deviceId");
    let from_invitation = dot(inv, "fromInvitation")?;
    // 2950e: taken out of this group before — only an invitation brings me back.
    let rejoin = if truthy(from_invitation.as_ref()) { d.read("ended", vec![g.clone(), arg_text(me_id()?.as_ref())])? } else { from_invitation.clone() };
    if truthy(dot(inv, "fromInvitation")?.as_ref()) {
        d.write("readmit", vec![g.clone()])?;
    }
    let sender = dot(inv, "senderDeviceId")?;
    if !truthy(d.read("meta", vec![g.clone()])?.as_ref()) {
        let mut m = Jv::obj();
        put(&mut m, "id", group.clone());
        put(&mut m, "name", dot(inv, "name")?);
        // 2950s: only a small inline picture is kept — never a URL.
        let pic = d.read("avatar", vec![arg_text(dot(inv, "avatar")?.as_ref())])?;
        put(&mut m, "avatar", if truthy(pic.as_ref()) { pic } else { None });
        put(&mut m, "createdAt", d.read("iso", vec![])?);
        // 3509s: who brought the group here, and whether a contact did.
        let stranger = d.read("unknown", vec![arg_text(sender.as_ref()), arg_text(me_id()?.as_ref())])?;
        let arrival = d.read("arrival", vec![arg_text(sender.as_ref()), t(&Jv::Bool(!truthy(stranger.as_ref())))])?;
        put(&mut m, "arrival", arrival);
        d.write("saveMeta", vec![t(&Jv::Obj(m))])?;
    }
    let held_members = d.read("members", vec![g.clone()])?;
    if matches!(dot(held_members.as_ref(), "length")?, Some(Jv::Num(n)) if n == 0.0) {
        let mut a = Jv::obj();
        put(&mut a, "groupId", group.clone());
        put(&mut a, "members", dot(inv, "members")?);
        put(&mut a, "verdict", verdict.clone());
        put(&mut a, "me", me.cloned());
        put(&mut a, "sender", sender.clone());
        d.write("mirror", vec![t(&Jv::Obj(a))])?;
    } else if truthy(rejoin.as_ref()) {
        for m in iterable(dot(inv, "members")?.as_ref())? {
            let mut e = Jv::obj();
            put(&mut e, "deviceId", dot(Some(&m), "deviceId")?);
            e.set("displayName", or(dot(Some(&m), "displayName")?, s("")));
            put(&mut e, "avatar", dot(Some(&m), "avatar")?);
            e.set("role", s("member"));
            d.write("addMember", vec![g.clone(), t(&Jv::Obj(e))])?;
        }
    }
    let meta = d.read("meta", vec![g.clone()])?;
    let empty = if truthy(meta.as_ref()) {
        let list = d.read("members", vec![g.clone()])?;
        matches!(dot(list.as_ref(), "length")?, Some(Jv::Num(n)) if n == 0.0)
    } else {
        true
    };
    if empty {
        let now = d.read("rejections", vec![])?;
        return Ok(Some(if same(now.as_ref(), before.as_ref()) { Jv::Null } else { s(INVITATION_NOT_STORED) }));
    }
    let name = match opt(meta.as_ref(), "name")? {
        None | Some(Jv::Null) => dot(inv, "name")?,
        v => v,
    };
    let avatar = match opt(meta.as_ref(), "avatar")? {
        None | Some(Jv::Null) => or(d.read("avatar", vec![arg_text(dot(inv, "avatar")?.as_ref())])?, s("")),
        Some(v) => v,
    };
    let chat_was_new = !truthy(d.read("hasChat", vec![g.clone()])?.as_ref());
    let mut card = Jv::obj();
    put(&mut card, "id", group.clone());
    put(&mut card, "name", name.clone());
    card.set("avatarUrl", avatar.clone());
    card.set("isGroup", Jv::Bool(true));
    card.set("lastMessage", s(""));
    put(&mut card, "roomId", group.clone());
    put(&mut card, "time", d.read("clock", vec![])?);
    put(&mut card, "sortKey", d.read("now", vec![])?);
    card.set("unreadCount", Jv::Num(0.0));
    let stored = d.write("saveChat", vec![t(&Jv::Obj(card))])?;
    if !truthy(stored.as_ref()) || !same(d.read("rejections", vec![])?.as_ref(), before.as_ref()) {
        return Ok(Some(s(INVITATION_NOT_STORED)));
    }
    // 3382ap: the areas the owner had switched on when he invited — after the
    // mirror stands and after the store check above.
    d.write("areas", vec![g.clone(), arg_text(dot(inv, "areas")?.as_ref()), arg_text(sender.as_ref())])?;
    let mut out = Jv::obj();
    put(&mut out, "name", name);
    out.set("avatar", avatar);
    out.set("chatWasNew", Jv::Bool(chat_was_new));
    Ok(Some(Jv::Obj(out)))
}

/// `drainOnce(me)`: every held invitation picked up again — applied when this
/// device may join now, its guardian asked when he never was.
fn drain(d: &mut D, me: Option<&Jv>) -> S<Option<Jv>> {
    let mut applied = Vec::new();
    for inv in iterable(d.read("heldAll", vec![])?.as_ref())? {
        let inv = Some(&inv);
        let group = dot(inv, "groupId")?;
        // 3347q: was the yes already here, or does THIS run store it?
        let before = truthy(d.read("mayJoin", vec![arg_text(group.as_ref())])?.as_ref());
        let sender = dot(inv, "senderDeviceId")?;
        if !truthy(admit(d, group.as_ref(), sender.as_ref(), sender.as_ref())?.as_ref()) {
            if same(d.read("admission", vec![])?.as_ref(), Some(&s("guardian"))) && !truthy(dot(inv, "guardianAsked")?.as_ref()) {
                let mut opts = Jv::obj();
                put(&mut opts, "me", dot(me, "deviceId")?);
                let sender = dot(inv, "senderDeviceId")?;
                opts.set("inviterName", name_of(dot(inv, "members")?.as_ref(), sender.as_ref())?);
                park(d, inv, Some(&Jv::Obj(opts)))?;
            }
            continue;
        }
        let result = apply(d, inv, me)?;
        // 3347q: no group of it, and the yes was stored by this run — it goes.
        if matches!(result, Some(Jv::Null)) && !before {
            d.write("clearAdmission", vec![arg_text(group.as_ref())])?;
        }
        if same(result.as_ref(), Some(&s(INVITATION_NOT_STORED))) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("attempted", Jv::Bool(true));
        let retired = d.write("retire", vec![arg_text(group.as_ref()), arg_text(result.as_ref()), t(&Jv::Obj(o))])?;
        if !truthy(retired.as_ref()) {
            continue;
        }
        d.write("undismiss", vec![arg_text(group.as_ref())])?;
        if truthy(result.as_ref()) {
            applied.push(result.unwrap());
        }
    }
    Ok(Some(Jv::Arr(applied)))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let (x, y, z, w) = match op {
        "admitIfInvitedByGuardian" => (a("groupId")?, a("senderDeviceId")?, a("transportPeer")?, None),
        "admitIfGroupMessageFromInvitingGuardian" => (a("groupId")?, a("senderDeviceId")?, a("transportPeer")?, a("broughtMembers")?),
        "parkGroupInvitation" => (a("inv")?, a("opts")?, None, None),
        "reaskGuardianForHeldInvitation" => (a("groupId")?, a("me")?, None, None),
        "applyHeldGroupInvitation" => (a("inv")?, a("me")?, None, None),
        "drainHeldGroupInvitations" => (a("me")?, None, None, None),
        _ => return Err(super::unknown("roles", op).into()),
    };
    let d = &mut D { r, turn: 0 };
    match op {
        "admitIfInvitedByGuardian" => admit(d, x.as_ref(), y.as_ref(), z.as_ref()),
        "admitIfGroupMessageFromInvitingGuardian" => admit_message(d, x.as_ref(), y.as_ref(), z.as_ref(), w.as_ref()),
        "parkGroupInvitation" => park(d, x.as_ref(), y.as_ref()),
        "reaskGuardianForHeldInvitation" => reask(d, x.as_ref(), y.as_ref()),
        "applyHeldGroupInvitation" => apply(d, x.as_ref(), y.as_ref()),
        _ => drain(d, x.as_ref()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_walks_by_code_points() {
        let v = Jv::Str("a😀".encode_utf16().collect());
        assert_eq!(iterable(Some(&v)).ok().map(|l| l.len()), Some(2));
        assert!(iterable(Some(&Jv::Num(5.0))).is_err());
    }
}
