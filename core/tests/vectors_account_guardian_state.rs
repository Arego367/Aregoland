//! The account card's guardian state part (3900am) against the web app's
//! vectors (account-guardian-state.json; writer
//! `scripts/native-shared/vectors/account-guardian-state.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `child-guardian-state.ts` calls it — the child's state from every shape
//! and every record, the legacy move, the report's signed body and its sealed
//! plaintext against what the child really sent (opened again by the writer),
//! the guardian's admission of every opened report with the web's real
//! signatures, and the adoption's plan against the name the web gave the
//! contact. The stores the web reads for the core (locks, ledger, contacts)
//! stand as the web left them before each step.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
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
        self.m.query(Card::Account, json!({ "guardianState": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianState": a })).map_err(|e| e.to_string())
    }
}

const SHARED: [&str; 4] = ["aregoland_child_guardian_state", "aregoland_child_guardian_state_migrated", "aregoland_guardian_locks", "aregoland_guardian_grant_ledger"];

fn key(name: &str) -> aregoland_core::doors::LocalKey {
    match name {
        "aregoland_child_guardian_state" => keys::AREGOLAND_CHILD_GUARDIAN_STATE,
        "aregoland_child_guardian_state_migrated" => keys::AREGOLAND_CHILD_GUARDIAN_STATE_MIGRATED,
        "aregoland_guardian_locks" => keys::AREGOLAND_GUARDIAN_LOCKS,
        "aregoland_guardian_grant_ledger" => keys::AREGOLAND_GUARDIAN_GRANT_LEDGER,
        other => panic!("no key {other}"),
    }
}

fn stored(step: &Value, name: &str) -> Option<Value> {
    step["store"][name].as_str().and_then(|t| serde_json::from_str(t).ok())
}

#[test]
fn the_guardian_state_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-state.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let kid = v["ids"]["kid"].as_str().unwrap().to_string();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let empty = json!({ "store": {} });
    let sent = steps.iter().find(|s| s["label"] == json!("the report the child sent")).expect("the sent report");
    let (mut admitted, mut checked_body) = (0, false);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("state step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let before = if i == 0 { &empty } else { &steps[i - 1] };
        for name in SHARED {
            match before["store"][name].as_str() {
                Some(t) => r.store.put(&key(name), t.as_bytes()).unwrap(),
                None => r.store.remove(&key(name)).unwrap(),
            }
        }
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        let identity = stored(before, "aregoland_identity").unwrap_or(Value::Null);
        let res: Result<Value, String> = (|| -> Result<Value, String> {
            match step["op"].as_str().unwrap() {
                "state" => Ok(serde_json::from_str(r.ask(json!({ "q": "state" }))?.as_str().unwrap()).unwrap()),
                "holds" => r.ask(json!({ "q": "holds" })),
                "outdated" => r.ask(json!({ "q": "outdated", "at": s("at") })),
                "profile" => {
                    if !step["at"].is_string() {
                        return Ok(json!(false));
                    }
                    r.act(json!({ "op": "recordProfile", "profile": step["profile"], "at": step["at"] })).map(|o| o["ok"].clone())
                }
                "setting" => {
                    if s("kategorie").is_empty() || !step["payload"].is_string() || !step["at"].is_string() {
                        return Ok(Value::Null);
                    }
                    r.act(json!({ "op": "recordSetting", "kategorie": step["kategorie"], "payload": step["payload"], "at": step["at"] })).map(|_| Value::Null)
                }
                "contact" => {
                    let extra: Value = serde_json::from_str(step["extra"].as_str().unwrap()).unwrap();
                    let mut a = json!({ "op": "recordContact", "contact": step["contact"], "granted": step["granted"], "at": step["at"] });
                    if extra["name"].as_str().is_some_and(|x| !x.is_empty()) {
                        a["name"] = extra["name"].clone();
                    }
                    if let Some(j) = Jv::parse(step["extra"].as_str().unwrap()).and_then(|e| e.get("publicKeyJwk").cloned()).filter(|j| j.truthy()) {
                        a["jwk"] = json!(j.text());
                    }
                    r.act(a).map(|_| Value::Null)
                }
                "clear" => r.act(json!({ "op": "clear" })).map(|_| Value::Null),
                "migrate" => {
                    let child = identity["is_child"] == json!(true);
                    let guardians = identity["guardians"].as_array().map_or(0, Vec::len);
                    let facts = json!({ "child": child, "guardians": guardians, "selfDetermined": false });
                    let needs = r.ask(json!({ "q": "migrateNeeds", "child": child, "guardians": guardians, "selfDetermined": false }))?;
                    // The values the web read for the categories asked: what the move placed (or none).
                    let after = stored(step, "aregoland_child_guardian_state").unwrap_or(Value::Null);
                    let mut settings = json!({});
                    for n in needs["settings"].as_array().cloned().unwrap_or_default() {
                        let k = n["kategorie"].as_str().unwrap();
                        settings[k] = after["settings"][k]["payload"].clone();
                    }
                    // The approved contacts still there, as the web hands them in (JSON text, member order kept).
                    let known = Jv::parse(before["store"]["aregoland_contacts"].as_str().unwrap_or("[]")).unwrap();
                    let approved = stored(before, "aregoland_guardian_approved").unwrap_or(json!([]));
                    let mut contacts: Vec<Jv> = Vec::new();
                    for id in approved.as_array().unwrap() {
                        let Jv::Arr(list) = &known else { break };
                        let Some(c) = list.iter().find(|c| c.get("deviceId").is_some_and(|d| d.is_str(id.as_str().unwrap()))) else { continue };
                        let mut o = Jv::obj();
                        o.set("deviceId", Jv::s(id.as_str().unwrap()));
                        o.set("subject", Jv::s(&format!("contact:{}", id.as_str().unwrap())));
                        for f in ["displayName", "publicKeyJwk"] {
                            if let Some(x) = c.get(f).filter(|x| x.truthy()) {
                                o.set(f, x.clone());
                            }
                        }
                        contacts.push(Jv::Obj(o));
                    }
                    let mut a = json!({ "op": "migrate", "settings": settings, "contacts": Jv::Arr(contacts).text() });
                    for (k, val) in facts.as_object().unwrap() {
                        a[k] = val.clone();
                    }
                    r.act(a).map(|_| Value::Null)
                }
                "send" => {
                    let body = r.ask(json!({ "q": "body", "child": kid, "sentAt": "" }))?;
                    if body["empty"] == json!(true) && step["answerEmpty"] != json!(true) {
                        return Ok(json!(0));
                    }
                    if step["label"] == json!("the state to both guardians") {
                        // The body and the sealed plaintext the child really sent.
                        let outer: Value = serde_json::from_str(sent["outer"].as_str().unwrap()).unwrap();
                        let sent_at = serde_json::from_str::<Value>(outer["body"].as_str().unwrap()).unwrap()["sent_at"].clone();
                        let b = r.ask(json!({ "q": "body", "child": kid, "sentAt": sent_at }))?;
                        assert_eq!(b["body"], outer["body"], "{at}: the signed body");
                        assert_eq!(b["data"], json!(format!("aregoland-child-guardian-state:v1:{}", outer["body"].as_str().unwrap())));
                        let sealed = r.ask(json!({ "q": "sealed", "body": b["body"], "sig": outer["sig"], "jwk": Jv::parse(sent["outer"].as_str().unwrap()).unwrap().get("jwk").unwrap().text() }))?;
                        assert_eq!(sealed.as_str().unwrap(), sent["outer"].as_str().unwrap(), "{at}: the sealed plaintext");
                        checked_body = true;
                    }
                    Ok(step["ret"].clone())
                }
                "open" => {
                    let msg: Value = serde_json::from_str(step["msg"].as_str().unwrap()).unwrap();
                    let contacts = stored(before, "aregoland_contacts").unwrap_or(json!([]));
                    let linked = stored(before, "aregoland_linked_children").unwrap_or(json!([]));
                    let child = msg["child_id"].as_str().unwrap_or("");
                    if child.is_empty() || !linked.as_array().unwrap().iter().any(|c| c["childId"] == json!(child)) {
                        return Ok(json!({ "ok": false, "reason": "not-my-child" }));
                    }
                    if !msg["sealed"].is_string() || step["outer"].is_null() {
                        return Ok(json!({ "ok": false, "reason": "unreadable" }));
                    }
                    let known = contacts.as_array().unwrap().iter().find(|c| c["deviceId"] == json!(child)).map(|c| c["publicKeyJwk"].to_string());
                    let mut q = json!({ "q": "admit", "child": child, "outer": step["outer"] });
                    if let Some(k) = known {
                        q["known"] = json!(k);
                    }
                    let out = r.ask(q)?;
                    Ok(match out.get("reason") {
                        Some(reason) => json!({ "ok": false, "reason": reason }),
                        None => {
                            admitted += 1;
                            json!({ "ok": true, "childId": child, "state": serde_json::from_str::<Value>(out["state"].as_str().unwrap()).unwrap() })
                        }
                    })
                }
                "adopt" => {
                    let opened = steps[i - 1]["ret"]["state"].clone();
                    let plan = r.ask(json!({ "q": "adoptPlan", "child": kid, "state": opened.to_string() }))?;
                    if let Some(p) = plan["profile"].as_object() {
                        // The name the web gave the child as a contact.
                        let after = stored(step, "aregoland_contacts").unwrap();
                        let c = after.as_array().unwrap().iter().find(|c| c["deviceId"] == json!(kid)).unwrap();
                        assert_eq!(c["displayName"], p["name"], "{at}: the contact's name");
                    }
                    for c in plan["contacts"].as_array().unwrap() {
                        assert_ne!(c["contactId"], json!(kid), "{at}: never a grant about the child itself");
                    }
                    Ok(Value::Null)
                }
                "raw" | "approve" | "ledger" | "pull" | "pullAll" | "resend" => Ok(step["ret"].clone()),
                other => panic!("{at}: no op {other}"),
            }
        })();
        if step["op"] == json!("raw") {
            continue;
        }
        match res {
            Ok(ret) => {
                assert_eq!(step["error"], Value::Null, "{at}: the web threw, the core did not");
                assert_eq!(ret, step["ret"], "{at}");
            }
            Err(e) => assert!(step["error"].is_string(), "{at}: the core threw ({e})"),
        }
        if ["state", "holds", "outdated", "profile", "setting", "contact", "clear", "migrate"].contains(&step["op"].as_str().unwrap()) {
            for name in ["aregoland_child_guardian_state", "aregoland_child_guardian_state_migrated"] {
                let got = r.store.get(&key(name)).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(got.as_deref(), step["store"][name].as_str(), "{at}: {name}");
            }
        }
    }
    assert!(admitted >= 4 && checked_body, "{admitted} admitted, body checked: {checked_body}");
}
