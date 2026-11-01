//! The account card's child consent part (3900c) against the web app's
//! vectors (account-child-consent.json; writer
//! `scripts/native-shared/vectors/account-child-consent.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `child-link-consent.ts`, `child-link-error.ts` and `child-link-tickets.ts`
//! call it — the web's messages with their real keys and signatures checked
//! by the core, the tickets and decisions the web drew and signed taken from
//! what it stored —, the same answers, the same bytes in both stores and an
//! event exactly where the web sent one.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const TTL: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const EVENT: &str = "aregoland-child-link-consent-changed";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "childConsent": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "childConsent": a })).map_err(|e| e.to_string())
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
    fn is_ticket(&self, t: &str) -> bool {
        self.m.query(Card::Account, json!({ "childLink": { "q": "isTicket", "value": t } })).unwrap() == json!(true)
    }
}

fn list(v: &Value) -> Vec<Value> {
    v.as_str().map_or(Vec::new(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_consent_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-child-consent.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let (me, kid) = (v["ids"]["me"].as_str().unwrap(), v["ids"]["kid"].as_str().unwrap());
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (tk, rq) = (&keys::AREGOLAND_CHILD_LINK_TICKETS, &keys::AREGOLAND_CHILD_LINK_CONSENT_REQUESTS);
    let mut issued: Vec<String> = Vec::new();
    let mut verified = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("consent step {i} {} {} {}", step["op"], step["label"], step["code"]);
        let before = steps.get(i.wrapping_sub(1)).map_or(step["now"].as_i64().unwrap(), |p| p["now"].as_i64().unwrap());
        now.store(before, Ordering::SeqCst);
        let mut event = false;
        let mut error = false;
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" | "beKid" => {
                r.set(tk, &step["tickets"]);
                r.set(rq, &step["requests"]);
                Value::Null
            }
            "clock" => {
                now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
                Value::Null
            }
            "error" => {
                let k = r.ask(json!({ "q": "errorKey", "code": step["code"] })).unwrap();
                let key = k["key"].as_str().unwrap();
                json!(if k["status"] == json!(true) { format!("{key}({{\"status\":409}})") } else { key.to_string() })
            }
            "issue" => {
                // The tickets the web drew, read from what it stored (the newest last).
                let after = list(&step["tickets"]);
                let label = step["label"].as_str().unwrap_or_default();
                let fresh: Vec<&Value> = if label.starts_with("70") { after.iter().collect() } else { after.last().into_iter().collect() };
                let mut stored = true;
                for e in fresh {
                    now.store(e["issuedAt"].as_i64().unwrap(), Ordering::SeqCst);
                    let t = e["ticket"].as_str().unwrap().to_string();
                    stored &= r.act(json!({ "op": "issue", "ticket": t, "ttl": TTL })).unwrap()["stored"] == json!(true);
                    issued.push(t);
                }
                json!(stored)
            }
            "claim" => {
                let ticket = match step.get("which") {
                    Some(w) => issued[w.as_u64().unwrap() as usize].clone(),
                    None => step["ticket"].as_str().unwrap().to_string(),
                };
                let child = match step["label"].as_str().unwrap_or_default() {
                    "by another child" => v["ids"]["stranger"].as_str().unwrap(),
                    "no child" => "",
                    _ => kid,
                };
                let out = r.act(json!({ "op": "claim", "ticket": ticket, "child": child, "valid": r.is_ticket(&ticket), "ttl": TTL })).unwrap();
                json!(out["claimed"] == json!(true) && (out.get("write").is_none() || out["stored"] == json!(true)))
            }
            "accept" => {
                let msg = &step["msg"];
                let my_child = msg["child_id"] == json!(kid);
                let out = r.act(json!({ "op": "accept", "message": step["msgText"], "me": me, "myChild": my_child, "ttl": TTL })).unwrap();
                match out["verdict"].as_str().unwrap() {
                    "refused" => json!(false),
                    "relay" | "known" => json!(true),
                    _ => {
                        event = true;
                        json!(out["stored"] == json!(true))
                    }
                }
            }
            "load" => match r.act(json!({ "op": "load", "ttl": TTL })) {
                Err(_) => {
                    error = true;
                    Value::Null
                }
                Ok(out) => {
                    event = out["saved"].get("saved").is_some();
                    json!(list(&out["open"]).len())
                }
            },
            "grant" | "decline" => {
                // The decision the web signed, read from the request it was recorded on.
                let before_list = list(&steps[i - 1]["requests"]);
                let after = list(&step["requests"]);
                let decided = after.iter().find(|e| e.get("decision").is_some() && !before_list.iter().any(|b| b == *e)).unwrap();
                // In the order the web wrote it (the file's own JSON is sorted).
                let Some(Jv::Arr(ordered)) = Jv::parse(step["requests"].as_str().unwrap()) else { panic!("{at}: requests") };
                let n = after.iter().position(|e| e == decided).unwrap();
                let decision = ordered[n].get("decision").unwrap().text();
                let out = r.act(json!({ "op": "decide", "child": decided["childId"], "newParent": decided["newParentId"], "childTs": decided["childTimestamp"], "decision": decision })).unwrap();
                event = out.get("saved").is_some();
                json!(true)
            }
            "incoming" => {
                let q = if step["type"] == json!("child_link_consent") { "incomingConsent" } else { "incomingDecline" };
                let out = r.ask(json!({ "q": q, "message": step["msg"], "me": kid, "ttl": TTL })).unwrap();
                if q == "incomingConsent" {
                    // There is no pending link here, so even a good consent attaches nowhere.
                    assert_eq!(!out.is_null(), step["label"] == json!("good"), "{at}: checks");
                    if !out.is_null() {
                        verified += 1;
                    }
                    json!(false)
                } else {
                    json!(!out.is_null())
                }
            }
            "readConsent" => r.ask(json!({ "q": "readConsent", "message": step["msg"] })).unwrap(),
            "verify" => {
                let c = step.get("consent").cloned().unwrap_or(Value::Null);
                let ts = step.get("childTs").cloned().unwrap_or(json!(""));
                let out = r.ask(json!({ "q": "verifyConsent", "child": kid, "newParent": v["ids"]["second"], "childTs": ts, "consent": c, "ttl": TTL })).unwrap();
                json!(if out.is_null() { "refused" } else { "kept" })
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(error, step["error"] == json!("threw"), "{at}: threw");
        if !error {
            assert_eq!(ret, step["ret"], "{at}");
        }
        assert_eq!(r.get(tk), step["tickets"], "{at}: tickets");
        assert_eq!(r.get(rq), step["requests"], "{at}: requests");
        let sent = step["events"].as_array().unwrap().iter().any(|e| *e == json!(EVENT));
        assert_eq!(event, sent, "{at}: event");
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
    }
    assert_eq!(verified, 1);
}
