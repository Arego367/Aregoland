//! Attacks on card 6's founding and closing (4009z,
//! `core/src/cards/house/server/founding.rs`): what a stranger, a forged
//! founder row, a refused proof, a full store or a hostile new-house form can
//! make the core do.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const AT: i64 = 1_792_584_000_000;
const ME: &str = "1fb21870d61a349ff2c0b1d3";
const FOUNDER: &str = "2ac31981e72b45a003d1c2e4";

fn rig() -> AppModel {
    let store = Arc::new(MemoryStore::default());
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| AT) })
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

/// One op until it answers; returns the answer and the needs asked, in order.
fn ask(m: &mut AppModel, op: &str, args: Value, mut web: impl FnMut(&str, &[Value]) -> Value) -> (Value, Vec<String>) {
    let mut seen = vec![];
    let mut answers = Map::new();
    let mut base = args.as_object().unwrap().clone();
    base.insert("at".into(), json!(AT.to_string()));
    for _ in 0..64 {
        let mut q = base.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ "server": q })).unwrap_or_else(|e| panic!("{op}: {e:?}"));
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let f = n["fn"].as_str().unwrap().to_string();
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)).collect();
                    answers.insert(n["key"].as_str().unwrap().into(), web(&f, &a));
                    seen.push(f);
                }
            }
            _ => return (done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null), seen),
        }
    }
    panic!("{op}: still asking")
}

fn web(proof: bool, kept: bool, can_sign: bool) -> impl FnMut(&str, &[Value]) -> Value {
    move |f, _| match f {
        "createSpaceDeath" => if proof { json!(true) } else { Value::Null },
        "isSpaceDead" => json!(kept),
        "canSign" => json!(can_sign),
        _ => Value::Null,
    }
}

fn close_args(founder: &str, members: Value, visibility: &str) -> Value {
    json!({ "deviceId": t(json!(ME)), "listIndex": t(json!(0)), "space": t(json!({ "id": "s1", "name": "Haus", "founderId": founder, "visibility": visibility, "members": members })) })
}

#[test]
fn a_stranger_cannot_even_start_a_close() {
    let mut m = rig();
    for members in [json!([]), json!([{ "deviceId": FOUNDER }]), json!([{ "deviceId": FOUNDER }, { "deviceId": "x", "memberDevices": { "devices": [{ "deviceId": ME }] } }]), json!([{ "deviceId": FOUNDER, "memberDevices": { "devices": [{ "deviceId": "" }, { "deviceId": null }] } }])] {
        let (out, seen) = ask(&mut m, "closeHouse", close_args(FOUNDER, members.clone(), "public"), web(true, true, true));
        assert_eq!(out, json!("not-founder"), "{members}");
        assert!(seen.is_empty(), "{members}: {seen:?}");
    }
}

#[test]
fn without_a_proof_nothing_is_recorded_sent_or_purged() {
    let mut m = rig();
    let (out, seen) = ask(&mut m, "closeHouse", close_args(ME, json!([{ "deviceId": ME }]), "public"), web(false, true, true));
    assert_eq!(out, json!("sign-failed"));
    assert_eq!(seen, vec!["createSpaceDeath"]);
}

#[test]
fn a_proof_this_device_does_not_hold_never_goes_out() {
    let mut m = rig();
    let (out, seen) = ask(&mut m, "closeHouse", close_args(ME, json!([{ "deviceId": ME }]), "public"), web(true, false, true));
    assert_eq!(out, json!("store-failed"));
    assert_eq!(seen, vec!["createSpaceDeath", "recordSpaceDeath", "isSpaceDead"]);
}

#[test]
fn the_close_keeps_its_order() {
    let mut m = rig();
    let (out, seen) = ask(&mut m, "closeHouse", close_args(ME, json!([{ "deviceId": ME }, { "deviceId": "b" }]), "private"), web(true, true, true));
    assert_eq!(out, json!("closed"));
    assert_eq!(seen, vec!["createSpaceDeath", "recordSpaceDeath", "isSpaceDead", "rememberClosedSpace", "broadcastSpaceDeath", "canSign", "setPurgePending", "flushSpacePurges", "purgeSpaceData"]);
}

#[test]
fn the_directory_fallback_only_for_a_public_house_and_a_key() {
    for (visibility, can_sign, want) in [("public", true, true), ("public", false, false), ("private", true, false), ("Public", true, false), ("", true, false)] {
        let mut m = rig();
        let mut fallback = None;
        ask(&mut m, "closeHouse", close_args(ME, json!([{ "deviceId": ME }]), visibility), |f, a| {
            if f == "flushSpacePurges" {
                fallback = Some(a[1].clone());
            }
            web(true, true, can_sign)(f, a)
        });
        assert_eq!(fallback, Some(json!(want)), "{visibility} {can_sign}");
    }
}

#[test]
fn the_founders_other_device_closes_in_the_founders_name() {
    let mut m = rig();
    let mut asked = None;
    let members = json!([{ "deviceId": FOUNDER, "memberDevices": { "devices": [{ "deviceId": ME }] } }]);
    let (out, _) = ask(&mut m, "closeHouse", close_args(FOUNDER, members, "private"), |f, a| {
        if f == "createSpaceDeath" {
            asked = Some(a[0].clone());
        }
        web(true, true, true)(f, a)
    });
    assert_eq!(out, json!("closed"));
    let a = asked.unwrap();
    assert_eq!(a["founderId"], json!(FOUNDER));
    assert_eq!(a["founderDevices"]["devices"][0]["deviceId"], json!(ME));
}

#[test]
fn a_new_house_takes_nothing_but_its_form_fields() {
    let mut m = rig();
    let evil = json!({ "founderId": ME, "name": " Haus ", "description": "", "template": "verein", "color": "#000", "tags": [], "features": {},
        "fsk": 0, "visibility": "public", "members": [{ "deviceId": "intruder", "role": "founder" }], "payStatus": "active", "founderGoneAction": "dissolve", "id": "chosen" });
    let (out, _) = ask(&mut m, "newHouseRecord", json!({ "o": t(evil) }), |f, _| match f {
        "createSpaceId" => json!("sp-x"),
        "makeInitialSpacePayState" => json!({ "paidUntil": "2026-11-01T00:00:00.000Z", "autoRenew": true, "payStatus": "trial" }),
        "ownShareableNameAs" => json!("Mia"),
        _ => Value::Null,
    });
    assert_eq!(out["id"], json!("sp-x"));
    assert_eq!(out["fsk"], json!(18));
    assert_eq!(out["visibility"], json!("private"));
    assert_eq!(out["payStatus"], json!("trial"));
    assert_eq!(out["founderGoneAction"], json!("transfer"));
    assert_eq!(out["members"], json!([{ "deviceId": ME, "displayName": "Mia", "role": "founder", "joinedAt": "2026-10-21T12:00:00.000Z" }]));
    assert_eq!(out["name"], json!("Haus"));
}

#[test]
fn random_answers_never_break_an_op() {
    let answers = [json!(null), json!(true), json!(false), json!(7), json!("x"), json!([]), json!({})];
    for a in &answers {
        let mut m = rig();
        let w = |_: &str, _: &[Value]| a.clone();
        ask(&mut m, "closeHouse", close_args(ME, json!([{ "deviceId": ME }]), "public"), w);
        ask(&mut m, "newHouseRecord", json!({ "o": t(json!({ "founderId": ME, "name": "H", "description": "" })) }), w);
    }
}
