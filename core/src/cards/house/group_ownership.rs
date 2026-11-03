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
//! The write side (4011r): building the handover to a successor — the owner
//! entry it starts at (a bound group's checked chain tip or its founder, an
//! old group's owner entry of mine), the chain before it (a bound group's
//! checked chain; an old group's stored chain only when it ends at my entry),
//! the stamp never before the last link, the route (the anchor with the
//! lineage for a bound group's first link; else the owner entry's device
//! certificate, asked as `routeCert` and checked before it goes out), the
//! signature (asked as `sign`) — and adopting one that came in: a bound
//! group's chain only after the stored founder proof checked, only longer and
//! extending the one here; an old group's suffix from an owner my mirror
//! names, refused when it holds a link already stored (after A→B→A the old
//! [A→B] would start at the owner again and roll it back); the tip becomes
//! owner, everybody else member, a successor missing from the roster goes in
//! as owner. The core answers the new meta and member list; the web writes
//! them (`saveGroupMeta`, `saveGroupMembers`) with their side effects.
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

pub const OPS: [&str; 6] = ["groupOwnership", "namesForeignOwner", "successorCandidates", "defaultSuccessor", "buildOwnerHandover", "adoptOwnerHandover"];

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
    let c = Ctx { group: Some(group.clone()), anchor: Some(js::s(anchor)), root: opt(proof.as_ref(), "founder_member_id")?, now: None, known: chain.clone(), has_root: false, roots: None };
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

/// `buildOwnerHandover(groupId, page, successorId)`: the whole chain to send, or `null`.
fn build(r: &mut Run, group: Option<&Jv>, successor: Option<&Jv>, me: Option<&Jv>, meta: Option<&Jv>, members: Option<&Jv>) -> S<Jv> {
    let me = js::or(me, js::s(""));
    if !me.truthy() {
        return Ok(Jv::Null);
    }
    if !truthy(meta) || !truthy(successor) || is_mine(r, successor, Some(&me)) {
        return Ok(Jv::Null);
    }
    let list = list(members);
    if !list.iter().any(|m| same(m.get("deviceId"), successor)) {
        return Ok(Jv::Null);
    }
    let Some(account_key) = super::founder_binding::account_key(r, Some(&me)) else { return Ok(Jv::Null) };
    let group = group.cloned().unwrap_or(Jv::Null);
    let anchor = super::founder_binding::anchor_text(Some(&group));
    let mut prior: Vec<Jv> = Vec::new();
    let from: Option<Jv>;
    if let Some(anchor) = &anchor {
        if let Some(chain) = checked_handover(r, &group, anchor, meta)? {
            let tip = chain.last().and_then(|l| l.get("to_member_id")).cloned();
            if !is_mine(r, tip.as_ref(), Some(&me)) {
                return Ok(Jv::Null);
            }
            prior = chain;
            from = tip;
        } else {
            let proof = opt(meta, "founderProof")?;
            if !truthy(proof.as_ref()) || !super::founder_binding::own_anchor(r, anchor, Some(&me)) {
                return Ok(Jv::Null);
            }
            from = opt(proof.as_ref(), "founder_member_id")?;
        }
    } else {
        let mut owner = None;
        for m in &list {
            if m.get("role").is_some_and(|x| x.is_str("owner")) && is_mine(r, m.get("deviceId"), Some(&me)) {
                owner = m.get("deviceId").cloned();
                break;
            }
        }
        let Some(owner) = owner else { return Ok(Jv::Null) };
        let stored = opt(meta, "ownerHandover")?;
        if owner_handover::tip(stored.as_ref())?.is_some_and(|t| t.strict_eq(&owner)) {
            prior = match stored {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
        }
        from = Some(owner);
    }
    let last = prior.last().map(|l| crate::cards::people::js::number(l.get("issued_at"))).unwrap_or(0.0);
    let mut core = Jv::obj();
    core.set("group_id", group.clone());
    if let Some(f) = &from {
        core.set("from_member_id", f.clone());
    }
    core.set("to_member_id", successor.cloned().unwrap_or(Jv::Null));
    core.set("issued_at", Jv::Num(if last.is_nan() { f64::NAN } else { r.at.max(last) }));
    let core = Jv::Obj(core);
    let mut route = Jv::obj();
    if anchor.is_some() && prior.is_empty() {
        let lineage = super::founder_binding::lineage_of(r, Some(&me));
        if !lineage.is_empty() {
            route.set("account_key_lineage", Jv::Arr(lineage));
        }
    } else {
        let found = r.step_text("routeCert", vec![arg_text(Some(&group)), arg_text(from.as_ref())])?;
        let (identity, cert) = (opt(Some(&found), "identityPublicKeyJwk")?, opt(Some(&found), "cert")?);
        if !truthy(identity.as_ref()) || !truthy(cert.as_ref()) {
            return Ok(Jv::Null);
        }
        if !r.check("deviceCert", vec![arg_text(from.as_ref()), arg_text(identity.as_ref()), arg_text(Some(&account_key)), arg_text(cert.as_ref())]) {
            return Ok(Jv::Null);
        }
        route.set("from_identity_public_key_jwk", identity.unwrap());
        route.set("from_account_key_cert", cert.unwrap());
    }
    let canonical = owner_handover::canonical(Some(&core), false)?;
    let sig = r.step("sign", vec![arg_text(Some(&Jv::Str(canonical))), arg_text(Some(&me))])?;
    if !sig.truthy() {
        return Ok(Jv::Null);
    }
    let mut l = Jv::obj();
    l.set("v", Jv::Num(1.0));
    for (k, v) in core.spread().iter() {
        l.set(k, v.clone());
    }
    l.set("account_key_jwk", account_key);
    for (k, v) in route.iter() {
        l.set(k, v.clone());
    }
    l.set("sig", sig);
    prior.push(Jv::Obj(l));
    Ok(Jv::Arr(prior))
}

/// `adoptOwnerHandover(groupId, raw)`: `{adopted}` and, when it was, the new meta and members.
fn adopt(r: &mut Run, group: Option<&Jv>, raw: Option<&Jv>, meta: Option<&Jv>, members: Option<&Jv>) -> S<Jv> {
    let refused = || {
        let mut o = Jv::obj();
        o.set("adopted", Jv::Bool(false));
        Jv::Obj(o)
    };
    let Some(meta) = meta.filter(|m| m.truthy()) else { return Ok(refused()) };
    let list = list(members);
    let group = group.cloned().unwrap_or(Jv::Null);
    let (next_meta, tip) = if let Some(anchor) = super::founder_binding::anchor_text(Some(&group)) {
        let proof = opt(Some(meta), "founderProof")?;
        if !truthy(proof.as_ref()) || super::founder_binding::verify(r, proof.as_ref(), Some(&group))?.is_none() {
            return Ok(refused());
        }
        let proof = proof.unwrap();
        let here = js::or(opt(Some(&proof), "owner_handover")?.as_ref(), Jv::Arr(Vec::new()));
        let c = Ctx { group: Some(group.clone()), anchor: Some(js::s(&anchor)), root: opt(Some(&proof), "founder_member_id")?, now: None, known: Some(here.clone()), has_root: false, roots: None };
        let Some(start) = owner_handover::verify(r, raw, &c)? else { return Ok(refused()) };
        let Some(Jv::Arr(all)) = raw else { return Ok(refused()) };
        let chain = all[start..].to_vec();
        let here_len = match crate::cards::people::js::index(Some(&here), "length")? {
            Some(Jv::Num(n)) => n,
            _ => f64::NAN,
        };
        if !((chain.len() as f64) > here_len) || !owner_handover::extends(Some(&Jv::Arr(chain.clone())), Some(&here))? {
            return Ok(refused());
        }
        let tip = chain.last().and_then(|l| l.get("to_member_id")).cloned();
        let next_proof = crate::cards::people::js::with_member(&proof, "owner_handover", Jv::Arr(chain));
        (crate::cards::people::js::with_member(meta, "founderProof", next_proof), tip)
    } else {
        let owners: Vec<Jv> = list.iter().filter(|m| m.get("role").is_some_and(|x| x.is_str("owner"))).filter_map(|m| m.get("deviceId").cloned()).collect();
        let c = Ctx { group: Some(group.clone()), anchor: None, root: None, now: None, known: None, has_root: true, roots: Some(owners) };
        let Some(start) = owner_handover::verify(r, raw, &c)? else { return Ok(refused()) };
        let Some(Jv::Arr(all)) = raw else { return Ok(refused()) };
        let suffix = all[start..].to_vec();
        let here = js::or(opt(Some(meta), "ownerHandover")?.as_ref(), Jv::Arr(Vec::new()));
        let held = js::iterate(&here)?;
        for l in &suffix {
            for h in &held {
                if owner_handover::same_link(Some(h), Some(l))? {
                    return Ok(refused());
                }
            }
        }
        let tip = suffix.last().and_then(|l| l.get("to_member_id")).cloned();
        let mut joined = held;
        joined.extend(suffix);
        (crate::cards::people::js::with_member(meta, "ownerHandover", Jv::Arr(joined)), tip)
    };
    let mut out = Jv::obj();
    out.set("adopted", Jv::Bool(true));
    out.set("meta", next_meta);
    if let Some(tip) = tip.filter(|t| t.truthy()) {
        let mut next: Vec<Jv> = list.iter().map(|m| crate::cards::people::js::with_member(m, "role", js::s(if m.get("deviceId").is_some_and(|d| d.strict_eq(&tip)) { "owner" } else { "member" }))).collect();
        if !next.iter().any(|m| m.get("deviceId").is_some_and(|d| d.strict_eq(&tip))) {
            let mut e = Jv::obj();
            e.set("deviceId", tip.clone());
            e.set("displayName", js::s(""));
            e.set("role", js::s("owner"));
            next.push(Jv::Obj(e));
        }
        out.set("members", Jv::Arr(next));
    }
    Ok(Jv::Obj(out))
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
        "buildOwnerHandover" => {
            let (g, succ, me, meta, members) = (a("groupId")?, a("successorId")?, a("me")?, a("meta")?, a("members")?);
            build(r, g.as_ref(), succ.as_ref(), me.as_ref(), meta.as_ref(), members.as_ref())?
        }
        "adoptOwnerHandover" => {
            let (g, raw, meta, members) = (a("groupId")?, a("raw")?, a("meta")?, a("members")?);
            adopt(r, g.as_ref(), raw.as_ref(), meta.as_ref(), members.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
