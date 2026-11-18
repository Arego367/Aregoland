//! Share consent (cover 4458, piece 4458e) against the web app's vectors
//! (people-consent.json; writer `scripts/native-shared/vectors/people-consent.ts`,
//! written before the web ran it on the core): every step through card 4's
//! part `consent` as `share-consent.ts` asks it — the gate answered from the
//! step's `facts` (what other cards and the writer's feature handlers said
//! before the step) whenever the core asks, the writer's handlers' merge
//! rebuilt here — the same answers and the same content in both stores.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn key_of(p: &Value) -> String {
    match p.get("key") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
    }
}

fn known(facts: &Value, extra: &[String], kind: &str, payload: &Value) -> bool {
    let handled = facts["handled"].as_array().unwrap().iter().any(|k| k == kind);
    let k = format!("{kind}:{}", key_of(payload));
    handled && (facts["known"].as_array().unwrap().iter().any(|x| x == &json!(k)) || extra.contains(&k))
}

/// The writer's `accumulate` (pinboard, cost): the items joined.
fn merge(kind: &str, prev: &Value, inc: &Value) -> Value {
    if kind != "pinboard" && kind != "cost" {
        return Value::Null;
    }
    let items = |x: &Value| x.get("items").and_then(|v| v.as_array().cloned()).unwrap_or_default();
    let mut all = items(prev);
    all.extend(items(inc));
    json!(json!({ "key": key_of(inc), "items": all }).to_string())
}

fn guardian(r: &Rig, child: bool, gs: &Value) -> bool {
    r.ask("consent", json!({ "q": "guardian", "child": child, "guardians": gs.to_string() })).unwrap() == json!(true)
}

#[test]
fn share_consent_step_by_step() {
    let v = vectors("consent");
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 150, "too few steps");
    let mut r = rig();
    let mut applied: Vec<String> = Vec::new();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("consent step {i} {} {}", step["op"], step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let f = &step["facts"];
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.raw(step["key"].as_str().unwrap(), &step["value"]);
                Value::Null
            }
            "clock" | "family" | "anchor" => step["ret"].clone(),
            "shareId" => r.ask("consent", json!({ "q": "id", "kind": step["kind"], "objectId": step["objectId"] })).unwrap(),
            "memberAnswer" => r.ask("consent", json!({ "q": "memberAnswer", "kind": step["kind"], "member": step["member"] })).unwrap(),
            "gate" => {
                let input = &step["input"];
                let kind = input["kind"].as_str().unwrap();
                let mut answers = json!({});
                loop {
                    let out = r.act("consent", json!({ "op": "gate", "input": input.to_string(), "answers": answers.to_string(), "now": step["now"] })).unwrap_or_else(|e| panic!("{at}: {e}"));
                    if let Some(res) = out.get("result") {
                        break res.clone();
                    }
                    let need = out["need"].as_str().unwrap();
                    answers[need] = match need {
                        "proven" | "own" | "locked" => f[need].clone(),
                        "known" => json!(known(f, &applied, kind, &input["payload"])),
                        "guardian" => json!(guardian(&r, f["child"] == json!(true), &f["guardians"])),
                        "members" => {
                            let gid = out["gid"].as_str().unwrap();
                            json!({ "gid": gid, "list": f["members"].get(gid).cloned().unwrap_or(json!([])) })
                        }
                        "merge" => merge(kind, &serde_json::from_str(out["prev"].as_str().unwrap()).unwrap(), &input["payload"]),
                        "name" => f["name"].clone(),
                        other => panic!("{at}: unknown need {other}"),
                    };
                }
            }
            "accept" => {
                let id = step["id"].as_str().unwrap();
                let got: Value = serde_json::from_str(r.ask("consent", json!({ "q": "get", "id": id })).unwrap().as_str().unwrap()).unwrap();
                let handled = got.is_object() && step_handled(&got["kind"]);
                if handled && got["payload"]["boom"] != json!(true) {
                    applied.push(format!("{}:{}", got["kind"].as_str().unwrap(), key_of(&got["payload"])));
                    r.act("consent", json!({ "op": "remove", "id": id })).unwrap();
                    json!(true)
                } else {
                    json!(false)
                }
            }
            "decline" => {
                r.act("consent", json!({ "op": "decline", "id": step["id"] })).unwrap();
                Value::Null
            }
            "remove" => {
                r.act("consent", json!({ "op": "remove", "id": step["id"] })).unwrap();
                Value::Null
            }
            "fromPerson" => {
                let list: Value = serde_json::from_str(r.ask("consent", json!({ "q": "fromPerson", "person": step["person"], "bound": f["bound"] })).unwrap().as_str().unwrap()).unwrap();
                json!(list.as_array().unwrap().iter().map(|s| s["id"].clone()).collect::<Vec<_>>())
            }
            "withdraw" => {
                let mut answers = json!({});
                loop {
                    let out = r.act("consent", json!({ "op": "withdraw", "kind": step["kind"], "objectId": step["objectId"], "peer": step["peer"], "answers": answers.to_string() })).unwrap();
                    if out.get("need").is_some() {
                        answers["proven"] = f["proven"].clone();
                        continue;
                    }
                    break out["done"].clone();
                }
            }
            "reconcile" => {
                let list: Value = serde_json::from_str(r.ask("consent", json!({ "q": "list" })).unwrap().as_str().unwrap()).unwrap();
                let locked = f["locked"] == json!(true);
                let mut keep = Vec::new();
                let mut changed = false;
                for s in list.as_array().unwrap() {
                    let kind = s["kind"].as_str().unwrap_or("");
                    let mut answers = json!({});
                    let take = loop {
                        let out = r.ask("consent", json!({ "q": "reconcileOne", "share": s.to_string(), "handled": step_handled(&s["kind"]), "locked": locked, "answers": answers.to_string() })).unwrap();
                        match out.get("need").and_then(Value::as_str) {
                            Some("known") => answers["known"] = json!(known(f, &applied, kind, &s["payload"])),
                            Some("members") => {
                                let gid = out["gid"].as_str().unwrap();
                                let from = s["fromDeviceId"].as_str().unwrap_or("");
                                answers["members"] = json!({ "gid": gid, "list": f["members"][from].get(gid).cloned().unwrap_or(json!([])) });
                            }
                            _ => break out["apply"] == json!(true),
                        }
                    };
                    if take {
                        applied.push(format!("{kind}:{}", key_of(&s["payload"])));
                        changed = true;
                    } else {
                        keep.push(s.clone());
                    }
                }
                if changed {
                    r.act("consent", json!({ "op": "save", "list": Value::Array(keep).to_string() })).unwrap();
                }
                Value::Null
            }
            "guardian" => {
                let who = step["who"].as_str().unwrap();
                let child = f["child"] == json!(true);
                let device = !who.is_empty() && r.ask("consent", json!({ "q": "device", "signer": json!(who).to_string(), "child": child, "guardians": f["guardiansSelf"].to_string() })).unwrap() == json!(true);
                let claimed = !who.is_empty() && r.ask("consent", json!({ "q": "claimed", "id": json!(who).to_string(), "rosters": f["rosters"].to_string() })).unwrap() == json!(true);
                json!({ "sender": guardian(&r, child, &f["guardiansPeer"]), "device": device, "claimed": claimed })
            }
            "toGuardian" => r.act("consent", json!({ "op": "toGuardian", "kind": step["kind"], "objectId": step["objectId"], "locked": f["locked"], "guardians": f["guardianCount"] })).unwrap(),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, key) in [("pending", "aregoland_pending_shares"), ("declined", "aregoland_declined_shares")] {
            // The committed file is key-sorted, so what goes in carries sorted members: the
            // stores are compared as JSON values (the exact bytes are the web's byte proof).
            let parse = |t: Option<&str>| t.map(|t| serde_json::from_str::<Value>(t).unwrap_or(json!(t)));
            assert_eq!(parse(r.seen(key).as_deref()), parse(step["stores"][name].as_str()), "{at}: store {name}");
        }
    }
}

/// The kinds the writer registered a handler for.
fn step_handled(kind: &Value) -> bool {
    ["shopping_list", "bring_list", "poll", "calendar", "timetable", "food_offer", "pinboard", "cost"].iter().any(|k| kind == &json!(k))
}
