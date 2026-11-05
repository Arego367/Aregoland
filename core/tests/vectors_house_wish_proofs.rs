//! The house's Wünsche, slice a, against the web app's vectors
//! (house-wish-proofs.json, 4016a; writer
//! `scripts/native-shared/vectors/house-wish-proofs.ts`, written before the
//! web ran them on the core). Every case replays through the JSON face: the
//! account-key chain is asked of the core's own account card (card 2), the
//! proofs this device signs are answered from what the web read of the device
//! and the strings it signed — and the answer is the web's, byte for byte. A
//! check that holds answers the record's own `writeProof` (the adapter does
//! that with the core's `true`).

use std::sync::Arc;

use aregoland_core::js::parse_iso;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-proofs.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    match need["fn"].as_str().unwrap() {
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "dateParse" => match parse_iso(parsed(&a[0]).as_str().unwrap_or("")) {
            Some(ms) => json!(ms as f64),
            None => Value::Null,
        },
        "signer" => c["device"]["signer"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

/// The web's answer to a check that holds: the record's `writeProof`, as JSON
/// text — compared as a value, then the web's own text.
fn own_proof(c: &Value) -> Value {
    let rec = parsed(&c["args"]["record"]);
    if c["ret"].is_string() && parsed(&c["ret"]) == rec["writeProof"] {
        c["ret"].clone()
    } else {
        json!(format!("the record's proof {}", rec["writeProof"]))
    }
}

/// One case through the core's `roles` part; the answer as the web wrote it.
pub fn replay(account: &AppModel, c: &Value) -> Value {
    let name = c["name"].as_str().unwrap();
    let fun = c["fn"].as_str().unwrap();
    let now = c["now"].as_f64().unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
    let args: Map<String, Value> = c["args"].as_object().unwrap().clone();
    let mut answers = Map::new();
    let mut rounds = 0;
    let out = loop {
        rounds += 1;
        assert!(rounds < 100, "{name}: still asking");
        let mut q = args.clone();
        q.insert("q".into(), json!(fun));
        q.insert("clock".into(), json!(now.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                    answers.insert(k, answer(account, c, n));
                }
            }
            other => break other,
        }
    };
    let got = match out {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(other) => panic!("{name}: answer {other}"),
        Err(CoreError::Refused("people-type-error")) => return json!("throws TypeError"),
        Err(e) => panic!("{name}: {e:?}"),
    };
    if fun == "verifyWishWriteProof" || fun == "verifyWishNodeProof" {
        return match got.as_str() {
            Some("true") => own_proof(c),
            Some("false") => json!("null"),
            _ => panic!("{name}: a check answered {got}"),
        };
    }
    got
}

#[test]
fn house_wish_proofs_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 240, "house-wish-proofs.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        assert_eq!(replay(&account, c), c["ret"], "{}: answer", c["name"].as_str().unwrap());
    }
}
