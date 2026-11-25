//! The house cloud's key and rights rules around its parts (N2, 5201f, card
//! 10 10.54/10.58) — questions of the parts `houseCrypto`, `houseKeys`,
//! `houseSecrets` and `houseProofs`, from the web app's `space-cloud-crypto.ts`,
//! `space-cloud-folder-key-sync.ts`, `space-cloud-delegation-sync.ts`,
//! `space-cloud-folder-secret-sync.ts` and `space-cloud-folder-share-policy.ts`.
//! Vectors: `house-cloud-rights.json`.
//!
//! Here: which key an upload is sealed with (a restricted folder up the chain
//! wins and must have its key, else the nearest folder that has one, else the
//! house's MLS group, else a fresh folder key — only with a signing key); the
//! MLS exporter's label and context and the one known suite; how small a
//! sealed name may be; whether an opened body is this file's (its signed
//! hash). Who distributes folder keys with authority (any founder device, the
//! founder's own member entry, an admin); the defaults of a distribution
//! (now, the distributor, its trust); a redistribution's door (never to the
//! distributor itself); the house's name key needs no forward gate; whom a
//! catch-up asks besides the founder (the admins' devices); who is answered
//! (never nobody, this device or the server) and how often (once in 30
//! seconds per member, the memory wiped past 500); how a recipient's outcome
//! reads (no key before a failed send before delivered). Whom a delegation
//! catch-up asks (the founder, never the server or a founder device itself)
//! and when a grant's receiver is listed as issued; whether a member asks for
//! provider secrets at all and to whom a stale bridge's removal goes; and
//! when a signed folder policy is signed anew. The stores, the keys
//! (IndexedDB, WebCrypto), the sends and the clock stay on the web.

use super::house_secrets::{founder_device, member_has, member_roles};
use super::Obj;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};
use serde_json::{json, Value};

/// The house's own name key (418m): every member gets it, no forward gate.
pub const SPACE_NAME_FOLDER_ID: &str = "__space-names__";
/// The MLS exporter's label for a house cloud file key.
pub const KEY_LABEL: &str = "aregoland/space-cloud/file-key/v1";
/// The one suite the app knows (`DEFAULT_MLS_CIPHERSUITE_NAME`).
pub const KNOWN_SUITE: &str = "MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519";
/// IV and GCM tag: a sealed name is at least this long.
pub const SEALED_MIN: f64 = 12.0 + 16.0;
/// A catch-up request of the same member is answered at most this often.
pub const REQUEST_ANSWER_INTERVAL_MS: f64 = 30.0 * 1000.0;
/// The memory of answered requests is wiped past this size.
pub const ANSWERED_MAX: f64 = 500.0;

fn text(v: Option<&Jv>) -> String {
    v.and_then(Jv::as_str).map(lossy).unwrap_or_default()
}

fn members(space: &Jv) -> Vec<Jv> {
    match space.get("members") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

// ── crypto ──────────────────────────────────────────────────────────────────

/// Which folder's cached key seals an upload: `chain` nearest first, each
/// `{id, restricted, hasKey}`. A restricted folder wins and must have its key.
pub fn upload_pick(chain: &[Jv]) -> Result<Option<Jv>, &'static str> {
    let flag = |f: &Jv, k: &str| f.get(k).is_some_and(Jv::truthy);
    if let Some(r) = chain.iter().find(|f| flag(f, "restricted")) {
        return if flag(r, "hasKey") { Ok(r.get("id").cloned()) } else { Err("space_cloud_folder_key_missing") };
    }
    Ok(chain.iter().find(|f| flag(f, "hasKey")).and_then(|f| f.get("id").cloned()))
}

/// No folder key: the house's MLS group, else a fresh folder key — only with a signing key.
pub fn upload_fallback(mls: bool, can_distribute: bool) -> &'static str {
    if mls {
        "mls"
    } else if can_distribute {
        "mint"
    } else {
        "signing_key_required"
    }
}

/// The MLS exporter's context for a house and epoch (`space=<house>|epoch=<n>`).
pub fn exporter_context(space: &str, epoch: &Jv) -> String {
    format!("space={space}|epoch={}", super::index::js_string(Some(epoch)))
}

// ── folder keys ─────────────────────────────────────────────────────────────

/// `isFolderKeyAuthority`: any founder device, the member entry that holds
/// the founder's id, or a member with the admin role.
pub fn key_authority(space: Option<&Jv>, device: &str) -> Result<bool, CoreError> {
    let Some(space) = space.filter(|s| s.is_obj()) else { return Ok(false) };
    if device.is_empty() {
        return Ok(false);
    }
    // `isFounderSender` (3510ab: the founder's device or one of the founder entry's devices).
    if founder_device(space, device) {
        return Ok(true);
    }
    let Some(member) = members(space).into_iter().find(|m| member_has(m, device)) else { return Ok(false) };
    let founder = text(space.get("founderId"));
    if !founder.is_empty() && member_has(&member, &founder) {
        return Ok(true);
    }
    Ok(member_roles(&member).iter().any(|r| r == "admin"))
}

/// The admins' devices a catch-up asks (their member entry's own device).
pub fn admin_devices(space: &Jv) -> Vec<String> {
    members(space)
        .iter()
        .filter(|m| m.get("deviceId").is_some_and(Jv::truthy) && member_roles(m).iter().any(|r| r == "admin"))
        .map(|m| text(m.get("deviceId")))
        .collect()
}

/// A requester who is answered at all: never nobody, this device or the server.
pub fn answerable(requester: &str, me: &str) -> bool {
    !requester.is_empty() && requester != me && requester != "aregoland"
}

/// The answer throttle: answer when the last answer is 30 s or more ago; the
/// memory is wiped past 500 entries.
pub fn throttle(last: Option<f64>, now: f64, size: f64) -> (bool, bool) {
    let answer = !(now - last.unwrap_or(0.0) < REQUEST_ANSWER_INTERVAL_MS);
    (answer, answer && size > ANSWERED_MAX)
}

/// How a recipient's outcome reads: no key, then a failed send, else delivered.
pub fn outcome(no_key: bool, failed: bool) -> &'static str {
    if no_key {
        "noKey"
    } else if failed {
        "failed"
    } else {
        "delivered"
    }
}

// ── delegation, secrets, policies ───────────────────────────────────────────

/// Whom a delegation catch-up asks: the founder — not when there is none, it
/// is the server, or this device is a founder device itself.
pub fn delegation_target(space: Option<&Jv>, me: &str) -> Result<Option<String>, CoreError> {
    let Some(space) = space.filter(|s| s.is_obj()) else { return Ok(None) };
    let founder = text(space.get("founderId"));
    if me.is_empty() || founder.is_empty() || founder == "aregoland" || founder_device(space, me) {
        return Ok(None);
    }
    Ok(Some(founder))
}

/// Whether a member asks the founder for the provider secrets (a usable
/// manage grant is the web's to load): not without an id or a founder, not
/// the founder's own device.
pub fn secret_request(founder: &str, me: &str) -> bool {
    !me.is_empty() && !founder.is_empty() && founder != me
}

/// A stale bridge's removal goes to every stale device but this one and the server.
pub fn stale_targets(stale: &[String], me: &str) -> Vec<String> {
    stale.iter().filter(|d| d.as_str() != me && d.as_str() != "aregoland").cloned().collect()
}

/// A signed folder policy is signed anew when the founder changed or its key was retired.
pub fn resign(policy_founder: &str, founder: &str, retired: bool) -> bool {
    !(policy_founder == founder && !retired)
}

// ── the questions ───────────────────────────────────────────────────────────

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud: `{k}` is no JSON"))),
    }
}

fn s(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn flag(m: &mut Obj, k: &str) -> bool {
    m.value(k).is_some_and(|v| v.truthy())
}

fn num(m: &mut Obj, k: &str) -> Option<f64> {
    match m.value(k) {
        Some(Jv::Num(n)) => Some(n),
        _ => None,
    }
}

fn house(m: &mut Obj) -> Result<Option<Jv>, CoreError> {
    Ok(jv(m, "space")?.filter(Jv::is_obj))
}

/// The questions of this file; `None` = not one of them (the part answers its own error).
pub(super) fn query(_cx: &Context, q: &str, m: &mut Obj) -> Result<Option<Value>, CoreError> {
    Ok(Some(match q {
        "uploadPick" => {
            let chain = match jv(m, "chain")? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            match upload_pick(&chain) {
                Ok(folder) => json!({ "folder": folder.map(|f| f.text()), "error": null }),
                Err(e) => json!({ "folder": null, "error": e }),
            }
        }
        "uploadFallback" => {
            let (mls, can) = (flag(m, "mls"), flag(m, "canDistribute"));
            Value::String(upload_fallback(mls, can).into())
        }
        "exporterInfo" => {
            let (space, epoch, suite) = (s(m, "spaceId")?, m.value("epoch").unwrap_or(Jv::Null), s(m, "suite")?);
            if suite != KNOWN_SUITE {
                json!({ "error": "space_cloud_crypto_unknown_ciphersuite" })
            } else {
                json!({ "label": KEY_LABEL, "context": exporter_context(&space, &epoch) })
            }
        }
        "sealedNameOk" => Value::Bool(num(m, "length").is_some_and(|l| !(l < SEALED_MIN))),
        "contentMatches" => {
            let (expected, actual) = (jv(m, "expected")?, s(m, "actual")?);
            Value::Bool(match expected {
                None | Some(Jv::Null) => true,
                Some(e) => e.is_str(&actual),
            })
        }
        "keyAuthority" => {
            let (space, device) = (house(m)?, s(m, "deviceId")?);
            Value::Bool(key_authority(space.as_ref(), &device)?)
        }
        "adminDevices" => {
            let space = house(m)?;
            json!(space.map(|sp| admin_devices(&sp)).unwrap_or_default())
        }
        "answerable" => {
            let (requester, me) = (s(m, "requester")?, s(m, "me")?);
            Value::Bool(answerable(&requester, &me))
        }
        "throttle" => {
            let (last, now, size) = (num(m, "last"), num(m, "now").unwrap_or(f64::NAN), num(m, "size").unwrap_or(0.0));
            let (answer, clear) = throttle(last, now, size);
            json!({ "answer": answer, "clear": clear })
        }
        "outcome" => {
            let (no_key, failed) = (flag(m, "noKey"), flag(m, "failed"));
            Value::String(outcome(no_key, failed).into())
        }
        "nameKey" => Value::Bool(s(m, "folderId")? == SPACE_NAME_FOLDER_ID),
        "delegationTarget" => {
            let (space, me) = (house(m)?, s(m, "me")?);
            delegation_target(space.as_ref(), &me)?.map(Value::String).unwrap_or(Value::Null)
        }
        "secretRequest" => {
            let (founder, me) = (s(m, "founderId")?, s(m, "me")?);
            Value::Bool(secret_request(&founder, &me))
        }
        "staleTargets" => {
            let (stale, me) = (m.strings("stale").map_err(bad)?, s(m, "me")?);
            json!(stale_targets(&stale, &me))
        }
        "resignPolicy" => {
            let (pf, f, retired) = (s(m, "policyFounder")?, s(m, "founderId")?, flag(m, "retired"));
            Value::Bool(resign(&pf, &f, retired))
        }
        _ => return Ok(None),
    }))
}
