//! The founder's side of a house join, and a guardian's yes to a child's
//! (4012b, card 6 6.141 part 5b): am I the founder of this house in my own
//! store, may a request of my own child go in without a tap
//! (`space-join-approve.ts`, 1301e/3329az), does a child's join by its own
//! guardian's code go straight to him (`space-join-own-guardian.ts`, 3329au),
//! the roster write once the server took an approval, and what a guardian's
//! yes to a child's house join sends (`space-join-approval.ts`, 1129a/467/
//! 1291), and what the founder's answer carries of the house.
//!
//! WHO IS THE FOUNDER: only this device's own house store says it (1301e: the
//! one source a stranger cannot write) — any device of the founder counts
//! (3510ab), with the founder rule of card 2 ([`founder::is_device`]). This
//! account's other devices are asked of the web (`siblings()`).
//!
//! WITHOUT A TAP: only a pending request the server marked `guardian_path`,
//! from one of MY linked children (`myChild(id)`, asked), into a house that
//! is mine as founder. STRAIGHT TO THE GUARDIAN: only for the `guardian` gate,
//! with an invite code, when the founder is my guardian (`myGuardian(id)`,
//! asked — anchored or proven of his account). Each question is asked only
//! when the ones before it said yes, as the web asked them.
//!
//! THE ROSTER WRITE reads the store fresh (after the web's awaits): a member
//! already is not added a second time; a house no longer here writes nothing;
//! else the requester joins once — his real name only (1101a), the role his
//! invite gave (3382af), his AL-ID and his checked bundle — his tombstone goes
//! and the store is written. The server's answer, the bundle check, the
//! version bump, the house state and the folder keys stay on the web.

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::arg_text;
use super::sync::members::{self as mb, dot, same, truthy};
use crate::cards::account::founder;
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 7] = [
    "isOwnHouseAsFounder", "mayAutoApproveOwnChild", "joinGoesStraightToGuardian", "applyApprovedJoin", "joinAnswerHouse",
    "spaceJoinApprovalPlan", "spaceJoinApprovalPayload",
];
/// The writer: its last round is an action.
pub const WRITERS: [&str; 1] = ["applyApprovedJoin"];

/// `readSpaces()`: `JSON.parse(readLocal(SPACES_KEY) ?? "[]")`, a list or `[]`.
fn spaces(r: &Run) -> Vec<Jv> {
    let raw = pjs::read(r.cx, &keys::AREGOLAND_SPACES).unwrap_or_else(|| "[]".into());
    match pjs::parse_stored(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `sp?.id === id` on a stored entry of any shape.
fn has_id(sp: &Jv, id: Option<&Jv>) -> S<bool> {
    Ok(same(mb::opt(Some(sp), "id")?.as_ref(), id))
}

/// A web answer: `None` while it is missing (the run waits for it).
fn asked(r: &mut Run, f: &str, args: Vec<serde_json::Value>) -> S<serde_json::Value> {
    r.ask.rule(f, args).ok_or(Stop::Wait)
}

/// `isOwnHouseAsFounder(spaceId, myId)`.
fn own_house(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    if !matches!(space, Some(Jv::Str(s)) if !s.is_empty()) || !truthy(me) {
        return Ok(false);
    }
    let mut siblings: Option<Jv> = None;
    for sp in spaces(r) {
        if !has_id(&sp, space)? {
            continue;
        }
        // `isFounderDevice(sp, {deviceId: myId})` — its siblings are `loadOwnLinkedDeviceIds()`.
        let sib = match &siblings {
            Some(s) => s.clone(),
            None => {
                let v = asked(r, "siblings", vec![])?;
                let s = Jv::parse(&v.to_string()).unwrap_or(Jv::Arr(Vec::new()));
                siblings = Some(s.clone());
                s
            }
        };
        if founder::is_device(Some(&sp), me, &sib)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `mayAutoApproveOwnChild(row, myId)`.
fn may_auto(r: &mut Run, row: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    if !dot(row, "status")?.is_some_and(|s| s.is_str("pending")) {
        return Ok(false);
    }
    if !matches!(dot(row, "guardian_path")?, Some(Jv::Bool(true))) {
        return Ok(false);
    }
    let user = dot(row, "user_id")?;
    if !matches!(asked(r, "myChild", vec![arg_text(user.as_ref())])?, serde_json::Value::Bool(true)) {
        return Ok(false);
    }
    let space = dot(row, "space_id")?;
    own_house(r, space.as_ref(), me)
}

/// `joinGoesStraightToGuardian(gate, founderId, inviteCode)`.
fn straight(r: &mut Run, gate: Option<&Jv>, founder_id: Option<&Jv>, code: Option<&Jv>) -> S<bool> {
    if !pjs::is_text(gate, "guardian") || !truthy(code) || !truthy(founder_id) {
        return Ok(false);
    }
    Ok(matches!(asked(r, "myGuardian", vec![arg_text(founder_id)])?, serde_json::Value::Bool(true)))
}

/// `typeof v === "string" ? v : ""`.
fn text_or_empty(v: Option<Jv>) -> Jv {
    match v {
        Some(s @ Jv::Str(_)) => s,
        _ => js::s(""),
    }
}

fn kind(k: &str) -> crate::js::JsObject<Jv> {
    let mut o = Jv::obj();
    o.set("kind", js::s(k));
    o
}

/// `applyApprovedJoin(row, bundle, bundleOk, myId)`.
fn apply(r: &mut Run, row: Option<&Jv>, bundle: Option<Jv>, bundle_ok: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let space_id = dot(row, "space_id")?;
    let user = dot(row, "user_id")?;
    let mut all = spaces(r);
    // `spaces.find(s => s?.id === reqSpaceId)` — a stored `null` matches an
    // absent id, and `!sp` then ends it.
    let Some(i) = all.iter().position(|s| has_id(s, space_id.as_ref()).unwrap_or(false)).filter(|&i| all[i].truthy()) else { return Ok(Jv::Obj(kind("none"))) };
    let members = dot(Some(&all[i]), "members")?;
    if mb::is_member_device(members.as_ref(), user.as_ref())? {
        let mut o = kind("member");
        o.set("space", all[i].clone());
        return Ok(Jv::Obj(o));
    }
    let stamp = Jv::Str(u16s(&crate::transport::sync::json::iso(r.at as i64)));
    let name = text_or_empty(dot(row, "user_name")?);
    let al = text_or_empty(dot(row, "al_id")?);
    // 3382af: an „Einladen als: Admin" code makes the joiner admin; else guest.
    let admin = pjs::index(row, "invite_role")?.is_some_and(|v| v.is_str("admin"));
    let mut entry = Jv::obj();
    if let Some(u) = &user {
        entry.set("deviceId", u.clone());
    }
    entry.set("displayName", name);
    entry.set("role", js::s(if admin { "admin" } else { "guest" }));
    entry.set("joinedAt", stamp.clone());
    entry.set("updatedAt", stamp.clone());
    if al.truthy() {
        entry.set("alId", al);
        entry.set("alIdAt", stamp);
    }
    if truthy(bundle_ok) {
        if let Some(b) = bundle {
            entry.set("signalBundle", b);
        }
    }
    // `[...(sp.members ?? []), entry]`.
    let mut list = match members {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(&v)?,
    };
    list.push(Jv::Obj(entry));
    let removed = super::sync::roster::without_device(dot(Some(&all[i]), "removedMembers")?.as_ref(), user.as_ref())?;
    {
        // A member set on a primitive throws in strict code; on an array it
        // is a name JSON does not show.
        match &mut all[i] {
            Jv::Obj(sp) => {
                sp.set("members", Jv::Arr(list.clone()));
                sp.set("removedMembers", Jv::Arr(removed));
            }
            Jv::Arr(_) => {}
            _ => return Err(pjs::type_err().into()),
        }
    }
    if r.write && !r.ask.needs() {
        // `writeLocal` — its answer is not looked at; a refused write waits on the shelf.
        pjs::write(r.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(all.clone()).text());
    }
    let mut role = None;
    for m in &list {
        if same(dot(Some(m), "deviceId")?.as_ref(), me) {
            role = mb::opt(Some(m), "role")?;
            break;
        }
    }
    let mut o = kind("added");
    o.set("space", all[i].clone());
    o.set("approverRole", js::or(role.as_ref(), js::s("founder")));
    Ok(Jv::Obj(o))
}

/// `joinAnswerHouse(spaceId)`: what the founder's answer carries of the house
/// — `sp?.name ?? ""`, `sp?.template ?? "community"`, `sp?.description ?? ""`
/// of the first stored entry with that id (a stored `null` matches none given).
fn answer_house(r: &Run, space: Option<&Jv>) -> S<Jv> {
    let all = spaces(r);
    let mut sp = None;
    for s in &all {
        if has_id(s, space)? {
            sp = Some(s.clone());
            break;
        }
    }
    let get = |k: &str| -> S<Option<Jv>> { Ok(mb::opt(sp.as_ref(), k)?) };
    let mut o = Jv::obj();
    o.set("space_name", js::or(get("name")?.as_ref(), js::s("")));
    o.set("space_template", js::or(get("template")?.as_ref(), js::s("community")));
    o.set("space_description", js::or(get("description")?.as_ref(), js::s("")));
    Ok(Jv::Obj(o))
}

/// `spaceJoinApprovalPlan(sealed, childPublicKeyJwk, spaceName)`.
fn plan(sealed: Option<&Jv>, child_pub: Option<&Jv>, name: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("sealed", js::or(sealed, js::s("")));
    o.set("sealName", Jv::Bool(truthy(child_pub) && truthy(name)));
    Jv::Obj(o)
}

/// `spaceJoinApprovalPayload(args)`: the payload's members in their order,
/// an absent one left out as JSON leaves it; the bundle only when truthy.
fn payload(a: Option<&Jv>) -> S<Jv> {
    let mut p = Jv::obj();
    for (to, from) in [
        ("parent_id", "parentId"), ("child_id", "childId"), ("space_id", "spaceId"), ("gruender_id", "gruenderId"),
        ("sealed", "sealed"), ("space_name_encrypted", "spaceNameEncrypted"), ("parent_public_key_jwk", "parentPublicKeyJwk"),
    ] {
        if let Some(v) = dot(a, from)? {
            p.set(to, v);
        }
    }
    let bundle = dot(a, "childBundle")?;
    if truthy(bundle.as_ref()) {
        p.set("child_bundle", bundle.unwrap());
    }
    for (to, from) in [("signature", "signature"), ("timestamp", "timestamp")] {
        if let Some(v) = dot(a, from)? {
            p.set(to, v);
        }
    }
    let mut d = Jv::obj();
    d.set("type", js::s("child_space_join_approved"));
    for (k, v) in p.iter() {
        d.set(k, v.clone());
    }
    let mut o = Jv::obj();
    o.set("payload", Jv::Obj(p));
    o.set("delivery", Jv::Obj(d));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "isOwnHouseAsFounder" => {
            let (s, me) = (a("spaceId")?, a("myId")?);
            Jv::Bool(own_house(r, s.as_ref(), me.as_ref())?)
        }
        "mayAutoApproveOwnChild" => {
            let (row, me) = (a("row")?, a("myId")?);
            Jv::Bool(may_auto(r, row.as_ref(), me.as_ref())?)
        }
        "joinGoesStraightToGuardian" => {
            let (g, f, c) = (a("gate")?, a("founderId")?, a("inviteCode")?);
            Jv::Bool(straight(r, g.as_ref(), f.as_ref(), c.as_ref())?)
        }
        "applyApprovedJoin" => {
            let (row, b, ok, me) = (a("row")?, a("bundle")?, a("bundleOk")?, a("myId")?);
            apply(r, row.as_ref(), b, ok.as_ref(), me.as_ref())?
        }
        "joinAnswerHouse" => answer_house(r, a("spaceId")?.as_ref())?,
        "spaceJoinApprovalPlan" => {
            let (s, k, n) = (a("sealed")?, a("childPublicKeyJwk")?, a("spaceName")?);
            plan(s.as_ref(), k.as_ref(), n.as_ref())
        }
        "spaceJoinApprovalPayload" => payload(a("args")?.as_ref())?,
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_plan_seals_a_name_only_with_a_key() {
        assert_eq!(plan(None, Some(&Jv::Obj(Jv::obj())), Some(&js::s("Haus"))).text(), r#"{"sealed":"","sealName":true}"#);
        assert_eq!(plan(Some(&js::s("b")), None, Some(&js::s("Haus"))).text(), r#"{"sealed":"b","sealName":false}"#);
    }
}
