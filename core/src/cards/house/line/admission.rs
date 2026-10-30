//! `admitSpaceSync` (1536, `space-sync-admission.ts`) — THE ONE PLACE that
//! decides what may come INTO a house; the counterpart of
//! `syncPayloadForRecipient` (1274), which decides what goes out.
//!
//! A sync changes the house here only when its AUTHENTICATED sender (the
//! envelope's `sender_device_id`, bound by the 1:1 session) stands here as a
//! member of the house. Everything it depends on is local: the roster, the
//! founder anchor, the own join intent, the own account key. Nothing of the
//! packet is believed — what it carries (node grants, a hand-over, member
//! device proofs) counts only after its signatures are checked.
//!
//! The order, as the web had it: no sender → `no-sender`; a known house →
//! `member`, `founder-anchor`, `house-node` (a stored grant, or a newer one
//! in the packet signed by the same founder), `founder-transfer`, else
//! `not-a-member`; a first sync (no local house) → `own-join-intent` (from
//! the founder this device asked, the house's node with that founder's
//! grant, or a sibling device that founder's own proof names) with the
//! anchored founder, `own-account-device` (a proof signed by MY account key
//! naming MY device, at most [`MAX_OWN_DEVICE_PROOF_CHECKS`] checked), else
//! `unknown-space`. A refusal is silent (S10): the answer tells only this
//! device what to do.
//!
//! The signature checks live with their own records and are asked of the web
//! one at a time, in the web's order — each costs signature work, so the run
//! stops at the first missing answer instead of asking ahead:
//! `activeNodeGrant(space, nodeId)` (answered as a boolean),
//! `verifyIncomingNodeGrants(args)` (the fresh grants),
//! `resolveIncomingFounderId(args)` (`{changed, founderId}`),
//! `verifyMemberDevices(spaceId, memberId, proof, now)` (a boolean).

use serde_json::Value;

use super::super::js::{self};
use super::super::sync::ask::{arg_text, Ask, Run};
use super::super::sync::members::{self as mb, dot, opt, same, truthy};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `MAX_OWN_DEVICE_PROOF_CHECKS`: the cap on the crypto of a first sync —
/// only a proof that names my device AND carries my account key is checked
/// at all; a packet stuffed with more refuses only itself.
pub const MAX_OWN_DEVICE_PROOF_CHECKS: usize = 8;

pub fn run(cx: &Context, ask: &mut Ask, m: &mut Members) -> Run<Value> {
    let input = js::arg(m, "input")?;
    // The moment of the call, fixed over the rounds of asking: `now` of the
    // input falls back to it, and a question naming the moment must name the
    // same one again when it is asked again. Without it, the core's clock.
    let at = match js::arg(m, "at")? {
        Some(Jv::Num(n)) => n,
        _ => cx.clock.now() as f64,
    };
    Ok(admit(at, ask, input.as_ref())?.map(Value::String).unwrap_or(Value::Null))
}

/// `isNodeId(v)`: `node-` and 8–64 of `[A-Za-z0-9_-]`.
pub fn is_node_id(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = v else { return false };
    let Some(rest) = s.strip_prefix(&[b'n' as u16, b'o' as u16, b'd' as u16, b'e' as u16, b'-' as u16][..]) else { return false };
    (8..=64).contains(&rest.len()) && rest.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == b'_' as u16 || u == b'-' as u16))
}

/// `canonicalPublicKey(jwk)`: `""` for a falsy key, else the JSON of its
/// `kty`, `crv`, `x`, `y` (an absent member left out).
pub fn canonical_key(jwk: Option<&Jv>) -> super::super::js::R<String> {
    if !truthy(jwk) {
        return Ok(String::new());
    }
    let mut o = Jv::obj();
    for k in ["kty", "crv", "x", "y"] {
        if let Some(v) = opt(jwk, k)? {
            o.set(k, v);
        }
    }
    Ok(Jv::Obj(o).text())
}

/// An object argument as the web builds it (`undefined` members left out).
fn object(members: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

fn verdict(ok: bool, reason: &str, anchored: Option<&Jv>) -> Option<String> {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(ok));
    o.set("reason", Jv::s(reason));
    if let Some(f) = anchored {
        o.set("anchoredFounderId", f.clone());
    }
    Some(Jv::Obj(o).text())
}

/// `!!answer` of a JSON answer.
fn truthy_answer(v: &Value) -> bool {
    truthy(Some(&Jv::from_value(v)))
}

/// `activeNodeGrant(space, nodeId)` as the web answers it (`None` = asked).
fn active_grant(ask: &mut Ask, space: Jv, node: Option<&Jv>) -> Option<bool> {
    ask.rule("activeNodeGrant", vec![arg_text(Some(&space)), arg_text(node)]).map(|v| truthy_answer(&v))
}

/// `verifyIncomingNodeGrants(args)`: the fresh grants (`None` = asked).
fn fresh_grants(ask: &mut Ask, args: Jv) -> Option<Jv> {
    ask.rule("verifyIncomingNodeGrants", vec![arg_text(Some(&args))]).map(|v| Jv::from_value(&v))
}

/// `verifyMemberDevices(spaceId, memberId, proof, now)` (`None` = asked).
fn devices_ok(ask: &mut Ask, space_id: Option<&Jv>, member: Option<&Jv>, proof: &Jv, now: Option<&Jv>) -> Option<bool> {
    ask.rule("verifyMemberDevices", vec![arg_text(space_id), arg_text(member), arg_text(Some(proof)), arg_text(now)]).map(|v| truthy_answer(&v))
}

/// The whole rule; `Ok(None)` = an answer of the web is still missing.
pub fn admit(at_ms: f64, ask: &mut Ask, input: Option<&Jv>) -> Run<Option<String>> {
    macro_rules! asked {
        ($e:expr) => {
            match $e {
                Some(v) => v,
                None => return Ok(None),
            }
        };
    }
    let sender = dot(input, "senderDeviceId")?;
    if !truthy(sender.as_ref()) {
        return Ok(verdict(false, "no-sender", None));
    }
    let sender_ref = sender.as_ref();
    let space_id = dot(input, "spaceId")?;
    let now = dot(input, "now")?;
    let local = dot(input, "localSpace")?;
    if truthy(local.as_ref()) {
        let local_ref = local.as_ref();
        if mb::is_member_device(dot(local_ref, "members")?.as_ref(), sender_ref)? {
            return Ok(verdict(true, "member", None));
        }
        let founder = dot(local_ref, "founderId")?;
        if truthy(founder.as_ref()) && same(founder.as_ref(), sender_ref) {
            return Ok(verdict(true, "founder-anchor", None));
        }
        let grants = dot(local_ref, "nodeGrants")?;
        if is_node_id(sender_ref) && truthy(founder.as_ref()) {
            let space = object(&[("id", space_id.clone()), ("founderId", founder.clone()), ("nodeGrants", grants.clone())]);
            if asked!(active_grant(ask, space, sender_ref)) {
                return Ok(verdict(true, "house-node", None));
            }
        }
        let incoming_grants = dot(input, "incomingNodeGrants")?;
        if is_node_id(sender_ref) && truthy(founder.as_ref()) && truthy(incoming_grants.as_ref()) {
            let floor = match &grants {
                None | Some(Jv::Null) => Jv::Arr(Vec::new()),
                Some(g) => g.clone(),
            };
            let args = object(&[("spaceId", space_id.clone()), ("founderId", founder.clone()), ("local", Some(floor)), ("incoming", incoming_grants.clone()), ("now", now.clone())]);
            let fresh = asked!(fresh_grants(ask, args));
            let known = match &grants {
                Some(Jv::Arr(a)) => a.clone(),
                _ => Vec::new(),
            };
            if truthy(dot(Some(&fresh), "length")?.as_ref()) {
                let mut all = known;
                all.extend(mb::iterate(&fresh)?);
                let space = object(&[("id", space_id.clone()), ("founderId", founder.clone()), ("nodeGrants", Some(Jv::Arr(all)))]);
                if asked!(active_grant(ask, space, sender_ref)) {
                    return Ok(verdict(true, "house-node", None));
                }
            }
        }
        let transfer = dot(input, "incomingTransfer")?;
        let chain = dot(input, "incomingChain")?;
        if truthy(founder.as_ref()) && (truthy(transfer.as_ref()) || matches!(chain, Some(Jv::Arr(_)))) {
            let at = match &now {
                None | Some(Jv::Null) => Jv::Num(at_ms),
                Some(n) => n.clone(),
            };
            let args = object(&[
                ("spaceId", space_id.clone()),
                ("localFounderId", founder.clone()),
                ("incomingFounderId", sender.clone()),
                ("incomingTransfer", transfer),
                ("incomingChain", chain),
                ("localTransfer", dot(input, "localTransfer")?),
                ("localChain", dot(input, "localChain")?),
                ("now", Some(at)),
            ]);
            let r = Jv::from_value(&asked!(ask.rule("resolveIncomingFounderId", vec![arg_text(Some(&args))])));
            if truthy(dot(Some(&r), "changed")?.as_ref()) && same(dot(Some(&r), "founderId")?.as_ref(), sender_ref) {
                return Ok(verdict(true, "founder-transfer", None));
            }
        }
        return Ok(verdict(false, "not-a-member", None));
    }

    // ── a first sync: no local house, so no roster to check against ────────
    let asked_founder = if truthy(dot(input, "hasOwnJoinIntent")?.as_ref()) {
        match dot(input, "ownJoinFounderId")? {
            None | Some(Jv::Null) => Jv::s(""),
            Some(f) => f,
        }
    } else {
        Jv::s("")
    };
    let incoming_members = dot(input, "incomingMembers")?;
    if asked_founder.truthy() {
        if same(sender_ref, Some(&asked_founder)) {
            return Ok(verdict(true, "own-join-intent", Some(&asked_founder)));
        }
        if is_node_id(sender_ref) {
            let args = object(&[("spaceId", space_id.clone()), ("founderId", Some(asked_founder.clone())), ("local", Some(Jv::Arr(Vec::new()))), ("incoming", dot(input, "incomingNodeGrants")?), ("now", now.clone())]);
            let grants = asked!(fresh_grants(ask, args));
            let space = object(&[("id", space_id.clone()), ("founderId", Some(asked_founder.clone())), ("nodeGrants", Some(grants))]);
            if asked!(active_grant(ask, space, sender_ref)) {
                return Ok(verdict(true, "house-node", Some(&asked_founder)));
            }
            return Ok(verdict(false, "not-a-member", None));
        }
        let mut founder_entry = None;
        for m in mb::or_empty(incoming_members.as_ref())? {
            if same(opt(Some(&m), "deviceId")?.as_ref(), Some(&asked_founder)) {
                founder_entry = Some(m);
                break;
            }
        }
        let proof = opt(founder_entry.as_ref(), "memberDevices")?;
        if let Some(p) = proof.as_ref().filter(|p| p.truthy()) {
            if let Some(Jv::Arr(devices)) = opt(Some(p), "devices")? {
                let mut named = false;
                for d in &devices {
                    if same(opt(Some(d), "deviceId")?.as_ref(), sender_ref) {
                        named = true;
                        break;
                    }
                }
                if named && asked!(devices_ok(ask, space_id.as_ref(), Some(&asked_founder), p, now.as_ref())) {
                    return Ok(verdict(true, "own-join-intent", Some(&asked_founder)));
                }
            }
        }
    }

    let my_key = canonical_key(dot(input, "myAccountKeyJwk")?.as_ref())?;
    let my_device = dot(input, "myDeviceId")?;
    if truthy(my_device.as_ref()) && !my_key.is_empty() {
        let mut checks = 0;
        let list = match &incoming_members {
            None | Some(Jv::Null) => Vec::new(),
            Some(v) => mb::iterate(v)?,
        };
        for member in list {
            if checks >= MAX_OWN_DEVICE_PROOF_CHECKS {
                break;
            }
            let proof = opt(Some(&member), "memberDevices")?;
            let Some(p) = proof.filter(|p| p.truthy()) else { continue };
            let Some(Jv::Arr(devices)) = opt(Some(&p), "devices")? else { continue };
            let mut named = false;
            for d in &devices {
                if same(opt(Some(d), "deviceId")?.as_ref(), my_device.as_ref()) {
                    named = true;
                    break;
                }
            }
            if !named {
                continue;
            }
            if canonical_key(opt(Some(&p), "accountKeyJwk")?.as_ref())? != my_key {
                continue;
            }
            checks += 1;
            let member_id = dot(Some(&member), "deviceId")?;
            if asked!(devices_ok(ask, space_id.as_ref(), member_id.as_ref(), &p, now.as_ref())) {
                return Ok(verdict(true, "own-account-device", None));
            }
        }
    }
    Ok(verdict(false, "unknown-space", None))
}
