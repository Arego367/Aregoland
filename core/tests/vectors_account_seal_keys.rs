//! The account card's seal keys part (4455c) against the web app's vectors
//! (account-seal-keys.json; writer
//! `scripts/native-shared/vectors/account-seal-keys.ts`, written before the web
//! ran them on the core): every step through card 2's JSON face as the
//! adapters (`device-seal-key.ts`, `learned-identity-keys.ts`) call it. What
//! the platform does stays the web's: the generated ECDH pair (laid as the
//! web generated it) and the signatures (taken from the cert the web issued).
//! After every step the seal key record and the learned keys hold the same
//! bytes.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "sealKeys": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "sealKeys": a })).map_err(|e| e.to_string())
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn raw(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_device_seal_key" => keys::AREGOLAND_DEVICE_SEAL_KEY,
        "aregoland_learned_identity_keys" => keys::AREGOLAND_LEARNED_IDENTITY_KEYS,
        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
        "aregoland_account_key" => keys::AREGOLAND_ACCOUNT_KEY,
        "aregoland_account_key_cert" => keys::AREGOLAND_ACCOUNT_KEY_CERT,
        other => panic!("no key {other}"),
    }
}

fn parsed(v: &Value) -> Value {
    v.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_seal_keys_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-seal-keys.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut prev_seal = Value::Null;
    let (mut verified, mut learned, mut issued) = (0, 0, 0);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("seal keys step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        // A seal key the web generated in this step: laid as the web laid it.
        let lay = |r: &mut Rig| -> Result<(), String> {
            if prev_seal.is_null() && !step["seal"].is_null() {
                // Member order as the web wrote it (serde's `Value` sorts).
                let rec = Jv::parse(step["seal"].as_str().unwrap()).unwrap();
                if rec.get("createdAt").is_some() && rec.get("cert").is_none() {
                    r.act(json!({ "op": "lay", "public": rec.get("publicKeyJwk").unwrap().text(), "private": rec.get("privateKeyJwk").unwrap().text() }))?;
                }
            }
            Ok(())
        };
        let res: Result<Value, String> = (|| -> Result<Value, String> {
            match step["op"].as_str().unwrap() {
                "raw" => {
                    r.raw(&key(step["key"].as_str().unwrap()), &step["value"]);
                    Ok(Value::Null)
                }
                "clock" | "opening" => Ok(step["ret"].clone()),
                "canon" => r.ask(json!({ "q": "canon", "jwk": step["jwk"] })),
                "own" => r.ask(json!({ "q": "own" })).map(|v| parsed(&v)),
                "private" => r.ask(json!({ "q": "privateKey" })).map(|v| parsed(&v)),
                "ownSealing" => {
                    lay(&mut r)?;
                    Ok(step["ret"].clone())
                }
                "ensure" => {
                    lay(&mut r)?;
                    r.ask(json!({ "q": "record" })).map(|v| parsed(&v))
                }
                "issue" => {
                    let id = parsed(&r.get(&keys::AREGOLAND_IDENTITY));
                    let mut q = json!({ "q": "issue", "hasPrivate": id.get("privateKeyJwk").is_some_and(|k| !k.is_null()) });
                    if let Some(d) = id.get("deviceId").and_then(Value::as_str) { q["device"] = json!(d); }
                    if let Some(k) = id.get("keyType").and_then(Value::as_str) { q["keyType"] = json!(k); }
                    let plan = r.ask(q)?;
                    if plan.get("skip").is_some() {
                        return Ok(Value::Null);
                    }
                    if let Some(e) = plan.get("existing") {
                        return Ok(parsed(e));
                    }
                    lay(&mut r)?;
                    let cert = &step["ret"];
                    if cert.is_null() {
                        // The web found no account-key certificate, or the signing failed.
                        return Ok(Value::Null);
                    }
                    issued += 1;
                    let rec = parsed(&r.ask(json!({ "q": "record" }))?);
                    let mut a = json!({ "op": "attach", "device": id["deviceId"], "identity": id["publicKeyJwk"].to_string(), "seal": rec["publicKeyJwk"].to_string(), "at": cert["at"], "sig": cert["sig"] });
                    if plan["form"] == json!("account") {
                        a["accountKeyJwk"] = json!(cert["accountKeyJwk"].to_string());
                        a["accountKeyCert"] = cert["accountKeyCert"].clone();
                        if let Some(l) = cert.get("lineage") { a["lineage"] = json!(l.to_string()); }
                    }
                    let out = r.act(a)?;
                    Ok(parsed(&out["cert"]))
                }
                "verify" => {
                    verified += 1;
                    let out = r.ask(json!({ "q": "verify", "device": s("device"), "identity": step["identity"], "cert": step["cert"] }))?;
                    Ok(if out.is_null() { Value::Null } else { json!({ "jwk": parsed(&out["jwk"]), "at": out["at"] }) })
                }
                "learned" => r.ask(json!({ "q": "learned", "device": s("device") })).map(|v| parsed(&v)),
                "learnedName" => r.ask(json!({ "q": "learnedName", "device": s("device") })).map(|v| parsed(&v)),
                "store" => {
                    let mut a = json!({ "op": "store", "device": s("device"), "jwk": step["jwk"] });
                    if let Some(nm) = step.get("name") { a["name"] = nm.clone(); }
                    if step.get("dropName") == Some(&json!(true)) { a["dropName"] = json!(true); }
                    r.act(a).map(|_| Value::Null)
                }
                "learnSeal" => {
                    if step["cert"].is_null() || step["cert"] == json!("null") {
                        return Ok(json!(false));
                    }
                    learned += 1;
                    let out = r.act(json!({ "op": "learnSeal", "device": s("device"), "identity": step["identity"], "cert": step["cert"] }))?;
                    Ok(out["stored"].clone())
                }
                "sealing" => {
                    let out = r.ask(json!({ "q": "sealing", "device": s("device"), "identity": step["identity"] }))?;
                    Ok(if out.is_null() { parsed(&step["identity"]) } else { parsed(&out) })
                }
                "presence" => r.act(json!({ "op": "learnPresence", "device": s("device"), "jwk": step["jwk"], "name": step["name"] })).map(|o| o["learned"].clone()),
                "presenceCerts" => {
                    let mut a = json!({ "op": "learnPresence", "device": s("device"), "jwk": step["jwk"] });
                    if parsed(&step["certs"]).is_object() { a["certs"] = step["certs"].clone(); }
                    r.act(a).map(|o| o["learned"].clone())
                }
                "hex" => r.ask(json!({ "q": "hex", "id": s("id") })),
                "selfCertifies" => r.ask(json!({ "q": "selfCertifies", "derived": s("derived"), "claimed": s("claimed") })),
                "keyFits" => {
                    if s("device").is_empty() || !parsed(&step["jwk"]).is_object() {
                        return Ok(json!(false));
                    }
                    r.ask(json!({ "q": "keyFits", "device": s("device"), "jwk": step["jwk"] }))
                }
                other => panic!("{at}: no op {other}"),
            }
        })();
        match res {
            Ok(ret) => {
                assert_eq!(step["error"], Value::Null, "{at}: the web threw, the core did not");
                assert_eq!(ret, step["ret"], "{at}");
            }
            Err(e) => assert_eq!(step["error"], json!("threw"), "{at}: the core threw ({e})"),
        }
        assert_eq!(r.get(&keys::AREGOLAND_DEVICE_SEAL_KEY), step["seal"], "{at}: seal");
        assert_eq!(r.get(&keys::AREGOLAND_LEARNED_IDENTITY_KEYS), step["learned"], "{at}: learned");
        prev_seal = step["seal"].clone();
    }
    assert!(verified >= 18 && learned >= 5 && issued >= 1, "{verified} verified, {learned} learned, {issued} issued");
}
