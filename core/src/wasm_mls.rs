//! The MLS module's face (3901a; CEO 3901n, card 0.134.5): the web app's
//! group operations (`src/app/lib/mls/*` over `src/app/lib/core/mls-core.ts`)
//! as calls over stored bytes — `crate::mls::ops`, one call per operation.
//! Bytes cross as `Uint8Array` in and base64 in the JSON answers; an answer
//! that carries a new state carries what the group looks like now:
//! `{"state", "epoch", "members", "exporterSecret", "ownLeaf"}`.

use serde_json::{json, Value};
use wasm_bindgen::prelude::*;

use crate::crypto::b64;
use crate::mls::{self, ops, Processed};

fn e(s: String) -> JsError {
    JsError::new(&s)
}

fn info_json(i: &ops::Info) -> Value {
    json!({ "epoch": i.epoch, "members": i.members, "exporterSecret": b64(&i.exporter_secret), "ownLeaf": i.own_leaf })
}

fn after_json(a: &ops::After) -> Value {
    let mut v = info_json(&a.info);
    v["state"] = Value::String(b64(&a.state));
    v
}

fn strings(json_list: &str) -> Result<Vec<String>, JsError> {
    serde_json::from_str(json_list).map_err(|_| JsError::new("mls: a list of strings"))
}

/// `[{"public", "private"}]`: `count` fresh key packages of `device_id`.
#[wasm_bindgen]
pub fn mls_key_packages(device_id: &str, count: u32) -> Result<String, JsError> {
    let kps = ops::key_packages(device_id, count as usize).map_err(e)?;
    Ok(Value::Array(kps.iter().map(|k| json!({ "public": b64(&k.public), "private": b64(&k.private) })).collect()).to_string())
}

/// A bag value (core state or ts-mls JSON) beside its public key package, as
/// the private state that joins with it.
#[wasm_bindgen]
pub fn mls_private_open(public: &[u8], bag_value: &str) -> Result<Vec<u8>, JsError> {
    ops::private_open(public, bag_value).map_err(e)
}

/// A stored group state (core or ts-mls): `{"state", "legacy"}`.
#[wasm_bindgen]
pub fn mls_group_open(state: &[u8], space_id: &str) -> Result<String, JsError> {
    let (state, legacy) = ops::group_open(state, space_id).map_err(e)?;
    Ok(json!({ "state": b64(&state), "legacy": legacy }).to_string())
}

#[wasm_bindgen]
pub fn mls_info(state: &[u8], space_id: &str) -> Result<String, JsError> {
    Ok(info_json(&ops::info(state, space_id).map_err(e)?).to_string())
}

#[wasm_bindgen]
pub fn mls_found(private: &[u8], space_id: &str) -> Result<String, JsError> {
    Ok(after_json(&ops::found(private, space_id).map_err(e)?).to_string())
}

#[wasm_bindgen]
pub fn mls_join(private: &[u8], welcome: &[u8], space_id: &str) -> Result<String, JsError> {
    Ok(after_json(&ops::join(private, welcome, space_id).map_err(e)?).to_string())
}

/// `key_packages`: a JSON list of base64 key packages (empty: a key update).
/// Adds `"commit"` and `"welcome"` (or null) to the answer.
#[wasm_bindgen]
pub fn mls_add(state: &[u8], space_id: &str, key_packages: &str) -> Result<String, JsError> {
    let kps = strings(key_packages)?
        .iter()
        .map(|k| crate::crypto::b64_decode(k).map_err(|_| JsError::new("mls: a key package is not base64")))
        .collect::<Result<Vec<_>, _>>()?;
    let a = ops::add(state, space_id, &kps).map_err(e)?;
    let mut v = after_json(&a.after);
    v["commit"] = Value::String(b64(&a.commit));
    v["welcome"] = a.welcome.as_deref().map_or(Value::Null, |w| Value::String(b64(w)));
    Ok(v.to_string())
}

/// `device_ids`: a JSON list. `null` when none of them is in the group; else
/// the answer with `"commit"` and `"removed"`.
#[wasm_bindgen]
pub fn mls_remove(state: &[u8], space_id: &str, device_ids: &str) -> Result<Option<String>, JsError> {
    Ok(ops::remove(state, space_id, &strings(device_ids)?).map_err(e)?.map(|r| {
        let mut v = after_json(&r.after);
        v["commit"] = Value::String(b64(&r.commit));
        v["removed"] = json!(r.removed);
        v.to_string()
    }))
}

/// Adds `"message"` (a private message) to the answer.
#[wasm_bindgen]
pub fn mls_encrypt(state: &[u8], space_id: &str, plaintext: &[u8]) -> Result<String, JsError> {
    let (a, m) = ops::encrypt(state, space_id, plaintext).map_err(e)?;
    let mut v = after_json(&a);
    v["message"] = Value::String(b64(&m));
    Ok(v.to_string())
}

/// `{"kind": "application"|"commit"|"proposal", …}`: an application message
/// with `"sender"` and `"plaintext"` (base64), a commit with `"stillMember"`;
/// `"after"` is the new state, or null when the commit removed this device.
#[wasm_bindgen]
pub fn mls_process(state: &[u8], space_id: &str, message: &[u8]) -> Result<String, JsError> {
    let (a, p) = ops::process(state, space_id, message).map_err(e)?;
    let after = a.as_ref().map_or(Value::Null, after_json);
    Ok(match p {
        Processed::Application { sender, plaintext } => json!({ "kind": "application", "sender": sender, "plaintext": b64(&plaintext), "after": after }),
        Processed::Commit { epoch, still_member } => json!({ "kind": "commit", "epoch": epoch, "stillMember": still_member, "after": after }),
        Processed::Proposal => json!({ "kind": "proposal", "after": after }),
    }
    .to_string())
}

/// `{"groupInfo", "epoch"}` for a member that catches up.
#[wasm_bindgen]
pub fn mls_group_info(state: &[u8], space_id: &str) -> Result<String, JsError> {
    let (gi, epoch) = ops::group_info(state, space_id).map_err(e)?;
    Ok(json!({ "groupInfo": b64(&gi), "epoch": epoch }).to_string())
}

/// `{"kind": "joined", …after, "commit"}`, `{"kind": "selfRemoved"}` or
/// `{"kind": "notAhead"}`.
#[wasm_bindgen]
pub fn mls_resync(state: &[u8], space_id: &str, group_info: &[u8]) -> Result<String, JsError> {
    Ok(match ops::resync(state, space_id, group_info).map_err(e)? {
        ops::Resynced::Joined { after, commit } => {
            let mut v = after_json(&after);
            v["kind"] = json!("joined");
            v["commit"] = Value::String(b64(&commit));
            v
        }
        ops::Resynced::SelfRemoved => json!({ "kind": "selfRemoved" }),
        ops::Resynced::NotAhead => json!({ "kind": "notAhead" }),
    }
    .to_string())
}

/// The device id a key package names, or undefined.
#[wasm_bindgen]
pub fn mls_key_package_identity(key_package: &[u8]) -> Option<String> {
    mls::key_package_identity(key_package)
}

/// MLS-Exporter over a kept exporter secret (the house cloud's file keys).
#[wasm_bindgen]
pub fn mls_exporter(exporter_secret: &[u8], label: &str, context: &[u8], length: u32) -> Result<Vec<u8>, JsError> {
    mls::exporter(exporter_secret, label, context, length as usize).map_err(e)
}

/// The wire format an `MLSMessage` names, or undefined.
#[wasm_bindgen]
pub fn mls_wire_kind(message: &[u8]) -> Option<String> {
    mls::wire_kind(message).map(str::to_string)
}

/// Whether a commit carries an UpdatePath, read with this state's keys (the
/// test mode's removal proof, 3645c).
#[wasm_bindgen]
pub fn mls_commit_has_path(state: &[u8], space_id: &str, commit: &[u8]) -> Result<bool, JsError> {
    ops::commit_has_path(state, space_id, commit).map_err(e)
}
