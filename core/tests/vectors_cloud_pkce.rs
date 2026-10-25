//! The Google Drive PKCE login's local rules against the web app's vectors
//! (cloud-pkce.json, 3835i card 10; writer
//! `scripts/native-shared/vectors/cloud-pkce.ts`, written before the web ran
//! them on the core). Every step goes through the JSON face as the adapter
//! (`cloud-oauth-pkce.ts`) calls it; Google is the vector's stand-in — its
//! answer per step decides what the adapter does next, as on the web. The
//! verifier and the state come from the platform's randomness: here their
//! form is checked, their bytes were the web's (the web run through the core
//! gives the same file).

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::json::iso;
use aregoland_core::transport::sync::tombstones::Tombstones;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-pkce.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    clock: Arc<AtomicI64>,
    events: Vec<String>,
    sent: Vec<Value>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let clock = Arc::new(AtomicI64::new(0));
        let c = clock.clone();
        let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
        Rig { m: AppModel::new(cx), store, clock, events: Vec::new(), sent: Vec::new() }
    }
    fn now(&self) -> i64 {
        self.clock.load(Ordering::SeqCst)
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "pkce": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        let done = self.m.act(Card::Cloud, json!({ "pkce": a })).unwrap();
        if let Some(evs) = done.get("events").and_then(Value::as_array) {
            self.events.extend(evs.iter().map(|e| e.as_str().unwrap().to_string()));
        }
        if let Some(index) = done.get("index").and_then(Value::as_str) {
            self.upsert(index);
        }
        done
    }
    fn upsert(&mut self, text: &str) {
        let item: Value = serde_json::from_str(text).unwrap();
        self.sent.push(json!({ "op": "upsert", "pot": "cloudidx_provider", "id": item["id"], "item": item, "updatedAt": item["updatedAt"] }));
    }
    /// `markPkceTest`.
    fn mark(&mut self, id: &str, ok: bool) -> String {
        self.act(json!({ "op": "markTest", "id": id, "ok": ok }))["at"].as_str().unwrap().to_string()
    }
    /// The refresh at Google (the vector's answer); `Ok((token, expires_at))` or the web's error text.
    fn refresh(&self, fetch: &Value) -> Result<(String, i64), String> {
        let status = fetch["status"].as_i64().unwrap_or(503);
        let body = &fetch["body"];
        match body["access_token"].as_str() {
            Some(t) if (200..300).contains(&status) => Ok((t.to_string(), self.now() + body["expires_in"].as_i64().unwrap_or(3600) * 1000)),
            _ => Err(format!("google_token_refresh_failed: {}", body["error"].as_str().map(str::to_string).unwrap_or(status.to_string()))),
        }
    }
}

#[test]
fn every_pkce_step_as_the_web_did_it() {
    let v = vectors();
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = Rig::new();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.clock.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            r.events.clear();
            r.sent.clear();
            let id = match st["id"].as_str() {
                Some(s) if s.starts_with('$') => st["ids"][s].as_str().unwrap().to_string(),
                Some(s) => s.to_string(),
                None => String::new(),
            };
            let fetch = &st["fetch"];
            let got: Value = match op {
                "verifier" => {
                    let want = st["ret"].as_str().unwrap();
                    let mine = r.ask(json!({ "q": "verifier" }));
                    let mine = mine.as_str().unwrap();
                    for s in [want, mine] {
                        assert_eq!(s.len(), 64, "{at}");
                        assert!(s.bytes().all(|c| c.is_ascii_alphanumeric() || b"-._~".contains(&c)), "{at}: {s}");
                    }
                    st["ret"].clone()
                }
                "state" => {
                    let mine = r.ask(json!({ "q": "state" }));
                    assert_eq!(mine.as_str().unwrap().len(), 22, "{at}");
                    st["ret"].clone()
                }
                "challenge" => Value::Array(st["values"].as_array().unwrap().iter().map(|x| r.ask(json!({ "q": "challenge", "verifier": x }))).collect()),
                "authorizeUrl" => {
                    let p = &st["params"];
                    r.ask(json!({ "q": "authorizeUrl", "clientId": p["clientId"], "redirectUri": p["redirectUri"], "state": p["state"], "codeChallenge": p["codeChallenge"], "scope": SCOPE }))
                }
                "redirectUsable" => Value::Array(st["parsed"].as_array().unwrap().iter().map(|p| r.ask(json!({ "q": "redirectUsable", "parts": p }))).collect()),
                "remember" => {
                    r.act(json!({ "op": "remember", "pending": st["pending"] }));
                    Value::Null
                }
                "consume" => {
                    let t = r.m.act(Card::Cloud, json!({ "pkce": { "op": "consume", "state": st["state"], "now": st["now"] } })).unwrap();
                    json!(t.as_str().unwrap_or("null"))
                }
                "clear" => {
                    r.act(json!({ "op": "clear" }));
                    Value::Null
                }
                "list" => r.ask(json!({ "q": "list" })),
                "add" => {
                    let id = st["ids"].as_object().unwrap().values().map(|x| x.as_str().unwrap()).find(|x| k == 0 || !sc["steps"][k - 1]["ids"].as_object().unwrap().values().any(|y| y.as_str() == Some(x))).unwrap();
                    let done = r.act(json!({ "op": "add", "uuid": id.strip_prefix("account:").unwrap(), "label": st["label"], "tokens": st["tokens"], "clientId": st["clientId"], "scope": SCOPE }));
                    done["index"].clone()
                }
                "chainRef" => {
                    let done = r.m.act(Card::Cloud, json!({ "index": { "op": "saveStamped", "kind": "providerAccountRef", "record": st["record"], "keys": null } })).unwrap();
                    r.events.extend(done["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()));
                    let text = st["record"].as_str().unwrap().to_string();
                    r.upsert(&text);
                    done["ret"].clone()
                }
                "token" => {
                    let t = r.ask(json!({ "q": "token", "id": id }));
                    if t.is_null() {
                        json!("null")
                    } else if let Some(valid) = t.get("valid") {
                        json!(valid.to_string())
                    } else {
                        match r.refresh(fetch) {
                            Ok((tok, exp)) => {
                                r.act(json!({ "op": "updateTokens", "id": id, "access": tok, "expires": exp }));
                                json!(json!(tok).to_string())
                            }
                            Err(e) => {
                                if e.contains("invalid_grant") {
                                    r.mark(&id, false);
                                }
                                json!({ "throws": "Error", "message": e })
                            }
                        }
                    }
                }
                "updateTokens" => {
                    let p = &st["patch"];
                    let mut a = json!({ "op": "updateTokens", "id": id, "access": p["access_token"], "expires": p["expires_at"] });
                    if let Some(rt) = p.get("refresh_token") {
                        a["refresh"] = rt.clone();
                    }
                    r.act(a);
                    Value::Null
                }
                "test" => {
                    let input = r.ask(json!({ "q": "refreshInput", "id": id }));
                    if input.is_null() {
                        json!(json!({ "ok": false, "detail": "account_not_found", "last_test_at": iso(r.now()) }).to_string())
                    } else {
                        match r.refresh(fetch) {
                            Ok((tok, exp)) => {
                                r.act(json!({ "op": "updateTokens", "id": id, "access": tok, "expires": exp }));
                                let at = r.mark(&id, true);
                                json!(format!(r#"{{"ok":true,"last_test_at":"{at}"}}"#))
                            }
                            Err(e) => {
                                let at = r.mark(&id, false);
                                json!(format!(r#"{{"ok":false,"detail":{},"last_test_at":"{at}"}}"#, json!(e)))
                            }
                        }
                    }
                }
                "revoke" | "delete" => {
                    let mut revoked = false;
                    if op == "revoke" {
                        let token = r.ask(json!({ "q": "refreshToken", "id": id }));
                        if !token.is_null() {
                            let status = fetch["status"].as_i64().unwrap_or(503);
                            revoked = (200..300).contains(&status) || status == 400;
                        }
                    }
                    let done = r.m.act(Card::Cloud, json!({ "index": { "op": "remove", "kind": "providerAccountRef", "id": id } })).unwrap();
                    r.events.extend(done["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()));
                    let now = r.now();
                    Tombstones::new(r.store.clone()).mark("cloudidx_provider", &id, now as f64, now).unwrap();
                    r.sent.push(json!({ "op": "remove", "pot": "cloudidx_provider", "id": id, "updatedAt": iso(now) }));
                    if op == "revoke" { json!(format!(r#"{{"revoked":{revoked}}}"#)) } else { Value::Null }
                }
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    match st["value"].as_str() {
                        Some(t) => r.store.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.remove(&key).unwrap(),
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            let same = |a: &Value, b: &Value| match (a.as_str(), b.as_str()) {
                (Some(x), Some(y)) => match (serde_json::from_str::<Value>(x), serde_json::from_str::<Value>(y)) {
                    (Ok(p), Ok(q)) => p == q,
                    _ => x == y,
                },
                _ => a == b,
            };
            assert!(same(&got, &st["ret"]), "{at}: answer\n  core: {got}\n  web:  {}", st["ret"]);
            let want_events: Vec<String> = st["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()).filter(|e| !e.starts_with("aregoland-local-")).collect();
            assert_eq!(r.events, want_events, "{at}: events");
            let want_sent: Vec<Value> = st["sent"].as_array().unwrap().iter().map(|e| serde_json::from_str(e.as_str().unwrap()).unwrap()).collect();
            assert_eq!(r.sent, want_sent, "{at}: handed to the sync engine");
            for (key, want) in st["after"].as_object().unwrap() {
                let got = r.store.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null);
                assert_eq!(&got, want, "{at}: stored {key}");
            }
        }
    }
    assert!(steps > 40, "the vectors hold {steps} steps");
}
