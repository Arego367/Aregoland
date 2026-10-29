//! The account card's certificate part, against the web app's vectors
//! (account-key-cert.json, 3995a; writer
//! `scripts/native-shared/vectors/account-key-cert.ts`, written before the
//! web ran them on the core): every step goes through card 2's JSON face
//! exactly as the adapter `account-key-cert.ts` calls it (part `cert`, with
//! the lineage part beside it), and the answer, the stored strings of both
//! records and the warnings must be the web's. One model per scenario: the
//! session's lineage graph carries from step to step as it did in the web's
//! run. The steps that make a signature (`ensure`, `ensureBinding`) are the
//! web's (the device key may be WebAuthn); the core is asked what the web
//! asks around them and stores what was signed.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-key-cert.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store }
}

fn key_of(name: &str) -> aregoland_core::doors::LocalKey {
    match name {
        "aregoland_account_key_cert" => keys::AREGOLAND_ACCOUNT_KEY_CERT,
        "aregoland_account_device_binding" => keys::AREGOLAND_ACCOUNT_DEVICE_BINDING,
        "aregoland_account_key" => keys::AREGOLAND_ACCOUNT_KEY,
        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
        "aregoland_account_key_lineage" => keys::AREGOLAND_ACCOUNT_KEY_LINEAGE,
        other => panic!("no key {other}"),
    }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "cert": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "cert": a })).map_err(|e| e.to_string())
    }
    fn lineage(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "lineage": a })).map_err(|e| e.to_string())
    }
    fn get(&self, name: &str) -> Option<String> {
        self.store.get(&key_of(name)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn stored(&self) -> Value {
        let mut m = Map::new();
        for k in ["aregoland_account_key_cert", "aregoland_account_device_binding"] {
            m.insert(k.into(), self.get(k).map(Value::String).unwrap_or(Value::Null));
        }
        Value::Object(m)
    }
    /// The identity's device id as `loadIdentity()` gives it (a record that reads).
    fn identity_id(&self) -> Option<Value> {
        let rec: Value = serde_json::from_str(&self.get("aregoland_identity")?).ok()?;
        rec.get("deviceId").cloned()
    }
    fn identity(&self) -> Option<Value> {
        serde_json::from_str(&self.get("aregoland_identity")?).ok()
    }
}

/// A member's JSON text as the adapter's `wire` sends it.
fn text_of(v: &Value) -> Value {
    json!(v.to_string())
}

fn chain_payload(c: &Value, stored: bool) -> Value {
    let mut m = Map::new();
    m.insert("q".into(), json!("chain"));
    m.insert("stored".into(), json!(stored));
    for (from, to) in [("senderDeviceId", "sender"), ("identityPublicKeyJwk", "identity"), ("accountKeyJwk", "account"), ("accountKeyCert", "cert"), ("accountSignature", "sig")] {
        if let Some(v) = c.get(from) {
            m.insert(to.into(), text_of(v));
        }
    }
    let payload = match c.get("payload") {
        None => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    };
    m.insert("payload".into(), text_of(&json!(payload)));
    Value::Object(m)
}

fn certificate_payload(c: &Value, actor: bool) -> Value {
    let mut m = Map::new();
    m.insert("q".into(), json!("certificate"));
    m.insert("actor".into(), json!(actor));
    for (from, to) in [("deviceId", "deviceId"), ("identityPublicKeyJwk", "identity"), ("accountKeyJwk", "account"), ("accountKeyCert", "cert")] {
        if let Some(v) = c.get(from) {
            m.insert(to.into(), text_of(v));
        }
    }
    if actor {
        if let Some(v) = c.get("lineage") {
            m.insert("lineage".into(), text_of(v));
        }
    }
    Value::Object(m)
}

/// The steps that sign: the core is asked what the adapter asks, the
/// signature itself is the web's (taken from the vector), the core stores it.
fn ensure(r: &mut Rig, step: &Value, binding: bool) -> Result<Value, String> {
    let ret = &step["ret"];
    if binding {
        if r.ask(json!({ "q": "bindingHeld" }))? == json!(true) {
            if let Some(id) = r.identity_id() {
                let held = r.ask(json!({ "q": "bindingSig", "deviceId": text_of(&id) }))?;
                if held.is_string() {
                    return Ok(held);
                }
            }
        }
        let account = r.m.query(Card::Account, json!({ "accountKey": { "q": "publicJwk" } })).map_err(|e| e.to_string())?;
        let (Some(id), Value::String(jwk)) = (r.identity_id(), account) else { return Ok(Value::Null) };
        let Value::String(sig) = ret else { return Ok(Value::Null) };
        let payload = r.ask(json!({ "q": "bindingPayload", "deviceId": text_of(&json!(id.as_str().unwrap_or_default())) }))?;
        assert!(payload.as_str().unwrap().ends_with(id.as_str().unwrap()));
        r.act(json!({ "op": "saveBinding", "jwk": jwk, "deviceId": text_of(&id), "sig": text_of(&json!(sig)) }))?;
        return Ok(ret.clone());
    }
    let held = r.ask(json!({ "q": "sig" }))?;
    if held.is_string() {
        return Ok(held);
    }
    let account = r.m.query(Card::Account, json!({ "accountKey": { "q": "publicJwk" } })).map_err(|e| e.to_string())?;
    let (Some(identity), Value::String(jwk)) = (r.identity(), account) else { return Ok(Value::Null) };
    let Value::String(sig) = ret else { return Ok(Value::Null) };
    assert!(identity["keyType"] != "webauthn", "a touch account signs only with a gesture");
    let payload = r.ask(json!({ "q": "payload", "jwk": jwk }))?;
    assert!(payload.as_str().unwrap().starts_with("aregoland-account-key-cert:v1:"));
    r.act(json!({ "op": "save", "jwk": jwk, "sig": text_of(&json!(sig)) }))?;
    Ok(ret.clone())
}

const WARN_UNPROVEN: &str = "[1559] Koppel-Payload ohne Konto-Nachweis — Anker nicht gebunden";
const WARN_REFUSED: &str = "[1559] Konto-Schlüssel im Koppel-Payload nicht belegt — Anker verworfen";
const WARN_CONTESTED: &str = "[1843] Konto-Schlüssel im Koppel-Payload steht in einer mehrdeutigen Nachfolge — Anker nicht gebunden";

#[test]
fn account_key_cert_vectors() {
    let doc = vectors();
    let mut checked = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for step in sc["steps"].as_array().unwrap() {
            let op = step["op"].as_str().unwrap();
            let what = format!("{} {op} {}", sc["name"], step.to_string().chars().take(240).collect::<String>());
            let parse = |k: &str| -> Value { serde_json::from_str(step[format!("{k}Text")].as_str().unwrap()).unwrap() };
            // The web's own text: member order kept (an anchor answers in it).
            let opt = |k: &str| -> Option<Value> { step.get(format!("{k}Text")).cloned() };
            let mut warnings: Vec<&str> = Vec::new();
            let res = match op {
                "raw" => {
                    let key = key_of(step["key"].as_str().unwrap());
                    match &step["value"] {
                        Value::Null => r.store.remove(&key).unwrap(),
                        Value::String(t) => r.store.put(&key, t.as_bytes()).unwrap(),
                        other => panic!("{other}"),
                    }
                    Ok(Value::Null)
                }
                "absorb" => r.lineage(json!({ "op": "absorb", "raw": opt("raw").unwrap(), "origin": step["origin"] })),
                "sig" => r.ask(json!({ "q": "sig" })),
                "bindingSig" => {
                    if r.ask(json!({ "q": "bindingHeld" })).unwrap() == json!(true) {
                        match r.identity_id() {
                            Some(id) => r.ask(json!({ "q": "bindingSig", "deviceId": text_of(&id) })),
                            None => Ok(Value::Null),
                        }
                    } else {
                        Ok(Value::Null)
                    }
                }
                "actorSig" => {
                    let mut q = json!({ "q": "actorSig" });
                    if let Some(l) = opt("lineage") {
                        q["lineage"] = l;
                    }
                    r.ask(q)
                }
                "payload" => r.ask(json!({ "q": "payload", "jwk": opt("jwk").unwrap() })),
                "bindingPayload" => {
                    let id = match step.get("deviceIdText") {
                        None => "undefined".to_string(),
                        Some(t) => match serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap() {
                            Value::String(s) => s,
                            other => other.to_string(),
                        },
                    };
                    r.ask(json!({ "q": "bindingPayload", "deviceId": text_of(&json!(id)) }))
                }
                "ensure" => ensure(&mut r, step, false),
                "ensureBinding" => ensure(&mut r, step, true),
                "chain" => r.ask(chain_payload(&parse("c"), false)),
                "storedChain" => r.ask(chain_payload(&parse("c"), true)),
                "certificate" => r.ask(certificate_payload(&parse("c"), false)),
                "actor" => r.ask(certificate_payload(&parse("c"), true)),
                "carried" => {
                    let mut q = json!({ "q": "carried" });
                    if let Some(s) = opt("share") {
                        q["share"] = s;
                    }
                    r.ask(q)
                }
                "proven" => {
                    let mut q = json!({ "q": "proven" });
                    if let Some(s) = opt("share") {
                        q["share"] = s;
                    }
                    r.ask(q).map(|v| {
                        let out: Value = serde_json::from_str(v.as_str().unwrap()).unwrap();
                        match out["v"].as_str().unwrap() {
                            "unproven" => warnings.push(WARN_UNPROVEN),
                            "refused" => warnings.push(WARN_REFUSED),
                            "contested" => warnings.push(WARN_CONTESTED),
                            _ => {}
                        }
                        // The anchor's member order is checked on the web side (byte-equal
                        // vectors); here serde holds it sorted, so it compares as a value.
                        let want: Value = serde_json::from_str(step["ret"].as_str().unwrap()).unwrap();
                        assert_eq!(out["anchor"], want, "{what}: anchor");
                        step["ret"].clone()
                    })
                }
                other => panic!("no op {other}"),
            };
            let threw = step["error"].as_str() == Some("threw");
            match res {
                Ok(v) => {
                    assert!(!threw, "{what}: the web threw, the core answered {v}");
                    if op != "raw" && op != "absorb" {
                        // JSON text answers compare as values (member order is the web's in both).
                        assert_eq!(v, step["ret"], "{what}: answer");
                    }
                }
                Err(e) => assert!(threw, "{what}: the core refused: {e}"),
            }
            assert_eq!(json!(warnings), step["warnings"], "{what}: warnings");
            assert_eq!(r.stored(), step["after"], "{what}: stored");
            checked += 1;
        }
    }
    assert!(checked > 400, "{checked} steps");
}
