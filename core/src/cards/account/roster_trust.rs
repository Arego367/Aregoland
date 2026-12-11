//! What a contact's device roster proves (card 2, 6147cq): TS
//! `verifyRosterAttestation` of `src/app/lib/roster-attestation.ts` (1500,
//! 1606, 1843), composed here from the core's own parts so the web and the
//! native app judge a roster by one rule.
//!
//! The steps, unchanged from the web (the measured reasons stand in the TS
//! file's comments and in card 4 4.118):
//!
//! 1. Nothing without an attestation, an account key and the channel's id.
//! 2. The successions the roster carries are learned first, under the
//!    channel's id (`lineage` absorb) — every check below knows what is
//!    retired.
//! 3. The account key must fit the contact: with a bound key (the contact
//!    record's `accountKeyJwk` with a non-empty `accountKeyCert`) the pin's
//!    verdict must accept it (`same`, `successor`, `unrelated`); without one it
//!    must at least not be contested.
//! 4. The ANCHOR — the attestable entry of the channel's id — must exist, and
//!    the live chain must hold over the attestation's canonical form with the
//!    CHANNEL's id as sender (the three binds of 1500).
//! 5. Every other attestable device keeps its own proof (1500n): its
//!    certificate over the account key; one that fails loses only its own.
//!
//! The answer is the proven ids, the anchor first; `[]` = a claim.
//!
//! The checks of a received roster (6147cs), from `device-roster-share.ts`
//! — questions, nothing written; binding a learned key stays card 4's
//! (`bindContactAccountKey`), the contact's stored key comes in:
//!
//! * `incoming` (`verifyIncoming`, 691/635): the device signature of the
//!   sender's own entry OR the account signature over the canonical roster;
//!   both are checked, `accountKeyTrusted` says whether the account one held.
//! * `profiles` (`verifyProfiles`, 941): the profiles' canonical form, never
//!   empty, signed by the account key (only when trusted) or the sender's key.
//! * `learn` (`learnAccountKeyFromRoster`, TOFU, 1559/1843): with no stored
//!   key, the anchor's live chain over the canonical roster with the anchor's
//!   certificate (else the message's) and a key nobody contests → the key and
//!   certificate to bind; else `null`.
//! * `pinned` (`accountKeyPinnedFor`, 2943): the stored key's verdict on the
//!   key is `same` or `successor`.
//! * `guardian` (834o): on the guardian line the sender must be the channel's
//!   id and the live chain must hold over the canonical roster with the
//!   message's certificate — no TOFU fallback.

use serde_json::{json, Value};

use super::cert;
use super::lineage::{self, Lineage};
use super::rosters::{attestable, canon_attestation, canon_profiles, canon_roster};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum Action {
    /// `verifyRosterAttestation(contact, msg)` — msg as JSON text. An action:
    /// learning the successions writes.
    Attest { contact: String, msg: Jv },
}

#[derive(Debug, Clone)]
pub enum Query {
    /// `verifyIncoming(msg)` → `{ok, accountKeyTrusted}`.
    Incoming { msg: Jv },
    /// `verifyProfiles(msg, trusted)`.
    Profiles { msg: Jv, trusted: bool },
    /// `learnAccountKeyFromRoster`: `{jwk, cert}` to bind, or `null`.
    Learn { contact: String, msg: Jv, stored: Option<Jv> },
    /// `accountKeyPinnedFor(contact, key, lineage)` with the stored key.
    Pinned { key: Option<Jv>, lineage: Option<Jv>, stored: Option<Jv> },
    /// The guardian line's chain (834o).
    Guardian { contact: String, msg: Jv },
    /// `keepSelfCertified(devices, withProfiles)` without the seal
    /// certificates (6147ci): each entry as kept (`rosters` `kept`), only when
    /// its key hashes to its id (`isKeySelfCertifying`); JSON texts.
    Kept { devices: Jv, with_profiles: bool },
}

fn json_text(m: &mut Members, k: &str) -> Result<Jv, String> {
    Jv::parse(&m.string(k)?).ok_or_else(|| format!("rosterTrust: `{k}` is no JSON text"))
}

fn opt_json_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("rosterTrust: `{k}` is no JSON text")),
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "rosterTrust question")?;
        let out = match q.as_str() {
            "incoming" => Query::Incoming { msg: json_text(&mut m, "msg")? },
            "profiles" => Query::Profiles { msg: json_text(&mut m, "msg")?, trusted: m.bool("trusted")? },
            "learn" => Query::Learn { contact: m.string("contact")?, msg: json_text(&mut m, "msg")?, stored: opt_json_text(&mut m, "stored")? },
            "pinned" => Query::Pinned { key: opt_json_text(&mut m, "key")?, lineage: opt_json_text(&mut m, "lineage")?, stored: opt_json_text(&mut m, "stored")? },
            "guardian" => Query::Guardian { contact: m.string("contact")?, msg: json_text(&mut m, "msg")? },
            "kept" => Query::Kept { devices: json_text(&mut m, "devices")?, with_profiles: m.bool("withProfiles")? },
            other => return Err(format!("rosterTrust question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "rosterTrust action")?;
        let out = match op.as_str() {
            "attest" => Action::Attest {
                contact: m.string("contact")?,
                msg: Jv::parse(&m.string("msg")?).ok_or("rosterTrust: `msg` is no JSON text")?,
            },
            other => return Err(format!("rosterTrust action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn holds(v: Result<Value, CoreError>) -> bool {
    matches!(v, Ok(Value::Bool(true)))
}

/// The contact's bound account key: `accountKeyJwk` of its record when it
/// carries a non-empty `accountKeyCert` (read as `readLocal`; anything that
/// does not read is none).
fn bound_key(cx: &Context, contact: &str) -> Option<Jv> {
    let raw = cx.store.get(&keys::AREGOLAND_CONTACTS).ok().flatten().and_then(|b| String::from_utf8(b).ok())?;
    let Some(Jv::Arr(all)) = Jv::parse(&raw) else { return None };
    let c = all.iter().find(|x| x.get("deviceId").is_some_and(|d| d.is_str(contact)))?;
    let cert_ok = matches!(c.get("accountKeyCert"), Some(Jv::Str(s)) if !s.is_empty());
    (truthy(c.get("accountKeyJwk")) && cert_ok).then(|| c.get("accountKeyJwk").cloned()).flatten()
}

/// TS `accountKeyFitsContact` (1843).
fn key_fits(lineage: &Lineage, cx: &Context, contact: &str, key: &Jv, carried: Option<&Jv>) -> bool {
    let Some(bound) = bound_key(cx, contact) else {
        return !lineage.contested(cx, Some(key), carried);
    };
    let pin = match lineage.query(cx, lineage::Query::Fingerprint { jwk: Some(bound) }) {
        Ok(Value::String(s)) if !s.is_empty() => s,
        _ => return false,
    };
    let verdict = lineage.query(cx, lineage::Query::Judge { pin, candidate: Some(key.clone()), extra: carried.cloned() });
    matches!(verdict, Ok(Value::String(v)) if matches!(v.as_str(), "same" | "successor" | "unrelated"))
}

/// TS `verifyRosterAttestation(contact, msg)`; the bool says whether the
/// store was written.
pub fn attest(lineage: &Lineage, cx: &Context, contact: &str, msg: &Jv) -> Result<(Vec<String>, bool), CoreError> {
    let key = msg.get("accountKeyJwk");
    if !truthy(msg.get("rosterAttestation")) || !truthy(key) || contact.is_empty() {
        return Ok((Vec::new(), false));
    }
    let key = key.cloned().unwrap_or(Jv::Null);
    let carried = msg.get("accountKeyLineage").cloned();
    let (_, wrote) = lineage.act(cx, lineage::Action::Absorb { raw: carried.clone(), origin: contact.to_string() })?;
    if !key_fits(lineage, cx, contact, &key, carried.as_ref()) {
        return Ok((Vec::new(), wrote));
    }
    let list = attestable(msg.get("devices").unwrap_or(&Jv::Null));
    let Some(anchor) = list.iter().find(|d| d.get("deviceId").is_some_and(|id| id.is_str(contact))) else {
        return Ok((Vec::new(), wrote));
    };
    let payload = canon_attestation(&Jv::s(contact), &Jv::Arr(list.clone()), msg.get("updatedAt").unwrap_or(&Jv::Null))?;
    let chain = cert::Query::Chain {
        stored: false,
        sender: Some(Jv::s(contact)),
        identity: anchor.get("publicKeyJwk").cloned(),
        account: Some(key.clone()),
        cert: anchor.get("accountKeyCert").cloned(),
        payload: Jv::s(&payload),
        sig: msg.get("rosterAttestation").cloned(),
    };
    if !holds(cert::query(lineage, cx, chain)) {
        return Ok((Vec::new(), wrote));
    }
    let mut proven = vec![contact.to_string()];
    for d in &list {
        let Some(Jv::Str(id)) = d.get("deviceId") else { continue };
        let id = crate::jsv::jv::lossy(id);
        if id == contact {
            continue;
        }
        let q = cert::Query::Certificate {
            actor: false,
            device_id: d.get("deviceId").cloned(),
            identity: d.get("publicKeyJwk").cloned(),
            account: Some(key.clone()),
            cert: d.get("accountKeyCert").cloned(),
            lineage: None,
        };
        if holds(cert::query(lineage, cx, q)) {
            proven.push(id);
        }
    }
    Ok((proven, wrote))
}

pub fn act(lineage: &Lineage, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    match a {
        Action::Attest { contact, msg } => {
            let (ids, wrote) = attest(lineage, cx, &contact, &msg)?;
            Ok((json!(ids), wrote))
        }
    }
}

// ── the checks of a received roster (6147cs) ────────────────────────────────

fn devices_of(msg: &Jv) -> Jv {
    msg.get("devices").cloned().unwrap_or(Jv::Null)
}

fn updated_at_of(msg: &Jv) -> Jv {
    msg.get("updatedAt").cloned().unwrap_or(Jv::Null)
}

/// `msg.devices.find((d) => d?.deviceId === id)`.
fn entry_of<'a>(devices: &'a Jv, id: &Jv) -> Option<&'a Jv> {
    let Jv::Arr(a) = devices else { return None };
    a.iter().find(|d| d.get("deviceId").is_some_and(|x| x.strict_eq(id)))
}

/// `verifyAnyIdentitySignature` that answers false where the web caught a throw.
fn sig_ok(jwk: Option<&Jv>, sig: Option<&Jv>, data: &str) -> bool {
    match jwk {
        Some(j) if j.truthy() => cert::signature_holds(j, sig, data),
        _ => false,
    }
}

/// The live chain (`verifyAccountKeyChain`).
#[allow(clippy::too_many_arguments)]
fn live_chain(lineage: &Lineage, cx: &Context, sender: &str, identity: Option<&Jv>, account: Option<&Jv>, cert_v: Option<&Jv>, payload: &str, sig: Option<&Jv>) -> bool {
    holds(cert::query(lineage, cx, cert::Query::Chain {
        stored: false,
        sender: Some(Jv::s(sender)),
        identity: identity.cloned(),
        account: account.cloned(),
        cert: cert_v.cloned(),
        payload: Jv::s(payload),
        sig: sig.cloned(),
    }))
}

/// TS `verifyIncoming`.
fn incoming(msg: &Jv) -> Result<(bool, bool), CoreError> {
    let canonical = canon_roster(&devices_of(msg), &updated_at_of(msg))?;
    let devices = devices_of(msg);
    let mut device_ok = false;
    if truthy(msg.get("signature")) {
        let sender = msg.get("senderDeviceId").cloned().unwrap_or(Jv::Null);
        if let Some(e) = entry_of(&devices, &sender) {
            device_ok = sig_ok(e.get("publicKeyJwk"), msg.get("signature"), &canonical);
        }
    }
    let account_ok = truthy(msg.get("accountKeyJwk"))
        && truthy(msg.get("accountSignature"))
        && sig_ok(msg.get("accountKeyJwk"), msg.get("accountSignature"), &canonical);
    Ok((device_ok || account_ok, account_ok))
}

/// TS `verifyProfiles`.
fn profiles(msg: &Jv, trusted: bool) -> Result<bool, CoreError> {
    let canonical = canon_profiles(&devices_of(msg))?;
    if canonical == r#"{"profiles":[]}"# || !truthy(msg.get("profileSignature")) {
        return Ok(false);
    }
    if trusted && truthy(msg.get("accountKeyJwk")) && sig_ok(msg.get("accountKeyJwk"), msg.get("profileSignature"), &canonical) {
        return Ok(true);
    }
    let sender = msg.get("senderDeviceId").cloned().unwrap_or(Jv::Null);
    let devices = devices_of(msg);
    let Some(e) = entry_of(&devices, &sender) else { return Ok(false) };
    Ok(sig_ok(e.get("publicKeyJwk"), msg.get("profileSignature"), &canonical))
}

/// TS `learnAccountKeyFromRoster`: what to bind, if anything.
fn learn(lineage: &Lineage, cx: &Context, contact: &str, msg: &Jv, stored: Option<&Jv>) -> Result<Value, CoreError> {
    if !truthy(msg.get("accountKeyJwk")) || !truthy(msg.get("accountSignature")) || truthy(stored) {
        return Ok(Value::Null);
    }
    let devices = devices_of(msg);
    let Some(anchor) = entry_of(&devices, &Jv::s(contact)) else { return Ok(Value::Null) };
    if !truthy(anchor.get("publicKeyJwk")) {
        return Ok(Value::Null);
    }
    let cert_v = match anchor.get("accountKeyCert") {
        None | Some(Jv::Null) => msg.get("accountKeyCert"),
        c => c,
    };
    let payload = canon_roster(&devices, &updated_at_of(msg))?;
    let valid = live_chain(lineage, cx, contact, anchor.get("publicKeyJwk"), msg.get("accountKeyJwk"), cert_v, &payload, msg.get("accountSignature"));
    if !valid || !truthy(cert_v) || lineage.contested(cx, msg.get("accountKeyJwk"), msg.get("accountKeyLineage")) {
        return Ok(Value::Null);
    }
    Ok(json!({
        "jwk": msg.get("accountKeyJwk").map(Jv::text).unwrap_or_default(),
        "cert": cert_v.map(Jv::text).unwrap_or_default(),
    }))
}

/// TS `accountKeyPinnedFor` with the stored key given.
fn pinned(lineage: &Lineage, cx: &Context, key: Option<&Jv>, carried: Option<&Jv>, stored: Option<&Jv>) -> bool {
    let (Some(key), Some(stored)) = (key.filter(|k| k.truthy()), stored.filter(|s| s.truthy())) else { return false };
    let pin = match lineage.query(cx, lineage::Query::Fingerprint { jwk: Some(stored.clone()) }) {
        Ok(Value::String(s)) => s,
        _ => return false,
    };
    let verdict = lineage.query(cx, lineage::Query::Judge { pin, candidate: Some(key.clone()), extra: carried.cloned() });
    matches!(verdict, Ok(Value::String(v)) if v == "same" || v == "successor")
}

/// The guardian line (834o).
fn guardian(lineage: &Lineage, cx: &Context, contact: &str, msg: &Jv) -> Result<bool, CoreError> {
    if !msg.get("senderDeviceId").is_some_and(|s| s.is_str(contact)) {
        return Ok(false);
    }
    let devices = devices_of(msg);
    let entry = entry_of(&devices, &Jv::s(contact));
    let payload = canon_roster(&devices, &updated_at_of(msg))?;
    Ok(live_chain(lineage, cx, contact, entry.and_then(|e| e.get("publicKeyJwk")), msg.get("accountKeyJwk"), msg.get("accountKeyCert"), &payload, msg.get("accountSignature")))
}

pub fn query(lineage: &Lineage, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Incoming { msg } => {
            let (ok, trusted) = incoming(&msg)?;
            json!({ "ok": ok, "accountKeyTrusted": trusted })
        }
        Query::Profiles { msg, trusted } => json!(profiles(&msg, trusted)?),
        Query::Learn { contact, msg, stored } => learn(lineage, cx, &contact, &msg, stored.as_ref())?,
        Query::Pinned { key, lineage: carried, stored } => json!(pinned(lineage, cx, key.as_ref(), carried.as_ref(), stored.as_ref())),
        Query::Guardian { contact, msg } => json!(guardian(lineage, cx, &contact, &msg)?),
        Query::Kept { devices, with_profiles } => {
            let now = cx.clock.now();
            let mut out = Vec::new();
            if let Jv::Arr(list) = &devices {
                for d in list.iter().filter(|d| d.truthy()) {
                    let Some(entry) = super::rosters::kept(d, with_profiles, now) else { continue };
                    let (Some(id), Some(jwk)) = (d.get("deviceId"), d.get("publicKeyJwk")) else { continue };
                    if cert::self_certifying(id, jwk) {
                        out.push(entry.text());
                    }
                }
            }
            json!(out)
        }
    })
}
