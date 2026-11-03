//! A circle invitation taken in on this device under attack (4012e): forged,
//! replayed, foreign and over-long input against the order the core keeps —
//! no write of another module before the founder proof held, no admission
//! from somebody who is not my guardian or not the inviter, no second
//! question about a roster already asked, junk refused before anything is
//! written. Through the JSON face; the web's stores are a scripted world.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const WRITES: [&str; 12] = ["markAdmitted", "undismiss", "askGuardian", "hold", "readmit", "saveMeta", "mirror", "addMember", "saveChat", "areas", "clearAdmission", "retire"];

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// Runs `op` to its end; `world(fn, args)` answers as the web would (a value,
/// sent as JSON text). Returns the answer and every ask (fn, args) in order.
fn run(op: &str, args: Value, world: &dyn Fn(&str, &[Value]) -> Value) -> (Result<Value, CoreError>, Vec<(String, Vec<Value>)>) {
    let m = model();
    let mut answers = Map::new();
    let mut asked = Vec::new();
    loop {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(Value::Object(o)) if o.contains_key("need") => {
                for n in o["need"].as_array().unwrap() {
                    let f = n["fn"].as_str().unwrap().to_string();
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)).collect();
                    let v = world(&f, &a);
                    answers.insert(n["key"].as_str().unwrap().into(), if v.is_null() { Value::Null } else { json!(v.to_string()) });
                    asked.push((f, a));
                }
            }
            other => return (other.map(|v| v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)), asked),
        }
    }
}

fn writes(asked: &[(String, Vec<Value>)]) -> Vec<String> {
    asked.iter().filter(|(f, _)| WRITES.contains(&f.as_str())).map(|(f, _)| f.clone()).collect()
}

fn inv(o: Value) -> Value {
    let mut base = json!({
        "groupId": "g1", "name": "Kreis", "senderDeviceId": "inv1", "fromInvitation": true, "heldAt": 1,
        "members": [{ "deviceId": "inv1", "displayName": "Ina", "role": "owner" }, { "deviceId": "me1" }],
    });
    for (k, v) in o.as_object().unwrap() {
        base[k] = v.clone();
    }
    base
}

const ME: &str = r#"{"deviceId":"me1","displayName":"Ich"}"#;

/// A fresh device: nothing stands, every write is taken.
fn fresh(verdict: Value) -> impl Fn(&str, &[Value]) -> Value {
    move |f, _| match f {
        "binding" => verdict.clone(),
        "meta" | "held" => Value::Null,
        "members" => json!([]),
        "rejections" => json!(0),
        "saveChat" | "markAdmitted" | "retire" | "askGuardian" => json!(true),
        "admission" => json!("guardian"),
        "mayJoin" | "removedByMe" | "ended" | "dismissed" | "hasChat" | "unknown" | "myGuardian" | "accountProven" => json!(false),
        _ => Value::Null,
    }
}

#[test]
fn a_forged_founder_proof_writes_nothing_of_the_group() {
    let me: Value = serde_json::from_str(ME).unwrap();
    for i in [inv(json!({})), inv(json!({ "founderProof": { "forged": true } })), inv(json!({ "fromInvitation": false }))] {
        let (r, asked) = run("applyHeldGroupInvitation", json!({ "inv": i, "me": me }), &fresh(json!({ "kind": "reject" })));
        assert_eq!(r.unwrap(), Value::Null);
        assert!(writes(&asked).is_empty(), "no write before the proof held: {:?}", writes(&asked));
    }
    // The drain takes back a yes THIS run stored when the proof no longer holds.
    let world = |f: &str, a: &[Value]| match f {
        "heldAll" => json!([inv(json!({ "senderDeviceId": "par1" }))]),
        "myGuardian" => json!(a[0] == json!("par1")),
        _ => fresh(json!({ "kind": "reject" }))(f, a),
    };
    let (r, asked) = run("drainHeldGroupInvitations", json!({ "me": me }), &world);
    assert_eq!(r.unwrap(), json!([]));
    assert_eq!(writes(&asked), ["markAdmitted", "clearAdmission", "retire", "undismiss"]);
}

#[test]
fn a_replayed_question_is_not_asked_twice() {
    let digest = |f: &str, a: &[Value]| match f {
        "held" => inv(json!({ "reaskedFor": "rd-1" })),
        "digest" => json!("rd-1"),
        _ => fresh(json!({ "kind": "unbound" }))(f, a),
    };
    let (r, asked) = run("reaskGuardianForHeldInvitation", json!({ "groupId": "g1", "me": "me1" }), &digest);
    assert_eq!(r.unwrap(), json!(false));
    assert!(writes(&asked).is_empty(), "the same roster is asked about once");
    // A question that did not get out is recorded as the fact, never as asked.
    let refused = |f: &str, a: &[Value]| if f == "askGuardian" { json!(false) } else { fresh(json!({ "kind": "unbound" }))(f, a) };
    let (_, asked) = run("parkGroupInvitation", json!({ "inv": inv(json!({ "guardianAsked": true })), "opts": { "me": "me1", "inviterName": "Ina" } }), &refused);
    let held = &asked.iter().find(|(f, _)| f == "hold").unwrap().1[0];
    assert_eq!(held["guardianAsked"], json!(false));
}

#[test]
fn a_foreign_sender_lets_nobody_in() {
    // Not my guardian, a forged transport, another level: no admission written.
    for (sender, peer, level, guardian) in [("x", "x", "guardian", false), ("par1", "forged", "guardian", false), ("par1", "par1", "none", true), ("", "par1", "guardian", true)] {
        let world = move |f: &str, a: &[Value]| match f {
            "admission" => json!(level),
            "myGuardian" => json!(guardian),
            _ => fresh(json!({ "kind": "unbound" }))(f, a),
        };
        let (r, asked) = run("admitIfInvitedByGuardian", json!({ "groupId": "g1", "senderDeviceId": sender, "transportPeer": peer }), &world);
        assert_eq!(r.unwrap(), json!(false), "{sender}/{peer}/{level}");
        assert!(writes(&asked).is_empty());
    }
    // A group message of my guardian counts only where he invited — matched
    // against the transport, never the claimed sender.
    let world = |f: &str, a: &[Value]| match f {
        "held" => inv(json!({ "senderDeviceId": "someone-else" })),
        "accountProven" => json!(a[0] == a[1]),
        "myGuardian" => json!(true),
        _ => fresh(json!({ "kind": "unbound" }))(f, a),
    };
    let owner = json!([{ "deviceId": "par1", "role": "owner" }]);
    let (r, asked) = run("admitIfGroupMessageFromInvitingGuardian", json!({ "groupId": "g1", "senderDeviceId": "par1", "transportPeer": "par1", "broughtMembers": owner }), &world);
    assert_eq!(r.unwrap(), json!(false));
    assert!(writes(&asked).is_empty());
}

#[test]
fn over_long_and_junk_input_is_carried_or_refused_before_any_write() {
    let me: Value = serde_json::from_str(ME).unwrap();
    let many: Vec<Value> = (0..10_000).map(|i| json!({ "deviceId": format!("d{i}"), "displayName": "N".repeat(64) })).collect();
    let (r, asked) = run("parkGroupInvitation", json!({ "inv": inv(json!({ "members": many, "name": "K".repeat(64 * 1024) })), "opts": { "me": "d5", "inviterName": "Ina" } }), &fresh(json!({ "kind": "unbound" })));
    assert_eq!(r.unwrap(), Value::Null);
    let req = &asked.iter().find(|(f, _)| f == "askGuardian").unwrap().1[0];
    assert_eq!(req["members"].as_array().unwrap().len(), 9_999, "only I drop out; the request's own bound cuts the rest");
    for junk in [json!("x"), json!(5), json!({ "0": { "deviceId": "a" } }), json!([null])] {
        let (r, asked) = run("parkGroupInvitation", json!({ "inv": inv(json!({ "members": junk })), "opts": { "me": "me1", "inviterName": "Ina" } }), &fresh(json!({ "kind": "unbound" })));
        assert!(matches!(r, Err(CoreError::Refused("people-type-error"))), "{junk}: refused like the web threw");
        assert!(!writes(&asked).contains(&"askGuardian".to_string()) && !writes(&asked).contains(&"hold".to_string()), "{junk}: nothing held");
    }
    let (r, asked) = run("applyHeldGroupInvitation", json!({ "inv": null, "me": me }), &fresh(json!({ "kind": "unbound" })));
    assert!(matches!(r, Err(CoreError::Refused("people-type-error"))) && asked.is_empty(), "no invitation: refused, nothing asked");
}
