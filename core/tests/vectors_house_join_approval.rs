//! Card 6's house join approval against the web app's vectors
//! (house-join-approval.json, 4012b; writer
//! `scripts/native-shared/vectors/house-join-approval.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapters (`space-join-approve.ts`, `space-join-own-guardian.ts`,
//! `space-join-approval.ts`) call it: the same answer and the same house store
//! after. What only the web knows (`siblings`, `myChild`, `myGuardian`) is
//! answered with what the web said at that step (`web`); where the web threw
//! on such a question, the step's answer is that throw.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-join-approval.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One op of the `roles` part, its rounds answered from the step's `web`;
/// `Err(Some(name))` = the web's answer threw.
fn call(m: &mut AppModel, st: &Value, op: &str, args: &Map<String, Value>, clock: i64, write: bool) -> Result<Result<Value, CoreError>, String> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = match if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) } {
            Ok(v) => v,
            Err(e) => return Ok(Err(e)),
        };
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(Ok(v)) };
        for n in need.as_array().unwrap() {
            let key = n["key"].as_str().unwrap().to_string();
            let arg = n["args"].get(0).and_then(Value::as_str).unwrap_or("undefined").to_string();
            let ans = match n["fn"].as_str().unwrap() {
                "siblings" => st["web"]["siblings"].clone(),
                f @ ("myChild" | "myGuardian") => {
                    let a = &st["web"][f][&arg];
                    match a {
                        Value::Bool(_) => a.clone(),
                        Value::String(t) => return Err(t.trim_start_matches("throws ").to_string()),
                        // The web threw before it could record the answer.
                        _ => return Err("Error".into()),
                    }
                }
                f => panic!("unknown need {f}"),
            };
            answers.insert(key, ans);
        }
    }
    panic!("{op}: still asking");
}

fn put(args: &mut Map<String, Value>, k: &str, v: &Value) {
    if let Some(t) = v.as_str() {
        args.insert(k.into(), json!(t));
    }
}

#[test]
fn house_join_approval_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            let op = st["op"].as_str().unwrap();
            // The web's own state: its answers come with the steps that ask.
            if matches!(op, "sib" | "guard" | "kids") {
                continue;
            }
            if r.common(st) {
                r.check_after("house-join-approval", &name, i, st);
                continue;
            }
            steps += 1;
            let mut args = Map::new();
            let names: &[&str] = match op {
                "own" => &["spaceId", "myId"],
                "auto" => &["row", "myId"],
                "straight" => &["gate", "founderId", "inviteCode"],
                "apply" => &["row", "bundle", "bundleOk", "myId"],
                "plan" => &["sealed", "childPublicKeyJwk", "spaceName"],
                "payload" => &[],
                "answer" => &["spaceId"],
                other => panic!("house-join-approval: no op {other}"),
            };
            for k in names {
                put(&mut args, k, &st[*k]);
            }
            if op == "payload" {
                put(&mut args, "args", &st["a"]);
            }
            let fun = match op {
                "own" => "isOwnHouseAsFounder",
                "auto" => "mayAutoApproveOwnChild",
                "straight" => "joinGoesStraightToGuardian",
                "apply" => "applyApprovedJoin",
                "plan" => "spaceJoinApprovalPlan",
                "answer" => "joinAnswerHouse",
                _ => "spaceJoinApprovalPayload",
            };
            let got = match call(&mut r.m, st, fun, &args, now, op == "apply") {
                Err(e) => json!({ "throws": e }),
                Ok(out) => ret_text(thrown(out)),
            };
            assert_eq!(got, st["ret"], "house-join-approval {name} step {i} ({op}): answer");
            assert!(st["events"].as_array().unwrap().is_empty(), "house-join-approval {name} step {i}: no event is the web's");
            r.check_after("house-join-approval", &name, i, st);
        }
    }
    assert!(steps >= 110, "house-join-approval: {steps} steps");
}
