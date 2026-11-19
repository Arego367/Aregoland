//! The pairing send rules (cover 4458, piece 4458y) against the web app's
//! vectors (people-pairing.json; writer
//! `scripts/native-shared/vectors/people-pairing.ts`, written before the web
//! asked the core): card 4's part `pairing`, handed each step's `in` facts,
//! plans what the web did — refused or queued or sent, sealed with which key,
//! from which house, woken or not, the answer; the recommendation's sealed
//! content; the pairing's proof and resend; the payload the server reads; the
//! path a queued job takes again.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

/// What `postWithRetry` ends with over the stub's answers: 2xx and 4xx end it,
/// 5xx and no answer try again, three times.
fn outcome(answers: &[Value]) -> Value {
    let mut last = 0.0;
    for n in 0..3 {
        let Some(a) = answers.get(n) else { break };
        let status = a["status"].as_f64().unwrap();
        if (200.0..300.0).contains(&status) {
            let d = &a["json"]["delivered"];
            return json!({ "ok": true, "status": status, "error": null, "delivered": if d.is_boolean() { d.clone() } else { Value::Null } });
        }
        if (400.0..500.0).contains(&status) {
            let e = &a["json"]["error"];
            return json!({ "ok": false, "status": status, "error": if e.is_string() { e.clone() } else { Value::Null }, "delivered": null });
        }
        last = status;
    }
    json!({ "ok": false, "status": last, "error": null, "delivered": null })
}

fn parsed(t: &Value) -> Value {
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

#[test]
fn the_pairing_send_rules_step_by_step() {
    let v = vectors("pairing");
    let r = rig();
    let ask = |q: Value| r.ask("pairing", q).unwrap();
    let ttl = ask(json!({ "q": "tables" }))["payloadTtl"].clone();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let mut queued: Vec<Value> = Vec::new();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("pairing {} step {i} {}", sc["name"], st["op"]);
            let f = &st["in"];
            let target = format!("@{}", st["target"].as_str().unwrap_or(""));
            let posts = st["posts"].as_array().cloned().unwrap_or_default();
            let answers = st["answers"].as_array().cloned().unwrap_or_default();
            let ret = st["ret"].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()).unwrap_or(Value::Null);
            // Every post that carried a payload shows the server no name, no AL-ID, a payload of the core's lifetime.
            for p in &posts {
                if p["payload"].is_object() {
                    assert_eq!(p["payload"]["displayName"], json!(""), "{at}");
                    assert_eq!(p["payload"]["hasAlId"], json!(false), "{at}");
                    assert_eq!(p["payload"]["ttl"].as_f64(), ttl.as_f64(), "{at}");
                    assert_eq!(p["signature"], json!(true), "{at}");
                }
            }
            let own_sealed = |proof: bool| -> Value {
                let payload = json!({ "v": 1, "deviceId": "@ME", "displayName": "Ich", "publicKeyJwk": {}, "exp": 1, "n": "x" }).to_string();
                let mut s = parsed(&ask(json!({ "q": "sealName", "payload": payload, "proof": if proof { json!("proof") } else { Value::Null } })));
                if proof {
                    s["pairing_proof"] = json!("string");
                }
                s
            };
            match st["op"].as_str().unwrap() {
                "req" => {
                    let plan = ask(json!({
                        "q": "request", "fromOutbox": st["fromOutbox"] == json!(true), "profile": false,
                        "unverified": f["unverified"], "approved": f["approved"], "touch": f["touch"], "learned": f["learned"],
                        "handed": f["handed"] == json!(true), "saved": f["saved"], "space": st["space"], "queuedSpace": f["queuedSpace"],
                    }));
                    let req_posts: Vec<&Value> = posts.iter().filter(|p| p["path"].as_str().unwrap().starts_with("/contact-request/")).collect();
                    if plan["refuse"] == json!(true) || plan["queue"] == json!(true) {
                        assert!(req_posts.is_empty(), "{at}: refused or queued, yet posted");
                        assert_eq!(ret, plan["ret"], "{at}");
                    } else {
                        assert!(!req_posts.is_empty(), "{at}: the web did not post");
                        let p = req_posts[0];
                        assert_eq!(p["path"], json!(format!("/contact-request/{target}")), "{at}");
                        let key_of = if plan["key"] == json!("handed") { format!("{}", st["handed"].as_str().unwrap()) } else { target[1..].to_string() };
                        assert_eq!(p["sealedFor"], json!(key_of), "{at}: sealed with another key");
                        assert_eq!(p.get("space_id").cloned().unwrap_or(Value::Null), plan["space"], "{at}");
                        assert_eq!(p["sealed"], own_sealed(false), "{at}");
                        let o = outcome(&answers);
                        let after = ask(json!({ "q": "requestAfter", "ok": o["ok"], "status": o["status"], "error": o["error"], "delivered": o["delivered"] }));
                        assert_eq!(ret, after["ret"], "{at}");
                        let woke = posts.iter().any(|p| p["path"] == json!("/push/wakeup"));
                        assert!(!woke || after["wake"] == json!(true), "{at}: woken against the rule");
                    }
                }
                "share" => {
                    let plan = ask(json!({ "q": "share", "fromOutbox": st["fromOutbox"] == json!(true), "locked": f["locked"] }));
                    if plan["refuse"] == json!(true) {
                        assert!(posts.is_empty(), "{at}");
                        assert_eq!(ret, json!(false), "{at}");
                    } else if let Some(p) = posts.first() {
                        let rec = format!("@{}", st["rec"].as_str().unwrap());
                        let which = ask(json!({ "q": "recKey", "passed": st.get("recKey").is_some(), "contact": f["recContact"] == json!(true), "learned": f["recLearned"] == json!(true) }));
                        let rec_key = match which.as_str() {
                            Some("passed") => json!(format!("@{}", st["recKey"].as_str().unwrap())),
                            Some(_) => json!(rec),
                            None => Value::Null,
                        };
                        let want = parsed(&ask(json!({
                            "q": "shareSealed", "personal": f["personal"], "name": "\"Ich\"", "recId": rec, "recName": "\"Empfohlen\"", "recKey": rec_key.to_string(), "recAlId": f["recAlId"],
                        })));
                        assert_eq!(p["sealed"], want, "{at}");
                        assert_eq!(p["sealedFor"], json!(target[1..].to_string()), "{at}");
                        assert_eq!(ret, outcome(&answers)["ok"], "{at}");
                    } else {
                        assert_eq!(ret, json!(false), "{at}: no post, yet sent");
                    }
                }
                "sym" => {
                    let has_key = !st["key"].is_null();
                    let d = ask(json!({ "q": "deliver", "kind": "sym-pairing", "hasKey": has_key }));
                    let o = outcome(&answers);
                    if let Some(p) = posts.first() {
                        assert!(has_key || (d["lookContact"] == json!(true) && f["stored"] == json!(true)), "{at}: sealed without a key");
                        assert_eq!(p["sealed"], own_sealed(d["proof"] == json!(true) && f["redeemed"] == json!(true)), "{at}");
                        let again = ask(json!({ "q": "symAfter", "active": st["retry"], "ok": o["ok"], "delivered": o["delivered"], "touch": f["touch"] }));
                        assert_eq!(again["retry"] == json!(true), posts.len() > 1, "{at}: the resend");
                    } else {
                        assert!(!has_key && f["stored"] != json!(true), "{at}: a key in hand, nothing went out");
                    }
                    assert_eq!(ret, o["ok"], "{at}");
                }
                "raw" => queued = serde_json::from_str::<Vec<Value>>(st["value"].as_str().unwrap()).unwrap(),
                "flush" => {
                    let mut want: Vec<String> = queued
                        .iter()
                        .filter_map(|job| {
                            let w = ask(json!({
                                "q": "redeliver", "kind": job["kind"], "profile": job.get("fromIdentityId").is_some(),
                                "hasKey": job.get("recipientPublicKeyJwk").is_some_and(|k| !k.is_null()), "hasRecommended": job.get("recommended").is_some(),
                            }));
                            w["path"].as_str().map(|p| match p { "sym" => "sym-pairing", "request" => "contact-request", _ => "contact-share" }.to_string())
                        })
                        .collect();
                    let mut got: Vec<String> = posts.iter().map(|p| p["path"].as_str().unwrap().split('/').nth(1).unwrap().to_string()).collect();
                    want.sort();
                    got.sort();
                    assert_eq!(got, want, "{at}: the paths the queued jobs took");
                }
                _ => {}
            }
            checked += 1;
        }
    }
    assert!(checked > 40, "too few steps: {checked}");
}
