//! The founder binding of a circle group (`group-founder-binding.ts`, 1380;
//! 4010g, card 6 6.141 part 3h for card 11.35): the anchor stands IN the group
//! id — `group-g<24 hex fingerprint of the founder's account key><24 hex
//! random>` (the legacy prefix `gb-` still counts) — so a receiver without any
//! prior knowledge checks the founder proof against the id alone: the key fits
//! the anchor (the same key not retired, or its only successor, 1843), its
//! signature covers `group-founder|v1|…`, the stamp is not ahead. The members
//! digest says whether the list that came along is the one the proof was
//! issued with (first hand: it may heal a mirror). After an owner handover
//! (2950n) the chain's tip is the owner and nothing heals.
//!
//! What only the web has is asked: this group's own device (`kreisDevice`,
//! 3301 H5c), its account key (`accountKey`, JSON text) and lineage
//! (`lineage`), card 2's judgement of a key against an anchor (`judgePin`),
//! the handover chain's check (`handover`, `group-owner-handover.ts`), storing
//! a lineage that came with a proof (`absorb`, a step), the signature (`sign`),
//! random bytes (`random`) and the bytes derived from the own account key
//! (`derive`). The fingerprint, the digest and the signature check are the
//! core's own.

use serde_json::Value;

use super::js;
use super::roles::{self, tpl, Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, truthy};
use crate::formats::account;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 14] = [
    "founderAnchorOf", "accountKeyAnchor", "membersDigestInput", "membersDigest", "groupFounderCanonical", "buildGroupFounderProof",
    "verifyGroupFounderProof", "founderProofOnlyStampAhead", "evaluateGroupFounderBinding", "mirrorRoleFor", "isOwnAnchor",
    "isMyBoundGroup", "founderKeyFitsAnchor", "deriveBoundGroupIdFor",
];
/// `generateBoundGroupId` too, by its own name (its random part is the web's).
pub const OPS_NEW: [&str; 1] = ["generateBoundGroupId"];

const BOUND: &str = "group-g";
const LEGACY_BOUND: &str = "gb-";
/// `FOUNDER_ANCHOR_HEX`: the anchor's length in the id (96 bit).
pub const FOUNDER_ANCHOR_HEX: usize = 24;
const GROUP_RANDOM_HEX: usize = 24;
/// `FUTURE_TOLERANCE_MS` of a signed stamp.
pub const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
const MOVE_DERIVE_INFO: &str = "group-move/target/v1";

/// `boundGroupBody(id)`: what stands behind a bound prefix.
fn body(id: Option<&Jv>) -> Option<U16> {
    let s = id?.as_str()?;
    for p in [BOUND, LEGACY_BOUND] {
        let p = u16s(p);
        if s.starts_with(&p) {
            return Some(s[p.len()..].to_vec());
        }
    }
    None
}

fn is_bound(id: Option<&Jv>) -> bool {
    body(id).is_some()
}

/// `founderAnchorOf(groupId)`: 24 lower-case hex after the prefix, else `null`.
fn anchor_of(id: Option<&Jv>) -> Option<U16> {
    let rest = body(id)?;
    if rest.len() < FOUNDER_ANCHOR_HEX + GROUP_RANDOM_HEX {
        return None;
    }
    let a = &rest[..FOUNDER_ANCHOR_HEX];
    a.iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u) || (u16::from(b'a')..=u16::from(b'f')).contains(&u)).then(|| a.to_vec())
}

/// `accountKeyAnchor(jwk)`: the fingerprint of the key (as an Arego id), `""` for an unusable one.
fn key_anchor(jwk: Option<&Jv>) -> String {
    let Some(jwk) = jwk.filter(|j| j.truthy()) else { return String::new() };
    let v: Value = serde_json::from_str(&jwk.text()).unwrap_or(Value::Null);
    account::public_from_jwk(&v).map(|k| account::device_id(&k)).unwrap_or_default()
}

/// `membersDigestInput(members)`: sorted by id, `[id, role, name]` each, as JSON.
fn digest_input(members: Option<&Jv>) -> S<String> {
    let list = match members {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => super::sync::members::elements(Some(v))?.clone(),
    };
    let mut rows: Vec<(U16, Jv)> = Vec::new();
    for m in &list {
        if !m.truthy() {
            continue;
        }
        let Some(Jv::Str(id)) = dot(Some(m), "deviceId")? else { continue };
        if id.is_empty() {
            continue;
        }
        let role = match dot(Some(m), "role")? {
            Some(Jv::Str(r)) => Jv::Str(r),
            _ => Jv::s("member"),
        };
        let name = js::or(dot(Some(m), "displayName")?.as_ref(), Jv::s(""));
        rows.push((id.clone(), Jv::Arr(vec![Jv::Str(id), role, name])));
    }
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(Jv::Arr(rows.into_iter().map(|(_, r)| r).collect()).text())
}

fn digest(members: Option<&Jv>) -> S<String> {
    Ok(crate::formats::nest::sha256_hex(digest_input(members)?.as_bytes()))
}

/// `groupFounderCanonical(p)`.
fn canonical(p: Option<&Jv>) -> S<U16> {
    let mut out = u16s("group-founder|v1|");
    out.extend(roles::join(vec![tpl(dot(p, "group_id")?.as_ref()), tpl(dot(p, "founder_member_id")?.as_ref()), tpl(dot(p, "issued_at")?.as_ref()), tpl(dot(p, "members_digest")?.as_ref())]));
    Ok(out)
}

fn ask_value(r: &mut Run, f: &str, args: Vec<Option<&Jv>>) -> Option<Value> {
    r.ask.rule(f, args.into_iter().map(arg_text).collect())
}

/// `getAccountPublicKeyJwk(as)` (JSON text, member order kept).
pub(super) fn account_key(r: &mut Run, who: Option<&Jv>) -> Option<Jv> {
    match ask_value(r, "accountKey", vec![who])? {
        Value::String(t) => Jv::parse(&t).filter(|k| k.truthy()),
        _ => None,
    }
}

/// `getAccountKeyLineage(as)` (JSON text of the list).
pub(super) fn lineage_of(r: &mut Run, who: Option<&Jv>) -> Vec<Jv> {
    match ask_value(r, "lineage", vec![who]) {
        Some(Value::String(t)) => match Jv::parse(&t) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

/// `kreisDeviceId(groupId)`.
fn kreis_device(r: &mut Run, group: Option<&Jv>) -> Option<Jv> {
    match ask_value(r, "kreisDevice", vec![group])? {
        Value::String(s) if !s.is_empty() => Some(Jv::s(&s)),
        _ => None,
    }
}

/// `isOwnAnchor(anchor, as)`: the own key's anchor, or one of its predecessors'.
pub(super) fn own_anchor(r: &mut Run, anchor: &str, who: Option<&Jv>) -> bool {
    if anchor.is_empty() {
        return false;
    }
    if account_key(r, who).is_some_and(|k| key_anchor(Some(&k)) == anchor) {
        return true;
    }
    lineage_of(r, who).iter().any(|x| key_anchor(x.get("prev")) == anchor)
}

/// `founderKeyFitsAnchor(anchor, jwk, lineage)`: card 2's verdict „same" or „successor".
pub(super) fn key_fits(r: &mut Run, anchor: &str, jwk: Option<&Jv>, lineage: Option<&Jv>) -> bool {
    if anchor.is_empty() || !truthy(jwk) {
        return false;
    }
    matches!(ask_value(r, "judgePin", vec![Some(&Jv::s(anchor)), jwk, lineage]), Some(Value::String(v)) if v == "same" || v == "successor")
}

/// `looksLikeProof(raw)`.
fn looks_like(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| p.truthy() && matches!(p, Jv::Obj(_) | Jv::Arr(_))) else { return false };
    let s = |k: &str| matches!(p.get(k), Some(Jv::Str(_)));
    let ne = |k: &str| matches!(p.get(k), Some(Jv::Str(x)) if !x.is_empty());
    matches!(p.get("v"), Some(Jv::Num(n)) if *n == 1.0)
        && s("group_id")
        && ne("founder_member_id")
        && s("members_digest")
        && matches!(p.get("issued_at"), Some(Jv::Num(n)) if n.is_finite())
        && p.get("founder_account_key_jwk").is_some_and(|k| k.truthy() && matches!(k, Jv::Obj(_) | Jv::Arr(_)))
        && ne("account_signature")
}

/// `verifyData(jwk, sig, canonical)` on the core's ECDSA verifier.
fn signature_holds(p: &Jv) -> S<bool> {
    let jwk: Value = serde_json::from_str(&p.get("founder_account_key_jwk").map_or("null".into(), Jv::text)).unwrap_or(Value::Null);
    let Some(key) = account::public_from_jwk(&jwk) else { return Ok(false) };
    let sig = p.get("account_signature").and_then(Jv::as_str).map(lossy).unwrap_or_default();
    Ok(account::verify_data(&key, &sig, &lossy(&canonical(Some(p))?)))
}

pub(super) fn anchor_text(id: Option<&Jv>) -> Option<String> {
    anchor_of(id).map(|a| lossy(&a))
}

/// `verifyGroupFounderProof(raw, groupId)`: the proof, or `None`.
pub(super) fn verify(r: &mut Run, raw: Option<&Jv>, group: Option<&Jv>) -> S<Option<Jv>> {
    let Some(anchor) = anchor_text(group) else { return Ok(None) };
    if !looks_like(raw) {
        return Ok(None);
    }
    let p = raw.unwrap();
    if !p.get("group_id").is_some_and(|g| group.is_some_and(|x| g.strict_eq(x))) {
        return Ok(None);
    }
    let issued = match p.get("issued_at") {
        Some(Jv::Num(n)) => *n,
        _ => return Ok(None),
    };
    if issued > r.at + FUTURE_TOLERANCE_MS {
        return Ok(None);
    }
    let lineage = p.get("founder_account_key_lineage").cloned();
    if !key_fits(r, &anchor, p.get("founder_account_key_jwk"), lineage.as_ref()) {
        return Ok(None);
    }
    if !signature_holds(p)? {
        return Ok(None);
    }
    // 1843s: the lineage is stored only after the signature, under the key that made it.
    if let Some(l) = lineage.as_ref() {
        let origin = Jv::s(&format!("founder-key:{}", key_anchor(p.get("founder_account_key_jwk"))));
        r.step("absorb", vec![arg_text(Some(l)), arg_text(Some(&origin))])?;
    }
    Ok(Some(p.clone()))
}

/// `founderProofOnlyStampAhead(raw, groupId, now)`: every link holds but the stamp.
fn only_stamp_ahead(r: &mut Run, raw: Option<&Jv>, group: Option<&Jv>, now: f64) -> S<bool> {
    let Some(anchor) = anchor_text(group) else { return Ok(false) };
    if !looks_like(raw) {
        return Ok(false);
    }
    let p = raw.unwrap();
    if !p.get("group_id").is_some_and(|g| group.is_some_and(|x| g.strict_eq(x))) {
        return Ok(false);
    }
    let issued = match p.get("issued_at") {
        Some(Jv::Num(n)) => *n,
        _ => return Ok(false),
    };
    if !(issued > now + FUTURE_TOLERANCE_MS) {
        return Ok(false);
    }
    let lineage = p.get("founder_account_key_lineage").cloned();
    if !key_fits(r, &anchor, p.get("founder_account_key_jwk"), lineage.as_ref()) {
        return Ok(false);
    }
    signature_holds(p)
}

/// `evaluateGroupFounderBinding(args)`: the one verdict for every mirror writer.
fn evaluate(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let a = |k: &str| dot(args, k);
    let group = a("groupId")?;
    let mut out = Jv::obj();
    if !is_bound(group.as_ref()) {
        out.set("kind", Jv::s("unbound"));
        return Ok(Jv::Obj(out));
    }
    let Some(checked) = verify(r, a("proof")?.as_ref(), group.as_ref())? else {
        out.set("kind", Jv::s("reject"));
        return Ok(Jv::Obj(out));
    };
    let rider = checked.get("owner_handover").cloned();
    let bare = js::rest(&checked, &["owner_handover"]);
    let chain = match rider {
        None => None,
        Some(rider) => {
            let mut ctx = Jv::obj();
            ctx.set("groupId", group.clone().unwrap_or(Jv::Null));
            ctx.set("anchor", anchor_of(group.as_ref()).map_or(Jv::Null, Jv::Str));
            ctx.set("root", checked.get("founder_member_id").cloned().unwrap_or(Jv::Null));
            if let Some(k) = a("knownHandover")? {
                ctx.set("known", k);
            }
            match ask_value(r, "handover", vec![Some(&rider), Some(&Jv::Obj(ctx))]) {
                Some(Value::String(t)) => Jv::parse(&t).filter(|c| matches!(c, Jv::Arr(_))),
                _ => None,
            }
        }
    };
    let mut proof = bare;
    if let Some(c) = &chain {
        proof.set("owner_handover", c.clone());
    }
    let proof = Jv::Obj(proof);
    let listed = digest(a("members")?.as_ref())?;
    let attested = proof.get("members_digest").and_then(Jv::as_str).is_some_and(|d| lossy(d) == listed);
    let tip = match &chain {
        Some(Jv::Arr(c)) if !c.is_empty() => c.last().and_then(|l| l.get("to_member_id")).cloned(),
        _ => None,
    };
    let local_at = match a("localProofAt")? {
        None | Some(Jv::Null) => 0.0,
        Some(v) => crate::cards::people::js::number(Some(&v)),
    };
    let issued = crate::cards::people::js::number(proof.get("issued_at"));
    out.set("kind", Jv::s("accept"));
    out.set("ownerMemberId", tip.unwrap_or_else(|| proof.get("founder_member_id").cloned().unwrap_or(Jv::Null)));
    out.set("attested", Jv::Bool(attested));
    out.set("heals", Jv::Bool(chain.is_none() && attested && issued > local_at));
    out.set("proof", proof);
    Ok(Jv::Obj(out))
}

/// `mirrorRoleFor(verdict, member)`.
fn mirror_role(verdict: Option<&Jv>, member: Option<&Jv>) -> S<Jv> {
    let owner = if opt(verdict, "kind")?.is_some_and(|k| k.is_str("accept")) {
        let (d, o) = (dot(member, "deviceId")?, dot(verdict, "ownerMemberId")?);
        super::sync::members::same(d.as_ref(), o.as_ref())
    } else {
        dot(member, "role")?.is_some_and(|r| r.is_str("owner"))
    };
    Ok(Jv::s(if owner { "owner" } else { "member" }))
}

/// `buildGroupFounderProof(args)` for an own bound group.
fn build(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let a = |k: &str| dot(args, k);
    let group = a("groupId")?;
    let founder = a("founderMemberId")?;
    let Some(anchor) = anchor_text(group.as_ref()) else { return Ok(Jv::Null) };
    if !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    let Some(me) = kreis_device(r, group.as_ref()) else { return Ok(Jv::Null) };
    let Some(key) = account_key(r, Some(&me)) else { return Ok(Jv::Null) };
    if !own_anchor(r, &anchor, Some(&me)) {
        return Ok(Jv::Null);
    }
    let issued = match a("issuedAt")? {
        None | Some(Jv::Null) => Jv::Num(r.at),
        Some(v) => v,
    };
    let mut core = Jv::obj();
    core.set("group_id", group.unwrap_or(Jv::Null));
    core.set("founder_member_id", founder.unwrap_or(Jv::Null));
    core.set("members_digest", Jv::s(&digest(a("members")?.as_ref())?));
    core.set("issued_at", issued);
    let core = Jv::Obj(core);
    let Some(sig) = roles::sign(r, &canonical(Some(&core))?, &me)? else { return Ok(Jv::Null) };
    let lineage = lineage_of(r, Some(&me));
    let mut p = Jv::obj();
    p.set("v", Jv::Num(1.0));
    for (k, v) in core.spread().iter() {
        p.set(k, v.clone());
    }
    p.set("founder_account_key_jwk", key);
    p.set("account_signature", sig);
    if !lineage.is_empty() {
        p.set("founder_account_key_lineage", Jv::Arr(lineage));
    }
    Ok(Jv::Obj(p))
}

/// The hex of a byte answer (`random` / `derive`): its text, or `None`.
fn hex_answer(r: &mut Run, f: &str, args: Vec<Option<&Jv>>) -> Option<String> {
    match ask_value(r, f, args)? {
        Value::String(s) if s.len() == GROUP_RANDOM_HEX => Some(s),
        _ => None,
    }
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let out = match op {
        "founderAnchorOf" => anchor_of(a("groupId")?.as_ref()).map_or(Jv::Null, Jv::Str),
        "accountKeyAnchor" => Jv::s(&key_anchor(a("jwk")?.as_ref())),
        "membersDigestInput" => Jv::s(&digest_input(a("members")?.as_ref())?),
        "membersDigest" => Jv::s(&digest(a("members")?.as_ref())?),
        "groupFounderCanonical" => Jv::Str(canonical(a("p")?.as_ref())?),
        "buildGroupFounderProof" => {
            let args = a("args")?;
            build(r, args.as_ref())?
        }
        "verifyGroupFounderProof" => {
            let (raw, g) = (a("raw")?, a("groupId")?);
            verify(r, raw.as_ref(), g.as_ref())?.unwrap_or(Jv::Null)
        }
        "founderProofOnlyStampAhead" => {
            let (raw, g, now) = (a("raw")?, a("groupId")?, a("now")?);
            let now = match now {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            Jv::Bool(only_stamp_ahead(r, raw.as_ref(), g.as_ref(), now)?)
        }
        "evaluateGroupFounderBinding" => {
            let args = a("args")?;
            evaluate(r, args.as_ref())?
        }
        "mirrorRoleFor" => {
            let (v, mem) = (a("verdict")?, a("member")?);
            mirror_role(v.as_ref(), mem.as_ref())?
        }
        "isOwnAnchor" => {
            let (anchor, who) = (a("anchor")?, a("as")?);
            let anchor = anchor.as_ref().and_then(Jv::as_str).map(lossy).unwrap_or_default();
            Jv::Bool(own_anchor(r, &anchor, who.as_ref()))
        }
        "isMyBoundGroup" => {
            let g = a("groupId")?;
            match (anchor_text(g.as_ref()), kreis_device(r, g.as_ref())) {
                (Some(anchor), Some(me)) => Jv::Bool(own_anchor(r, &anchor, Some(&me))),
                (Some(_), None) | (None, _) => Jv::Bool(false),
            }
        }
        "founderKeyFitsAnchor" => {
            let (anchor, jwk, l) = (a("anchor")?, a("accountKeyJwk")?, a("lineage")?);
            let anchor = anchor.as_ref().and_then(Jv::as_str).map(lossy).unwrap_or_default();
            Jv::Bool(key_fits(r, &anchor, jwk.as_ref(), l.as_ref()))
        }
        "generateBoundGroupId" => {
            let who = a("as")?;
            let anchor = key_anchor(account_key(r, who.as_ref()).as_ref());
            if anchor.len() != FOUNDER_ANCHOR_HEX {
                Jv::Null
            } else {
                match hex_answer(r, "random", vec![Some(&Jv::Num((GROUP_RANDOM_HEX / 2) as f64))]) {
                    Some(hex) => Jv::s(&format!("{BOUND}{anchor}{hex}")),
                    None => Jv::Null,
                }
            }
        }
        "deriveBoundGroupIdFor" => {
            let old = a("oldGroupId")?;
            if !truthy(old.as_ref()) {
                Jv::Null
            } else {
                let anchor = key_anchor(account_key(r, None).as_ref());
                if anchor.len() != FOUNDER_ANCHOR_HEX {
                    Jv::Null
                } else {
                    let mut info = u16s(MOVE_DERIVE_INFO);
                    info.push(u16::from(b'|'));
                    info.extend(tpl(old.as_ref()));
                    match hex_answer(r, "derive", vec![Some(&Jv::Str(info)), Some(&Jv::Num((GROUP_RANDOM_HEX / 2) as f64))]) {
                        Some(hex) => Jv::s(&format!("{BOUND}{anchor}{hex}")),
                        None => Jv::Null,
                    }
                }
            }
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(out))
}
