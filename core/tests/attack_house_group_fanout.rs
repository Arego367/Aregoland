//! Attacks on the circle's group event fan-out (4014e,
//! `core/src/cards/house/group_fanout.rs`). The plan decides who hears my
//! name and who gets the full member list with the group's founder proof:
//! my name must never reach a recipient the profile rule holds it from, the
//! invitation with the list only the member just added, and a recipient
//! counts as served only when it really was.

use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const P: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const N: &str = "d1d1d1d1d1d1d1d1d1d1d1d1";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, op: &str, args: Value, may: &[&str]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = Map::new();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        let out = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = out.get("need").and_then(Value::as_array) else {
            return Ok(match out {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                other => other,
            });
        };
        for n in need {
            let id: Value = serde_json::from_str(n["args"][0].as_str().unwrap_or("null")).unwrap();
            answers.insert(n["key"].as_str().unwrap().into(), json!(may.iter().any(|d| id == json!(d))));
        }
    }
    panic!("{op}: still asking");
}

fn t(id: &str) -> Value {
    json!({ "deviceId": id, "roomId": format!("{ME}:{id}") })
}

fn plan(m: &AppModel, partial: Value, recipients: Vec<Value>, may: &[&str]) -> Value {
    ask(m, "groupEventSends", json!({ "me": { "deviceId": ME, "displayName": "Ana" }, "groupId": "group-x", "partial": partial, "recipients": recipients,
        "ts": "t", "members": [{ "deviceId": ME, "displayName": "Ana", "role": "owner", "secret": "never" }, { "deviceId": N, "displayName": "Neu" }], "groupMeta": { "name": "K" } }), may).unwrap()
}

/// My name reaches only who may see it; everyone else gets the event without it.
#[test]
fn my_name_reaches_only_who_may_see_it() {
    let m = model();
    let out = plan(&m, json!({ "action": "left" }), vec![t(P), t(N)], &[P]);
    for part in out[0]["parts"].as_array().unwrap() {
        let to: Vec<&str> = part["to"].as_array().unwrap().iter().map(|r| r["deviceId"].as_str().unwrap()).collect();
        let name = &part["evt"]["senderName"];
        if to.contains(&N) {
            assert_eq!(name, &json!(""), "{part}");
        } else {
            assert_eq!(name, &json!("Ana"));
        }
    }
    // Nobody may: no part carries it.
    let out = plan(&m, json!({ "action": "left" }), vec![t(P), t(N)], &[]);
    assert!(out[0]["parts"].as_array().unwrap().iter().all(|p| p["evt"]["senderName"] == json!("")));
}

/// The full member list with the meta goes to the member just added, and to nobody else.
#[test]
fn the_invitation_goes_only_to_the_new_member() {
    let m = model();
    let out = plan(&m, json!({ "action": "member_added", "member": { "deviceId": N } }), vec![t(P), t(N)], &[P, N]);
    let announce = &out[0];
    assert_eq!(announce["wait"], json!(false));
    let to: Vec<&str> = announce["parts"][0]["to"].as_array().unwrap().iter().map(|r| r["deviceId"].as_str().unwrap()).collect();
    assert_eq!(to, vec![N]);
    // Only id, name, avatar and role of each member travel.
    let members = announce["parts"][0]["evt"]["members"].as_array().unwrap();
    assert!(members.iter().all(|mm| mm.get("secret").is_none()), "{members:?}");
    let rest = &out[1];
    assert_eq!(rest["parts"][0]["evt"]["action"], json!("member_added"));
    assert!(rest["parts"][0]["evt"].get("members").is_none());
    // A member_added naming someone who is no recipient sends no invitation.
    let out = plan(&m, json!({ "action": "member_added", "member": { "deviceId": "stranger" } }), vec![t(P)], &[P]);
    assert_eq!(out.as_array().unwrap().len(), 1);
    assert!(out[0]["parts"][0]["evt"].get("groupMeta").is_none());
}

/// A recipient without a target, or pending without a held parking, is not served.
#[test]
fn served_means_really_served() {
    let m = model();
    let served = |out: Value| ask(&m, "groupFanoutServed", json!({ "recipients": [t(P), t(N)], "outcome": out }), &[]).unwrap();
    assert_eq!(served(json!({ "targets": [{ "deviceId": P }, { "deviceId": N }], "pendingDeviceIds": [], "parkedDeviceIds": [] })), json!(true));
    assert_eq!(served(json!({ "targets": [{ "deviceId": P }], "pendingDeviceIds": [], "parkedDeviceIds": [] })), json!(false));
    assert_eq!(served(json!({ "targets": [{ "deviceId": P }, { "deviceId": N }], "pendingDeviceIds": [N], "parkedDeviceIds": [] })), json!(false));
    assert_eq!(served(json!({ "targets": [{ "deviceId": P }, { "deviceId": N }], "pendingDeviceIds": [N], "parkedDeviceIds": [N] })), json!(true));
}

/// A thousand recipients are planned in bounded time and each gets exactly one part.
#[test]
fn many_recipients_stay_bounded() {
    let m = model();
    let rcp: Vec<Value> = (0..1000).map(|i| t(&format!("r{i}"))).collect();
    let may: Vec<String> = (0..500).map(|i| format!("r{i}")).collect();
    let may: Vec<&str> = may.iter().map(String::as_str).collect();
    let tm = Instant::now();
    let out = plan(&m, json!({ "action": "left" }), rcp, &may);
    assert!(tm.elapsed() < Duration::from_secs(30), "took {:?}", tm.elapsed());
    let total: usize = out[0]["parts"].as_array().unwrap().iter().map(|p| p["to"].as_array().unwrap().len()).sum();
    assert_eq!(total, 1000);
}
