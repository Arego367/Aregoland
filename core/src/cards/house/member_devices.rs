//! The account devices of a house member (`space-member-devices.ts`, 1221;
//! 4010f, card 6 6.141 part 3f): the member stays ONE (its id is the device
//! that joined), and an account-signed list says „I am also reachable under
//! these ids". The proof is checked locally against the member id as the
//! anchor — the member id hashes to the device key that certified the account
//! key that signed the list (card 2's chain), and every listed device vouches
//! for itself with its own certificate of exactly that account key (1221k). The
//! canonical form binds house AND member; `issuedAt` is in it, so a proof from
//! the future cannot be capped and is refused; the empty list is a proof too
//! („I am alone", 1253).
//!
//! What only the web has is asked: card 2's checks — `fullChain`
//! (`verifyAccountKeyChain`), `deviceCert` (`verifyAccountKeyCertificate`),
//! `retiredKey` (`isAccountKeyRetired(jwk, extra)`), all in batches — and
//! `absorb(chain, origin)` (`absorbAccountKeySuccessions`, a step: it stores the
//! lineage that came with a sync under its authenticated sender). The own proof
//! is assembled here from what the adapter read (the cluster, the roster
//! entries, the certificate) and signed with the `sign` step.

use std::collections::HashSet;
use std::sync::Mutex;

use super::js;
use super::roles::{self, tpl, Run, S};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, elements, iterate, opt, same, truthy};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["verifyMemberDevices", "computeBestMemberDevices", "applyMemberDevices", "memberDevicesDiffer", "ownMemberDevices"];

/// The domain of the signature (`v2` since 1221k: each device with its key and certificate).
const DEVICES_DOMAIN: &str = "aregoland-space-member-devices:v2:";
/// `FUTURE_TOLERANCE_MS` of `issuedAt`.
const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `MAX_MEMBER_DEVICES`: a correctly signed but flooding proof stops here.
pub const MAX_MEMBER_DEVICES: usize = 32;
/// The remembered verdicts (`verifyCache`): emptied whole on overflow.
const VERIFY_CACHE_MAX: usize = 2000;

/// Only the yes is remembered: crypto over values that never change.
static VERIFY_CACHE: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn cached(key: &str) -> bool {
    VERIFY_CACHE.lock().map(|c| c.as_ref().is_some_and(|s| s.contains(key))).unwrap_or(false)
}

fn remember(key: String) {
    if let Ok(mut c) = VERIFY_CACHE.lock() {
        let set = c.get_or_insert_with(HashSet::new);
        if set.len() >= VERIFY_CACHE_MAX {
            set.clear();
        }
        set.insert(key);
    }
}

/// `{kty, crv, x, y}` of a key, `undefined` members left out as JSON does.
fn key_text(jwk: Option<&Jv>) -> S<String> {
    let mut o = Jv::obj();
    for k in ["kty", "crv", "x", "y"] {
        if let Some(v) = opt(jwk, k)? {
            o.set(k, v);
        }
    }
    Ok(Jv::Obj(o).text())
}

/// `canonicalMemberDevices(spaceId, memberId, devices, issuedAt)`.
fn canonical(space: &Jv, member: &Jv, devices: &[Jv], issued: &Jv) -> S<U16> {
    let mut entries: Vec<(Option<U16>, Jv)> = Vec::new();
    for d in devices {
        let id = dot(Some(d), "deviceId")?;
        let mut e = Jv::obj();
        if let Some(v) = id.clone() {
            e.set("id", v);
        }
        e.set("key", Jv::s(&key_text(dot(Some(d), "publicKeyJwk")?.as_ref())?));
        if let Some(v) = dot(Some(d), "accountKeyCert")? {
            e.set("cert", v);
        }
        entries.push((id.and_then(|v| v.as_str().map(<[u16]>::to_vec)), Jv::Obj(e)));
    }
    // `(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)`: texts by their code units, anything else equal.
    entries.sort_by(|a, b| match (&a.0, &b.0) {
        (Some(x), Some(y)) => x.cmp(y),
        _ => std::cmp::Ordering::Equal,
    });
    let mut o = Jv::obj();
    o.set("spaceId", space.clone());
    o.set("memberId", member.clone());
    o.set("devices", Jv::Arr(entries.into_iter().map(|(_, e)| e).collect()));
    o.set("issuedAt", issued.clone());
    let mut out = u16s(DEVICES_DOMAIN);
    out.extend(u16s(&Jv::Obj(o).text()));
    Ok(out)
}

fn check(r: &mut Run, f: &str, args: Vec<Option<&Jv>>) -> bool {
    r.check(f, args.into_iter().map(arg_text).collect())
}

/// `verifyMemberDevices(spaceId, memberId, proof, now, extraLineage)`.
fn verify(r: &mut Run, space: Option<&Jv>, member: Option<&Jv>, proof: Option<&Jv>, now: Option<f64>, extra: Option<&Jv>) -> S<bool> {
    let (Some(proof), Some(space), Some(member)) = (proof.filter(|p| p.truthy()), space.filter(|s| s.truthy()), member.filter(|m| m.truthy())) else { return Ok(false) };
    let issued_at = dot(Some(proof), "issuedAt")?;
    let issued = match &issued_at {
        Some(Jv::Str(_)) => roles::parse_stamp(r, issued_at.as_ref())?,
        _ => None,
    };
    let Some(issued) = issued.filter(|n| *n != 0.0) else { return Ok(false) };
    if issued > now.unwrap_or(r.at) + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let account = dot(Some(proof), "accountKeyJwk")?;
    if !truthy(account.as_ref()) {
        return Ok(false);
    }
    // The retired question comes first, as the web awaits it: while its answer
    // is out nothing else is asked for this proof (a retired key costs no chain).
    match r.ask.rule("retiredKey", vec![arg_text(account.as_ref()), arg_text(extra)]) {
        None => return Ok(false),
        Some(serde_json::Value::Bool(false)) => {}
        Some(_) => return Ok(false),
    }
    let devices = match dot(Some(proof), "devices")? {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    let stamp = Jv::Str(tpl(issued_at.as_ref()));
    let mut key = String::from_utf16_lossy(&canonical(space, member, &devices, &stamp)?);
    for part in [
        tpl(dot(Some(proof), "sig")?.as_ref()),
        u16s(&dot(Some(proof), "identityPublicKeyJwk")?.filter(|v| !matches!(v, Jv::Null)).map_or("null".into(), |v| v.text())),
        u16s(&account.as_ref().map_or("null".into(), |v| v.text())),
        tpl(dot(Some(proof), "accountKeyCert")?.as_ref()),
    ] {
        key.push('\u{0}');
        key.push_str(&String::from_utf16_lossy(&part));
    }
    if cached(&key) {
        return Ok(true);
    }
    let ok = verify_uncached(r, space, member, proof)?;
    if ok && !r.ask.needs() {
        remember(key);
    }
    Ok(ok)
}

fn verify_uncached(r: &mut Run, space: &Jv, member: &Jv, proof: &Jv) -> S<bool> {
    let Some(Jv::Arr(devices)) = dot(Some(proof), "devices")? else { return Ok(false) };
    let mut ids: Vec<U16> = Vec::new();
    for d in &devices {
        match opt(Some(d), "deviceId")? {
            Some(Jv::Str(s)) if !s.is_empty() => ids.push(s),
            _ => return Ok(false),
        }
    }
    if member.as_str().is_some_and(|m| ids.iter().any(|i| i.as_slice() == m)) {
        return Ok(false);
    }
    let unique: HashSet<&U16> = ids.iter().collect();
    if unique.len() != ids.len() || devices.len() > MAX_MEMBER_DEVICES {
        return Ok(false);
    }
    let g = |k: &str| dot(Some(proof), k);
    let canon = canonical(space, member, &devices, &g("issuedAt")?.unwrap_or(Jv::Null))?;
    if !r.chain_full(Some(member), g("identityPublicKeyJwk")?, g("accountKeyJwk")?, g("accountKeyCert")?, &canon, g("sig")?) {
        return Ok(false);
    }
    let account = g("accountKeyJwk")?;
    for d in &devices {
        let ok = check(r, "deviceCert", vec![dot(Some(d), "deviceId")?.as_ref(), dot(Some(d), "publicKeyJwk")?.as_ref(), account.as_ref(), dot(Some(d), "accountKeyCert")?.as_ref()]);
        if !ok {
            return Ok(false);
        }
    }
    Ok(true)
}

impl Run<'_> {
    /// `verifyAccountKeyChain({...})` — the chain to the given key, not to a stored one.
    fn chain_full(&mut self, sender: Option<&Jv>, identity: Option<Jv>, account: Option<Jv>, cert: Option<Jv>, payload: &[u16], sig: Option<Jv>) -> bool {
        let args = vec![arg_text(sender), arg_text(identity.as_ref()), arg_text(account.as_ref()), arg_text(cert.as_ref()), arg_text(Some(&Jv::Str(payload.to_vec()))), arg_text(sig.as_ref())];
        self.check("fullChain", args)
    }
}

/// A map as the web keeps it: entries in insertion order, keys by `===`.
#[derive(Default)]
struct Map(Vec<(Jv, Jv)>);

impl Map {
    fn get(&self, k: &Jv) -> Option<&Jv> {
        self.0.iter().find(|(x, _)| x.strict_eq(k)).map(|(_, v)| v)
    }
    fn set(&mut self, k: Jv, v: Jv) {
        match self.0.iter_mut().find(|(x, _)| x.strict_eq(&k)) {
            Some(e) => e.1 = v,
            None => self.0.push((k, v)),
        }
    }
    fn from(v: Option<&Jv>) -> Map {
        let mut m = Map::default();
        if let Some(Jv::Arr(list)) = v {
            for e in list {
                if let Jv::Arr(kv) = e {
                    m.set(kv.first().cloned().unwrap_or(Jv::Null), kv.get(1).cloned().unwrap_or(Jv::Null));
                }
            }
        }
        m
    }
    fn entries(self) -> Jv {
        Jv::Arr(self.0.into_iter().map(|(k, v)| Jv::Arr(vec![k, v])).collect())
    }
}

/// `x ?? []` walked by `for…of`.
fn list_of(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(v) => Ok(iterate(v)?),
    }
}

/// `computeBestMemberDevices(spaceId, local, incoming, now, origin)`: entries.
fn best(r: &mut Run, space: Option<&Jv>, local: Option<&Jv>, incoming: Option<&Jv>, now: Option<f64>, origin: Option<&Jv>) -> S<Jv> {
    let (local, incoming) = (list_of(local)?, list_of(incoming)?);
    // The lineage that came along — the last 16 of each chain, for this verdict.
    let mut batch = Vec::new();
    for m in local.iter().chain(incoming.iter()) {
        let chain = opt(opt(Some(m), "memberDevices")?.as_ref(), "accountKeyLineage")?;
        if let Some(Jv::Arr(c)) = chain {
            let from = c.len().saturating_sub(16);
            batch.extend(c[from..].iter().cloned());
        }
    }
    let batch = Jv::Arr(batch);
    if truthy(origin) {
        for m in &incoming {
            let chain = opt(opt(Some(m), "memberDevices")?.as_ref(), "accountKeyLineage")?;
            if let Some(Jv::Arr(c)) = &chain {
                if !c.is_empty() {
                    r.step("absorb", vec![arg_text(chain.as_ref()), arg_text(origin)])?;
                }
            }
        }
    }
    let mut out = Map::default();
    for m in local.iter().chain(incoming.iter()) {
        let (id, proof) = (dot(Some(m), "deviceId")?, dot(Some(m), "memberDevices")?);
        let (Some(id), Some(proof)) = (id.filter(|x| x.truthy()), proof.filter(|x| x.truthy())) else { continue };
        if let Some(cur) = out.get(&id).cloned() {
            let a = roles::parse_stamp(r, dot(Some(&proof), "issuedAt")?.as_ref())?;
            let b = roles::parse_stamp(r, dot(Some(&cur), "issuedAt")?.as_ref())?;
            if !matches!((a, b), (Some(x), Some(y)) if x > y) {
                continue;
            }
        }
        if verify(r, space, Some(&id), Some(&proof), now, Some(&batch))? {
            out.set(id, proof);
        }
    }
    Ok(out.entries())
}

/// `applyMemberDevices(mergedMembers, best, removedDeviceIds)`.
fn apply(merged: Option<&Jv>, best: Option<&Jv>, removed: Option<&Jv>) -> S<Jv> {
    let best = Map::from(best);
    let removed: Vec<Option<Jv>> = list_of(removed)?.into_iter().map(Some).collect();
    let mut out = Vec::new();
    for m in elements(merged)? {
        let id = dot(Some(m), "deviceId")?.unwrap_or(Jv::Null);
        let next = match best.get(&id) {
            Some(p) => {
                let mut o = m.spread();
                o.set("memberDevices", p.clone());
                Jv::Obj(o)
            }
            None if truthy(dot(Some(m), "memberDevices")?.as_ref()) => Jv::Obj(js::rest(m, &["memberDevices"])),
            None => m.clone(),
        };
        let narrowed = super::sync::roster::narrow(Some(&next), &removed)?;
        out.push(narrowed.unwrap_or(next));
    }
    Ok(Jv::Arr(out))
}

/// `memberDevicesDiffer(a, b)`: the sets, not the stamps; none and the empty list differ.
fn differ(a: Option<&Jv>, b: Option<&Jv>) -> S<bool> {
    if truthy(a) != truthy(b) {
        return Ok(true);
    }
    let ids = |p: Option<&Jv>| -> S<U16> {
        let mut list: Vec<U16> = Vec::new();
        for d in list_of(opt(p, "devices")?.as_ref())? {
            list.push(match opt(Some(&d), "deviceId")? {
                None | Some(Jv::Null) => Vec::new(),
                Some(v) => tpl(Some(&v)),
            });
        }
        list.sort();
        let mut out = U16::new();
        for (i, id) in list.into_iter().enumerate() {
            if i > 0 {
                out.push(u16::from(b'|'));
            }
            out.extend(id);
        }
        Ok(out)
    };
    Ok(ids(a)? != ids(b)?)
}

/// The own proof from what the adapter read (`buildOwnMemberDevices` past its
/// reads): the cluster's other ids, the roster entries with their key and
/// certificate, each checked against the own account key, capped, signed.
fn own(r: &mut Run, a: &dyn Fn(&str) -> S<Option<Jv>>) -> S<Jv> {
    let unknown = || {
        let mut o = Jv::obj();
        o.set("status", Jv::s("unknown"));
        Jv::Obj(o)
    };
    let (space, member, account, cert) = (a("spaceId")?, a("memberId")?, a("accountKeyJwk")?, a("accountKeyCert")?);
    let (Some(space), Some(member)) = (space, member) else { return Ok(unknown()) };
    let mut ids: Vec<U16> = Vec::new();
    for id in list_of(a("clusterIds")?.as_ref())? {
        if let Jv::Str(s) = id {
            if !ids.contains(&s) {
                ids.push(s);
            }
        }
    }
    ids.sort();
    let entries = Map::from(a("entries")?.as_ref());
    let mut devices = Vec::new();
    for id in ids {
        let idv = Jv::Str(id);
        let Some(e) = entries.get(&idv) else { continue };
        let (key, c) = (opt(Some(e), "publicKeyJwk")?, opt(Some(e), "accountKeyCert")?);
        if !truthy(key.as_ref()) || !truthy(c.as_ref()) {
            continue;
        }
        if !check(r, "deviceCert", vec![Some(&idv), key.as_ref(), account.as_ref(), c.as_ref()]) {
            continue;
        }
        let mut d = Jv::obj();
        d.set("deviceId", idv);
        d.set("publicKeyJwk", key.unwrap());
        d.set("accountKeyCert", c.unwrap());
        devices.push(Jv::Obj(d));
        if devices.len() >= MAX_MEMBER_DEVICES {
            break;
        }
    }
    let issued = iso_of(r.at);
    let canon = canonical(&space, &member, &devices, &issued)?;
    let Some(sig) = roles::sign(r, &canon, &member)? else { return Ok(unknown()) };
    let mut p = Jv::obj();
    p.set("devices", Jv::Arr(devices));
    p.set("issuedAt", issued);
    p.set("identityPublicKeyJwk", a("identityPublicKeyJwk")?.unwrap_or(Jv::Null));
    p.set("accountKeyJwk", account.unwrap_or(Jv::Null));
    p.set("accountKeyCert", cert.unwrap_or(Jv::Null));
    p.set("sig", sig);
    if let Some(Jv::Arr(l)) = a("lineage")? {
        if !l.is_empty() {
            p.set("accountKeyLineage", Jv::Arr(l));
        }
    }
    let mut o = Jv::obj();
    o.set("status", Jv::s("proof"));
    o.set("proof", Jv::Obj(p));
    Ok(Jv::Obj(o))
}

fn num(v: Option<Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(n),
        _ => None,
    }
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let out = match op {
        "verifyMemberDevices" => {
            let (s, mem, p, now, extra) = (js::arg(m, "spaceId")?, js::arg(m, "memberId")?, js::arg(m, "proof")?, js::arg(m, "now")?, js::arg(m, "extraLineage")?);
            Jv::Bool(verify(r, s.as_ref(), mem.as_ref(), p.as_ref(), num(now), extra.as_ref())?)
        }
        "computeBestMemberDevices" => {
            let (s, l, i, now, o) = (js::arg(m, "spaceId")?, js::arg(m, "localMembers")?, js::arg(m, "incomingMembers")?, js::arg(m, "now")?, js::arg(m, "origin")?);
            best(r, s.as_ref(), l.as_ref(), i.as_ref(), num(now), o.as_ref())?
        }
        "applyMemberDevices" => {
            let (mm, b, rem) = (js::arg(m, "mergedMembers")?, js::arg(m, "best")?, js::arg(m, "removedDeviceIds")?);
            apply(mm.as_ref(), b.as_ref(), rem.as_ref())?
        }
        "memberDevicesDiffer" => {
            let (a, b) = (js::arg(m, "a")?, js::arg(m, "b")?);
            Jv::Bool(differ(a.as_ref(), b.as_ref())?)
        }
        "ownMemberDevices" => {
            let mut args = Vec::new();
            for k in ["spaceId", "memberId", "identityPublicKeyJwk", "accountKeyJwk", "accountKeyCert", "clusterIds", "entries", "lineage"] {
                args.push((k, js::arg(m, k)?));
            }
            let get = |k: &str| -> S<Option<Jv>> { Ok(args.iter().find(|(n, _)| *n == k).and_then(|(_, v)| v.clone())) };
            own(r, &get)?
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    let _ = same;
    Ok(Some(out))
}
