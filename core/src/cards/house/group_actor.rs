//! A circle group's actor proofs (`group-actor-proof.ts`, 1477/1606f/1673;
//! 4010w, card 6 6.141 part 3l, for card 11): the account proof a second
//! device carries for a group action.
//!
//! THE MEMBER PROOF says „the account behind member entry `memberId` acts in
//! group `groupId` through this device". Four links, each the core's or card
//! 2's: the actor's id is the fingerprint of its own device key (never named);
//! a proof about itself says nothing; the member id's device key certified the
//! account key; the actor certified the same account key itself (through the
//! lineage that rides along, 1622); the account key signed
//! `aregoland-group-actor:v1:{v,t,group_id,member_id,actor}`.
//!
//! THE FOUNDER PROOF (1673) says „this device acts for the anchor in a bound
//! group's id": the account key fits the anchor (card 2's judgement), the
//! actor certified it, the key signed `aregoland-group-founder-actor:v1:…`. It
//! is never a member proof: it is kept apart and answers only the founder
//! question of its one group.
//!
//! THE PROVEN PAIRS AND FOUNDER ACTORS are this run's memory (2000 each,
//! emptied whole on overflow); a lineage change empties them. Asked of the web:
//! the group's own identity and further identity, its member list, the
//! account key, roster and lineage, the actor's certificate, card 2's two
//! certificate checks (`deviceCert`, `actorCert`, in a batch), card 2's
//! judgement of a key against an anchor (`judgePin`), the build caches
//! (`cached`, `founderCached`), the signature and storing a lineage (`absorb`).

use std::sync::Mutex;

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, same, truthy};
use crate::cards::account::cert;
use crate::formats::account;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 13] = [
    "buildGroupActorProof", "verifyGroupActorProof", "groupPacket", "buildFounderActorProof", "verifyFounderActorProof",
    "isProvenFounderActor", "clearProvenFounderActors", "primeOwnFounderActor", "isProvenKinship", "provenKinshipPairs",
    "clearProvenKinship", "absorbGroupActorProof", "actorCanonical",
];
/// The ops that learn: their last round is an action.
pub const WRITERS: [&str; 2] = ["absorbGroupActorProof", "primeOwnFounderActor"];

const ACTOR_DOMAIN: &str = "aregoland-group-actor:v1:";
const FOUNDER_ACTOR_DOMAIN: &str = "aregoland-group-founder-actor:v1:";
const GROUP_ACTOR_FIELD: &str = "_ka";
const FOUNDER_ACTOR_FIELD: &str = "_kg";
const PROVEN_MAX: usize = 2000;

/// `provenKinship` (`a\0b`, sorted) and `provenFounderActors` (`group\0device`), in insertion order.
static KINSHIP: Mutex<Vec<String>> = Mutex::new(Vec::new());
static FOUNDERS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn has(set: &Mutex<Vec<String>>, k: &str) -> bool {
    set.lock().map(|s| s.iter().any(|x| x == k)).unwrap_or(false)
}

fn insert(set: &Mutex<Vec<String>>, k: String) {
    if let Ok(mut s) = set.lock() {
        if s.len() >= PROVEN_MAX {
            s.clear();
        }
        if !s.contains(&k) {
            s.push(k);
        }
    }
}

fn clear(set: &Mutex<Vec<String>>) {
    if let Ok(mut s) = set.lock() {
        s.clear();
    }
}

fn text_of(v: Option<&Jv>) -> String {
    lossy(&super::roles::tpl(v))
}

fn kin_key(a: &str, b: &str) -> String {
    if a < b { format!("{a}\u{0}{b}") } else { format!("{b}\u{0}{a}") }
}

/// `JSON.stringify({...})` of the canonical members, after the domain.
fn canonical_of(domain: &str, fields: Vec<(&str, Jv)>) -> String {
    let mut o = Jv::obj();
    for (k, v) in fields {
        o.set(k, v);
    }
    format!("{domain}{}", Jv::Obj(o).text())
}

/// `actorCanonical(groupId, memberId, actorDeviceId)`.
fn actor_canonical(group: Option<&Jv>, member: Option<&Jv>, actor: &Jv) -> String {
    canonical_of(ACTOR_DOMAIN, vec![
        ("v", Jv::Num(1.0)), ("t", Jv::s("group_actor")), ("group_id", group.cloned().unwrap_or(Jv::Null)),
        ("member_id", member.cloned().unwrap_or(Jv::Null)), ("actor", actor.clone()),
    ])
}

/// `founderActorCanonical(groupId, actorDeviceId)`.
fn founder_canonical(group: Option<&Jv>, actor: &Jv) -> String {
    canonical_of(FOUNDER_ACTOR_DOMAIN, vec![
        ("v", Jv::Num(1.0)), ("t", Jv::s("group_founder_actor")), ("group_id", group.cloned().unwrap_or(Jv::Null)), ("actor", actor.clone()),
    ])
}

/// `deriveDeviceIdFromJwk(jwk)`: `None` where the import throws.
pub(super) fn derive_id(jwk: Option<&Jv>) -> Option<Jv> {
    let key = cert::id_key(jwk?)?;
    Some(Jv::s(&account::device_id(&key)))
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// `wellFormed(p)`.
fn well_formed(p: Option<&Jv>) -> bool {
    let Some(c) = p.filter(|c| c.truthy()) else { return false };
    same(c.get("v"), Some(&Jv::Num(1.0)))
        && ["groupId", "memberId", "sig", "accountKeyCert", "actorAccountKeyCert"].iter().all(|k| nonempty_str(c.get(k)))
        && ["identityPublicKeyJwk", "actorIdentityPublicKeyJwk", "accountKeyJwk"].iter().all(|k| truthy(c.get(k)))
}

/// `founderWellFormed(p)`.
fn founder_well_formed(p: Option<&Jv>) -> bool {
    let Some(c) = p.filter(|c| c.truthy()) else { return false };
    let obj = |k: &str| matches!(c.get(k), Some(Jv::Obj(_)) | Some(Jv::Arr(_)));
    same(c.get("v"), Some(&Jv::Num(1.0)))
        && ["groupId", "sig", "actorAccountKeyCert"].iter().all(|k| nonempty_str(c.get(k)))
        && obj("actorIdentityPublicKeyJwk")
        && obj("accountKeyJwk")
}

/// Card 2's `verifyAccountKeyCertificate` (batch).
fn device_cert(r: &mut Run, id: Option<&Jv>, identity: Option<&Jv>, account: Option<&Jv>, cert: Option<&Jv>) -> bool {
    r.check("deviceCert", vec![arg_text(id), arg_text(identity), arg_text(account), arg_text(cert)])
}

/// Card 2's `verifyActorAccountKeyCertificate` (batch).
fn actor_cert(r: &mut Run, id: Option<&Jv>, identity: Option<&Jv>, account: Option<&Jv>, cert: Option<&Jv>, lineage: Option<&Jv>) -> bool {
    r.check("actorCert", vec![arg_text(id), arg_text(identity), arg_text(account), arg_text(cert), arg_text(lineage)])
}

/// `verifyGroupActorProof(proof)`: the actor's id, or `None`.
fn verify_member(r: &mut Run, p: Option<&Jv>) -> Option<Jv> {
    if !well_formed(p) {
        return None;
    }
    let c = p?;
    let actor = derive_id(c.get("actorIdentityPublicKeyJwk"))?;
    if cert::self_certifying(c.get("memberId")?, c.get("actorIdentityPublicKeyJwk")?) {
        return None;
    }
    if !device_cert(r, c.get("memberId"), c.get("identityPublicKeyJwk"), c.get("accountKeyJwk"), c.get("accountKeyCert")) {
        return None;
    }
    if !actor_cert(r, Some(&actor), c.get("actorIdentityPublicKeyJwk"), c.get("accountKeyJwk"), c.get("actorAccountKeyCert"), c.get("lineage")) {
        return None;
    }
    let data = actor_canonical(c.get("groupId"), c.get("memberId"), &actor);
    cert::signature_holds(c.get("accountKeyJwk")?, c.get("sig"), &data).then_some(actor)
}

/// `verifyFounderActorProof(proof)`: the actor's id, or `None`.
fn verify_founder(r: &mut Run, p: Option<&Jv>) -> Option<Jv> {
    if !founder_well_formed(p) {
        return None;
    }
    let c = p?;
    let anchor = super::founder_binding::anchor_text(c.get("groupId"))?;
    if !super::founder_binding::key_fits(r, &anchor, c.get("accountKeyJwk"), c.get("lineage")) {
        return None;
    }
    let actor = derive_id(c.get("actorIdentityPublicKeyJwk"))?;
    if !actor_cert(r, Some(&actor), c.get("actorIdentityPublicKeyJwk"), c.get("accountKeyJwk"), c.get("actorAccountKeyCert"), c.get("lineage")) {
        return None;
    }
    let data = founder_canonical(c.get("groupId"), &actor);
    cert::signature_holds(c.get("accountKeyJwk")?, c.get("sig"), &data).then_some(actor)
}

fn members_of(r: &mut Run, group: Option<&Jv>) -> S<Vec<Jv>> {
    Ok(match r.step_text("members", vec![arg_text(group)])? {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    })
}

/// The actor's own certificate: `ensureAccountKeyCert({allowTouch:false}, as) ?? (further ? null : getActorAccountKeyCertSig(lineage))`.
fn own_actor_cert(r: &mut Run, who: Option<&Jv>, further: bool, lineage: &Jv) -> S<Jv> {
    r.step("actorCertSig", vec![arg_text(who), arg_text(Some(&Jv::Bool(further))), arg_text(Some(lineage))])
}

/// `buildGroupActorProof(groupId)`: `{proof, key}` (the cache key the web remembers it under) or `null`.
fn build_member(r: &mut Run, group: Option<&Jv>) -> S<Jv> {
    if !truthy(group) {
        return Ok(Jv::Null);
    }
    let me = r.step_text("me", vec![arg_text(group)])?;
    let Some(my_id) = me.get("deviceId").filter(|d| d.truthy()).cloned() else { return Ok(Jv::Null) };
    let further = r.step("further", vec![arg_text(group)])?;
    let members = members_of(r, group)?;
    if members.is_empty() {
        return Ok(Jv::Null);
    }
    for m in &members {
        if same(dot(Some(m), "deviceId")?.as_ref(), Some(&my_id)) {
            return Ok(Jv::Null);
        }
    }
    let account_key = r.step_text("accountKey", vec![arg_text(Some(&my_id))])?;
    if !account_key.truthy() {
        return Ok(Jv::Null);
    }
    let roster = match r.step_text("roster", vec![arg_text(Some(&further))])? {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    };
    let mut found: Option<(Jv, Jv, Jv)> = None;
    'outer: for m in &members {
        let id = dot(Some(m), "deviceId")?;
        // `new Map(roster.map(...))`: the last entry of an id wins.
        for d in roster.iter().rev() {
            if same(d.get("deviceId"), id.as_ref()) {
                if truthy(d.get("publicKeyJwk")) && truthy(d.get("accountKeyCert")) {
                    found = Some((id.clone().unwrap_or(Jv::Null), d.get("publicKeyJwk").cloned().unwrap_or(Jv::Null), d.get("accountKeyCert").cloned().unwrap_or(Jv::Null)));
                    break 'outer;
                }
                break;
            }
        }
    }
    let Some((member_id, identity, member_cert)) = found.filter(|(m, i, c)| m.truthy() && i.truthy() && c.truthy()) else { return Ok(Jv::Null) };
    let lineage = r.step_text("lineage", vec![arg_text(Some(&my_id))])?;
    let lineage = if matches!(lineage, Jv::Arr(_)) { lineage } else { Jv::Arr(Vec::new()) };
    let actor_cert_sig = own_actor_cert(r, Some(&my_id), further.truthy(), &lineage)?;
    if !actor_cert_sig.truthy() {
        return Ok(Jv::Null);
    }
    let key = [text_of(group), text_of(Some(&member_id)), text_of(Some(&my_id)), text_of(Some(&member_cert)), text_of(Some(&actor_cert_sig)), account_key.text()].join("\u{0}");
    let cached = r.step_text("cached", vec![arg_text(Some(&Jv::s(&key)))])?;
    if cached.truthy() {
        return Ok(result(cached, Some(key)));
    }
    if !device_cert(r, Some(&member_id), Some(&identity), Some(&account_key), Some(&member_cert)) {
        return Ok(Jv::Null);
    }
    let my_jwk = me.get("publicKeyJwk").cloned();
    if !actor_cert(r, Some(&my_id), my_jwk.as_ref(), Some(&account_key), Some(&actor_cert_sig), Some(&lineage)) {
        return Ok(Jv::Null);
    }
    let sig = r.step("sign", vec![arg_text(Some(&Jv::s(&actor_canonical(group, Some(&member_id), &my_id)))), arg_text(Some(&my_id))])?;
    if !sig.truthy() {
        return Ok(Jv::Null);
    }
    let mut p = Jv::obj();
    p.set("v", Jv::Num(1.0));
    p.set("groupId", group.cloned().unwrap_or(Jv::Null));
    p.set("memberId", member_id);
    p.set("identityPublicKeyJwk", identity);
    p.set("accountKeyJwk", account_key);
    p.set("accountKeyCert", member_cert);
    p.set("actorIdentityPublicKeyJwk", my_jwk.unwrap_or(Jv::Null));
    p.set("actorAccountKeyCert", actor_cert_sig);
    p.set("sig", sig);
    if matches!(&lineage, Jv::Arr(a) if !a.is_empty()) {
        p.set("lineage", lineage);
    }
    Ok(result(Jv::Obj(p), Some(key)))
}

fn result(proof: Jv, key: Option<String>) -> Jv {
    let mut o = Jv::obj();
    o.set("proof", proof);
    if let Some(k) = key {
        o.set("key", Jv::s(&k));
    }
    Jv::Obj(o)
}

/// `buildFounderActorProof(groupId)`: `{proof, key}` or `null`.
fn build_founder(r: &mut Run, group: Option<&Jv>) -> S<Jv> {
    let Some(anchor) = group.filter(|g| g.truthy()).and_then(|g| super::founder_binding::anchor_text(Some(g))) else { return Ok(Jv::Null) };
    let me = r.step_text("me", vec![arg_text(group)])?;
    let Some(my_id) = me.get("deviceId").filter(|d| d.truthy()).cloned() else { return Ok(Jv::Null) };
    let Some(my_jwk) = me.get("publicKeyJwk").filter(|j| j.truthy()).cloned() else { return Ok(Jv::Null) };
    let account_key = r.step_text("accountKey", vec![arg_text(Some(&my_id))])?;
    if !account_key.truthy() {
        return Ok(Jv::Null);
    }
    if !super::founder_binding::own_anchor(r, &anchor, Some(&my_id)) {
        return Ok(Jv::Null);
    }
    let lineage = r.step_text("lineage", vec![arg_text(Some(&my_id))])?;
    let lineage = if matches!(lineage, Jv::Arr(_)) { lineage } else { Jv::Arr(Vec::new()) };
    let further = r.step("further", vec![arg_text(group)])?;
    let actor_cert_sig = own_actor_cert(r, Some(&my_id), further.truthy(), &lineage)?;
    if !actor_cert_sig.truthy() {
        return Ok(Jv::Null);
    }
    let key = [text_of(group), text_of(Some(&my_id)), text_of(Some(&actor_cert_sig)), account_key.text()].join("\u{0}");
    let cached = r.step_text("founderCached", vec![arg_text(Some(&Jv::s(&key)))])?;
    if cached.truthy() {
        return Ok(result(cached, Some(key)));
    }
    let sig = r.step("sign", vec![arg_text(Some(&Jv::s(&founder_canonical(group, &my_id)))), arg_text(Some(&my_id))])?;
    if !sig.truthy() {
        return Ok(Jv::Null);
    }
    let mut p = Jv::obj();
    p.set("v", Jv::Num(1.0));
    p.set("groupId", group.cloned().unwrap_or(Jv::Null));
    p.set("accountKeyJwk", account_key);
    p.set("actorIdentityPublicKeyJwk", my_jwk);
    p.set("actorAccountKeyCert", actor_cert_sig);
    p.set("sig", sig);
    if matches!(&lineage, Jv::Arr(a) if !a.is_empty()) {
        p.set("lineage", lineage);
    }
    let proof = Jv::Obj(p);
    if verify_founder(r, Some(&proof)).is_none() {
        return Ok(Jv::Null);
    }
    Ok(result(proof, Some(key)))
}

/// `absorbFounderActorProof(proof)`.
fn absorb_founder(r: &mut Run, p: Option<&Jv>) -> S<()> {
    if !founder_well_formed(p) {
        return Ok(());
    }
    if members_of(r, p.and_then(|c| c.get("groupId")))?.is_empty() {
        return Ok(());
    }
    let Some(actor) = verify_founder(r, p) else { return Ok(()) };
    r.step("absorb", vec![arg_text(p.and_then(|c| c.get("lineage"))), arg_text(Some(&actor))])?;
    if r.write && !r.ask.needs() {
        insert(&FOUNDERS, format!("{}\u{0}{}", text_of(p.and_then(|c| c.get("groupId"))), text_of(Some(&actor))));
    }
    Ok(())
}

/// `absorbGroupActorProof(text)`.
fn absorb(r: &mut Run, text: Option<&Jv>) -> S<()> {
    let Some(Jv::Str(t)) = text else { return Ok(()) };
    if t.is_empty() {
        return Ok(());
    }
    let s = lossy(t);
    let has_member = s.contains(GROUP_ACTOR_FIELD);
    let has_founder = s.contains(FOUNDER_ACTOR_FIELD);
    if !has_member && !has_founder {
        return Ok(());
    }
    let Some(parsed) = Jv::parse(&s) else { return Ok(()) };
    let field = |k: &str| match &parsed {
        Jv::Obj(_) => parsed.get(k).cloned(),
        _ => None,
    };
    if has_founder {
        absorb_founder(r, field(FOUNDER_ACTOR_FIELD).as_ref())?;
    }
    if !has_member {
        return Ok(());
    }
    let proof = field(GROUP_ACTOR_FIELD);
    if !well_formed(proof.as_ref()) {
        return Ok(());
    }
    let p = proof.unwrap();
    let known = members_of(r, p.get("groupId"))?;
    if !known.is_empty() && !known.iter().any(|m| same(m.get("deviceId"), p.get("memberId"))) {
        return Ok(());
    }
    let Some(actor) = verify_member(r, Some(&p)) else { return Ok(()) };
    r.step("absorb", vec![arg_text(p.get("lineage")), arg_text(Some(&actor))])?;
    let (member, actor) = (text_of(p.get("memberId")), text_of(Some(&actor)));
    if member == actor || has(&KINSHIP, &kin_key(&member, &actor)) {
        return Ok(());
    }
    if r.write && !r.ask.needs() {
        insert(&KINSHIP, kin_key(&member, &actor));
    }
    Ok(())
}

/// `primeOwnFounderActor(groupId)`.
fn prime(r: &mut Run, group: Option<&Jv>) -> S<&'static str> {
    let Some(anchor) = group.filter(|g| g.truthy()).and_then(|g| super::founder_binding::anchor_text(Some(g))) else { return Ok("not-mine") };
    let me = r.step_text("me", vec![arg_text(group)])?;
    let Some(my_id) = me.get("deviceId").filter(|d| d.truthy()).cloned() else { return Ok("unprovable") };
    if !super::founder_binding::own_anchor(r, &anchor, Some(&my_id)) {
        return Ok("not-mine");
    }
    if members_of(r, group)?.is_empty() {
        return Ok("group-unknown");
    }
    let self_certifying = me.get("publicKeyJwk").is_some_and(|j| j.truthy() && cert::self_certifying(&my_id, j));
    if !self_certifying {
        return Ok("old-device-id");
    }
    let built = build_founder(r, group)?;
    if let Some(proof) = built.get("proof").cloned() {
        if let Some(key) = built.get("key").cloned() {
            r.step("remember", vec![arg_text(Some(&key)), arg_text(Some(&proof))])?;
        }
        absorb_founder(r, Some(&proof))?;
    }
    let k = format!("{}\u{0}{}", text_of(group), text_of(Some(&my_id)));
    if has(&FOUNDERS, &k) {
        return Ok("ok");
    }
    let sig = r.step("certSig", vec![arg_text(Some(&my_id))])?;
    Ok(if sig.truthy() { "unprovable" } else { "needs-cert" })
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let out = match op {
        "actorCanonical" => {
            let (g, mm, a) = (js::arg(m, "groupId")?, js::arg(m, "memberId")?, js::arg(m, "actor")?);
            Jv::s(&actor_canonical(g.as_ref(), mm.as_ref(), &a.unwrap_or(Jv::Null)))
        }
        "buildGroupActorProof" => {
            let g = js::arg(m, "groupId")?;
            build_member(r, g.as_ref())?
        }
        "verifyGroupActorProof" => {
            let p = js::arg(m, "proof")?;
            verify_member(r, p.as_ref()).unwrap_or(Jv::Null)
        }
        "groupPacket" => {
            let (msg, proof, founder) = (js::arg(m, "msg")?, js::arg(m, "proof")?, js::arg(m, "founder")?);
            let mut o = msg.as_ref().map(Jv::spread).unwrap_or_default();
            if let Some(p) = proof.filter(|p| p.truthy()) {
                o.set(GROUP_ACTOR_FIELD, p);
            }
            if let Some(f) = founder.filter(|f| f.truthy()) {
                o.set(FOUNDER_ACTOR_FIELD, f);
            }
            Jv::s(&Jv::Obj(o).text())
        }
        "buildFounderActorProof" => {
            let g = js::arg(m, "groupId")?;
            build_founder(r, g.as_ref())?
        }
        "verifyFounderActorProof" => {
            let p = js::arg(m, "proof")?;
            verify_founder(r, p.as_ref()).unwrap_or(Jv::Null)
        }
        "isProvenFounderActor" => {
            let (g, d) = (js::arg(m, "groupId")?, js::arg(m, "deviceId")?);
            if !truthy(g.as_ref()) || !truthy(d.as_ref()) {
                Jv::Bool(false)
            } else {
                Jv::Bool(has(&FOUNDERS, &format!("{}\u{0}{}", text_of(g.as_ref()), text_of(d.as_ref()))))
            }
        }
        "clearProvenFounderActors" => {
            clear(&FOUNDERS);
            Jv::Null
        }
        "primeOwnFounderActor" => {
            let g = js::arg(m, "groupId")?;
            Jv::s(prime(r, g.as_ref())?)
        }
        "isProvenKinship" => {
            let (a, b) = (js::arg(m, "a")?, js::arg(m, "b")?);
            if !truthy(a.as_ref()) || !truthy(b.as_ref()) {
                Jv::Bool(false)
            } else if same(a.as_ref(), b.as_ref()) {
                Jv::Bool(true)
            } else {
                Jv::Bool(has(&KINSHIP, &kin_key(&text_of(a.as_ref()), &text_of(b.as_ref()))))
            }
        }
        "provenKinshipPairs" => {
            let list = KINSHIP.lock().map(|s| s.clone()).unwrap_or_default();
            Jv::Arr(list.iter().filter_map(|k| {
                let (a, b) = k.split_once('\u{0}')?;
                (!a.is_empty() && !b.is_empty()).then(|| Jv::Arr(vec![Jv::s(a), Jv::s(b)]))
            }).collect())
        }
        "clearProvenKinship" => {
            clear(&KINSHIP);
            Jv::Null
        }
        "absorbGroupActorProof" => {
            let t = js::arg(m, "text")?;
            absorb(r, t.as_ref())?;
            Jv::Null
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(out))
}
