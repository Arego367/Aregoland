//! House cloud, slice c, against the web app's vectors
//! (house-download-grants.json, 4015c; writer
//! `scripts/native-shared/vectors/house-download-grants.ts`, written before the
//! web ran them on the core). Every case replays through the JSON face on the
//! stores the web started from: the signature checks are asked of the core's
//! own account card (card 2); this device's signer, certificate and account
//! key come from what the web read of the device, the signatures from the
//! strings it signed, the wrapped key from the grant it sent (or the string
//! it signed), card 10's records from the seeded index; the lineage judges
//! answer as the web's empty lineage did. The answer, the four pots after,
//! the packets sent and the screen's events are the web's.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const STORES: [(&str, &LocalKey); 5] = [
    ("aregoland_spaces", &keys::AREGOLAND_SPACES),
    ("aregoland_space_download_keys", &keys::AREGOLAND_SPACE_DOWNLOAD_KEYS),
    ("aregoland_space_download_grants", &keys::AREGOLAND_SPACE_DOWNLOAD_GRANTS),
    ("aregoland_space_download_entitlements", &keys::AREGOLAND_SPACE_DOWNLOAD_ENTITLEMENTS),
    ("aregoland_space_download_account_keys", &keys::AREGOLAND_SPACE_DOWNLOAD_ACCOUNT_KEYS),
];
const WRITERS: [&str; 5] = ["storeDownloadEntryKey", "forgetDownloadEntry", "grantDownloadAccess", "revokeDownloadAccess", "applyIncomingSpaceDownloadGrant"];
const WITH_ME: [&str; 3] = ["distributeDownloadEntitlements", "requestDownloadEntitlements", "applyIncomingSpaceDownloadGrant"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-download-grants.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

/// The wrapped key the web made for `key_id` and `account`: from the grant it sent, else the string it signed.
fn wrapped(c: &Value, key_id: &Value, account: &Value) -> Value {
    for s in c["sends"].as_array().unwrap() {
        let e = &s[1]["entitlement"];
        if &e["key_id"] == key_id && &e["account_id"] == account {
            return e["wrapped_key"].clone();
        }
    }
    for s in c["signed"].as_array().unwrap() {
        let t = s[0].as_str().unwrap();
        if !t.starts_with("space-download-grant") || !t.contains(account.as_str().unwrap()) {
            continue;
        }
        let parts: Vec<&str> = t.split('|').collect();
        if let Some(i) = parts.iter().position(|p| Some(*p) == key_id.as_str()) {
            return json!(parts[i + 1]);
        }
    }
    panic!("{}: the web never wrapped {key_id} for {account}", c["name"]);
}

fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    let chain = |stored: bool| {
        let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
        q.insert("q".into(), json!("chain"));
        q.insert("stored".into(), json!(stored));
        account.query(Card::Account, json!({ "cert": q })).unwrap()
    };
    match need["fn"].as_str().unwrap() {
        "chain" => chain(true),
        "requestChain" => chain(false),
        "dateParse" => match parse_iso(parsed(&a[0]).as_str().unwrap_or("")) {
            Some(ms) => json!(ms as f64),
            None => Value::Null,
        },
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "myAccount" | "requestAccount" => c["device"]["account"].clone(),
        "ownAccount" => json!(!c["device"]["account"].is_null()),
        "ownKey" => json!(parsed(&a[0]) == c["device"]["accountId"]),
        "lineage" => json!([]),
        "unusable" | "successor" => json!(false),
        "absorb" => Value::Null,
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        "wrap" => wrapped(c, &parsed(&a[0]), &parsed(&a[2])),
        "unwrap" => parsed(&c["ret"]),
        "record" => {
            let (kind, id) = (parsed(&a[0]), parsed(&a[1]));
            assert_eq!(kind, json!("download"), "{name}: asked for a {kind}");
            let list: Value = c["seed"]["aregoland_space_index_downloads"].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(json!([]));
            list.as_array().unwrap().iter().find(|r| r["id"] == id).map_or(Value::Null, |r| json!(r.to_string()))
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

#[test]
fn house_download_grants_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 70, "house-download-grants.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, key) in STORES {
            if let Some(v) = c["seed"].get(k).and_then(Value::as_str) {
                store.put(key, v.as_bytes()).unwrap();
            }
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        if WITH_ME.contains(&fun) {
            args.insert("me".into(), json!(c["device"]["me"].to_string()));
        }
        args.insert("clock".into(), json!(now.to_string()));
        let mut answers = Map::new();
        let mut rounds = 0;
        let out = loop {
            rounds += 1;
            assert!(rounds < 200, "{name}: still asking");
            let mut q = args.clone();
            q.insert("q".into(), json!(fun));
            q.insert("answers".into(), Value::Object(answers.clone()));
            match m.query(Card::House, json!({ "roles": q })) {
                Ok(v) if v.get("need").is_some() => {
                    for n in v["need"].as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                        answers.insert(k, answer(&account, c, n));
                    }
                }
                Ok(_) if WRITERS.contains(&fun) => {
                    let mut q = args.clone();
                    q.insert("op".into(), json!(fun));
                    q.insert("answers".into(), Value::Object(answers));
                    break m.act(Card::House, json!({ "roles": q }));
                }
                other => break other,
            }
        };
        let out: Value = match out {
            Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => {
                assert_eq!(c["ret"], json!("throws TypeError"), "{name}: threw");
                continue;
            }
            Err(e) => panic!("{name}: {e:?}"),
        };
        // `storeDownloadEntryKey` throws where the core answers `false`.
        let ret = match (fun, out.get("ret")) {
            ("storeDownloadEntryKey", Some(Value::Bool(true))) => Value::Null,
            ("storeDownloadEntryKey", Some(Value::Bool(false))) => json!("throws DownloadKeyNotStoredError"),
            (_, None) => Value::Null,
            (_, Some(v)) => json!(v.to_string()),
        };
        let want = match &c["ret"] {
            Value::String(t) if !t.starts_with("throws") => json!(serde_json::from_str::<Value>(t).unwrap().to_string()),
            other => other.clone(),
        };
        assert_eq!(ret, want, "{name}: answer");
        assert_eq!(out["events"].as_f64().unwrap(), c["events"].as_f64().unwrap(), "{name}: events");
        let sent: Vec<Value> = out["send"].as_array().unwrap().iter().map(|s| json!([s[0], s[1]])).collect();
        assert_eq!(Value::Array(sent), c["sends"], "{name}: sends");
        for (k, key) in &STORES[1..] {
            let held = store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][*k].as_str(), "{name}: {k}");
        }
    }
}
