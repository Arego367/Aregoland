//! Who owns a circle group — the read side of `group-ownership.ts` (card
//! 11.41, 1450/2950n; card 6 6.141 part 4b2, 4011j): the one place that
//! answers „is this group mine?", account-wide instead of device-exact.
//!
//! Two sources, in this order:
//!
//! 1. **The anchor in the id** (a bound `group-g…` id, 11.35): it carries the
//!    fingerprint of the founder's account key, on every device of the
//!    account and claimable by nobody (S17). Handed over (2950n), the tip of
//!    the checked handover chain owns the group instead — the chain checked
//!    against the stored founder proof, which is checked first. The member
//!    list is not asked beside it.
//! 2. **The owner entry** of an old kind of group, against the devices of my
//!    account (`isSenderProvenByActorProof`, asked as `proven`: exact
//!    equality, my own registry, a proof bound to the line).
//!
//! The no says why: `someone-else` (the normal case — I stand in the list) or
//! `device-gone` (my own entry stands under a device that is no longer mine,
//! and this device cannot say who I am here, P14) — never when the list is
//! empty or somebody took me out (`membershipEndedAt`, 0.1.78).
//!
//! Also here: whether an old group's list names a foreign owner (2950e), who
//! could take over and the successor without a pick (2950n: the list order,
//! adults first; my linked children's devices from the web).
//!
//! The adapter reads what it reads synchronously and hands it over: the
//! group's own device (`kreisDeviceId`), the stored meta and members, my
//! children's devices. Card 2's questions are asked: `proven`, the account
//! key and its lineage (the anchor), the judgement and certificates (the
//! founder proof and the handover chain).

use super::js;
use super::owner_handover::{self, Ctx};
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{opt, same, truthy};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 4] = ["groupOwnership", "namesForeignOwner", "successorCandidates", "defaultSuccessor"];

/// `isSenderProvenByActorProof(claimed, peer)`: `false` without either, else asked.
fn proven(r: &mut Run, claimed: Option<&Jv>, peer: Option<&Jv>) -> bool {
    if !truthy(claimed) || !truthy(peer) {
        return false;
    }
    r.check("proven", vec![arg_text(claimed), arg_text(peer)])
}

/// `isMine(deviceId, me)`: this device, or a proven device of my account.
fn is_mine(r: &mut Run, id: Option<&Jv>, me: Option<&Jv>) -> bool {
    same(id, me) || proven(r, id, me)
}

fn list(members: Option<&Jv>) -> Vec<Jv> {
    match members {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

fn answer(mine: bool, word: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("mine", Jv::Bool(mine));
    o.set(if mine { "via" } else { "reason" }, js::s(word));
    Jv::Obj(o)
}

/// `checkedBoundHandover(groupId)`: the stored chain of a bound group, checked again — or `None`.
fn checked_handover(r: &mut Run, group: &Jv, anchor: &str, meta: Option<&Jv>) -> S<Option<Vec<Jv>>> {
    let proof = opt(meta, "founderProof")?;
    let chain = opt(proof.as_ref(), "owner_handover")?;
    if !truthy(opt(chain.as_ref(), "length")?.as_ref()) {
        return Ok(None);
    }
    if super::founder_binding::verify(r, proof.as_ref(), Some(group))?.is_none() {
        return Ok(None);
    }
    let c = Ctx { group: Some(group.clone()), anchor: Some(js::s(anchor)), root: opt(proof.as_ref(), "founder_member_id")?, now: None, known: chain.clone(), has_root: false };
    let start = owner_handover::verify(r, chain.as_ref(), &c)?;
    Ok(match (start, chain) {
        (Some(s), Some(Jv::Arr(a))) => Some(a[s..].to_vec()),
        _ => None,
    })
}

/// `groupOwnership(groupId, pageDeviceId)`.
fn ownership(r: &mut Run, group: Option<&Jv>, page: Option<&Jv>, me: Option<&Jv>, meta: Option<&Jv>, members: Option<&Jv>) -> S<Jv> {
    let me = if truthy(group) { js::or(me, js::s("")) } else { js::or(page, js::s("")) };
    if !truthy(group) || !me.truthy() {
        return Ok(answer(false, "someone-else"));
    }
    let group = group.unwrap();
    if let Some(anchor) = super::founder_binding::anchor_text(Some(group)) {
        if let Some(chain) = checked_handover(r, group, &anchor, meta)? {
            let tip = chain.last().and_then(|l| l.get("to_member_id")).cloned();
            return Ok(if is_mine(r, tip.as_ref(), Some(&me)) { answer(true, "handover") } else { answer(false, "someone-else") });
        }
        return Ok(if super::founder_binding::own_anchor(r, &anchor, Some(&me)) { answer(true, "anchor") } else { answer(false, "someone-else") });
    }
    let list = list(members);
    if let Some(owner) = list.iter().find(|m| m.get("role").is_some_and(|x| x.is_str("owner"))) {
        if is_mine(r, owner.get("deviceId"), Some(&me)) {
            return Ok(answer(true, "devices"));
        }
    }
    let mut in_list = false;
    for m in &list {
        if is_mine(r, m.get("deviceId"), Some(&me)) {
            in_list = true;
            break;
        }
    }
    if !list.is_empty() && !in_list && !truthy(opt(meta, "membershipEndedAt")?.as_ref()) {
        return Ok(answer(false, "device-gone"));
    }
    Ok(answer(false, "someone-else"))
}

/// `kreisDeviceId(groupId) ?? myDeviceId`.
fn me_of(me: Option<&Jv>, mine: Option<&Jv>) -> Jv {
    js::or(me, js::or(mine, Jv::Null))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "groupOwnership" => {
            let (g, page, me, meta, members) = (a("groupId")?, a("pageDeviceId")?, a("me")?, a("meta")?, a("members")?);
            ownership(r, g.as_ref(), page.as_ref(), me.as_ref(), meta.as_ref(), members.as_ref())?
        }
        "namesForeignOwner" => {
            let (_, mine, members) = (a("groupId")?, a("myDeviceId")?, a("members")?);
            let mut foreign = false;
            for m in list(members.as_ref()) {
                let id = m.get("deviceId");
                if m.get("role").is_some_and(|x| x.is_str("owner")) && !same(id, mine.as_ref()) && !proven(r, id, mine.as_ref()) {
                    foreign = true;
                    break;
                }
            }
            Jv::Bool(foreign)
        }
        "successorCandidates" => {
            let (_, me, mine, members) = (a("groupId")?, a("me")?, a("myDeviceId")?, a("members")?);
            let me = me_of(me.as_ref(), mine.as_ref());
            let mut out = Vec::new();
            for (i, m) in list(members.as_ref()).iter().enumerate() {
                if !is_mine(r, m.get("deviceId"), Some(&me)) {
                    out.push(Jv::Num(i as f64));
                }
            }
            Jv::Arr(out)
        }
        "defaultSuccessor" => {
            let (_, me, mine, members, children) = (a("groupId")?, a("me")?, a("myDeviceId")?, a("members")?, a("children")?);
            let me = me_of(me.as_ref(), mine.as_ref());
            let kids = list(children.as_ref());
            let mut rest = Vec::new();
            for (i, m) in list(members.as_ref()).iter().enumerate() {
                let id = m.get("deviceId");
                if truthy(id) && !is_mine(r, id, Some(&me)) {
                    rest.push((i, id.cloned()));
                }
            }
            let pick = rest.iter().find(|(_, id)| !kids.iter().any(|k| id.as_ref().is_some_and(|x| x.strict_eq(k)))).or(rest.first());
            pick.map_or(Jv::Null, |(i, _)| Jv::Num(*i as f64))
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
