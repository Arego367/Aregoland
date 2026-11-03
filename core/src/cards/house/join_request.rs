//! A guardian's yes to a child's circle request, and a group coming into being
//! (4012d, card 6 6.141 part 5d, for card 11): which roster digest a yes to a
//! group invitation covers (`group-join-approval.ts`, 2950e), what each of the
//! three guardian yeses sends (group join, group creation, calendar
//! invitation — 1730/1730o/4175), whether a group may come into being here
//! (`group-create-request.ts`, 1730o/2950f), the chat card a new group gets
//! and the wish of a child's group creation.
//!
//! THE DIGEST: when the guardian was shown EVERY member, the yes covers what
//! HE saw (the group, its name, the roster — order and doubles do not count,
//! `group_admission::join_digest`); a shortened list only by the child's own
//! digest; a request without one (an app before 2950) by the list shown.
//!
//! THE GATE: `self` creates; a child account (`guardian`) only on the
//! guardian's checked yes; `none` never; on the guardian path at most
//! [`MAX_GROUP_CREATE_MEMBERS`] members besides the founder (the whole list
//! travels to the guardian). The signing, the outbox, the group store, the
//! envelope's own bound (`groupCreateWishFits`) and the random bytes stay on
//! the web.

use super::js;
use super::roles::S;
use super::sync::members::{dot, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["groupJoinApprovalDigest", "guardianYesDelivery", "groupCreateGate", "groupChatCard", "groupCreationWish"];

/// `MAX_GROUP_CREATE_MEMBERS` (`parent-inbox.ts`).
pub const MAX_GROUP_CREATE_MEMBERS: f64 = 30.0;

/// `a >= b` / `a > b` of two values the way JavaScript compares them as numbers.
fn num(v: Option<&Jv>) -> f64 {
    pjs::number(v)
}

/// `groupJoinApprovalDigest(args)`.
fn approval_digest(a: Option<&Jv>) -> S<Jv> {
    let members = dot(a, "members")?;
    let shown = num(dot(members.as_ref(), "length")?.as_ref());
    let shown_all = shown >= num(dot(a, "memberCount")?.as_ref());
    // `args.members.map((m) => m.deviceId)` — only a list has `map`; a `null` entry throws.
    let Some(Jv::Arr(list)) = members else { return Err(pjs::type_err().into()) };
    let mut ids = Vec::with_capacity(list.len());
    for m in &list {
        ids.push(dot(Some(m), "deviceId")?.unwrap_or(Jv::Null));
    }
    let own = super::group_admission::join_digest(dot(a, "groupId")?.as_ref(), dot(a, "groupName")?.as_ref(), ids);
    let theirs = dot(a, "rosterDigest")?;
    Ok(if shown_all || !truthy(theirs.as_ref()) { js::s(&own) } else { theirs.unwrap() })
}

/// `guardianYesDelivery(kind, args)`: the head by kind (anything else is the
/// calendar's), then the guardian key, the signature and the stamp; an absent
/// member is left out as JSON leaves it.
fn yes_delivery(kind: Option<&Jv>, a: Option<&Jv>) -> S<Jv> {
    let (ty, id_key, digest_key) = if pjs::is_text(kind, "group_join") {
        ("child_group_join_approved", "group_id", "roster_digest")
    } else if pjs::is_text(kind, "group_create") {
        ("child_group_create_approved", "request_id", "content_digest")
    } else {
        ("child_calendar_invite_approved", "event_id", "invite_digest")
    };
    let mut o = Jv::obj();
    o.set("type", js::s(ty));
    for (to, from) in [("parent_id", "parentId"), ("child_id", "childId"), (id_key, "id"), (digest_key, "digest"), ("parent_public_key_jwk", "parentPublicKeyJwk"), ("signature", "signature"), ("timestamp", "timestamp")] {
        if let Some(v) = dot(a, from)? {
            o.set(to, v);
        }
    }
    Ok(Jv::Obj(o))
}

/// `groupCreateGate(admission, guardianYes, memberCount)`.
fn create_gate(admission: Option<&Jv>, guardian_yes: Option<&Jv>, count: Option<&Jv>) -> &'static str {
    let yes = matches!(guardian_yes, Some(Jv::Bool(true)));
    if !(pjs::is_text(admission, "self") || (pjs::is_text(admission, "guardian") && yes)) {
        return "admission";
    }
    if yes && num(count) > MAX_GROUP_CREATE_MEMBERS {
        return "too_many";
    }
    "ok"
}

/// `groupChatCard(meta, time, now)`.
fn chat_card(meta: Option<&Jv>, time: Option<Jv>, now: Option<Jv>) -> S<Jv> {
    let mut o = Jv::obj();
    let id = dot(meta, "id")?;
    if let Some(v) = &id {
        o.set("id", v.clone());
    }
    if let Some(v) = dot(meta, "name")? {
        o.set("name", v);
    }
    o.set("avatarUrl", js::or(dot(meta, "avatar")?.as_ref(), js::s("")));
    o.set("isGroup", Jv::Bool(true));
    o.set("lastMessage", js::s(""));
    if let Some(v) = id {
        o.set("roomId", v);
    }
    if let Some(t) = time {
        o.set("time", t);
    }
    if let Some(n) = now {
        o.set("sortKey", n);
    }
    o.set("unreadCount", Jv::Num(0.0));
    Ok(Jv::Obj(o))
}

/// The 12 random bytes as the request id: two hex digits each.
fn hex_id(random: Option<&Jv>) -> S<Jv> {
    let Some(Jv::Arr(bytes)) = random else { return Err(pjs::type_err().into()) };
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{:02x}", (num(Some(b)) as i64).rem_euclid(256)));
    }
    Ok(Jv::Str(u16s(&out)))
}

/// `groupCreationWish(args, random, now)`.
fn creation_wish(a: Option<&Jv>, random: Option<&Jv>, now: Option<Jv>) -> S<Jv> {
    let members = dot(a, "members")?;
    if num(dot(members.as_ref(), "length")?.as_ref()) > MAX_GROUP_CREATE_MEMBERS {
        let mut o = Jv::obj();
        o.set("kind", js::s("too_many"));
        return Ok(Jv::Obj(o));
    }
    let request_id = hex_id(random)?;
    let name = dot(a, "name")?;
    let mut creation = Jv::obj();
    creation.set("requestId", request_id.clone());
    if let Some(n) = &name {
        creation.set("name", n.clone());
    }
    if let Some(m) = &members {
        creation.set("members", m.clone());
    }
    if let Some(t) = now {
        creation.set("requestedAt", t);
    }
    let mut bitte = Jv::obj();
    bitte.set("requestId", request_id);
    if let Some(n) = name {
        bitte.set("groupName", n);
    }
    if let Some(m) = members {
        bitte.set("members", m);
    }
    let mut o = Jv::obj();
    o.set("kind", js::s("wish"));
    o.set("creation", Jv::Obj(creation));
    o.set("bitte", Jv::Obj(bitte));
    Ok(Jv::Obj(o))
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "groupJoinApprovalDigest" => approval_digest(a("a")?.as_ref())?,
        "guardianYesDelivery" => {
            let (k, args) = (a("kind")?, a("args")?);
            yes_delivery(k.as_ref(), args.as_ref())?
        }
        "groupCreateGate" => {
            let (ad, yes, n) = (a("admission")?, a("guardianYes")?, a("memberCount")?);
            js::s(create_gate(ad.as_ref(), yes.as_ref(), n.as_ref()))
        }
        "groupChatCard" => {
            let (meta, time, now) = (a("meta")?, a("time")?, a("now")?);
            chat_card(meta.as_ref(), time, now)?
        }
        "groupCreationWish" => {
            let (args, random, now) = (a("args")?, a("random")?, a("now")?);
            creation_wish(args.as_ref(), random.as_ref(), now)?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_gate_keeps_the_cap_to_the_guardian_path() {
        assert_eq!(create_gate(Some(&js::s("self")), None, Some(&Jv::Num(31.0))), "ok");
        assert_eq!(create_gate(Some(&js::s("guardian")), Some(&Jv::Bool(true)), Some(&Jv::Num(31.0))), "too_many");
        assert_eq!(create_gate(Some(&js::s("guardian")), None, Some(&Jv::Num(1.0))), "admission");
    }
}
