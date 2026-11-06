//! House cloud, slice b (card 6 6.141 part 8b, 4015b): the download area's
//! signatures — the decisions of `space-download-signature.ts` (card 6.94).
//!
//! * **The seal** (`SpaceDownloadSeal`): „house S offers entry E with exactly
//!   this content" — it binds the SHA-256 of the plain text, the size, the
//!   file name, the version and the kind (open / bound), not the title, the
//!   room or the public switch. Self-carrying: the signer's key material rides
//!   along, so it is checked without a directory, a server or the founder
//!   online — which is why the public page carries it.
//! * **The entitlement** (`SpaceDownloadEntitlement`): „house S lets ACCOUNT K
//!   open entry E" — bound to the account key (never a device), with the entry
//!   key wrapped for exactly that key bound into the signature, the account id
//!   that must be the key's own fingerprint, and an expiry or none.
//! * **Two signer paths**, as for the room rights (898): without `issuer_id`
//!   the founder signed (his other device signs as him, 3510aw); with it a
//!   delegate whose founder-signed delegation carries the room-rights power,
//!   at the record's moment and — for a record that is not kept yet — now.
//!   A signed stamp more than five minutes ahead is refused (it cannot be cut
//!   without breaking the signature). Each artefact has its own prefix, so a
//!   signature of one kind is never read as another.
//! * **Who may sign here**: the founder as himself, a delegate whose
//!   delegation carries the room-rights power now — the same circle as the
//!   room rights (`roles::signer_with`).
//! * **The account key's canonical form** (`kty`, `crv`, `x`, `y` in this
//!   order) and its id (the Arego-ID fingerprint of the key).
//!
//! The checks of card 2's key chain and the signing are asked of the web the
//! way the signed roles ask them ([`super::roles`]): `chain`, `signer`,
//! `sibling`, `cert`, `sign`; `Date.parse` beyond ISO too.

use super::js;
use super::roles::{self, nonempty, parse_stamp, tpl, Run, S, CAP_ASSIGN_ROOM_RIGHTS, FUTURE_TOLERANCE_MS};
use super::sync::members::{dot, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 9] = [
    "canonicalAccountPub", "accountIdFromAccountKey", "spaceDownloadSealCanonical", "createSpaceDownloadSeal", "verifySpaceDownloadSeal",
    "spaceDownloadEntitlementCanonical", "createSpaceDownloadEntitlement", "verifySpaceDownloadEntitlement", "resolveSpaceDownloadSigner",
];

const SEAL: &str = "space-download-seal";
const SEAL_D: &str = "space-download-seal-d";
const GRANT: &str = "space-download-grant";
const GRANT_D: &str = "space-download-grant-d";

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

/// An element of `[…].join("|")`: `null` and `undefined` are empty.
fn el(v: Option<&Jv>) -> U16 {
    match v {
        None | Some(Jv::Null) => Vec::new(),
        other => tpl(other),
    }
}

/// `JSON.stringify(v ?? "")`.
fn json_or_empty(v: Option<&Jv>) -> U16 {
    match v {
        None | Some(Jv::Null) => u16s("\"\""),
        Some(x) => u16s(&x.text()),
    }
}

fn with_prefix(prefix: &str, parts: Vec<U16>) -> U16 {
    let mut out = u16s(prefix);
    out.push(u16::from(b'|'));
    out.extend(roles::join(parts));
    out
}

fn is_hex64(t: &[u16]) -> bool {
    t.len() == 64 && t.iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u) || (u16::from(b'a')..=u16::from(b'f')).contains(&u))
}

fn hex64(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if is_hex64(t))
}

fn object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

// ── the account key ─────────────────────────────────────────────────────────

/// `canonicalAccountPub(jwk)`: `""` for none, else the four curve fields.
pub(super) fn account_pub(jwk: Option<&Jv>) -> S<U16> {
    if !truthy(jwk) {
        return Ok(Vec::new());
    }
    let mut o = Lit::new();
    for k in ["kty", "crv", "x", "y"] {
        o.set(k, dot(jwk, k)?);
    }
    Ok(u16s(&o.done().text()))
}

/// `accountIdFromAccountKey(jwk)`: the key's fingerprint, `""` where none.
pub(super) fn account_id(jwk: Option<&Jv>) -> Jv {
    if !truthy(jwk) {
        return s("");
    }
    super::group_actor::derive_id(jwk).unwrap_or_else(|| s(""))
}

// ── 1) the seal ─────────────────────────────────────────────────────────────

/// `spaceDownloadSealCanonical(s)`.
fn seal_canonical(seal: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(seal, k);
    let issuer = g("issuer_id")?;
    let mut parts = vec![el(g("space_id")?.as_ref()), el(g("entry_id")?.as_ref()), el(g("founder_id")?.as_ref())];
    if truthy(issuer.as_ref()) {
        parts.push(el(issuer.as_ref()));
    }
    parts.push(el(g("content_hash")?.as_ref()));
    // `String(s.size_bytes)` is made before the join: `undefined` stays a word.
    parts.push(tpl(g("size_bytes")?.as_ref()));
    parts.push(el(g("access")?.as_ref()));
    parts.push(json_or_empty(g("file_name")?.as_ref()));
    parts.push(json_or_empty(g("version")?.as_ref()));
    parts.push(el(g("sealed_at")?.as_ref()));
    Ok(with_prefix(if truthy(issuer.as_ref()) { SEAL_D } else { SEAL }, parts))
}

/// The common start of issuing: this device, the delegation it signs with and
/// the founder's other device's persona. `None` = the function's `null`.
struct Signer {
    me: Jv,
    my_key: Jv,
    acct: Jv,
    del: Option<Jv>,
    sibling: Option<Jv>,
}

fn signer_for(r: &mut Run, me: Jv, my_key: Jv, acct: Jv, del: Option<Jv>, space: Option<&Jv>, founder: &Jv) -> S<Option<Signer>> {
    if let Some(d) = &del {
        if !same(d.get("delegate_device_id"), Some(&me)) {
            return Ok(None);
        }
    }
    let sibling = if del.is_none() && !me.strict_eq(founder) { roles::sibling_of(r, space, founder)? } else { None };
    if del.is_none() && !me.strict_eq(founder) && sibling.is_none() {
        return Ok(None);
    }
    Ok(Some(Signer { me, my_key, acct, del, sibling }))
}

/// A stamp given or now: `None` when `Date.parse` cannot read it.
fn stamp_or_now(r: &mut Run, v: Option<Jv>) -> S<Option<Jv>> {
    let stamp = match v {
        None | Some(Jv::Null) => super::sync::ask::iso_of(r.at),
        Some(x) => x,
    };
    Ok(parse_stamp(r, Some(&stamp))?.map(|_| stamp))
}

/// The issued record: `v`, the base, the signer's key material, the delegation.
fn issue(r: &mut Run, who: Signer, base: Jv, canon: &[u16], allow_touch: bool) -> S<Jv> {
    let Some(cert) = roles::cert_of(r, who.sibling.as_ref(), allow_touch, &who.me)? else { return Ok(Jv::Null) };
    let Some(sig) = roles::sign(r, canon, &who.me)? else { return Ok(Jv::Null) };
    let identity = who.sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(who.my_key);
    Ok(roles::record(base, "founder", identity, who.acct, cert, sig, who.del.map(|d| ("delegation", d))))
}

/// `createSpaceDownloadSeal(args)`.
pub(super) fn create_seal(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let (entry, founder) = (g("entryId")?, g("founderId")?);
    if !truthy(space.as_ref()) || !truthy(entry.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    // `/^[0-9a-f]{64}$/.test(args.contentHash ?? "")`: the test reads `String(v)`.
    let hash = g("contentHash")?;
    if !is_hex64(&el(hash.as_ref())) {
        return Ok(Jv::Null);
    }
    let size = g("sizeBytes")?;
    if !matches!(size, Some(Jv::Num(n)) if n.is_finite() && n >= 0.0) {
        return Ok(Jv::Null);
    }
    let founder = founder.unwrap();
    let del = g("delegation")?.filter(|d| d.truthy());
    let Some(who) = signer_for(r, me, my_key, acct, del, space.as_ref(), &founder)? else { return Ok(Jv::Null) };
    let Some(sealed) = stamp_or_now(r, g("sealedAt")?)? else { return Ok(Jv::Null) };
    let or_empty = |v: Option<Jv>| match v {
        None | Some(Jv::Null) => s(""),
        Some(x) => x,
    };
    let mut base = Lit::new();
    base.set("space_id", space)
        .set("entry_id", entry)
        .set("content_hash", hash)
        .set("size_bytes", size)
        .set("file_name", Some(or_empty(g("fileName")?)))
        .set("version", Some(or_empty(g("version")?)))
        .set("access", g("access")?)
        .set("sealed_at", Some(sealed))
        .set("founder_id", Some(match &who.del {
            Some(d) => dot(Some(d), "founder_id")?.unwrap_or(Jv::Null),
            None => founder,
        }));
    if who.del.is_some() {
        base.set("issuer_id", Some(who.me.clone()));
    }
    let base = base.done();
    let canon = seal_canonical(Some(&base))?;
    let touch = match g("allowTouch")? {
        None | Some(Jv::Null) => true,
        Some(v) => v.truthy(),
    };
    issue(r, who, base, &canon, touch)
}

/// The delegate path of a received record, then card 2's chain over its string.
fn signed_by_house(r: &mut Run, rec: &Jv, at: f64, ex: Option<&Jv>, now: f64, canon: &[u16]) -> S<bool> {
    let g = |k: &str| dot(Some(rec), k);
    let issuer = nonempty(g("issuer_id")?.as_ref()).map(Jv::Str);
    if let Some(issuer) = &issuer {
        if same(Some(issuer), g("founder_id")?.as_ref()) {
            return Ok(false);
        }
        if !roles::delegate_holds(r, rec, issuer, at, ex, now, CAP_ASSIGN_ROOM_RIGHTS)? {
            return Ok(false);
        }
    }
    let sender = issuer.or(g("founder_id")?);
    Ok(r.chain(sender.as_ref(), g("founder_identity_public_key_jwk")?, g("founder_account_key_jwk")?, g("founder_account_key_cert")?, canon, g("account_signature")?))
}

fn now_of(r: &Run, ex: Option<&Jv>) -> S<f64> {
    Ok(match dot(ex, "now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    })
}

/// `verifySpaceDownloadSeal(seal, expected)`.
pub(super) fn verify_seal(r: &mut Run, seal: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(sl) = seal.filter(|v| v.truthy() && object(Some(v))) else { return Ok(false) };
    let g = |k: &str| dot(Some(sl), k);
    let e = |k: &str| dot(ex, k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), e("spaceId")?.as_ref()) || !same(g("founder_id")?.as_ref(), e("founderId")?.as_ref()) {
        return Ok(false);
    }
    let entry = g("entry_id")?;
    if !matches!(entry, Some(Jv::Str(ref t)) if !t.is_empty()) {
        return Ok(false);
    }
    if truthy(e("entryId")?.as_ref()) && !same(entry.as_ref(), e("entryId")?.as_ref()) {
        return Ok(false);
    }
    let hash = g("content_hash")?;
    if !hex64(hash.as_ref()) || (truthy(e("contentHash")?.as_ref()) && !same(hash.as_ref(), e("contentHash")?.as_ref())) {
        return Ok(false);
    }
    let size = g("size_bytes")?;
    if !matches!(size, Some(Jv::Num(n)) if n.is_finite() && n >= 0.0) {
        return Ok(false);
    }
    if let Some(want) = e("sizeBytes")? {
        if !same(size.as_ref(), Some(&want)) {
            return Ok(false);
        }
    }
    let access = g("access")?;
    if !is(access.as_ref(), "open") && !is(access.as_ref(), "bound") {
        return Ok(false);
    }
    if truthy(e("access")?.as_ref()) && !same(access.as_ref(), e("access")?.as_ref()) {
        return Ok(false);
    }
    let (name, version) = (g("file_name")?, g("version")?);
    if !matches!(name, Some(Jv::Str(_))) || !matches!(version, Some(Jv::Str(_))) {
        return Ok(false);
    }
    if let Some(want) = e("fileName")? {
        if !same(name.as_ref(), Some(&want)) {
            return Ok(false);
        }
    }
    if let Some(want) = e("version")? {
        if !same(version.as_ref(), Some(&want)) {
            return Ok(false);
        }
    }
    let stamp = g("sealed_at")?;
    if !matches!(stamp, Some(Jv::Str(_))) {
        return Ok(false);
    }
    let Some(at) = parse_stamp(r, stamp.as_ref())? else { return Ok(false) };
    let now = now_of(r, ex)?;
    if at > now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let canon = seal_canonical(Some(sl))?;
    signed_by_house(r, sl, at, ex, now, &canon)
}

// ── 2) the entitlement ──────────────────────────────────────────────────────

/// `spaceDownloadEntitlementCanonical(e)`.
fn grant_canonical(ent: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(ent, k);
    let issuer = g("issuer_id")?;
    let mut parts = vec![el(g("space_id")?.as_ref()), el(g("entry_id")?.as_ref()), el(g("founder_id")?.as_ref())];
    if truthy(issuer.as_ref()) {
        parts.push(el(issuer.as_ref()));
    }
    parts.push(el(g("account_id")?.as_ref()));
    parts.push(account_pub(g("account_public_key_jwk")?.as_ref())?);
    parts.push(el(g("key_id")?.as_ref()));
    parts.push(el(g("wrapped_key")?.as_ref()));
    parts.push(el(g("granted_at")?.as_ref()));
    parts.push(match g("expires_at")? {
        None | Some(Jv::Null) => u16s("-"),
        other => el(other.as_ref()),
    });
    Ok(with_prefix(if truthy(issuer.as_ref()) { GRANT_D } else { GRANT }, parts))
}

/// `createSpaceDownloadEntitlement(args)`.
pub(super) fn create_grant(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let (entry, founder) = (g("entryId")?, g("founderId")?);
    if !truthy(space.as_ref()) || !truthy(entry.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    let (account, key, key_id, wrapped) = (g("accountId")?, g("accountPublicKeyJwk")?, g("keyId")?, g("wrappedKey")?);
    if !truthy(account.as_ref()) || !truthy(key.as_ref()) || !truthy(key_id.as_ref()) || !truthy(wrapped.as_ref()) {
        return Ok(Jv::Null);
    }
    // The id MUST be the given key's — else the grant names one account and is wrapped for another.
    if !same(Some(&account_id(key.as_ref())), account.as_ref()) {
        return Ok(Jv::Null);
    }
    let founder = founder.unwrap();
    let del = g("delegation")?.filter(|d| d.truthy());
    let Some(who) = signer_for(r, me, my_key, acct, del, space.as_ref(), &founder)? else { return Ok(Jv::Null) };
    let Some(granted) = stamp_or_now(r, g("grantedAt")?)? else { return Ok(Jv::Null) };
    let expires = match g("expiresAt")? {
        None | Some(Jv::Null) => Jv::Null,
        Some(x) => {
            if parse_stamp(r, Some(&x))?.is_none() {
                return Ok(Jv::Null);
            }
            x
        }
    };
    let mut base = Lit::new();
    base.set("space_id", space)
        .set("entry_id", entry)
        .set("account_id", account)
        .set("account_public_key_jwk", key)
        .set("key_id", key_id)
        .set("wrapped_key", wrapped)
        .set("granted_at", Some(granted))
        .set("expires_at", Some(expires))
        .set("founder_id", Some(match &who.del {
            Some(d) => dot(Some(d), "founder_id")?.unwrap_or(Jv::Null),
            None => founder,
        }));
    if who.del.is_some() {
        base.set("issuer_id", Some(who.me.clone()));
    }
    let base = base.done();
    let canon = grant_canonical(Some(&base))?;
    let touch = truthy(g("allowTouch")?.as_ref());
    issue(r, who, base, &canon, touch)
}

/// `verifySpaceDownloadEntitlement(ent, expected)`.
pub(super) fn verify_grant(r: &mut Run, ent: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(en) = ent.filter(|v| v.truthy() && object(Some(v))) else { return Ok(false) };
    let g = |k: &str| dot(Some(en), k);
    let e = |k: &str| dot(ex, k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), e("spaceId")?.as_ref()) || !same(g("founder_id")?.as_ref(), e("founderId")?.as_ref()) {
        return Ok(false);
    }
    let nonempty_str = |v: &Option<Jv>| matches!(v, Some(Jv::Str(t)) if !t.is_empty());
    let entry = g("entry_id")?;
    if !nonempty_str(&entry) || (truthy(e("entryId")?.as_ref()) && !same(entry.as_ref(), e("entryId")?.as_ref())) {
        return Ok(false);
    }
    let account = g("account_id")?;
    if !nonempty_str(&account) || (truthy(e("accountId")?.as_ref()) && !same(account.as_ref(), e("accountId")?.as_ref())) {
        return Ok(false);
    }
    let key = g("account_public_key_jwk")?;
    if !truthy(key.as_ref()) || !object(key.as_ref()) {
        return Ok(false);
    }
    if !nonempty_str(&g("key_id")?) || !nonempty_str(&g("wrapped_key")?) {
        return Ok(false);
    }
    let stamp = g("granted_at")?;
    if !matches!(stamp, Some(Jv::Str(_))) {
        return Ok(false);
    }
    let Some(at) = parse_stamp(r, stamp.as_ref())? else { return Ok(false) };
    let now = now_of(r, ex)?;
    if at > now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    match g("expires_at")? {
        Some(Jv::Null) => {}
        Some(until @ Jv::Str(_)) => match parse_stamp(r, Some(&until))? {
            Some(u) if u > now => {}
            _ => return Ok(false),
        },
        _ => return Ok(false),
    }
    // The id ↔ the key: the binding the whole record hangs on.
    if !same(Some(&account_id(key.as_ref())), account.as_ref()) {
        return Ok(false);
    }
    let canon = grant_canonical(Some(en))?;
    signed_by_house(r, en, at, ex, now, &canon)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "canonicalAccountPub" => Jv::Str(account_pub(a("jwk")?.as_ref())?),
        "accountIdFromAccountKey" => account_id(a("jwk")?.as_ref()),
        "spaceDownloadSealCanonical" => Jv::Str(seal_canonical(a("s")?.as_ref())?),
        "createSpaceDownloadSeal" => create_seal(r, a("args")?.as_ref())?,
        "verifySpaceDownloadSeal" => {
            let (sl, ex) = (a("seal")?, a("expected")?);
            Jv::Bool(verify_seal(r, sl.as_ref(), ex.as_ref())?)
        }
        "spaceDownloadEntitlementCanonical" => Jv::Str(grant_canonical(a("e")?.as_ref())?),
        "createSpaceDownloadEntitlement" => create_grant(r, a("args")?.as_ref())?,
        "verifySpaceDownloadEntitlement" => {
            let (en, ex) = (a("ent")?, a("expected")?);
            Jv::Bool(verify_grant(r, en.as_ref(), ex.as_ref())?)
        }
        "resolveSpaceDownloadSigner" => {
            let args = a("args")?;
            let g = |k: &str| dot(args.as_ref(), k);
            let now = match g("now")? {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            let (allowed, d) = roles::signer_with(r, g("spaceId")?.as_ref(), g("founderId")?.as_ref(), g("roleDelegations")?.as_ref(), g("myDeviceId")?.as_ref(), now, CAP_ASSIGN_ROOM_RIGHTS)?;
            let mut o = Lit::new();
            o.set("allowed", Some(Jv::Bool(allowed))).set("delegation", Some(d.unwrap_or(Jv::Null)));
            o.done()
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_seal_string_keeps_its_fields_apart() {
        let a = Jv::parse(r#"{"space_id":"s","entry_id":"e","founder_id":"f","content_hash":"h","size_bytes":1,"access":"open","file_name":"a|b","version":"","sealed_at":"t"}"#).unwrap();
        assert_eq!(crate::jsv::jv::lossy(&seal_canonical(Some(&a)).ok().unwrap()), r#"space-download-seal|s|e|f|h|1|open|"a|b"|""|t"#);
        let none = Jv::parse("{}").unwrap();
        assert_eq!(crate::jsv::jv::lossy(&seal_canonical(Some(&none)).ok().unwrap()), r#"space-download-seal|||||undefined||""|""|"#);
    }

    #[test]
    fn an_account_key_is_four_fields_in_order() {
        let k = Jv::parse(r#"{"y":"Y","ext":true,"x":"X","kty":"EC","crv":"P-256"}"#).unwrap();
        assert_eq!(crate::jsv::jv::lossy(&account_pub(Some(&k)).ok().unwrap()), r#"{"kty":"EC","crv":"P-256","x":"X","y":"Y"}"#);
        assert!(account_pub(Some(&Jv::Null)).ok().unwrap().is_empty());
    }
}
