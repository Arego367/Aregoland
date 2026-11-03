//! Card 6's house join gate under attack (4012c): forged, replayed, foreign
//! and over-long input against the gate, the wall, the tile and the child's
//! requests to its guardians — through the JSON face. The gate decides what
//! a child is shown before the server's own bolt; the wishes are the receive
//! anchor for a guardian's yes, so a stored entry must not unlock more than
//! it says.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const WISH: &str = "aregoland_child_space_join_wish";
const SPACES: &str = "aregoland_spaces";
const T0: i64 = 1_792_584_000_000;
const DAY: i64 = 24 * 60 * 60 * 1000;

/// One `roles` op, the facts answered from `facts`; the facts asked come back.
fn op(r: &mut Rig, name: &str, args: Value, write: bool, facts: &Value) -> (Result<Value, CoreError>, Vec<String>) {
    let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    let mut answers = Map::new();
    let mut asked = Vec::new();
    for _ in 0..20 {
        let mut q = base.clone();
        q.insert("clock".into(), json!(r.now.load(Ordering::SeqCst).to_string()));
        q.insert(if write { "op" } else { "q" }.into(), json!(name));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = match if write { r.m.act(Card::House, json!({ "roles": q })) } else { r.m.query(Card::House, json!({ "roles": q })) } {
            Ok(v) => v,
            Err(e) => return (Err(e), asked),
        };
        let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
            return (Ok(done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)), asked);
        };
        for n in need.as_array().unwrap() {
            let f = n["fn"].as_str().unwrap().to_string();
            answers.insert(n["key"].as_str().unwrap().to_string(), facts[&f].clone());
            asked.push(f);
        }
    }
    panic!("{name}: still asking");
}

fn child() -> Value {
    json!({ "fsk": 6, "guardians": ["g1"], "confirmed": true, "child": true, "unverified": false })
}

fn with(f: Value, k: &str, v: Value) -> Value {
    let mut f = f;
    f[k] = v;
    f
}

fn wishes(r: &Rig) -> Vec<Value> {
    let (got, _) = op(&mut rig_on(r), "loadSpaceJoinWishes", json!({}), false, &child());
    got.unwrap().as_array().unwrap().clone()
}

/// A rig that reads the same wish store.
fn rig_on(r: &Rig) -> Rig {
    let n = rig();
    for k in [WISH, SPACES] {
        if let Some(b) = r.store.get(&LocalKey::known(k).unwrap()).unwrap() {
            n.store.raw_put(&LocalKey::known(k).unwrap(), Some(&String::from_utf8(b).unwrap()));
        }
    }
    n
}

#[test]
fn an_unconfirmed_or_missing_guardian_never_opens_the_guardian_way() {
    let mut r = rig();
    for (what, f) in [
        ("unconfirmed", with(child(), "confirmed", json!(false))),
        ("no guardian", with(child(), "guardians", json!([]))),
        ("guardians not a list", with(child(), "guardians", json!({ "g1": true }))),
        ("guardians null", with(child(), "guardians", Value::Null)),
    ] {
        let (got, _) = op(&mut r, "spaceJoinGate", json!({}), false, &f);
        assert_eq!(got.ok(), if what == "guardians null" { None } else { Some(json!("blocked")) }, "{what}");
    }
}

#[test]
fn the_wall_holds_an_unverified_account_without_its_guardian() {
    let mut r = rig();
    let unverified = with(with(child(), "fsk", json!(0)), "unverified", json!(true));
    assert_eq!(op(&mut r, "houseJoinWalled", json!({}), false, &unverified).0.unwrap(), json!(false), "a linked child goes to its guardian");
    for (what, f) in [
        ("an adult unverified", with(unverified.clone(), "child", json!(false))),
        ("a child whose guardian is unconfirmed", with(unverified.clone(), "confirmed", json!(false))),
        ("a child without a guardian", with(unverified.clone(), "guardians", json!([]))),
    ] {
        assert_eq!(op(&mut r, "houseJoinWalled", json!({}), false, &f).0.unwrap(), json!(true), "{what}");
    }
}

#[test]
fn only_the_facts_a_rule_needs_are_read() {
    let mut r = rig();
    let adult = json!({ "fsk": 18, "guardians": ["g1"], "confirmed": true, "child": false, "unverified": false });
    let (_, asked) = op(&mut r, "spaceJoinGate", json!({}), false, &adult);
    assert_eq!(asked, vec!["fsk"], "from 12 the guardians are not read");
    let (_, asked) = op(&mut r, "isSpaceSearchHidden", json!({ "spaceSearchOff": true }), false, &adult);
    assert!(asked.is_empty(), "a switched-off search reads nothing");
}

#[test]
fn a_house_that_is_there_keeps_its_tile() {
    let mut r = rig();
    let blocked = with(child(), "guardians", json!([]));
    assert_eq!(op(&mut r, "isSpacesTileHidden", json!({}), false, &blocked).0.unwrap(), json!(true));
    for stored in [r#"[{"id":"h1"}]"#, "kaputt", "[null]"] {
        r.store.raw_put(&LocalKey::known(SPACES).unwrap(), Some(stored));
        assert_eq!(op(&mut r, "isSpacesTileHidden", json!({}), false, &blocked).0.unwrap(), json!(false), "{stored}: nothing that is there is taken away");
    }
}

#[test]
fn a_forged_wish_entry_unlocks_nothing_it_does_not_say() {
    let mut r = rig();
    r.now.store(T0, Ordering::SeqCst);
    // Truthy look-alikes of the two marks, a stranger's field, a number id.
    r.store.raw_put(&LocalKey::known(WISH).unwrap(), Some(&json!([
        { "spaceId": "h1", "askedAt": T0, "aboveLevel": 1, "withdrawn": "true", "approved": true },
        { "spaceId": 7, "askedAt": T0 },
        { "spaceId": "h2", "askedAt": "soon" },
    ]).to_string()));
    let list = wishes(&r);
    assert_eq!(list, vec![json!({ "spaceId": "h1", "askedAt": T0 }), json!({ "spaceId": "h2", "askedAt": null })]);
    let (above, _) = op(&mut r, "hasAboveLevelSpaceJoinWish", json!({ "spaceId": "h1" }), false, &child());
    assert_eq!(above.unwrap(), json!(false), "a truthy 1 is no above-level mark");
    // From 12 a forged mark does not keep the wish.
    let twelve = with(child(), "fsk", json!(12));
    op(&mut r, "pruneSpaceJoinWishesIfSelfDetermined", json!({}), true, &twelve).0.unwrap();
    assert!(wishes(&r).is_empty());
}

#[test]
fn a_replayed_or_flooded_wish_is_one_per_house() {
    let mut r = rig();
    for i in 0..100 {
        r.now.store(T0 + i, Ordering::SeqCst);
        op(&mut r, "addSpaceJoinWish", json!({ "spaceId": "h1" }), true, &child()).0.unwrap();
    }
    let list = wishes(&r);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["askedAt"], json!(T0 + 99), "the clock of the last ask");
    let flood: Vec<Value> = (0..5000).map(|i| json!({ "spaceId": format!("h{}", i % 7), "askedAt": i })).collect();
    r.store.raw_put(&LocalKey::known(WISH).unwrap(), Some(&Value::Array(flood).to_string()));
    let list = wishes(&r);
    assert_eq!(list.len(), 7, "one per house, the first stands");
    assert_eq!(list[0], json!({ "spaceId": "h0", "askedAt": 0 }));
}

#[test]
fn a_clock_out_of_step_falls_towards_the_way_out() {
    let mut r = rig();
    r.now.store(T0, Ordering::SeqCst);
    for (at, want) in [(json!(T0 + 365 * DAY), "unanswered"), (json!(null), "unanswered"), (json!(T0 - 3 * DAY), "unanswered"), (json!(T0 - DAY), "waiting")] {
        let w = json!([{ "spaceId": "h1", "askedAt": at }]);
        assert_eq!(op(&mut r, "spaceJoinWishState", json!({ "wishes": w, "spaceId": "h1" }), false, &child()).0.unwrap(), json!(want), "{at}");
    }
    // A withdrawn wish stays as the anchor and shows nothing.
    op(&mut r, "addSpaceJoinWish", json!({ "spaceId": "h1" }), true, &child()).0.unwrap();
    op(&mut r, "withdrawSpaceJoinWish", json!({ "spaceId": "h1" }), true, &child()).0.unwrap();
    assert_eq!(op(&mut r, "hasSpaceJoinWish", json!({ "spaceId": "h1" }), false, &child()).0.unwrap(), json!(true));
    let w = Value::Array(wishes(&r));
    assert_eq!(op(&mut r, "spaceJoinWishState", json!({ "wishes": w, "spaceId": "h1" }), false, &child()).0.unwrap(), json!("none"));
}

#[test]
fn an_over_long_id_is_kept_and_removed_once() {
    let mut r = rig();
    r.now.store(T0, Ordering::SeqCst);
    let long = "h".repeat(64 * 1024);
    op(&mut r, "addSpaceJoinWish", json!({ "spaceId": long }), true, &child()).0.unwrap();
    op(&mut r, "addSpaceJoinWish", json!({ "spaceId": "h2" }), true, &child()).0.unwrap();
    let (got, _) = op(&mut r, "removeSpaceJoinWish", json!({ "spaceId": long }), true, &child());
    assert_eq!(got.unwrap()["fired"], json!(true));
    assert_eq!(wishes(&r), vec![json!({ "spaceId": "h2", "askedAt": T0 })]);
}
