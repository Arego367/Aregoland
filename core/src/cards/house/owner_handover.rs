//! The owner handover of a circle group (card 11.41, 2950n; card 6 6.141 part
//! 4b, 4011b) — the signed artefact of `group-owner-handover.ts`: one link
//! per handover, `{group_id, from_member_id, to_member_id, issued_at}` signed
//! by an account key, a chain over time. Every receiver checks a link on its
//! own, without the leaving owner and without a server (S2):
//!
//! * the **anchor route** (a bound id, the first link only): the signing key
//!   fits the founder anchor in the id — card 2's judgement (`judgePin`);
//! * the **certificate route** (every later link, every link of an old-kind
//!   group): the device under `from_member_id` certified the key — card 2's
//!   certificate check (`deviceCert`); a link this device already held at the
//!   same place is not judged again (2950x), its signature still is.
//!
//! Link n+1 starts where link n ended and never earlier in time; a bound chain
//! starts at the founder, an old-kind chain is read from the last link whose
//! `from` is an owner the receiver's mirror names (`isRoot`, asked) and only
//! that suffix counts. One broken link and there is no chain (fail-closed).
//! At most [`HANDOVER_CHAIN_CAP`] links. The signature is checked on the
//! core's own ECDSA verifier; the domain prefix `group-owner-handover|v1|`
//! keeps any other signature of the key from reading as a handover.
//!
//! Two links are the same link only in every field (2950ah): a P-256
//! signature does not bind its key, so a kept signature under a changed
//! successor and a key made to fit would pass a signature-only comparison.
//!
//! Also here: the chain's tip, whether one chain extends another, which of two
//! stays (the longer that extends; on a fork the one here), and the successor
//! without a pick (longest in the list, adults first — the web says who is
//! leaving and who is a known child, `isLeaving` / `isKnownChild`).
//! Building a link (the own keys) and adopting a chain (the mirror) are
//! `group-ownership.ts`'s.

use serde_json::Value;

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js::{self as pjs, type_err};
use crate::formats::account;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 8] = [
    "ownerHandoverCanonical", "sameHandoverLink", "verifyOwnerHandoverChain", "handoverTip", "chainExtends", "longerChain",
    "pickDefaultSuccessor", "HANDOVER_CHAIN_CAP",
];

/// `FUTURE_TOLERANCE_MS`, the founder proof's (11.35).
const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `HANDOVER_CHAIN_CAP`: a longer chain is junk, not a group history.
pub const HANDOVER_CHAIN_CAP: usize = 64;
const DOMAIN: &str = "group-owner-handover|v1|";

/// `ownerHandoverCanonical(l)` — `l`'s members read the way `l.k` reads.
pub(super) fn canonical(l: Option<&Jv>, strict: bool) -> S<U16> {
    let get = |k: &str| -> S<Option<Jv>> { Ok(if strict { dot(l, k)? } else { opt(l, k)? }) };
    let mut o = Jv::obj();
    for (name, k) in [("group_id", "group_id"), ("from", "from_member_id"), ("to", "to_member_id"), ("issued_at", "issued_at")] {
        if let Some(v) = get(k)? {
            o.set(name, v);
        }
    }
    let mut out = u16s(DOMAIN);
    out.extend(u16s(&Jv::Obj(o).text()));
    Ok(out)
}

/// `stableJson(v)`: object keys sorted by their code units, `undefined` as `null`.
fn stable(v: Option<&Jv>) -> String {
    match v {
        None => "null".into(),
        Some(Jv::Arr(a)) => format!("[{}]", a.iter().map(|x| stable(Some(x))).collect::<Vec<_>>().join(",")),
        Some(Jv::Obj(o)) => {
            let mut keys: Vec<(U16, &str)> = o.keys().map(|k| (u16s(k), k)).collect();
            keys.sort_by(|a, b| a.0.cmp(&b.0));
            let parts: Vec<String> = keys.iter().map(|(_, k)| format!("{}:{}", js::s(k).text(), stable(o.get(k)))).collect();
            format!("{{{}}}", parts.join(","))
        }
        Some(other) => other.text(),
    }
}

/// `x ?? null`.
fn or_null(v: Option<Jv>) -> Jv {
    js::or(v.as_ref(), Jv::Null)
}

/// `sameHandoverLink(a, b)`: every field, not only the signature.
pub(super) fn same_link(a: Option<&Jv>, b: Option<&Jv>) -> S<bool> {
    if !truthy(a) || !truthy(b) {
        return Ok(false);
    }
    let f = |v: Option<&Jv>, k: &str| opt(v, k);
    Ok(same(f(a, "v")?.as_ref(), f(b, "v")?.as_ref())
        && canonical(a, false)? == canonical(b, false)?
        && same(f(a, "sig")?.as_ref(), f(b, "sig")?.as_ref())
        && stable(f(a, "account_key_jwk")?.as_ref()) == stable(f(b, "account_key_jwk")?.as_ref())
        && stable(Some(&or_null(f(a, "account_key_lineage")?))) == stable(Some(&or_null(f(b, "account_key_lineage")?)))
        && stable(Some(&or_null(f(a, "from_identity_public_key_jwk")?))) == stable(Some(&or_null(f(b, "from_identity_public_key_jwk")?)))
        && or_null(f(a, "from_account_key_cert")?).strict_eq(&or_null(f(b, "from_account_key_cert")?)))
}

fn non_empty_text(l: &Jv, k: &str) -> bool {
    matches!(l.get(k), Some(Jv::Str(s)) if !s.is_empty())
}

/// `wellFormed(raw)`.
fn well_formed(l: &Jv) -> bool {
    let Jv::Obj(_) = l else { return false };
    matches!(l.get("v"), Some(Jv::Num(n)) if *n == 1.0)
        && non_empty_text(l, "group_id")
        && non_empty_text(l, "from_member_id")
        && non_empty_text(l, "to_member_id")
        && !l.get("from_member_id").unwrap().strict_eq(l.get("to_member_id").unwrap())
        && matches!(l.get("issued_at"), Some(Jv::Num(n)) if n.is_finite())
        && l.get("account_key_jwk").is_some_and(|k| k.truthy() && matches!(k, Jv::Obj(_) | Jv::Arr(_)))
        && non_empty_text(l, "sig")
}

fn num(l: &Jv, k: &str) -> f64 {
    match l.get(k) {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

/// An answer of the web; `None` while it is still missing (asked in this round).
fn asked(r: &mut Run, f: &str, args: Vec<Option<&Jv>>) -> Option<Value> {
    r.ask.rule(f, args.into_iter().map(arg_text).collect())
}

/// `verifyData(account_key_jwk, sig, canonical)` on the core's verifier.
fn signature_holds(l: &Jv) -> S<bool> {
    let jwk: Value = serde_json::from_str(&l.get("account_key_jwk").map_or("null".into(), Jv::text)).unwrap_or(Value::Null);
    let Some(key) = account::public_from_jwk(&jwk) else { return Ok(false) };
    let sig = l.get("sig").and_then(Jv::as_str).map(lossy).unwrap_or_default();
    Ok(account::verify_data(&key, &sig, &lossy(&canonical(Some(l), false)?)))
}

/// The arguments of `verifyOwnerHandoverChain(raw, ctx)`; `has_root` = `ctx.isRoot` is set.
pub(super) struct Ctx {
    pub group: Option<Jv>,
    pub anchor: Option<Jv>,
    pub root: Option<Jv>,
    pub now: Option<Jv>,
    pub known: Option<Jv>,
    pub has_root: bool,
    /// The owners the caller's mirror names, when the core knows them itself
    /// (`adoptOwnerHandover`): `isRoot` is then answered here, not asked.
    pub roots: Option<Vec<Jv>>,
}

/// `verifyOwnerHandoverChain(raw, ctx)`: the index the checked chain starts
/// at (the web answers `raw.slice(start)`), or `None`.
///
/// The web's questions are asked in a batch: while one is still missing the
/// run treats it as passed and asks the rest, so the round in which every
/// answer is there gives the web's verdict.
pub(super) fn verify(r: &mut Run, raw: Option<&Jv>, c: &Ctx) -> S<Option<usize>> {
    let Some(Jv::Arr(chain)) = raw else { return Ok(None) };
    if chain.is_empty() || chain.len() > HANDOVER_CHAIN_CAP || !chain.iter().all(well_formed) {
        return Ok(None);
    }
    let now = match &c.now {
        None | Some(Jv::Null) => r.at,
        Some(v) => pjs::number(Some(v)),
    };
    let anchored = truthy(c.anchor.as_ref());
    let start = if !anchored {
        if let Some(roots) = &c.roots {
            match chain.iter().rposition(|l| l.get("from_member_id").is_some_and(|f| roots.iter().any(|x| x.strict_eq(f)))) {
                Some(i) => i,
                None => return Ok(None),
            }
        } else {
            if !c.has_root {
                return Ok(None);
            }
            let mut found: Option<usize> = None;
            let mut missing = false;
            for (i, l) in chain.iter().enumerate().rev() {
                match asked(r, "isRoot", vec![l.get("from_member_id")]) {
                    Some(Value::Bool(true)) if !missing && found.is_none() => found = Some(i),
                    None => missing = true,
                    _ => {}
                }
            }
            match found {
                Some(i) => i,
                None if missing => 0,
                None => return Ok(None),
            }
        }
    } else {
        if !truthy(c.root.as_ref()) || !same(chain[0].get("from_member_id"), c.root.as_ref()) {
            return Ok(None);
        }
        0
    };
    for i in start..chain.len() {
        let l = &chain[i];
        if !same(l.get("group_id"), c.group.as_ref()) || num(l, "issued_at") > now + FUTURE_TOLERANCE_MS {
            return Ok(None);
        }
        if i > start {
            let prev = &chain[i - 1];
            if !same(l.get("from_member_id"), prev.get("to_member_id")) || num(l, "issued_at") < num(prev, "issued_at") {
                return Ok(None);
            }
        }
        if anchored && i == 0 {
            match asked(r, "judgePin", vec![c.anchor.as_ref(), l.get("account_key_jwk"), l.get("account_key_lineage")]) {
                None => {}
                Some(Value::String(v)) if v == "same" || v == "successor" => {}
                Some(_) => return Ok(None),
            }
        } else {
            let known = match &c.known {
                None | Some(Jv::Null) => None,
                Some(k) => pjs::index(Some(k), &i.to_string())?,
            };
            if !same_link(known.as_ref(), Some(l))? {
                let (identity, cert) = (l.get("from_identity_public_key_jwk"), l.get("from_account_key_cert"));
                if !truthy(identity) || !matches!(cert, Some(Jv::Str(_))) {
                    return Ok(None);
                }
                match asked(r, "deviceCert", vec![l.get("from_member_id"), identity, l.get("account_key_jwk"), cert]) {
                    None | Some(Value::Bool(true)) => {}
                    Some(_) => return Ok(None),
                }
            }
        }
        // The answers decide in the round that has them all; the signature is checked there.
        if !r.ask.needs() && !signature_holds(l)? {
            return Ok(None);
        }
    }
    Ok(Some(start))
}

/// `handoverTip(chain)`: `None` = `undefined`.
pub(super) fn tip(chain: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(chain) {
        return Ok(Some(Jv::Null));
    }
    let len = pjs::index(chain, "length")?;
    let Some(Jv::Num(n)) = len.filter(Jv::truthy) else { return Ok(Some(Jv::Null)) };
    let last = pjs::index(chain, &crate::js::js_num(n - 1.0))?;
    Ok(dot(last.as_ref(), "to_member_id")?)
}

fn length(v: &Jv) -> S<Option<f64>> {
    Ok(match pjs::index(Some(v), "length")? {
        Some(Jv::Num(n)) => Some(n),
        _ => None,
    })
}

/// `chainExtends(longer, shorter)`.
pub(super) fn extends(longer: Option<&Jv>, shorter: Option<&Jv>) -> S<bool> {
    let empty = Jv::Arr(Vec::new());
    let a = longer.filter(|v| !js::nullish(Some(v))).unwrap_or(&empty);
    let b = shorter.filter(|v| !js::nullish(Some(v))).unwrap_or(&empty);
    if let (Some(x), Some(y)) = (length(a)?, length(b)?) {
        if x < y {
            return Ok(false);
        }
    }
    let Jv::Arr(bs) = b else { return Err(type_err().into()) };
    for (i, l) in bs.iter().enumerate() {
        if !same_link(pjs::index(Some(a), &i.to_string())?.as_ref(), Some(l))? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `longerChain(here, incoming)`: which one stays.
fn longer(here: Option<&Jv>, incoming: Option<&Jv>) -> S<&'static str> {
    if !truthy(opt(incoming, "length")?.as_ref()) {
        return Ok("here");
    }
    if !truthy(opt(here, "length")?.as_ref()) {
        return Ok("incoming");
    }
    let (li, lh) = (opt(incoming, "length")?, opt(here, "length")?);
    let more = matches!((li, lh), (Some(Jv::Num(x)), Some(Jv::Num(y))) if x > y);
    Ok(if more && extends(incoming, here)? { "incoming" } else { "here" })
}

/// `pickDefaultSuccessor(members, checks)`: the index of the member picked.
fn successor(r: &mut Run, members: Option<&Jv>) -> S<Option<usize>> {
    let Some(Jv::Arr(list)) = members else { return Err(type_err().into()) };
    let mut rest = Vec::new();
    for (i, m) in list.iter().enumerate() {
        let id = dot(Some(m), "deviceId")?;
        if truthy(id.as_ref()) && !r.check("isLeaving", vec![arg_text(id.as_ref())]) {
            rest.push((i, id));
        }
    }
    for (i, id) in &rest {
        if !r.check("isKnownChild", vec![arg_text(id.as_ref())]) {
            return Ok(Some(*i));
        }
    }
    Ok(rest.first().map(|(i, _)| *i))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "ownerHandoverCanonical" => Jv::Str(canonical(a("l")?.as_ref(), true)?),
        "sameHandoverLink" => {
            let (x, y) = (a("a")?, a("b")?);
            Jv::Bool(same_link(x.as_ref(), y.as_ref())?)
        }
        "verifyOwnerHandoverChain" => {
            let raw = a("raw")?;
            let c = Ctx { group: a("groupId")?, anchor: a("anchor")?, root: a("root")?, now: a("now")?, known: a("known")?, has_root: matches!(a("hasRoot")?, Some(Jv::Bool(true))), roots: None };
            verify(r, raw.as_ref(), &c)?.map_or(Jv::Null, |s| Jv::Num(s as f64))
        }
        "handoverTip" => return tip(a("chain")?.as_ref()),
        "chainExtends" => {
            let (x, y) = (a("longer")?, a("shorter")?);
            Jv::Bool(extends(x.as_ref(), y.as_ref())?)
        }
        "longerChain" => {
            let (x, y) = (a("here")?, a("incoming")?);
            js::s(longer(x.as_ref(), y.as_ref())?)
        }
        "pickDefaultSuccessor" => successor(r, a("members")?.as_ref())?.map_or(Jv::Null, |i| Jv::Num(i as f64)),
        "HANDOVER_CHAIN_CAP" => Jv::Num(HANDOVER_CHAIN_CAP as f64),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_sorts_keys_and_reads_undefined_as_null() {
        let v = Jv::parse(r#"{"b":[{"y":1,"x":2}],"a":null,"é":"x","Z":1}"#).unwrap();
        assert_eq!(stable(Some(&v)), r#"{"Z":1,"a":null,"b":[{"x":2,"y":1}],"é":"x"}"#);
        assert_eq!(stable(None), "null");
    }
}
