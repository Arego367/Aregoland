//! Attacks on card 6's posts on a not-newer sync (4009bc,
//! `core/src/cards/house/sync/merges.rs`): what a stale or hostile sync can
//! make this device take in, and whose posts it may name as missing.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(op: &str, args: &[(&str, Value)]) -> Value {
    let store = Arc::new(MemoryStore::default());
    let mut m = AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
    let mut q = serde_json::Map::new();
    q.insert("q".into(), json!(op));
    for (k, v) in args {
        q.insert((*k).into(), json!(v.to_string()));
    }
    match m.query(Card::House, json!({ "sync": q })) {
        Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
        Ok(v) => v,
        Err(e) => json!(format!("{e:?}")),
    }
}

fn post(id: &str, extra: Value) -> Value {
    let mut p = json!({ "id": id, "authorId": "founder", "title": id, "badge": "news", "public": true, "upvotes": [], "comments": [], "createdAt": "2026-11-28T10:00:00.000Z" });
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    p
}

#[test]
fn a_stale_copy_never_rewrites_a_held_post() {
    let held = json!([post("p1", json!({ "title": "Neu", "badge": "news", "public": false, "text": "jetzt" }))]);
    let evil = json!([post("p1", json!({ "title": "Gefälscht", "badge": "event", "public": true, "text": "alt", "authorId": "intruder", "eventDate": "2030-01-01", "pinned": true }))]);
    let out = ask("postsGainedFromStaleSync", &[("local", held), ("incoming", evil)]);
    let p = &out["posts"][0];
    assert_eq!((p["title"].clone(), p["badge"].clone(), p["public"].clone(), p["text"].clone(), p["authorId"].clone()), (json!("Neu"), json!("news"), json!(false), json!("jetzt"), json!("founder")));
    assert!(p.get("eventDate").is_none() && p.get("pinned").is_none(), "{p}");
    assert_eq!(out["grew"], json!(false));
}

#[test]
fn a_deleted_post_never_comes_back() {
    let out = ask("postsGainedFromStaleSync", &[("local", json!([])), ("incoming", json!([post("gone", json!({})), post("gone", json!({ "title": "again" }))])), ("deleted", json!(["gone"]))]);
    assert_eq!(out["posts"], json!([]));
    assert_eq!(out["grew"], json!(false));
}

#[test]
fn only_my_own_posts_are_named_missing() {
    let local = json!([post("a", json!({ "authorId": "me" })), post("b", json!({ "authorId": "someone" })), post("c", json!({ "authorId": "me" })), post("d", json!({ "authorId": "me" }))]);
    let out = ask("ownPostsMissingIn", &[("local", local), ("incoming", json!([{ "id": "c" }])), ("me", json!("me")), ("deleted", json!(["d"]))]);
    assert_eq!(out, json!(["a"]));
    // An author id that only looks like mine is not mine.
    let out = ask("ownPostsMissingIn", &[("local", json!([post("x", json!({ "authorId": ["me"] }))])), ("incoming", json!([])), ("me", json!("me"))]);
    assert_eq!(out, json!([]));
}

#[test]
fn a_flood_of_new_posts_is_taken_once_each() {
    let incoming: Vec<Value> = (0..300).map(|i| post(&format!("n{}", i % 50), json!({}))).collect();
    let out = ask("postsGainedFromStaleSync", &[("local", json!([])), ("incoming", Value::Array(incoming))]);
    assert_eq!(out["posts"].as_array().unwrap().len(), 50);
    assert_eq!(out["added"].as_array().unwrap().len(), 50);
}

#[test]
fn junk_never_breaks_an_op() {
    for junk in [json!(null), json!(7), json!("x"), json!({}), json!([null, 1, "a", [], {}]), json!([{ "id": {} }, { "id": 5 }])] {
        let a = ask("postsGainedFromStaleSync", &[("local", json!([post("h", json!({}))])), ("incoming", junk.clone()), ("deleted", junk.clone())]);
        assert!(a.is_object(), "{junk}: {a}");
        let b = ask("ownPostsMissingIn", &[("local", json!([post("h", json!({ "authorId": "me" }))])), ("incoming", junk.clone()), ("me", json!("me")), ("deleted", junk)]);
        assert!(b.is_array(), "{b}");
    }
}
