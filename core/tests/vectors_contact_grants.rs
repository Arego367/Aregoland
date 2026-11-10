//! The account card's contact grants part (cover 4456, piece 4456f) against
//! the web app's vectors (contact-grants.json; writer
//! `scripts/native-shared/vectors/contact-grants.ts`, written before the web
//! ran them on the core): every step through card 2's JSON face as
//! `contact-grants.ts` calls it — the server's answers as scripted, which
//! children are mine and the deletion notes as the web answered them, the
//! web's key and signature checks of an acknowledgement (and the signature
//! verified again here over the core's string) —, the same answers and the
//! same bytes in both stores.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::formats::account::{public_from_jwk, verify_any_identity_signature};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn call(&mut self, act: bool, v: Value) -> Result<Value, String> {
        let w = json!({ "contactGrants": v });
        let out = if act { self.m.act(Card::Account, w) } else { self.m.query(Card::Account, w) };
        out.map_err(|e| e.to_string())
    }
    fn ok(&mut self, act: bool, v: Value, at: &str) -> Value {
        self.call(act, v).unwrap_or_else(|e| panic!("{at}: {e}"))
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
}

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_contact_grants_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/contact-grants.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 60, "too few steps");
    let kid = v["ids"]["kid"].as_str().unwrap().to_string();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut answers: VecDeque<Value> = VecDeque::new();
    let mine = |c: &Value| c.as_str() == Some(kid.as_str()) || c.as_str() == Some("K2");
    for (i, step) in steps.iter().enumerate() {
        let at = format!("contact grants step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let res: Result<Value, String> = match step["op"].as_str().unwrap() {
            "raw" => {
                let key = match step["key"].as_str().unwrap() {
                    "aregoland_call_grants" => keys::AREGOLAND_CALL_GRANTS,
                    "aregoland_pending_contact_revokes" => keys::AREGOLAND_PENDING_CONTACT_REVOKES,
                    other => panic!("{at}: no key {other}"),
                };
                match step["value"].as_str() {
                    Some(t) => r.store.put(&key, t.as_bytes()).unwrap(),
                    None => r.store.remove(&key).unwrap(),
                }
                Ok(Value::Null)
            }
            "clock" => Ok(Value::Null),
            "serve" => {
                answers.push_back(step["answer"].clone());
                Ok(Value::Null)
            }
            "approve" => {
                let a = answers.pop_front().unwrap();
                let code = a["status"].as_i64().unwrap();
                if (200..300).contains(&code) {
                    let (c, k) = (step["child"].clone(), step["contact"].clone());
                    r.ok(true, json!({ "op": "dequeue", "child": c, "contact": k }), &at);
                    let grant = format!(
                        r#"{{"childId":{c},"contactId":{k},"contactDisplayName":{},"contactPublicKeyJwk":{{"kty":"EC","x":{k}}},"issuedAt":{t}}}"#,
                        step["name"]
                    );
                    r.ok(true, json!({ "op": "record", "grant": grant, "now": t }), &at);
                    Ok(Value::Null)
                } else if code == 429 {
                    let mut q = json!({ "q": "rateLimit", "body": a["body"] });
                    if let Some(h) = a.get("header") {
                        q["header"] = h.clone();
                    }
                    let lim = r.ok(false, q, &at);
                    Err(format!("limited {}", lim["sec"]))
                } else {
                    Err(format!("approve-contact fehlgeschlagen: HTTP {code}"))
                }
            }
            "minutes" => {
                let body = if step["sec"].is_null() { Value::Null } else { json!({ "retry_after": step["sec"] }) };
                Ok(r.ok(false, json!({ "q": "rateLimit", "body": body }), &at)["minutes"].clone())
            }
            "grants" => Ok(text(&r.ok(false, json!({ "q": "grants" }), &at))),
            "adopt" => Ok(r.ok(true, json!({ "op": "adopt", "report": step["report"], "resurrected": step["resurrected"] }), &at)["did"].clone()),
            "removeForContact" => r.call(true, json!({ "op": "removeForContact", "contact": step["contact"] })).map(|o| text(&o["removed"])),
            "dropForChildren" => Ok(r.ok(true, json!({ "op": "dropForChildren", "children": step["children"] }), &at)["count"].clone()),
            "remove" => Ok(r.ok(true, json!({ "op": "drop", "child": step["child"], "contact": step["contact"] }), &at)["stored"].clone()),
            "potUpsert" => {
                let g: Value = serde_json::from_str(step["grant"].as_str().unwrap()).unwrap();
                if mine(&g["childId"]) {
                    r.ok(true, json!({ "op": "potUpsert", "grant": step["grant"] }), &at);
                }
                Ok(Value::Null)
            }
            "potRemove" => {
                r.ok(true, json!({ "op": "potRemove", "id": step["id"] }), &at);
                Ok(Value::Null)
            }
            "revoke" => {
                let grants = step["grants"].as_array().unwrap();
                let keep = r.ok(false, json!({ "q": "revokePairs", "grants": grants }), &at);
                for i in keep.as_array().unwrap() {
                    let g = &grants[i.as_u64().unwrap() as usize];
                    r.ok(true, json!({ "op": "enqueue", "child": g["childId"], "contact": g["contactId"], "now": t }), &at);
                }
                Ok(Value::Null)
            }
            "has" => Ok(json!(!text(&r.ok(false, json!({ "q": "pending" }), &at)).as_array().unwrap().is_empty())),
            "flush" => {
                r.ok(false, json!({ "q": "pending", "child": step["child"] }), &at);
                Ok(Value::Null)
            }
            "ack" => {
                let plan = r.ok(false, json!({ "q": "ack", "msg": step["msg"] }), &at);
                if plan.get("data").is_some() {
                    let checks = &step["checks"];
                    let key = public_from_jwk(&plan["jwk"]).unwrap();
                    let sig_ok = verify_any_identity_signature(&key, plan["signature"].as_str().unwrap(), plan["data"].as_str().unwrap());
                    assert_eq!(json!(sig_ok), checks["sig"], "{at}: the signature over the core's string");
                    if checks["key"] == json!(true) && sig_ok {
                        let mut ans = Map::new();
                        loop {
                            let out = r.ok(true, json!({ "op": "ackClear", "child": plan["child"], "contact": plan["contact"], "deliveryAt": plan["deliveryAt"], "timestamp": plan["timestamp"], "answers": ans.clone() }), &at);
                            let Some(need) = out.get("need").and_then(Value::as_array) else { break };
                            for nd in need {
                                let text: String = serde_json::from_str(nd["args"][0].as_str().unwrap()).unwrap();
                                ans.insert(nd["key"].as_str().unwrap().into(), step["dateParse"][&text].clone());
                            }
                        }
                    }
                }
                Ok(Value::Null)
            }
            "deliveryAt" => Ok(r.ok(false, json!({ "q": "deliveryAt", "raw": step["raw"] }), &at)),
            other => panic!("{at}: unknown op {other}"),
        };
        match (&res, step["error"].as_str()) {
            (Err(e), Some(w)) => assert!(e == w || (e.contains("TypeError") && w.starts_with("Cannot read")), "{at}: core {e}, web {w}"),
            (Err(e), None) => panic!("{at}: the core threw {e}, the web did not"),
            (Ok(_), Some(w)) => panic!("{at}: the web threw {w}, the core did not"),
            (Ok(ret), None) => assert_eq!(ret, &step["ret"], "{at}: answer"),
        }
        assert_eq!(r.get(&keys::AREGOLAND_CALL_GRANTS), step["stores"]["grants"], "{at}: grants");
        assert_eq!(r.get(&keys::AREGOLAND_PENDING_CONTACT_REVOKES), step["stores"]["pending"], "{at}: pending");
    }
}
