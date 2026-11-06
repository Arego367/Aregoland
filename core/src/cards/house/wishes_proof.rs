//! The house's Wünsche, slice a (card 6 6.141 part 9a, 4016a): the write proof
//! of a Wünsche record — the decisions of `space-wishes-signature.ts` (2702,
//! protocol 2702ac).
//!
//! * **The member's proof** (`WishWriteProof`): the writer signs the WHOLE
//!   record with the account key; the proof travels as the record's own
//!   `writeProof` and is checked against its author, never against whoever
//!   delivered it (a snapshot carries other people's records on). Its string
//!   has its own prefix `space-wishes-write|`, so no other procedure's
//!   signature reads as one: `space|kind|id|signer|canonicalValue(record)`.
//! * **The node's proof** (`WishNodeProof`, 2702x): a house node the founder
//!   let moderate signs the same string with its node key (`signer_kind:
//!   "node"`, its id `node-…`); which key that is, the caller reads from the
//!   founder's `node` record — never from the proof.
//! * **The receiver's checks**: form, the binding to house, kind and id of the
//!   record, a stamp at most five minutes ahead (a record dated ahead would win
//!   every newest-wins comparison for good, and cutting it would break the
//!   signature), then the signature. They say only WHO wrote exactly this
//!   record; whether that one may, the caller decides.
//!
//! Card 2's account key chain, this device's signer, its certificate and the
//! signature are asked of the web the way the signed roles ask them
//! ([`super::roles`]): `chain`, `signer`, `cert`, `sign`; `Date.parse` beyond
//! ISO too. The node key's ECDSA check is the core's own (`verifyData`).

use super::js;
use super::roles::{self, parse_stamp, tpl, Run, S, FUTURE_TOLERANCE_MS};
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::formats::account::{public_from_jwk, verify_data};
use crate::jsv::canon::canonical_value;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["wishWriteCanonical", "isWishNodeProof", "createWishWriteProof", "verifyWishWriteProof", "verifyWishNodeProof"];

const PREFIX: &str = "space-wishes-write";

fn object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if !t.is_empty())
}

/// `wishWriteCanonical(p, record)` — the string that is signed.
pub(super) fn canonical(p: Option<&Jv>, record: Option<&Jv>) -> S<U16> {
    let mut out = u16s(PREFIX);
    for k in ["space_id", "record_kind", "record_id", "signer_id"] {
        out.push(u16::from(b'|'));
        out.extend(tpl(dot(p, k)?.as_ref()));
    }
    out.push(u16::from(b'|'));
    out.extend(u16s(&canonical_value(record)));
    Ok(out)
}

/// `isWishNodeProof(p)`.
pub(super) fn is_node_proof(p: Option<&Jv>) -> bool {
    truthy(p) && object(p) && is(p.and_then(|p| p.get("signer_kind")), "node")
}

/// `createWishWriteProof(kind, record)`: `null` when this device cannot sign.
fn create(r: &mut Run, kind: Option<Jv>, record: Option<&Jv>) -> S<Jv> {
    let space = opt(record, "spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let Some(rec) = record.filter(|_| truthy(space.as_ref())) else { return Ok(Jv::Null) };
    let id = dot(Some(rec), "id")?;
    if !truthy(id.as_ref()) {
        return Ok(Jv::Null);
    }
    let updated = dot(Some(rec), "updatedAt")?;
    if !truthy(updated.as_ref()) || parse_stamp(r, updated.as_ref())?.is_none() {
        return Ok(Jv::Null);
    }
    let Some(cert) = roles::cert_of(r, None, false, &me)? else { return Ok(Jv::Null) };
    let mut base = Lit::new();
    base.set("space_id", space).set("record_kind", kind).set("record_id", id).set("signer_id", Some(me.clone()));
    let base = base.done();
    let canon = canonical(Some(&base), Some(rec))?;
    let Some(sig) = roles::sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    Ok(roles::record(base, "signer", my_key, acct, cert, sig, None))
}

/// The binding every proof shares: house, kind and id of the record, the
/// stamp readable and not ahead. `Some(p)` = the proof to check the signature of.
fn bound(r: &mut Run, record: Option<&Jv>, ex: Option<&Jv>, node: bool) -> S<Option<Jv>> {
    let Some(rec) = record.filter(|v| v.truthy() && object(Some(v))) else { return Ok(None) };
    let p = rec.get("writeProof").cloned();
    if node {
        if !is_node_proof(p.as_ref()) {
            return Ok(None);
        }
    } else if !truthy(p.as_ref()) || !object(p.as_ref()) {
        return Ok(None);
    }
    let p = p.unwrap();
    let g = |k: &str| p.get(k);
    let e = |k: &str| dot(ex, k);
    if !same(g("v"), Some(&Jv::Num(1.0))) {
        return Ok(None);
    }
    let space = e("spaceId")?;
    if !same(g("space_id"), space.as_ref()) || !same(rec.get("spaceId"), space.as_ref()) {
        return Ok(None);
    }
    if !same(g("record_kind"), e("kind")?.as_ref()) {
        return Ok(None);
    }
    if !matches!(g("record_id"), Some(Jv::Str(_))) || !same(g("record_id"), rec.get("id")) {
        return Ok(None);
    }
    if node {
        if !same(g("signer_id"), e("nodeId")?.as_ref()) || !nonempty_str(g("node_signature")) {
            return Ok(None);
        }
    } else if !nonempty_str(g("signer_id")) {
        return Ok(None);
    }
    let stamp = rec.get("updatedAt");
    if !matches!(stamp, Some(Jv::Str(_))) {
        return Ok(None);
    }
    let Some(at) = parse_stamp(r, stamp)? else { return Ok(None) };
    let now = match e("now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    if at > now + FUTURE_TOLERANCE_MS {
        return Ok(None);
    }
    Ok(Some(p))
}

/// `verifyWishWriteProof(record, expected)`: whether its proof holds (the
/// adapter answers with the record's own `writeProof`).
pub(super) fn verify_member(r: &mut Run, record: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(p) = bound(r, record, ex, false)? else { return Ok(false) };
    let g = |k: &str| p.get(k).cloned();
    let canon = canonical(Some(&p), record)?;
    Ok(r.chain(p.get("signer_id"), g("signer_identity_public_key_jwk"), g("signer_account_key_jwk"), g("signer_account_key_cert"), &canon, g("account_signature")))
}

/// WebCrypto's `importKey("jwk", …, {ECDSA, P-256}, false, ["verify"])`: a
/// public EC key on P-256, `use` only `sig`, `key_ops` naming `verify`, an
/// `alg` of another curve refused. `None` = the import threw.
pub(super) fn node_key(jwk: Option<&Jv>) -> Option<crate::crypto::P256Public> {
    let k = jwk.filter(|k| matches!(k, Jv::Obj(_)))?;
    if let Some(u) = k.get("use") {
        if !is(Some(u), "sig") {
            return None;
        }
    }
    if let Some(ops) = k.get("key_ops") {
        let Jv::Arr(list) = ops else { return None };
        if !list.iter().any(|o| is(Some(o), "verify")) {
            return None;
        }
    }
    if is(k.get("alg"), "ES384") || is(k.get("alg"), "ES512") {
        return None;
    }
    public_from_jwk(&k.to_value())
}

/// `verifyWishNodeProof(record, expected)`.
pub(super) fn verify_node(r: &mut Run, record: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(p) = bound(r, record, ex, true)? else { return Ok(false) };
    let key = dot(ex, "nodeKeyJwk")?;
    let Some(key) = node_key(key.as_ref()) else { return Ok(false) };
    let Some(Jv::Str(sig)) = p.get("node_signature") else { return Ok(false) };
    let canon = canonical(Some(&p), record)?;
    Ok(verify_data(&key, &lossy(sig), &lossy(&canon)))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "wishWriteCanonical" => {
            let (p, rec) = (a("p")?, a("record")?);
            Jv::Str(canonical(p.as_ref(), rec.as_ref())?)
        }
        "isWishNodeProof" => Jv::Bool(is_node_proof(a("p")?.as_ref())),
        "createWishWriteProof" => {
            let (kind, rec) = (a("kind")?, a("record")?);
            create(r, kind, rec.as_ref())?
        }
        "verifyWishWriteProof" => {
            let (rec, ex) = (a("record")?, a("expected")?);
            Jv::Bool(verify_member(r, rec.as_ref(), ex.as_ref())?)
        }
        "verifyWishNodeProof" => {
            let (rec, ex) = (a("record")?, a("expected")?);
            Jv::Bool(verify_node(r, rec.as_ref(), ex.as_ref())?)
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_string_has_its_own_prefix_and_leaves_the_proof_out() {
        let p = Jv::parse(r#"{"space_id":"s","record_kind":"wish","record_id":"w1","signer_id":"d"}"#).unwrap();
        let rec = Jv::parse(r#"{"spaceId":"s","id":"w1","writeProof":{"x":1},"b":2,"a":[1,"z"]}"#).unwrap();
        assert_eq!(lossy(&canonical(Some(&p), Some(&rec)).ok().unwrap()), r#"space-wishes-write|s|wish|w1|d|{"a":[1,"z"],"b":2,"id":"w1","spaceId":"s"}"#);
    }

    #[test]
    fn only_a_node_kind_is_a_node_proof() {
        assert!(is_node_proof(Some(&Jv::parse(r#"{"signer_kind":"node"}"#).unwrap())));
        assert!(!is_node_proof(Some(&Jv::parse(r#"{"signer_kind":"member"}"#).unwrap())));
        assert!(!is_node_proof(Some(&Jv::Null)));
        assert!(!is_node_proof(Some(&Jv::parse(r#""node""#).unwrap())));
    }
}
