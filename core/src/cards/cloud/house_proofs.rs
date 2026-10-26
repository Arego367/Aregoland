//! The house cloud's signed forms (N2, 3835cp, card 10 10.52) — part
//! `houseProofs`, from the web app's `space-cloud-index-write-signature.ts`,
//! `space-cloud-index-delete-signature.ts`, `space-cloud-delegation.ts` and
//! `space-cloud-folder-share-policy.ts`. Vectors: `house-proofs.json`.
//!
//! ```text
//! canonical value  = sorted keys, `writeProof` left out, JSON.stringify for the rest
//! write proof      = account key signs "space-cloud-index-write|<space>|<kind>|<id>|<signer>|" + canonical(record)
//! creation proof   = account key signs "space-cloud-create|v1|" + JSON [space, kind, id, creator, createdAt]
//! delete proof     = account key signs "space-cloud-index-del|<space>|<kind>|<id>|<room or ''>|<signer>|<deletedAt>"
//! grant            = founder's device key signs "space-cloud-delegation|<space>|<grantee>|<sorted caps,>|<issued>|<expires>"
//! folder policy    = founder's account key signs "space-folder-share|" + JSON [space, folder, founder, issued, mode, roles, members]
//! ```
//!
//! Every account-key proof is checked down the chain device id → device key →
//! account key → payload (`formats::account::verify_account_key_chain`, the
//! web's `verifyStoredAccountKeyChain`: no question whether the account key
//! was retired since — 1843, P14). The signing itself stays with the key: the
//! web signs the canonical string the core gives it. Which device a proof's
//! signer may be is the caller's (the house's rights, the founder it knows).
//!
//! The founder's folder marker (`aregoland_space_folder_share:<space>:<folder>`)
//! is the core's store; the signed policies live in the house record, which
//! card 6 keeps — they come in as a list.

use std::cmp::Ordering;

use crate::cards::dashboard::{drop_local, read_local, write_local};
use crate::cards::world::rec::{join, js_string};
use crate::doors::families;
use crate::formats::account::{key_self_certifies, public_from_jwk, verify_account_key_chain, verify_any_identity_signature};
use crate::jsv::jv::{lossy, str_text, u16s, Jv, U16};
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::Context;

/// Clock skew a record or proof may run ahead (all four forms).
const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// The grant's skew before its issue.
const GRANT_SKEW_MS: f64 = 60_000.0;
const DAY_MS: f64 = 86_400_000.0;
pub const CAP_MANAGE: &str = "manage";
pub const DEFAULT_TTL_DAYS: f64 = 30.0;
pub const WRITE_PROOF_FIELD: &str = "writeProof";
/// Kinds whose creator signs a creation proof.
pub const SELF_CREATED_KINDS: [&str; 3] = ["folder", "file", "download"];
/// Records created before may lack a creation proof (3005c, 07.10.2026 + 7 days of live lag).
pub const CREATE_PROOF_CUTOFF_ISO: &str = "2026-10-14T00:00:00Z";
pub const MAX_SIGNED_FOLDER_POLICIES: usize = 500;
const MAX_POLICY_ROLES: usize = 64;
const MAX_POLICY_MEMBERS: usize = 1000;
const MAX_POLICY_ID_CHARS: usize = 200;

// ── small JavaScript helpers ────────────────────────────────────────────────

fn str_of(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

fn nonempty_str(v: Option<&Jv>) -> Option<&[u16]> {
    str_of(v).filter(|s| !s.is_empty())
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

fn v_is_1(v: &Jv) -> bool {
    matches!(v.get("v"), Some(Jv::Num(n)) if *n == 1.0)
}

fn finite_num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

/// `Date.parse(s)` (NaN = None) for a JavaScript string.
fn date_ms(s: &[u16]) -> Option<f64> {
    parse_iso(&lossy(s)).map(|m| m as f64)
}

/// A template literal's parts joined to one string, as JavaScript writes it.
fn tpl(parts: &[U16]) -> String {
    lossy(&parts.join(&('|' as u16)))
}

/// A public key from a JWK value (WebCrypto's `importKey` for `verify`).
fn key_of(v: Option<&Jv>) -> Option<crate::crypto::P256Public> {
    match v {
        Some(j @ Jv::Obj(_)) => public_from_jwk(&j.to_value()),
        _ => None,
    }
}

/// `verifyStoredAccountKeyChain`: falsy signature or account key fail at once;
/// the device id must name the identity key; the identity key certifies the
/// account key; the account key signed the payload.
fn chain_holds(signer: Option<&Jv>, identity: Option<&Jv>, account: Option<&Jv>, cert: Option<&Jv>, payload: &str, signature: Option<&Jv>) -> bool {
    let (Some(signer), Some(cert), Some(sig)) = (nonempty_str(signer), nonempty_str(cert), nonempty_str(signature)) else {
        return false;
    };
    let (Some(identity), Some(account)) = (key_of(identity), key_of(account)) else {
        return false;
    };
    verify_account_key_chain(&lossy(signer), &identity, &account, &lossy(cert), payload, &lossy(sig))
}

// ── the canonical value (write proof) ───────────────────────────────────────

/// TS `canonicalValue`: sorted keys (UTF-16 order), `writeProof` left out.
pub fn canonical_value(v: Option<&Jv>) -> String {
    let mut out = String::new();
    canon_into(v, &mut out);
    out
}

fn canon_into(v: Option<&Jv>, out: &mut String) {
    match v {
        None | Some(Jv::Null) => out.push_str("null"),
        Some(Jv::Arr(a)) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canon_into(Some(x), out);
            }
            out.push(']');
        }
        Some(Jv::Obj(o)) => {
            let mut keys: Vec<(&str, U16)> = o.iter().map(|(k, _)| (k, u16s(k))).filter(|(k, _)| *k != WRITE_PROOF_FIELD).collect();
            keys.sort_by(|a, b| a.1.cmp(&b.1));
            out.push('{');
            for (i, (k, units)) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&str_text(units));
                out.push(':');
                canon_into(o.get(k), out);
            }
            out.push('}');
        }
        Some(x) => out.push_str(&x.text()),
    }
}

// ── write proof ─────────────────────────────────────────────────────────────

/// TS `spaceIndexWriteCanonical`.
pub fn write_canonical(space: &Jv, kind: &Jv, id: &Jv, signer: &Jv, record: Option<&Jv>) -> String {
    let mut text: U16 = [space, kind, id, signer].iter().fold(u16s("space-cloud-index-write"), |mut acc, p| {
        acc.push('|' as u16);
        acc.extend(js_string(Some(p)));
        acc
    });
    text.push('|' as u16);
    text.extend(u16s(&canonical_value(record)));
    lossy(&text)
}

/// TS `verifySpaceIndexWriteProof`: the proof (as it rides in the record) or none.
pub fn verify_write(record: Option<&Jv>, space: &str, kind: &str, now: f64) -> Option<Jv> {
    let rec = record.filter(|r| r.is_obj())?;
    let p = rec.get(WRITE_PROOF_FIELD).filter(|p| p.is_obj() && v_is_1(p))?;
    if !is(p.get("space_id"), space) || !is(rec.get("spaceId"), space) || !is(p.get("record_kind"), kind) {
        return None;
    }
    let id = str_of(p.get("record_id"))?;
    if str_of(rec.get("id")) != Some(id) {
        return None;
    }
    nonempty_str(p.get("signer_id"))?;
    let at = date_ms(str_of(rec.get("updatedAt"))?)?;
    if at > now + FUTURE_TOLERANCE_MS {
        return None;
    }
    let payload = write_canonical(p.get("space_id")?, p.get("record_kind")?, p.get("record_id")?, p.get("signer_id")?, Some(rec));
    chain_holds(
        p.get("signer_id"),
        p.get("signer_identity_public_key_jwk"),
        p.get("signer_account_key_jwk"),
        p.get("signer_account_key_cert"),
        &payload,
        p.get("account_signature"),
    )
    .then(|| p.clone())
}

/// What `createSpaceIndexWriteProof` asks of a record before it signs.
pub fn write_draft_ok(record: Option<&Jv>, kind: &str) -> bool {
    let Some(rec) = record else { return false };
    if kind.is_empty() || !rec.get("spaceId").is_some_and(Jv::truthy) || !rec.get("id").is_some_and(Jv::truthy) {
        return false;
    }
    match rec.get("updatedAt") {
        Some(Jv::Str(s)) if !s.is_empty() => date_ms(s).is_some(),
        _ => false,
    }
}

// ── creation proof ──────────────────────────────────────────────────────────

/// TS `spaceIndexCreateCanonical`.
pub fn create_canonical(space: &Jv, kind: &Jv, id: &Jv, by: &Jv, at: &Jv) -> String {
    format!("space-cloud-create|v1|{}", Jv::Arr(vec![space.clone(), kind.clone(), id.clone(), by.clone(), at.clone()]).text())
}

/// TS `verifySpaceIndexCreateProof`.
pub fn verify_create(record: Option<&Jv>, space: &str, kind: &str) -> bool {
    let Some(rec) = record.filter(|r| r.is_obj() && is(r.get("spaceId"), space)) else { return false };
    let Some(p) = rec.get("createProof").filter(|p| p.is_obj() && v_is_1(p)) else { return false };
    let Some(by) = nonempty_str(rec.get("createdByDeviceId")) else { return false };
    let (Some(pid), Some(_)) = (str_of(p.get("record_id")), str_of(p.get("created_at"))) else { return false };
    if kind == "fileVersion" {
        if !is(p.get("record_kind"), "file") || str_of(rec.get("fileId")) != Some(pid) {
            return false;
        }
    } else {
        if !SELF_CREATED_KINDS.contains(&kind) || !is(p.get("record_kind"), kind) || str_of(rec.get("id")) != Some(pid) {
            return false;
        }
        if !p.get("created_at").is_some_and(|c| rec.get("createdAt").is_some_and(|r| c.strict_eq(r))) {
            return false;
        }
    }
    let payload = create_canonical(&Jv::s(space), p.get("record_kind").unwrap_or(&Jv::Null), &Jv::Str(pid.to_vec()), &Jv::Str(by.to_vec()), p.get("created_at").unwrap_or(&Jv::Null));
    let by = Jv::Str(by.to_vec());
    chain_holds(
        Some(&by),
        p.get("signer_identity_public_key_jwk"),
        p.get("signer_account_key_jwk"),
        p.get("signer_account_key_cert"),
        &payload,
        p.get("account_signature"),
    )
}

/// What `createSpaceIndexCreateProof` asks before it signs (`me` = this device).
pub fn create_draft_ok(record: Option<&Jv>, kind: &str, me: &str) -> bool {
    let Some(rec) = record else { return false };
    SELF_CREATED_KINDS.contains(&kind)
        && rec.get("spaceId").is_some_and(Jv::truthy)
        && rec.get("id").is_some_and(Jv::truthy)
        && is(rec.get("createdByDeviceId"), me)
        && nonempty_str(rec.get("createdAt")).is_some()
}

// ── delete proof ────────────────────────────────────────────────────────────

/// TS `spaceIndexDeleteCanonical` (`room_id ?? ''`).
pub fn delete_canonical(p: &Jv) -> String {
    let part = |k: &str| match p.get(k) {
        None | Some(Jv::Null) if k == "room_id" => Vec::new(),
        v => js_string(v),
    };
    let mut text = u16s("space-cloud-index-del");
    for k in ["space_id", "record_kind", "record_id", "room_id", "signer_id", "deleted_at"] {
        text.push('|' as u16);
        text.extend(part(k));
    }
    lossy(&text)
}

/// TS `verifySpaceIndexDeleteProof`; an empty expected kind or id is not asked.
pub fn verify_delete(proof: Option<&Jv>, space: &str, kind: Option<&str>, id: Option<&str>, now: f64) -> bool {
    let Some(p) = proof.filter(|p| p.is_obj() && v_is_1(p)) else { return false };
    if !is(p.get("space_id"), space) || nonempty_str(p.get("record_kind")).is_none() || nonempty_str(p.get("record_id")).is_none() {
        return false;
    }
    if kind.is_some_and(|k| !k.is_empty() && !is(p.get("record_kind"), k)) || id.is_some_and(|i| !i.is_empty() && !is(p.get("record_id"), i)) {
        return false;
    }
    // `room_id !== null && (typeof … !== 'string' || !…)`: undefined is refused too.
    if !matches!(p.get("room_id"), Some(Jv::Null)) && nonempty_str(p.get("room_id")).is_none() {
        return false;
    }
    if nonempty_str(p.get("signer_id")).is_none() {
        return false;
    }
    let Some(at) = str_of(p.get("deleted_at")).and_then(date_ms) else { return false };
    if at > now + FUTURE_TOLERANCE_MS {
        return false;
    }
    chain_holds(
        p.get("signer_id"),
        p.get("signer_identity_public_key_jwk"),
        p.get("signer_account_key_jwk"),
        p.get("signer_account_key_cert"),
        &delete_canonical(p),
        p.get("account_signature"),
    )
}

/// What `createSpaceIndexDeleteProof` asks before it signs.
pub fn delete_draft_ok(space: &str, kind: &str, id: &str, deleted_at: &str) -> bool {
    !space.is_empty() && !kind.is_empty() && !id.is_empty() && !deleted_at.is_empty() && parse_iso(deleted_at).is_some()
}

// ── delegation grant ────────────────────────────────────────────────────────

/// `[...caps].sort()`: JavaScript's default order (by `String(x)`, UTF-16).
fn js_sorted(list: &[Jv]) -> Vec<Jv> {
    let mut out = list.to_vec();
    out.sort_by(|a, b| js_string(Some(a)).cmp(&js_string(Some(b))));
    out
}

/// TS `grantCanonical`.
pub fn grant_canonical(g: &Jv) -> String {
    let caps = match g.get("capabilities") {
        Some(Jv::Arr(a)) => join(&js_sorted(a), &u16s(",")),
        // `[...x]` of a non-list — the callers check the list before.
        other => js_string(other),
    };
    tpl(&[
        u16s("space-cloud-delegation"),
        js_string(g.get("space_id")),
        js_string(g.get("grantee_device_id")),
        caps,
        js_string(g.get("issued_at")),
        js_string(g.get("expires_at")),
    ])
}

/// TS `verifyDelegationGrant`; `founder_fits` is the web's answer to the
/// expected founder (an id, or a check over the founder's devices).
pub fn verify_grant(g: Option<&Jv>, founder_fits: bool) -> bool {
    let Some(g) = g.filter(|g| v_is_1(g)) else { return false };
    if !founder_fits || !matches!(g.get("capabilities"), Some(Jv::Arr(_))) || nonempty_str(g.get("signature")).is_none() {
        return false;
    }
    let (Some(founder), Some(key)) = (nonempty_str(g.get("founder_id")), key_of(g.get("founder_public_key_jwk"))) else { return false };
    key_self_certifies(&lossy(founder), &key) && verify_any_identity_signature(&key, &lossy(str_of(g.get("signature")).unwrap_or(&[])), &grant_canonical(g))
}

/// TS `isGrantUsable`.
pub fn grant_usable(g: Option<&Jv>, space: &str, grantee: &str, cap: &str, now: f64) -> bool {
    let Some(g) = g.filter(|g| v_is_1(g)) else { return false };
    if !is(g.get("space_id"), space) || !is(g.get("grantee_device_id"), grantee) {
        return false;
    }
    let Some(Jv::Arr(caps)) = g.get("capabilities") else { return false };
    if !caps.iter().any(|c| c.is_str(cap)) {
        return false;
    }
    let (Some(Jv::Num(issued)), Some(Jv::Num(expires))) = (g.get("issued_at"), g.get("expires_at")) else { return false };
    !(now < issued - GRANT_SKEW_MS) && !(now >= *expires)
}

/// The body `createDelegationGrant` signs: ttl (days, else 30) and caps (else `manage`).
pub fn grant_draft(space: &str, grantee: &str, caps: &[String], ttl_days: Option<f64>, now: f64) -> Jv {
    let ttl = ttl_days.filter(|t| *t > 0.0).unwrap_or(DEFAULT_TTL_DAYS);
    let caps: Vec<Jv> = if caps.is_empty() { vec![Jv::s(CAP_MANAGE)] } else { caps.iter().map(|c| Jv::s(c)).collect() };
    let mut o = Jv::obj();
    o.set("space_id", Jv::s(space));
    o.set("grantee_device_id", Jv::s(grantee));
    o.set("capabilities", Jv::Arr(caps));
    o.set("issued_at", Jv::Num(now));
    o.set("expires_at", Jv::Num(now + ttl * DAY_MS));
    Jv::Obj(o)
}

// ── folder marker (the founder's choice, this device only) ─────────────────

fn marker_key(space: &str, folder: &str) -> crate::doors::LocalKey {
    families::AREGOLAND_SPACE_FOLDER_SHARE_.key(&format!("{space}:{folder}"))
}

fn strings_only(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Arr(a)) => Jv::Arr(a.iter().filter(|x| matches!(x, Jv::Str(_))).cloned().collect()),
        _ => Jv::Arr(Vec::new()),
    }
}

/// TS `loadFolderSharePolicy` (through the shelf, like the write).
pub fn marker(cx: &Context, space: &str, folder: &str) -> Option<Jv> {
    let text = read_local(cx, &marker_key(space, folder)).filter(|t| !t.is_empty())?;
    let parsed = Jv::parse(&text)?;
    let mode = parsed.get("mode").filter(|m| m.is_str("all") || m.is_str("restricted"))?.clone();
    let text_or_empty = |k: &str| match parsed.get(k) {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    };
    let mut o = Jv::obj();
    o.set("mode", mode);
    o.set("roles", strings_only(parsed.get("roles")));
    o.set("memberDeviceIds", strings_only(parsed.get("memberDeviceIds")));
    o.set("keyId", text_or_empty("keyId"));
    o.set("setAt", text_or_empty("setAt"));
    Some(Jv::Obj(o))
}

/// TS `saveFolderSharePolicy`'s write: `false` = only shelved.
pub fn save_marker(cx: &Context, space: &str, folder: &str, policy_text: &str) -> bool {
    write_local(cx, &marker_key(space, folder), policy_text)
}

pub fn clear_marker(cx: &Context, space: &str, folder: &str) {
    drop_local(cx, &marker_key(space, folder));
}

/// The folders of a house whose marker restricts (what the founder signs).
pub fn restricted_marker_folders(cx: &Context, space: &str) -> Vec<String> {
    let prefix = format!("{space}:");
    let fam = families::AREGOLAND_SPACE_FOLDER_SHARE_;
    let mut out: Vec<String> = cx
        .store
        .members(&fam)
        .unwrap_or_default()
        .iter()
        .filter_map(|k| k.name().strip_prefix(fam.prefix()).and_then(|rest| rest.strip_prefix(&prefix)).map(str::to_string))
        .filter(|f| !f.is_empty() && marker(cx, space, f).is_some_and(|m| m.get("mode").is_some_and(|x| x.is_str("restricted"))))
        .collect();
    out.sort();
    out
}

// ── signed folder policy ────────────────────────────────────────────────────

/// TS `canonicalIdList`: sorted (UTF-16), without twins; None = unusable.
fn canonical_ids(v: Option<&Jv>, max: usize) -> Option<Vec<U16>> {
    let Some(Jv::Arr(a)) = v else { return None };
    if a.len() > max {
        return None;
    }
    let mut out: Vec<U16> = Vec::new();
    for x in a {
        let s = nonempty_str(Some(x)).filter(|s| s.len() <= MAX_POLICY_ID_CHARS)?;
        if !out.iter().any(|o| o.as_slice() == s) {
            out.push(s.to_vec());
        }
    }
    out.sort();
    Some(out)
}

fn ids_jv(ids: &[U16]) -> Jv {
    Jv::Arr(ids.iter().map(|s| Jv::Str(s.clone())).collect())
}

/// `list.join('\u0000')` — how the app compares two id lists.
fn joined(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Arr(a)) => Some(join(a, &[0])),
        _ => None,
    }
}

fn same_ids(v: Option<&Jv>, ids: &[U16]) -> bool {
    joined(v) == joined(Some(&ids_jv(ids)))
}

/// `Math.max(a, b)` (NaN wins).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) }
}

/// TS `folderSharePolicyCanonical`.
pub fn share_canonical(p: &Jv) -> String {
    let f = |k: &str| p.get(k).cloned().unwrap_or(Jv::Null);
    format!(
        "space-folder-share|{}",
        Jv::Arr(vec![f("space_id"), f("folder_id"), f("founder_id"), f("issued_at"), f("mode"), f("roles"), f("member_device_ids")]).text()
    )
}

/// The body `createSignedFolderSharePolicy` signs (the identity and founder
/// checks are the web's): None where the app makes no policy.
pub fn share_draft(space: &str, folder: &str, founder: &str, mode: &str, roles: Option<&Jv>, members: Option<&Jv>, previous: Option<f64>, now: f64) -> Option<Jv> {
    if space.is_empty() || folder.is_empty() || u16s(folder).len() > MAX_POLICY_ID_CHARS || (mode != "all" && mode != "restricted") {
        return None;
    }
    let empty = Jv::Arr(Vec::new());
    let (roles, members) = if mode == "restricted" {
        (canonical_ids(Some(roles.unwrap_or(&empty)), MAX_POLICY_ROLES)?, canonical_ids(Some(members.unwrap_or(&empty)), MAX_POLICY_MEMBERS)?)
    } else {
        (Vec::new(), Vec::new())
    };
    let prev = previous.filter(|p| p.is_finite()).unwrap_or(0.0);
    let mut o = Jv::obj();
    o.set("space_id", Jv::s(space));
    o.set("folder_id", Jv::s(folder));
    o.set("founder_id", Jv::s(founder));
    o.set("issued_at", Jv::Num(js_max(now, prev + 1.0)));
    o.set("mode", Jv::s(mode));
    o.set("roles", ids_jv(&roles));
    o.set("member_device_ids", ids_jv(&members));
    Some(Jv::Obj(o))
}

/// TS `verifySignedFolderSharePolicy` (against the RESOLVED founder).
pub fn verify_share(p: Option<&Jv>, space: &str, founder: Option<&str>, now: f64) -> bool {
    let Some(p) = p.filter(|p| p.is_obj() && v_is_1(p)) else { return false };
    let Some(founder) = founder.filter(|f| !f.is_empty()) else { return false };
    if space.is_empty() || !is(p.get("space_id"), space) || !is(p.get("founder_id"), founder) {
        return false;
    }
    if !nonempty_str(p.get("folder_id")).is_some_and(|f| f.len() <= MAX_POLICY_ID_CHARS) {
        return false;
    }
    let mode = p.get("mode");
    if !is(mode, "all") && !is(mode, "restricted") {
        return false;
    }
    let (Some(roles), Some(members)) = (canonical_ids(p.get("roles"), MAX_POLICY_ROLES), canonical_ids(p.get("member_device_ids"), MAX_POLICY_MEMBERS)) else {
        return false;
    };
    // Only the canonical form verifies.
    if !same_ids(p.get("roles"), &roles) || !same_ids(p.get("member_device_ids"), &members) {
        return false;
    }
    if is(mode, "all") && (!roles.is_empty() || !members.is_empty()) {
        return false;
    }
    let Some(issued) = finite_num(p.get("issued_at")) else { return false };
    if issued > now + FUTURE_TOLERANCE_MS {
        return false;
    }
    chain_holds(
        p.get("founder_id"),
        p.get("founder_identity_public_key_jwk"),
        p.get("founder_account_key_jwk"),
        p.get("founder_account_key_cert"),
        &share_canonical(p),
        p.get("account_signature"),
    )
}

/// TS `policyShapeOk`.
fn shape_ok(p: &Jv, space: &str) -> bool {
    p.is_obj()
        && v_is_1(p)
        && is(p.get("space_id"), space)
        && nonempty_str(p.get("folder_id")).is_some()
        && finite_num(p.get("issued_at")).is_some()
        && (is(p.get("mode"), "all") || is(p.get("mode"), "restricted"))
        && matches!(p.get("roles"), Some(Jv::Arr(_)))
        && matches!(p.get("member_device_ids"), Some(Jv::Arr(_)))
}

fn issued(p: &Jv) -> f64 {
    finite_num(p.get("issued_at")).unwrap_or(f64::NAN)
}

fn folder_of(p: &Jv) -> U16 {
    str_of(p.get("folder_id")).unwrap_or(&[]).to_vec()
}

/// TS `capPolicies`: restrictions first, then newest; at most 500 (a stable sort).
fn cap(mut list: Vec<(usize, &Jv)>) -> Vec<usize> {
    list.sort_by(|(_, a), (_, b)| {
        let rank = |p: &Jv| if is(p.get("mode"), "restricted") { 0 } else { 1 };
        rank(a).cmp(&rank(b)).then_with(|| issued(b).partial_cmp(&issued(a)).unwrap_or(Ordering::Equal))
    });
    list.truncate(MAX_SIGNED_FOLDER_POLICIES);
    list.into_iter().map(|(i, _)| i).collect()
}

/// The newest per folder, in the order a `Map` keeps them (first seen).
fn newest_per_folder<'a>(items: impl Iterator<Item = (usize, &'a Jv)>, space: &str, floor: &[(U16, f64)]) -> Vec<(usize, &'a Jv)> {
    let mut best: Vec<(U16, usize, &'a Jv)> = Vec::new();
    for (i, p) in items {
        if !shape_ok(p, space) {
            continue;
        }
        let f = folder_of(p);
        if floor.iter().any(|(ff, at)| *ff == f && !(issued(p) > *at)) {
            continue;
        }
        match best.iter_mut().find(|(bf, _, _)| *bf == f) {
            Some((_, bi, bp)) => {
                if issued(p) > issued(bp) {
                    *bi = i;
                    *bp = p;
                }
            }
            None => best.push((f, i, p)),
        }
    }
    best.into_iter().map(|(_, i, p)| (i, p)).collect()
}

/// The first half of TS `verifyIncomingFolderSharePolicies`: which entries of
/// an incoming list (their indexes, in order) may add to the local one —
/// newer than the local floor, newest per folder, capped. Each is still to be
/// checked (a retired key on the web, then [`verify_share`]).
pub fn share_candidates(space: &str, founder: Option<&str>, local: Option<&Jv>, incoming: Option<&Jv>) -> Vec<usize> {
    let (Some(_), Some(Jv::Arr(inc))) = (founder.filter(|f| !f.is_empty()), incoming) else { return Vec::new() };
    let mut floor: Vec<(U16, f64)> = Vec::new();
    if let Some(Jv::Arr(l)) = local {
        for p in l.iter().filter(|p| shape_ok(p, space)) {
            let f = folder_of(p);
            match floor.iter_mut().find(|(ff, _)| *ff == f) {
                Some((_, at)) => *at = js_max(*at, issued(p)),
                None => floor.push((f, issued(p))),
            }
        }
    }
    cap(newest_per_folder(inc.iter().take(MAX_SIGNED_FOLDER_POLICIES * 2).enumerate(), space, &floor))
}

/// TS `combineFolderSharePolicies`: indexes into the local list followed by
/// the accepted one.
pub fn share_combine(local: Option<&Jv>, accepted: &[Jv], space: &str) -> Vec<usize> {
    let local: &[Jv] = match local {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    };
    cap(newest_per_folder(local.iter().chain(accepted.iter()).enumerate(), space, &[]))
}

/// TS `signedFolderSharePolicyFor` over the house's list: the newest's index.
pub fn share_newest_at(list: Option<&Jv>, space: &str, folder: &str) -> Option<usize> {
    let Some(Jv::Arr(a)) = list else { return None };
    let mut best: Option<(usize, &Jv)> = None;
    for (i, p) in a.iter().enumerate().filter(|(_, p)| shape_ok(p, space) && is(p.get("folder_id"), folder)) {
        if best.is_none_or(|(_, b)| issued(p) > issued(b)) {
            best = Some((i, p));
        }
    }
    best.map(|(i, _)| i)
}

fn share_newest(list: Option<&Jv>, space: &str, folder: &str) -> Option<Jv> {
    let Some(Jv::Arr(a)) = list else { return None };
    share_newest_at(list, space, folder).map(|i| a[i].clone())
}

fn restricted(p: Option<&Jv>) -> bool {
    p.is_some_and(|p| is(p.get("mode"), "restricted"))
}

fn admits(roles: Option<&Jv>, members: Option<&Jv>, requester: &str, requester_roles: &[String]) -> bool {
    let has = |l: Option<&Jv>, f: &dyn Fn(&Jv) -> bool| matches!(l, Some(Jv::Arr(a)) if a.iter().any(f));
    has(members, &|m| m.is_str(requester)) || has(roles, &|r| requester_roles.iter().any(|x| r.is_str(x)))
}

/// TS `folderRestrictedForForwarding`.
pub fn share_restricted(cx: &Context, space: &str, folder: &str, list: Option<&Jv>) -> bool {
    restricted(marker(cx, space, folder).as_ref()) || restricted(share_newest(list, space, folder).as_ref())
}

/// TS `folderKeyForwardAllowed`: the marker AND the signed policy must admit.
pub fn share_forward_allowed(cx: &Context, space: &str, folder: &str, list: Option<&Jv>, requester: &str, roles: &[String]) -> bool {
    if let Some(m) = marker(cx, space, folder).filter(|m| restricted(Some(m))) {
        if !admits(m.get("roles"), m.get("memberDeviceIds"), requester, roles) {
            return false;
        }
    }
    if let Some(s) = share_newest(list, space, folder).filter(|s| restricted(Some(s))) {
        if !admits(s.get("roles"), s.get("member_device_ids"), requester, roles) {
            return false;
        }
    }
    true
}

/// What the founder's device publishes for a folder (`publishOnce` after the
/// founder check): nothing, the current policy if it says the same (and its
/// key still lives — the web asks), or a new one of this mode and lists.
pub enum Publish {
    Nothing,
    Same { current: Jv, mode: &'static str, roles: Vec<U16>, members: Vec<U16> },
    Sign { current: Option<Jv>, mode: &'static str, roles: Vec<U16>, members: Vec<U16> },
}

pub fn publish_plan(cx: &Context, space: &str, folder: &str, founder: &str, list: Option<&Jv>) -> Publish {
    let m = marker(cx, space, folder);
    let mode = if restricted(m.as_ref()) { "restricted" } else { "all" };
    let (roles, members) = if mode == "restricted" {
        let m = m.as_ref().expect("restricted is a marker");
        match (canonical_ids(m.get("roles"), MAX_POLICY_ROLES), canonical_ids(m.get("memberDeviceIds"), MAX_POLICY_MEMBERS)) {
            (Some(r), Some(mm)) => (r, mm),
            _ => return Publish::Nothing,
        }
    } else {
        (Vec::new(), Vec::new())
    };
    let current = share_newest(list, space, folder);
    let Some(cur) = current else {
        return if mode == "all" { Publish::Nothing } else { Publish::Sign { current: None, mode, roles, members } };
    };
    let same = is(cur.get("founder_id"), founder) && is(cur.get("mode"), mode) && same_ids(cur.get("roles"), &roles) && same_ids(cur.get("member_device_ids"), &members);
    if same {
        Publish::Same { current: cur, mode, roles, members }
    } else {
        Publish::Sign { current: Some(cur), mode, roles, members }
    }
}

pub fn ids_value(ids: &[U16]) -> Jv {
    ids_jv(ids)
}

// ── the part's questions and actions (`{ houseProofs: … }`) ─────────────────

use super::Obj;
use crate::viewmodel::CoreError;
use serde_json::{json, Value};

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

/// A value handed over as JSON text (`undefined` = absent).
fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseProofs: `{k}` is no JSON"))),
    }
}

/// A whole record as JSON text, only where every member name survives:
/// the core's object keys are Rust strings, so a name holding half a
/// surrogate pair would read as U+FFFD — and two such names would sign
/// alike. Such a record has no canonical form here (3835cp; the app never
/// writes one).
fn exact(m: &mut Obj, k: &str) -> Result<Result<Option<Jv>, ()>, CoreError> {
    let Some(t) = m.opt_string(k).map_err(bad)? else { return Ok(Ok(None)) };
    let v = Jv::parse(&t).ok_or_else(|| bad(format!("cloud houseProofs: `{k}` is no JSON")))?;
    Ok(if v.text() == t { Ok(Some(v)) } else { Err(()) })
}

fn half_pair() -> CoreError {
    bad("cloud houseProofs: a member name holds half a surrogate pair".into())
}

fn text(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn opt_text(m: &mut Obj, k: &str) -> Result<Option<String>, CoreError> {
    m.opt_string(k).map_err(bad)
}

fn num(m: &mut Obj, k: &str) -> f64 {
    match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

fn opt_num(m: &mut Obj, k: &str) -> Option<f64> {
    match m.value(k) {
        Some(Jv::Num(n)) => Some(n),
        _ => None,
    }
}

fn text_or_null(v: Option<Jv>) -> Value {
    v.map(|j| Value::String(j.text())).unwrap_or(Value::Null)
}

fn units(ids: &[U16]) -> Value {
    Value::Array(ids.iter().map(|s| Value::String(lossy(s))).collect())
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let null = Jv::Null;
    Ok(match q {
        "canonicalValue" => Value::String(canonical_value(exact(m, "value")?.map_err(|_| half_pair())?.as_ref())),
        "writeCanonical" => {
            let base = jv(m, "base")?.unwrap_or(Jv::Null);
            let record = exact(m, "record")?.map_err(|_| half_pair())?;
            let f = |k: &str| base.get(k).cloned().unwrap_or(Jv::Null);
            Value::String(write_canonical(&f("space_id"), &f("record_kind"), &f("record_id"), &f("signer_id"), record.as_ref()))
        }
        "createCanonical" => {
            let mut s = |k: &str| text(m, k).map(|t| Jv::s(&t));
            let (space, kind, id, by, at) = (s("spaceId")?, s("kind")?, s("recordId")?, s("createdBy")?, s("createdAt")?);
            Value::String(create_canonical(&space, &kind, &id, &by, &at))
        }
        "deleteCanonical" => Value::String(delete_canonical(jv(m, "proof")?.as_ref().unwrap_or(&null))),
        "grantCanonical" => Value::String(grant_canonical(jv(m, "grant")?.as_ref().unwrap_or(&null))),
        "shareCanonical" => Value::String(share_canonical(jv(m, "policy")?.as_ref().unwrap_or(&null))),
        "verifyWrite" => {
            let record = exact(m, "record")?;
            let (space, kind) = (text(m, "spaceId")?, text(m, "kind")?);
            let now = num(m, "now");
            match record {
                Ok(record) => text_or_null(verify_write(record.as_ref(), &space, &kind, now)),
                Err(()) => Value::Null,
            }
        }
        "verifyCreate" => {
            let record = jv(m, "record")?;
            let (space, kind) = (text(m, "spaceId")?, text(m, "kind")?);
            Value::Bool(verify_create(record.as_ref(), &space, &kind))
        }
        "verifyDelete" => {
            let proof = jv(m, "proof")?;
            let space = text(m, "spaceId")?;
            let (kind, id) = (opt_text(m, "kind")?, opt_text(m, "recordId")?);
            Value::Bool(verify_delete(proof.as_ref(), &space, kind.as_deref(), id.as_deref(), num(m, "now")))
        }
        "writeDraftOk" => {
            let record = jv(m, "record")?;
            Value::Bool(write_draft_ok(record.as_ref(), &text(m, "kind")?))
        }
        "createDraftOk" => {
            let record = jv(m, "record")?;
            let (kind, me) = (text(m, "kind")?, text(m, "me")?);
            Value::Bool(create_draft_ok(record.as_ref(), &kind, &me))
        }
        "deleteDraftOk" => {
            let (space, kind, id, at) = (text(m, "spaceId")?, text(m, "kind")?, text(m, "recordId")?, text(m, "deletedAt")?);
            Value::Bool(delete_draft_ok(&space, &kind, &id, &at))
        }
        "verifyGrant" => {
            let grant = jv(m, "grant")?;
            let fits = matches!(m.value("founderFits"), Some(Jv::Bool(true)));
            Value::Bool(verify_grant(grant.as_ref(), fits))
        }
        "grantUsable" => {
            let grant = jv(m, "grant")?;
            let (space, grantee, cap) = (text(m, "spaceId")?, text(m, "grantee")?, text(m, "cap")?);
            Value::Bool(grant_usable(grant.as_ref(), &space, &grantee, &cap, num(m, "now")))
        }
        "grantDraft" => {
            let (space, grantee) = (text(m, "spaceId")?, text(m, "grantee")?);
            let caps = m.strings("caps").map_err(bad)?;
            let ttl = opt_num(m, "ttlDays");
            let body = grant_draft(&space, &grantee, &caps, ttl, num(m, "now"));
            json!({ "body": body.text(), "canonical": grant_canonical(&body) })
        }
        "marker" => {
            let (space, folder) = (text(m, "spaceId")?, text(m, "folderId")?);
            text_or_null(marker(cx, &space, &folder))
        }
        "restrictedMarkers" => json!(restricted_marker_folders(cx, &text(m, "spaceId")?)),
        "shareDraft" => {
            let (space, folder, founder, mode) = (text(m, "spaceId")?, text(m, "folderId")?, text(m, "founderId")?, text(m, "mode")?);
            let (roles, members) = (jv(m, "roles")?, jv(m, "members")?);
            let previous = opt_num(m, "previous");
            match share_draft(&space, &folder, &founder, &mode, roles.as_ref(), members.as_ref(), previous, num(m, "now")) {
                Some(body) => json!({ "body": body.text(), "canonical": share_canonical(&body) }),
                None => Value::Null,
            }
        }
        "shareVerify" => {
            let policy = jv(m, "policy")?;
            let (space, founder) = (text(m, "spaceId")?, opt_text(m, "founderId")?);
            Value::Bool(verify_share(policy.as_ref(), &space, founder.as_deref(), num(m, "now")))
        }
        "shareCandidates" => {
            let (local, incoming) = (jv(m, "local")?, jv(m, "incoming")?);
            let (space, founder) = (text(m, "spaceId")?, opt_text(m, "founderId")?);
            json!(share_candidates(&space, founder.as_deref(), local.as_ref(), incoming.as_ref()))
        }
        "shareCombine" => {
            let local = jv(m, "local")?;
            let accepted = match jv(m, "accepted")? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            json!(share_combine(local.as_ref(), &accepted, &text(m, "spaceId")?))
        }
        "shareNewest" => {
            let list = jv(m, "list")?;
            let (space, folder) = (text(m, "spaceId")?, text(m, "folderId")?);
            json!(share_newest_at(list.as_ref(), &space, &folder))
        }
        "shareRestricted" => {
            let list = jv(m, "list")?;
            let (space, folder) = (text(m, "spaceId")?, text(m, "folderId")?);
            Value::Bool(share_restricted(cx, &space, &folder, list.as_ref()))
        }
        "shareForward" => {
            let list = jv(m, "list")?;
            let (space, folder, requester) = (text(m, "spaceId")?, text(m, "folderId")?, text(m, "requester")?);
            let roles = m.strings("roles").map_err(bad)?;
            Value::Bool(share_forward_allowed(cx, &space, &folder, list.as_ref(), &requester, &roles))
        }
        "publishPlan" => {
            let list = jv(m, "list")?;
            let (space, folder, founder) = (text(m, "spaceId")?, text(m, "folderId")?, text(m, "founderId")?);
            match publish_plan(cx, &space, &folder, &founder, list.as_ref()) {
                Publish::Nothing => json!({ "action": "none" }),
                // `current` is the index of the house's newest policy in the list given.
                Publish::Same { mode, roles, members, .. } => json!({
                    "action": "same", "current": share_newest_at(list.as_ref(), &space, &folder), "mode": mode, "roles": units(&roles), "members": units(&members),
                }),
                Publish::Sign { mode, roles, members, .. } => json!({
                    "action": "sign", "current": share_newest_at(list.as_ref(), &space, &folder), "mode": mode, "roles": units(&roles), "members": units(&members),
                }),
            }
        }
        "constants" => json!({
            "capManage": CAP_MANAGE, "defaultTtlDays": DEFAULT_TTL_DAYS, "writeProofField": WRITE_PROOF_FIELD,
            "selfCreatedKinds": SELF_CREATED_KINDS, "createProofCutoffIso": CREATE_PROOF_CUTOFF_ISO,
            "maxSignedFolderPolicies": MAX_SIGNED_FOLDER_POLICIES,
        }),
        other => return Err(bad(format!("cloud houseProofs question: unknown variant `{other}`"))),
    })
}

pub(super) fn act(cx: &Context, op: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match op {
        "saveMarker" => {
            let (space, folder, policy) = (text(m, "spaceId")?, text(m, "folderId")?, text(m, "policy")?);
            Value::Bool(save_marker(cx, &space, &folder, &policy))
        }
        "clearMarker" => {
            let (space, folder) = (text(m, "spaceId")?, text(m, "folderId")?);
            clear_marker(cx, &space, &folder);
            Value::Null
        }
        other => return Err(bad(format!("cloud houseProofs action: unknown variant `{other}`"))),
    })
}
