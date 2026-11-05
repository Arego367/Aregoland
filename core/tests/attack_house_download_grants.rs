//! Attacks on the entitlements to bound download entries (4015c,
//! `core/src/cards/house/download_grants.rs`). Grants and requests travel over
//! the house line from any member; a member can forward another's request
//! under his own device, forge or replay a grant, send one meant for another
//! account or another house, and flood the pots. The issuer's keys and
//! ledger exist only on his device: a read error must never wipe them. The
//! fixtures are the web's own (the vector file: a real request, a real grant,
//! real keys), changed the way an attacker would.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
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


/// Runs one (changed) case of the vector file: `(answer, the four pots after)`.
fn run(c: &Value) -> (Value, Map<String, Value>) {
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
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
    let out = loop {
        let mut q = args.clone();
        q.insert("q".into(), json!(fun));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    answers.insert(n["key"].as_str().unwrap().to_string(), answer(&account, c, n));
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
    let out: Value = serde_json::from_str(out.unwrap().as_str().unwrap()).unwrap();
    let mut pots = Map::new();
    for (k, key) in &STORES[1..] {
        pots.insert((*k).to_string(), store.get(key).unwrap().map(|b| json!(String::from_utf8(b).unwrap())).unwrap_or(Value::Null));
    }
    (out, pots)
}

fn case(doc: &Value, name: &str) -> Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}")).clone()
}

fn arg(c: &Value, k: &str) -> Value {
    parsed(&c["args"][k])
}

fn set_arg(c: &mut Value, k: &str, v: &Value) {
    c["args"][k] = json!(v.to_string());
}

fn rows(pots: &Map<String, Value>, k: &str) -> Vec<Value> {
    pots[k].as_str().map(|t| serde_json::from_str::<Vec<Value>>(t).unwrap()).unwrap_or_default()
}

#[test]
fn only_the_asker_of_his_own_account_is_answered() {
    let doc = vectors();
    let real = case(&doc, "answer: the founder answers a member's request");
    let (out, pots) = run(&real);
    assert_eq!(out["send"].as_array().unwrap().len(), 1, "the real request is answered");
    assert_eq!(rows(&pots, "aregoland_space_download_account_keys").len(), 2);
    let msg = arg(&real, "message");
    // The member's request forwarded under another member's device.
    let mut c = real.clone();
    let env = json!({ "spaceId": msg["space_id"], "senderDeviceId": doc["people"]["N"]["id"] });
    set_arg(&mut c, "envelope", &env);
    let (out, pots) = run(&c);
    assert!(out["send"].as_array().unwrap().is_empty());
    assert_eq!(pots["aregoland_space_download_account_keys"], real["seed"]["aregoland_space_download_account_keys"], "nothing learned");
    // Another account id, another key, a moved signature, a stripped certificate.
    for (k, v) in [
        ("account_id", doc["people"]["X"]["accountId"].clone()),
        ("account_public_key_jwk", doc["people"]["X"]["accountJwk"].clone()),
        ("account_signature", json!("AAAA")),
        ("account_key_cert", json!("")),
        ("ts", json!("2026-10-21T12:00:01.000Z")),
    ] {
        let mut forged = msg.clone();
        forged[k] = v;
        let mut c = real.clone();
        set_arg(&mut c, "message", &forged);
        let (out, pots) = run(&c);
        assert!(out["send"].as_array().unwrap().is_empty(), "a forged {k} was answered");
        assert_eq!(pots["aregoland_space_download_grants"], real["seed"]["aregoland_space_download_grants"], "a forged {k} moved the ledger");
    }
}

#[test]
fn the_answer_comes_from_the_ledger_only() {
    let doc = vectors();
    let mut c = case(&doc, "answer: the founder answers a member's request");
    // The member is withdrawn from every entry: a perfect request gets nothing.
    let ledger: Vec<Value> = serde_json::from_str::<Vec<Value>>(c["seed"]["aregoland_space_download_grants"].as_str().unwrap()).unwrap()
        .into_iter().filter(|l| l["memberDeviceId"] != doc["people"]["M"]["id"]).collect();
    c["seed"]["aregoland_space_download_grants"] = json!(Value::Array(ledger.clone()).to_string());
    let (out, pots) = run(&c);
    assert!(out["send"].as_array().unwrap().is_empty());
    assert_eq!(rows(&pots, "aregoland_space_download_grants"), ledger);
    // A member is no issuer: he never answers, whatever the ledger says.
    let (out, _) = run(&case(&doc, "answer: a member does not answer"));
    assert!(out["send"].as_array().unwrap().is_empty());
}

#[test]
fn a_grant_is_held_only_for_my_account_from_my_house() {
    let doc = vectors();
    let real = case(&doc, "take: my grant");
    let (_, pots) = run(&real);
    assert_eq!(rows(&pots, "aregoland_space_download_entitlements").len(), 1, "the real grant is held");
    let msg = arg(&real, "message");
    let mut forged_fields = Vec::new();
    for (k, v) in [("wrapped_key", json!("b3du")), ("account_id", doc["people"]["N"]["accountId"].clone()), ("entry_id", json!("dl-other")), ("expires_at", json!("2099-01-01T00:00:00.000Z"))] {
        let mut m2 = msg.clone();
        m2["entitlement"][k] = v;
        forged_fields.push((k, m2));
    }
    for (k, m2) in forged_fields {
        let mut c = real.clone();
        set_arg(&mut c, "message", &m2);
        let (out, pots) = run(&c);
        assert!(pots["aregoland_space_download_entitlements"].is_null(), "a forged {k} was held");
        assert_eq!(out["events"].as_f64(), Some(0.0));
    }
    // From a stranger, for a neighbour house, under another house's envelope.
    for env in [
        json!({ "spaceId": msg["space_id"], "senderDeviceId": doc["people"]["X"]["id"] }),
        json!({ "spaceId": "space-4015-nebenan", "senderDeviceId": doc["people"]["F"]["id"] }),
        json!({ "spaceId": msg["space_id"], "senderDeviceId": "   " }),
    ] {
        let mut c = real.clone();
        set_arg(&mut c, "envelope", &env);
        let (_, pots) = run(&c);
        assert!(pots["aregoland_space_download_entitlements"].is_null(), "{env}");
    }
}

#[test]
fn a_replayed_older_grant_never_replaces_a_newer() {
    let doc = vectors();
    let c = case(&doc, "take: an older one after a newer");
    let (out, pots) = run(&c);
    assert_eq!(pots["aregoland_space_download_entitlements"], c["seed"]["aregoland_space_download_entitlements"]);
    assert_eq!(out["events"].as_f64(), Some(0.0));
}

#[test]
fn the_issuers_pots_are_never_lost_to_a_read_error() {
    let doc = vectors();
    for name in ["key: an unreadable pot is never overwritten", "key: a pot that is no list"] {
        let c = case(&doc, name);
        let (out, pots) = run(&c);
        assert_eq!(out["ret"], json!(false), "{name}");
        assert_eq!(pots["aregoland_space_download_keys"], c["seed"]["aregoland_space_download_keys"], "{name}");
    }
    let c = case(&doc, "grant: an unreadable ledger is never overwritten");
    let (out, pots) = run(&c);
    assert_eq!(out["ret"], json!(false));
    assert_eq!(pots["aregoland_space_download_grants"], c["seed"]["aregoland_space_download_grants"]);
    // An answer to a request does not write a broken ledger over either.
    let c = case(&doc, "answer: an unreadable ledger");
    let (_, pots) = run(&c);
    assert_eq!(pots["aregoland_space_download_grants"], c["seed"]["aregoland_space_download_grants"]);
}

#[test]
fn floods_stay_bounded() {
    let doc = vectors();
    // 2,000 held and one more: the newest 2,000 stay, mine among them.
    let c = case(&doc, "take: the held pot is capped at 2000");
    let (_, pots) = run(&c);
    let held = rows(&pots, "aregoland_space_download_entitlements");
    assert_eq!(held.len(), 2000);
    assert_eq!(held.last().unwrap()["entry_id"], json!("dl-bound"));
    // A ledger of 20,000 rows of other entries: the answer reads it in bounded time and sends nothing new.
    let mut c = case(&doc, "answer: the founder answers a member's request");
    let mut ledger: Vec<Value> = serde_json::from_str(c["seed"]["aregoland_space_download_grants"].as_str().unwrap()).unwrap();
    for i in 0..20_000 {
        ledger.push(json!({ "spaceId": "space-4015-grants", "entryId": format!("e-{i}"), "memberDeviceId": format!("d-{i}"), "accountId": format!("a-{i}"), "grantedAt": "2026-10-19T12:00:00.000Z", "expiresAt": null }));
    }
    c["seed"]["aregoland_space_download_grants"] = json!(Value::Array(ledger).to_string());
    let t = std::time::Instant::now();
    let (out, _) = run(&c);
    assert_eq!(out["send"].as_array().unwrap().len(), 1);
    assert!(t.elapsed() < std::time::Duration::from_secs(60), "{:?}", t.elapsed());
    // A key pot of junk rows reads as what is left.
    let (out, _) = run(&case(&doc, "key: junk rows"));
    assert_eq!(out["ret"], json!(true));
}
