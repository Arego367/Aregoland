//! Attacks on the house cloud's key and rights rules (5201f, card 10): what a
//! lost key of a restricted folder, a bent chain, a member posing as an
//! authority, a flood of catch-up requests, a stale-bridge list naming this
//! device and a bent suite get from the core.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, part: &str, q: Value) -> Value {
    m.query(Card::Cloud, json!({ part: q })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

fn house() -> String {
    json!({ "id": "sp", "founderId": "dev-f", "members": [
        { "deviceId": "dev-f", "role": "founder", "memberDevices": { "devices": [{ "deviceId": "dev-f2" }] } },
        { "deviceId": "dev-a", "roles": ["admin"] },
        { "deviceId": "dev-m", "role": "member", "roles": ["Admin", "admin "] },
        { "deviceId": "dev-x", "role": "admin", "roles": ["trainer"] },
    ] }).to_string()
}

#[test]
fn a_restricted_folder_never_falls_back_to_an_open_key() {
    let m = rig();
    let pick = |chain: Value| ask(&m, "houseCrypto", json!({ "q": "uploadPick", "chain": chain.to_string() }));
    // The restricted ancestor lost its key while the subfolder holds one: refused, not sealed with the subfolder's.
    let got = pick(json!([{ "id": "sub", "restricted": false, "hasKey": true }, { "id": "lock", "restricted": true, "hasKey": false }]));
    assert_eq!(got["error"], json!("space_cloud_folder_key_missing"));
    // The nearest restricted folder wins over a farther one.
    let got = pick(json!([{ "id": "a", "restricted": true, "hasKey": true }, { "id": "b", "restricted": true, "hasKey": true }]));
    assert_eq!(got["folder"], json!("\"a\""));
    // A bent chain entry (a text flag) counts as JavaScript reads it; no chain at all picks nothing.
    assert_eq!(pick(json!([{ "id": "c", "restricted": "", "hasKey": "yes" }]))["folder"], json!("\"c\""));
    assert_eq!(pick(json!([])), json!({ "folder": null, "error": null }));
    assert_eq!(ask(&m, "houseCrypto", json!({ "q": "uploadFallback", "mls": false, "canDistribute": false })), json!("signing_key_required"), "never plaintext");
}

#[test]
fn a_member_cannot_pose_as_an_authority() {
    let m = rig();
    let auth = |d: &str| ask(&m, "houseKeys", json!({ "q": "keyAuthority", "space": house(), "deviceId": d }));
    assert_eq!(auth("dev-f2"), json!(true), "a founder sibling");
    assert_eq!(auth("dev-a"), json!(true));
    assert_eq!(auth("dev-m"), json!(false), "\"Admin\" and \"admin \" are other roles");
    assert_eq!(auth("dev-x"), json!(false), "roles win over role");
    assert_eq!(auth(""), json!(false));
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "keyAuthority", "space": "\"sp\"", "deviceId": "dev-f" })), json!(false), "no house record");
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "adminDevices", "space": house() })), json!(["dev-a"]));
}

#[test]
fn a_flood_of_requests_is_answered_once_in_thirty_seconds() {
    let m = rig();
    let gate = |last: Option<f64>, now: f64, size: f64| {
        let mut q = json!({ "q": "throttle", "now": now, "size": size });
        if let Some(l) = last {
            q["last"] = json!(l);
        }
        ask(&m, "houseKeys", q)
    };
    assert_eq!(gate(Some(1_000.0), 30_999.0, 1.0)["answer"], json!(false));
    assert_eq!(gate(Some(1_000.0), 31_000.0, 1.0)["answer"], json!(true));
    assert_eq!(gate(Some(50_000.0), 10_000.0, 1.0)["answer"], json!(false), "a last answer in the future holds back");
    assert_eq!(gate(None, 10.0, 1.0)["answer"], json!(false), "a clock near zero is inside the first window");
    assert_eq!(gate(None, 1e12, 9999.0), json!({ "answer": true, "clear": true }));
    for r in ["", "aregoland", "dev-me"] {
        assert_eq!(ask(&m, "houseKeys", json!({ "q": "answerable", "requester": r, "me": "dev-me" })), json!(false), "{r:?}");
    }
}

#[test]
fn no_removal_or_ask_goes_to_this_device_or_the_server() {
    let m = rig();
    let t = ask(&m, "houseSecrets", json!({ "q": "staleTargets", "stale": ["dev-me", "aregoland", "dev-b", "dev-b"], "me": "dev-me" }));
    assert_eq!(t, json!(["dev-b", "dev-b"]), "each stale entry as listed, minus this device and the server");
    let target = |space: String, me: &str| ask(&m, "houseKeys", json!({ "q": "delegationTarget", "space": space, "me": me }));
    assert_eq!(target(house(), "dev-f2"), Value::Null, "a founder sibling asks nobody");
    assert_eq!(target(house(), ""), Value::Null);
    assert_eq!(target(json!({ "id": "sp", "founderId": "aregoland", "members": [] }).to_string(), "dev-m"), Value::Null);
    assert_eq!(ask(&m, "houseSecrets", json!({ "q": "secretRequest", "founderId": "", "me": "dev-m" })), json!(false));
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "resignPolicy", "policyFounder": "", "founderId": "dev-f", "retired": false })), json!(true), "a policy naming no founder is signed anew");
}

#[test]
fn only_the_known_suite_derives_a_key() {
    let m = rig();
    for suite in ["", "mls_128_dhkemx25519_aes128gcm_sha256_ed25519", "MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519 "] {
        let got = ask(&m, "houseCrypto", json!({ "q": "exporterInfo", "spaceId": "sp", "epoch": 1, "suite": suite }));
        assert_eq!(got, json!({ "error": "space_cloud_crypto_unknown_ciphersuite" }), "{suite:?}");
    }
    let ctx = ask(&m, "houseCrypto", json!({ "q": "exporterInfo", "spaceId": "sp|epoch=9", "epoch": 1, "suite": "MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519" }));
    assert_eq!(ctx["context"], json!("space=sp|epoch=9|epoch=1"), "the context is built as the web built it");
    assert_eq!(ask(&m, "houseCrypto", json!({ "q": "sealedNameOk", "length": -1 })), json!(false));
    assert_eq!(ask(&m, "houseCrypto", json!({ "q": "contentMatches", "expected": "\"aa\"", "actual": "AA" })), json!(false), "hex compares exactly");
}
