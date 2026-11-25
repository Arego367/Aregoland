//! The house cloud's key and rights rules (5201f, card 10) against the web
//! app's vectors (house-cloud-rights.json; writer
//! `scripts/native-shared/vectors/house-cloud-rights.ts`, written before the
//! five files asked these rules of the core). The rig knows the run's house
//! (its folders, which are restricted, which keys lie cached) and asks each
//! rule; what the web did must follow from the core's answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-cloud-rights.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, part: &str, q: Value) -> Value {
    m.query(Card::Cloud, json!({ part: q })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

fn step<'a>(v: &'a Value, name: &str) -> &'a Value {
    v["steps"].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no step {name}"))
}

fn ret(s: &Value) -> Value {
    s["ret"].as_str().map(|r| serde_json::from_str(r).unwrap()).unwrap_or(Value::Null)
}

fn sent_to(s: &Value) -> Vec<String> {
    s["sends"].as_array().unwrap().iter().map(|x| x[0].as_str().unwrap().to_string()).collect()
}

#[test]
fn which_key_seals_an_upload() {
    let v = vectors();
    let m = rig();
    // name → (chain nearest first: id, restricted, key cached), what sealed it.
    let cases: [(&str, Vec<(&str, bool, bool)>, &str); 7] = [
        ("a restricted folder seals with its key", vec![("fo-lock", true, true)], "lock"),
        ("its subfolder seals with the restricted key", vec![("fo-lock-sub", false, false), ("fo-lock", true, true)], "lock"),
        ("a restricted folder without its key refuses", vec![("fo-lock-2", true, false)], "error"),
        ("an open subfolder takes its folder's key", vec![("fo-open-sub", false, false), ("fo-open", false, true)], "open"),
        ("no key and no signing key refuses", vec![("fo-bare", false, false)], "fallback"),
        ("no key: a fresh one, shared with the members", vec![("fo-bare", false, false)], "fallback"),
        ("then the fresh key is the cached one", vec![("fo-bare", false, true)], "bare"),
    ];
    for (name, chain, want) in cases {
        let s = step(&v, name);
        let chain: Vec<Value> = chain.iter().map(|(id, r, k)| json!({ "id": id, "restricted": r, "hasKey": k })).collect();
        let pick = ask(&m, "houseCrypto", json!({ "q": "uploadPick", "chain": Value::Array(chain).to_string() }));
        let web = ret(s);
        match want {
            "error" => {
                assert_eq!(pick["error"], json!("space_cloud_folder_key_missing"), "{name}");
                assert_eq!(web["throws"], pick["error"], "{name}");
            }
            "fallback" => {
                assert_eq!(pick, json!({ "folder": null, "error": null }), "{name}");
                let can = name.contains("fresh");
                let fb = ask(&m, "houseCrypto", json!({ "q": "uploadFallback", "mls": false, "canDistribute": can }));
                if can {
                    assert_eq!(fb, json!("mint"), "{name}");
                    assert_eq!(web["sealedWith"], json!("fresh"), "{name}");
                } else {
                    assert_eq!(fb, json!("signing_key_required"), "{name}");
                    assert_eq!(web["throws"], fb, "{name}");
                }
            }
            folder => {
                let id: String = serde_json::from_str(pick["folder"].as_str().unwrap()).unwrap();
                assert!(id.ends_with(folder) || (folder == "bare" && id == "fo-bare"), "{name}: {id}");
                assert!(web["folderKeyId"].is_string(), "{name}");
            }
        }
    }
    assert_eq!(ask(&m, "houseCrypto", json!({ "q": "uploadFallback", "mls": true, "canDistribute": false })), json!("mls"));
}

#[test]
fn names_bodies_and_the_exporter() {
    let v = vectors();
    let m = rig();
    assert_eq!(ask(&m, "houseCrypto", json!({ "q": "sealedNameOk", "length": 27 })), json!(false));
    assert_eq!(ret(step(&v, "a sealed name too small"))["throws"], json!("space_cloud_crypto_name_too_small"));
    assert_eq!(ask(&m, "houseCrypto", json!({ "q": "sealedNameOk", "length": 28 })), json!(true));
    let matches = |expected: Value, actual: &str| ask(&m, "houseCrypto", json!({ "q": "contentMatches", "expected": expected, "actual": actual }));
    assert_eq!(matches(Value::Null, "x"), json!(true));
    assert!(ret(step(&v, "a legacy body without a hash opens"))["size"].is_number());
    assert_eq!(matches(json!(format!("\"{}\"", "ab".repeat(32))), "cd"), json!(false));
    assert_eq!(ret(step(&v, "a legacy body with another hash is refused"))["throws"], json!("space_cloud_crypto_content_not_this_file"));
    let info = ask(&m, "houseCrypto", json!({ "q": "exporterInfo", "spaceId": "sp-1", "epoch": 7, "suite": "MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519" }));
    assert_eq!(info, json!({ "label": "aregoland/space-cloud/file-key/v1", "context": "space=sp-1|epoch=7" }));
    let bad = ask(&m, "houseCrypto", json!({ "q": "exporterInfo", "spaceId": "sp-1", "epoch": 7, "suite": "MLS_256" }));
    assert_eq!(bad, json!({ "error": "space_cloud_crypto_unknown_ciphersuite" }));
}

#[test]
fn authority_targets_and_the_answers() {
    let v = vectors();
    let m = rig();
    let house = v["houses"][0].to_string();
    for row in ret(step(&v, "folder key authority")).as_array().unwrap() {
        let (who, web) = (&row[0], &row[1]);
        if who == "unknown house" {
            assert_eq!(ask(&m, "houseKeys", json!({ "q": "keyAuthority", "deviceId": v["founder"] })), json!(false));
            assert_eq!(web, &json!(false));
            continue;
        }
        let got = ask(&m, "houseKeys", json!({ "q": "keyAuthority", "space": house, "deviceId": who }));
        assert_eq!(&got, web, "authority of {who}");
    }
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "adminDevices", "space": house })), json!([v["admin"]]));
    assert!(sent_to(step(&v, "a member asks for its keys")).contains(&v["admin"].as_str().unwrap().to_string()));
    // The throttle, step by step: answered, at once not, 29.999 s not, 30 s answered.
    let mut last: Option<i64> = None;
    for name in ["the admin asks the founder", "the admin asks again at once: not answered", "29.999 seconds later: not answered", "30 seconds later: answered"] {
        let s = step(&v, name);
        let now = s["now"].as_i64().unwrap();
        let mut q = json!({ "q": "throttle", "now": now, "size": 1 });
        if let Some(l) = last {
            q["last"] = json!(l);
        }
        let gate = ask(&m, "houseKeys", q);
        let answered = !s["sends"].as_array().unwrap().is_empty();
        assert_eq!(gate["answer"], json!(answered), "{name}");
        if answered {
            last = Some(now);
        }
    }
    for (name, requester) in [("the server asks", "aregoland"), ("this device asks itself", v["founder"].as_str().unwrap())] {
        assert_eq!(ask(&m, "houseKeys", json!({ "q": "answerable", "requester": requester, "me": v["founder"] })), json!(false), "{name}");
        assert!(sent_to(step(&v, name)).is_empty());
    }
    let (a, c) = (ask(&m, "houseKeys", json!({ "q": "throttle", "now": 100_000, "size": 501 })), ask(&m, "houseKeys", json!({ "q": "throttle", "now": 100_000, "size": 500 })));
    assert_eq!((a["clear"].clone(), c["clear"].clone()), (json!(true), json!(false)), "the memory is wiped past 500");
    // A redistribution's outcome.
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "outcome", "noKey": true, "failed": true })), json!("noKey"));
    assert_eq!(ret(step(&v, "a redistribution to a device whose key is not known"))["skippedNoKey"], json!(true));
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "outcome", "noKey": false, "failed": false })), json!("delivered"));
    assert!(ret(step(&v, "a redistribution to the admin"))["folderIds"].as_array().unwrap().contains(&json!("__space-names__")));
    assert_eq!(ask(&m, "houseKeys", json!({ "q": "nameKey", "folderId": "__space-names__" })), json!(true));
}

#[test]
fn delegation_secrets_and_policies() {
    let v = vectors();
    let m = rig();
    let house = v["houses"][0].to_string();
    let target = |space: &str, me: &Value| ask(&m, "houseKeys", json!({ "q": "delegationTarget", "space": space, "me": me }));
    assert_eq!(target(&house, &v["member"]), v["founder"]);
    assert!(sent_to(step(&v, "a member asks the founder for its grant")).contains(&v["founder"].as_str().unwrap().to_string()));
    assert_eq!(target(&v["houses"][1].to_string(), &v["member"]), Value::Null);
    assert!(sent_to(step(&v, "in a house of the server: no ask")).is_empty());
    assert_eq!(target(&house, &v["founderSecond"]), Value::Null);
    assert!(sent_to(step(&v, "the founder's second device: no ask")).is_empty());
    assert_eq!(ask(&m, "houseSecrets", json!({ "q": "secretRequest", "founderId": v["founder"], "me": v["founder"] })), json!(false));
    assert!(sent_to(step(&v, "the founder: no ask for secrets")).is_empty());
    let s = step(&v, "stale bridges are told");
    let stale: Vec<String> = serde_json::from_value(ret(s)).unwrap();
    let targets = ask(&m, "houseSecrets", json!({ "q": "staleTargets", "stale": stale, "me": v["founder"] }));
    let mut sent = sent_to(s);
    sent.dedup();
    assert_eq!(targets, json!(sent));
    for (pf, f, retired, want) in [("dev-a", "dev-a", false, false), ("dev-a", "dev-a", true, true), ("dev-old", "dev-a", false, true)] {
        assert_eq!(ask(&m, "houseKeys", json!({ "q": "resignPolicy", "policyFounder": pf, "founderId": f, "retired": retired })), json!(want));
    }
}
