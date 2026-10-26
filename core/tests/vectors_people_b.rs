//! Card 4's contact requests and pairing offers, against the web app's
//! vectors (people-requests/-policy/-resend/-outbox/-offers.json, 3882b;
//! writer `scripts/native-shared/vectors/people-b.ts`, written before the web
//! ran them on the core): every step replays through the JSON face as the
//! web's adapters call it, gives the same answers and stores the same bytes.
//!
//! The rig plays the adapters' part: card 0's „self-determined" answer, the
//! server's answers to the policy push and fetch and to a pairing post (with
//! the web's retry on 5xx and network errors), the further-identity answer and
//! the random secret the platform drew.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::Jv;
use people_rig::*;
use serde_json::{json, Value};

fn nowv(r: &Rig) -> i64 {
    r.now.load(Ordering::SeqCst)
}

/// `JSON.stringify(x)` of a returned value as the file records it.
fn rec(v: Value) -> Value {
    match v {
        Value::Null => Value::Null,
        Value::String(t) => Value::String(t),
        other => Value::String(other.to_string()),
    }
}

/// A question that answers a JS value (not text) as the file records it.
fn rec_val(v: Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn requests_replay() {
    let doc = vectors("requests");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("requests", &name, i, st);
                continue;
            }
            let now = nowv(&r);
            let got = match st["op"].as_str().unwrap() {
                "rLoad" => ret_text(thrown(r.ask("requests", json!({ "q": "list" })))),
                "rGet" => ret_text(thrown(r.ask("requests", json!({ "q": "get", "id": st["id"] })))),
                "rAdd" => thrown(r.act("requests", json!({ "op": "add", "req": st["req"] }))).map(|_| Value::Null).unwrap_or_else(|e| e),
                "rRemove" => thrown(r.act("requests", json!({ "op": "remove", "id": st["id"], "identityId": st["identityId"] }))).map(|_| Value::Null).unwrap_or_else(|e| e),
                "entryId" => ret_text(thrown(r.ask("requests", json!({ "q": "entryId", "req": st["req"] })))),
                "decline" => thrown(r.act("requests", json!({ "op": "decline", "id": st["id"], "now": now }))).map(|_| Value::Null).unwrap_or_else(|e| e),
                "declined" => ret_of(thrown(r.ask("requests", json!({ "q": "declined", "id": st["id"], "now": now })))),
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "requests {name} step {i} ({}): answer", st["op"]);
            r.check_after("requests", &name, i, st);
        }
    }
}

/// The policy adapter's network, with the step's answers.
struct Net {
    answers: Vec<Value>,
    sent: Vec<String>,
}

impl Net {
    fn next(&mut self) -> Option<Value> {
        if self.answers.is_empty() { None } else { Some(self.answers.remove(0)) }
    }
    /// `postPolicy`: ok on a 2xx, false on anything else or no answer.
    fn post(&mut self, p: &str) -> bool {
        self.sent.push(format!("POST /contact-request-policy accept={}", p == "allow"));
        self.next().and_then(|a| a["status"].as_u64()).is_some_and(|s| (200..300).contains(&s))
    }
}

fn policy_setting(r: &Rig) -> Option<String> {
    r.ask("policy", json!({ "q": "setting" })).unwrap().as_str().map(str::to_string)
}

fn policy_push(r: &mut Rig, net: &mut Net, me: &Option<String>) -> bool {
    let Some(p) = policy_setting(r) else { return false };
    if me.is_none() {
        return false;
    }
    let ok = net.post(&p);
    r.act("policy", json!({ "op": "pushed", "ok": ok, "mark": true })).unwrap();
    ok
}

#[test]
fn policy_replay() {
    let doc = vectors("policy");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("policy", &name, i, st);
                continue;
            }
            let me = r.me.clone();
            let mut net = Net { answers: st["answers"].as_array().cloned().unwrap_or_default(), sent: Vec::new() };
            let selfd = st["in"]["self"].as_bool().unwrap();
            let got: Value = match st["op"].as_str().unwrap() {
                "pRead" => rec_val(r.ask("policy", json!({ "q": "setting" })).unwrap()),
                "pLoad" => rec_val(r.ask("policy", json!({ "q": "load", "self": selfd })).unwrap()),
                "pDrop" => {
                    r.act("policy", json!({ "op": "dropMirrored" })).unwrap();
                    Value::Null
                }
                "pApply" => {
                    r.act("policy", json!({ "op": "apply", "value": st["value"] })).unwrap();
                    Value::Null
                }
                "pSet" => {
                    let p = s(&st["p"]);
                    r.act("policy", json!({ "op": "set", "p": p })).unwrap();
                    let ok = if me.is_none() {
                        false
                    } else {
                        let ok = net.post(&p);
                        r.act("policy", json!({ "op": "pushed", "ok": ok, "mark": false })).unwrap();
                        ok
                    };
                    rec_val(json!(ok))
                }
                "pPush" => rec_val(json!(policy_push(&mut r, &mut net, &me))),
                "pRetry" => {
                    if r.ask("policy", json!({ "q": "pending" })).unwrap() == json!(true) {
                        policy_push(&mut r, &mut net, &me);
                    }
                    Value::Null
                }
                "pFetch" => {
                    let out = if let Some(dev) = &me {
                        net.sent.push(format!("GET /contact-request-policy/{dev}"));
                        match net.next() {
                            Some(a) if a["status"].as_u64().is_some_and(|s| (200..300).contains(&s)) => match a.get("json") {
                                None => Value::Null,
                                Some(data) => {
                                    let d = r.act("policy", json!({ "op": "fetched", "data": data.to_string() })).unwrap();
                                    if d["push"] == json!(true) {
                                        policy_push(&mut r, &mut net, &me);
                                    }
                                    d["value"].clone()
                                }
                            },
                            _ => Value::Null,
                        }
                    } else {
                        Value::Null
                    };
                    if out.is_null() { Value::String("null".into()) } else { rec_val(out) }
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "policy {name} step {i} ({}): answer", st["op"]);
            assert_eq!(json!(net.sent), st["sent"], "policy {name} step {i}: requests");
            r.check_after("policy", &name, i, st);
        }
    }
}

fn num_of_text(v: &Value) -> Value {
    // The file records the rand draws as text (NaN, Infinity).
    match v.as_str() {
        Some(t) => match t.parse::<f64>() {
            Ok(n) if n.is_finite() => json!(n),
            _ => json!(t),
        },
        None => v.clone(),
    }
}

#[test]
fn resend_replay() {
    let doc = vectors("resend");
    let r = rig();
    let t = r.ask("resend", json!({ "q": "tables" })).unwrap();
    assert_eq!(t["steps"], doc["tables"]["steps"]);
    assert_eq!(t["maxPerMin"], doc["tables"]["maxPerMin"]);
    assert_eq!(t["jitter"].as_f64(), doc["tables"]["jitter"].as_f64());
    for d in doc["delays"].as_array().unwrap() {
        let got = r.ask("resend", json!({ "q": "delay", "attempt": d["attempt"], "rand": num_of_text(&d["rand"]) })).unwrap();
        assert_eq!(got, d["ms"], "delay {d}");
    }
    for b in doc["budgets"].as_array().unwrap() {
        let got = r.ask("resend", json!({ "q": "budget", "recent": b["recent"], "now": b["now"] })).unwrap();
        assert_eq!((got["budget"].clone(), got["freesAt"].clone()), (b["budget"].clone(), b["freesAt"].clone()), "budget {b}");
    }
    for p in doc["plans"].as_array().unwrap() {
        let track: Vec<Value> = p["trackIn"].as_array().unwrap().iter().map(|e| json!([e[0], e[1]["attempt"], e[1]["nextAt"]])).collect();
        let rands: Vec<Value> = p["rands"].as_array().unwrap().iter().map(num_of_text).collect();
        let got = r.ask("resend", json!({ "q": "plan", "pending": p["pending"], "track": track, "now": p["now"], "recent": p["recent"], "rands": rands })).unwrap();
        assert_eq!(got["due"], p["due"], "plan {p}");
        assert_eq!(got["track"], p["track"], "plan {p}");
        assert_eq!(got["wakeAt"], p["wakeAt"], "plan {p}");
    }
}

/// The pairing adapter's network: `postWithRetry` with the step's answers.
struct PairNet {
    answers: Vec<Value>,
    sent: Vec<String>,
}

/// (ok, status, delivered)
type Posted = (bool, f64, Option<bool>);

impl PairNet {
    fn post(&mut self, url: String) -> Posted {
        let mut last = 0.0;
        for _ in 0..3 {
            self.sent.push(url.clone());
            let a = if self.answers.is_empty() { None } else { Some(self.answers.remove(0)) };
            let Some(a) = a else { continue }; // a network error: tried again
            let status = a["status"].as_f64().unwrap();
            if (200.0..300.0).contains(&status) {
                return (true, status, a["json"]["delivered"].as_bool());
            }
            if (400.0..500.0).contains(&status) {
                return (false, status, None);
            }
            last = status;
        }
        (false, last, None)
    }
}

impl Rig {
    fn outbox_list(&self) -> Vec<Value> {
        serde_json::from_str(&s(&self.ask("outbox", json!({ "q": "list" })).unwrap())).unwrap()
    }
    /// What an outbox writer answers, as the adapter turns it into events — not compared here.
    fn ob(&mut self, a: Value) -> Value {
        self.act("outbox", a).unwrap()
    }
    /// `sendContactShare(identity, target, recommended, true)` without the
    /// target's key: nothing is posted, the job is reconciled with status 0.
    fn share_redeliver(&mut self, it: &Jv) {
        let now = nowv(self);
        let rec = it.get("recommended").cloned().unwrap_or(Jv::Null);
        let mut card = aregoland_core::js::JsObject::new();
        card.set("deviceId", rec.get("deviceId").cloned().unwrap_or(Jv::Null));
        card.set("displayName", rec.get("displayName").cloned().unwrap_or(Jv::Null));
        card.set("publicKeyJwk", match rec.get("publicKeyJwk") { None | Some(Jv::Null) => Jv::Null, Some(k) => k.clone() });
        let mut o = aregoland_core::js::JsObject::new();
        o.set("kind", Jv::s("contact-share"));
        o.set("targetDeviceId", it.get("targetDeviceId").cloned().unwrap_or(Jv::Null));
        o.set("recommended", Jv::Obj(card));
        o.set("queuedAt", Jv::Num(now as f64));
        let keys = ["kind", "targetDeviceId", "targetDisplayName", "recommended", "queuedAt"];
        self.ob(json!({ "op": "reconcile", "ok": false, "status": 0, "delivered": null, "item": Jv::Obj(o).text(), "keys": keys, "now": now }));
    }
    /// `sendSymPairing(identity, target, key, false)`.
    fn sym_pairing(&mut self, net: &mut PairNet, target: &str, key: &Jv) -> bool {
        if self.me.is_none() {
            return false;
        }
        let now = nowv(self);
        let (ok, status, delivered) = net.post(format!("POST /sym-pairing/{target}"));
        // The job as the web built it (`targetDisplayName` undefined: no such contact).
        let mut o = aregoland_core::js::JsObject::new();
        o.set("kind", Jv::s("sym-pairing"));
        o.set("targetDeviceId", Jv::s(target));
        o.set("recipientPublicKeyJwk", key.clone());
        o.set("queuedAt", Jv::Num(now as f64));
        let keys = ["kind", "targetDeviceId", "targetDisplayName", "recipientPublicKeyJwk", "queuedAt"];
        self.ob(json!({ "op": "reconcile", "ok": ok, "status": status, "delivered": delivered, "item": Jv::Obj(o).text(), "keys": keys, "now": now }));
        ok
    }
}

#[test]
fn outbox_replay() {
    let doc = vectors("outbox");
    let peer = Jv::parse(doc["peer"].as_str().unwrap()).unwrap();
    let peer_text = doc["peer"].as_str().unwrap().to_string();
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let mut st = st.clone();
            if st["op"] == "raw" {
                if let Some(v) = st["value"].as_str() {
                    st["value"] = json!(v.replace("\"@PUB\"", &peer_text));
                }
            }
            if r.common(&st) {
                r.check_after("outbox", &name, i, &st);
                continue;
            }
            let now = st.get("now").and_then(Value::as_i64).unwrap_or(nowv(&r));
            let mut net = PairNet { answers: st["answers"].as_array().cloned().unwrap_or_default(), sent: Vec::new() };
            let opt = |v: &Value| if v.is_null() { Value::Null } else { v.clone() };
            let got: Value = match st["op"].as_str().unwrap() {
                "oLoad" => rec(r.ask("outbox", json!({ "q": "list" })).unwrap()),
                "oAdd" => {
                    r.ob(json!({ "op": "add", "item": st["item"], "now": nowv(&r) }));
                    Value::Null
                }
                "oRemove" => {
                    r.ob(json!({ "op": "remove", "kind": st["kind"], "target": st["target"], "from": opt(&st["from"]), "now": nowv(&r) }));
                    Value::Null
                }
                "oFor" => rec(r.ask("outbox", json!({ "q": "forTarget", "target": st["target"], "from": opt(&st["from"]) })).unwrap()),
                "oJobKey" => rec(r.ask("outbox", json!({ "q": "jobKey", "item": st["item"] })).unwrap()),
                "oSpaces" => rec(r.ask("outbox", json!({ "q": "spaces", "now": nowv(&r) })).unwrap()),
                "oTargets" => rec(r.ask("outbox", json!({ "q": "targets", "now": nowv(&r) })).unwrap()),
                "oWake" => rec_val(r.ob(json!({ "op": "wake", "kind": st["kind"], "target": st["target"], "from": opt(&st["from"]), "now": now }))["wake"].clone()),
                "oRunning" => rec(r.ask("outbox", json!({ "q": "running", "now": now })).unwrap()),
                "oEnded" => rec(r.ob(json!({ "op": "ended", "now": now }))["ended"].clone()),
                "oRestart" => {
                    r.ob(json!({ "op": "restart", "kind": st["kind"], "target": st["target"], "from": opt(&st["from"]), "now": now }));
                    Value::Null
                }
                "oDeadlines" => {
                    r.ob(json!({ "op": "deadlines", "target": opt(&st["target"]), "until": opt(&st["until"]), "now": now }));
                    Value::Null
                }
                "pSym" => rec_val(json!(r.sym_pairing(&mut net, &s(&st["target"]), &peer))),
                "pAnswered" => {
                    let p = s(&st["peer"]);
                    if !p.is_empty() {
                        for k in ["sym-pairing", "contact-request"] {
                            r.ob(json!({ "op": "remove", "kind": k, "target": p, "from": opt(&st["from"]), "now": now }));
                        }
                    }
                    Value::Null
                }
                "pPresent" => {
                    let p = s(&st["peer"]);
                    let Some(Jv::Arr(items)) = Jv::parse(&s(&r.ask("outbox", json!({ "q": "forTarget", "target": p })).unwrap())) else { panic!() };
                    if r.me.is_some() && !p.is_empty() && !items.is_empty() {
                        for k in ["sym-pairing", "contact-request"] {
                            r.ob(json!({ "op": "remove", "kind": k, "target": p, "now": now }));
                        }
                        // The recommendations go out again (without the target's key: queued once more).
                        for it in items.iter().filter(|i| i.get("kind").is_some_and(|k| k.is_str("contact-share")) && i.get("recommended").is_some_and(Jv::truthy)) {
                            r.share_redeliver(it);
                        }
                    }
                    Value::Null
                }
                "pFlush" => {
                    if r.me.is_some() {
                        r.ob(json!({ "op": "deadlines", "now": now }));
                        r.ob(json!({ "op": "ended", "now": now }));
                        let Some(Jv::Arr(items)) = Jv::parse(&s(&r.ask("outbox", json!({ "q": "drain", "now": now, "touch": false })).unwrap())) else { panic!() };
                        for it in items {
                            if it.get("kind").is_some_and(|k| k.is_str("sym-pairing")) {
                                let key = it.get("recipientPublicKeyJwk").cloned().unwrap_or(Jv::Null);
                                let target = aregoland_core::jsv::jv::lossy(it.get("targetDeviceId").and_then(Jv::as_str).unwrap());
                                r.sym_pairing(&mut net, &target, &key);
                            }
                            if it.get("kind").is_some_and(|k| k.is_str("contact-share")) {
                                r.share_redeliver(&it);
                            }
                        }
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "outbox {name} step {i} ({}): answer", st["op"]);
            assert_eq!(json!(net.sent), st["sent"], "outbox {name} step {i}: requests");
            r.check_after("outbox", &name, i, &st);
        }
        let _ = r.outbox_list();
    }
}

#[test]
fn offers_replay() {
    let doc = vectors("offers");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("offers", &name, i, st);
                continue;
            }
            let now = nowv(&r);
            let got: Value = match st["op"].as_str().unwrap() {
                "mint" => {
                    // The secret the platform drew is the step's answer.
                    let k: String = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
                    rec_val(r.act("offers", json!({ "op": "mint", "secret": k, "now": now })).unwrap())
                }
                "remember" => {
                    r.act("offers", json!({ "op": "remember", "issuer": st["issuer"], "k": st["k"], "now": now })).unwrap();
                    Value::Null
                }
                "redeemedFor" => rec_val(r.ask("offers", json!({ "q": "redeemedFor", "issuer": st["issuer"], "now": now })).unwrap()),
                "asked" => {
                    r.act("offers", json!({ "op": "asked", "target": st["target"], "by": st["by"], "now": now })).unwrap();
                    Value::Null
                }
                "adopt" => rec_val(r.act("offers", json!({ "op": "adopt", "raw": st["raw"], "by": st["by"], "now": now })).unwrap()),
                "proof" => rec_val(r.ask("offers", json!({ "q": "proof", "k": st["k"], "sender": st["sender"], "target": st["target"] })).unwrap()),
                "judge" => rec_val(r.act("offers", json!({ "op": "judge", "sender": st["sender"], "my": st["my"], "proof": st["proof"], "further": st["in"]["further"], "now": now })).unwrap()),
                "judgeIssued" => {
                    let proof = st["in"]["proof"].to_string();
                    rec_val(r.act("offers", json!({ "op": "judge", "sender": st["sender"], "my": st["my"], "proof": proof, "further": st["in"]["further"], "now": now })).unwrap())
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "offers {name} step {i} ({}): answer", st["op"]);
            r.check_after("offers", &name, i, st);
        }
    }
}
