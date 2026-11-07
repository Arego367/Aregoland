//! Attacks on the moments' feed store (card 11, `momentFeed`, 4000b). Other
//! members' moments lie in this feed and in its queues, and a restored backup,
//! a handover from another version or a hand-edited store can put anything
//! there: deeply nested or over-long texts, members named like JavaScript's
//! prototype, lone surrogates, wrong types. They must give a clean answer or
//! JavaScript's own `TypeError` — never a panic, never a list sent to someone
//! it was not meant for.
//!
//! Binding: a removal right needs the AUTHOR's list and my own mirror (1323k)
//! — neither alone; an author's tombstone holds only against that author; a
//! derived group id grounds no right (11.27).

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const FEED: &str = "aregoland_moments";
const LISTS: &str = "aregoland_moments_recipients";
const TOMBS: &str = "aregoland_moments_removed";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    /// The web's answers: whose devices are one account, a group's members.
    same: Vec<(&'static str, &'static str)>,
    members: Value,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store, same: Vec::new(), members: json!({}) }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

impl Rig {
    fn answer(&self, n: &Value) -> Value {
        let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |s| serde_json::from_str(s).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => {
                let (a, b) = (args[0].as_str().unwrap_or(""), args[1].as_str().unwrap_or(""));
                json!(!a.is_empty() && (a == b || self.same.iter().any(|(x, y)| (*x == a && *y == b) || (*x == b && *y == a))))
            }
            "groupMembers" => self.members.get(args[0].as_str().unwrap_or("")).cloned().unwrap_or(json!([])),
            "handedOver" => json!([]),
            "founderAnchor" => Value::Null,
            "founderActor" => json!(false),
            "freshId" => json!(format!("{}{}", args[0].as_str().unwrap(), "0".repeat(24))),
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "momentFeed": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "momentFeed": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), self.answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn stored(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn feed(&mut self) -> Value {
        let d = self.run(false, json!({ "q": "load" })).unwrap();
        serde_json::from_str(d.as_str().unwrap()).unwrap()
    }
}

fn deep(n: usize) -> String {
    format!("{}{}", "[".repeat(n), "]".repeat(n))
}

fn type_error(r: Result<Value, CoreError>) -> bool {
    matches!(r, Err(CoreError::Refused("cooking-type-error")))
}

#[test]
fn broken_and_deep_stores_read_as_empty_never_panic() {
    let mut r = rig();
    for text in ["{", "", "null", "5", "\"x\"", "{\"a\":1}", &deep(100_000)] {
        r.put(FEED, text);
        assert_eq!(r.feed(), json!([]), "{}", &text[..text.len().min(20)]);
        // 4348c: only the one-time move still reads the old key per line.
        r.put("aregoland_moments_pending_r", text);
        let p = r.run(false, json!({ "q": "pendingLegacy", "room": "r" })).unwrap();
        assert_eq!(p, json!("[]"));
        r.put(TOMBS, text);
        assert_eq!(r.run(false, json!({ "q": "tombstoned", "id": t(&json!("m")) })).unwrap(), json!(false));
    }
}

#[test]
fn a_foreign_recipient_table_never_lends_a_list() {
    let mut r = rig();
    // A pointer to a list that is not there, or not a list, gives the empty list — sent to nobody.
    r.put(LISTS, r#"{"rl-a":"x","rl-b":{"0":{"deviceId":"z"}},"__proto__":[{"deviceId":"p"}],"constructor":[{"deviceId":"c"}]}"#);
    r.put(FEED, r#"[{"id":"a","recipientsRef":"rl-a"},{"id":"b","recipientsRef":"rl-b"},{"id":"c","recipientsRef":"toString"},{"id":"d","recipientsRef":"hasOwnProperty"}]"#);
    for m in r.feed().as_array().unwrap() {
        assert_eq!(m["recipients"], json!([]), "{m}");
    }
    // A stored name of `Object.prototype` is only a name in this table.
    r.put(FEED, r#"[{"id":"e","recipientsRef":"constructor"},{"id":"f","recipientsRef":"__proto__"}]"#);
    let f = r.feed();
    assert_eq!(f[0]["recipients"], json!([{ "deviceId": "c" }]));
    assert_eq!(f[1]["recipients"], json!([{ "deviceId": "p" }]));
}

#[test]
fn over_long_and_lone_surrogate_entries_keep_their_bytes() {
    let mut r = rig();
    let long = "x".repeat(300_000);
    let list = r#"[{"deviceId":"a","name":"\ud800"},{"deviceId":"b"},{"deviceId":"c"}]"#;
    r.put(FEED, &format!(r#"[{{"id":"m","createdAt":"2026-10-21T11:00:00.000Z","text":"{long}","recipients":{list}}}]"#));
    let me = t(&json!({ "deviceId": "me", "name": "Ich" }));
    let d = r.run(true, json!({ "op": "heart", "id": t(&json!("m")), "me": me, "on": "true" })).unwrap();
    assert!(d.get("done").is_some(), "{d}");
    let stored = r.stored(FEED).unwrap();
    assert!(stored.contains(&long) && stored.contains("\"recipientsRef\":\"rl-"));
    assert!(r.stored(LISTS).unwrap().contains("\\ud800"), "the lone half stays as JavaScript writes it");
}

#[test]
fn a_null_entry_throws_as_javascript_did() {
    let mut r = rig();
    r.put(FEED, r#"[null,{"id":"a"}]"#);
    let me = t(&json!({ "deviceId": "me", "name": "Ich" }));
    assert!(type_error(r.run(true, json!({ "op": "heart", "id": t(&json!("a")), "me": me, "on": "true" }))));
    assert!(type_error(r.run(true, json!({ "op": "remove", "id": t(&json!("a")) }))));
    assert_eq!(r.stored(FEED).unwrap(), r#"[null,{"id":"a"}]"#, "nothing written");
    // 4348c: the queue the web hands in (the pot's), with a null entry.
    assert!(type_error(r.run(false, json!({ "q": "pendingAdd", "queue": "[null]", "item": t(&json!({ "kind": "react", "momentId": "a" })) }))));
}

#[test]
fn removal_needs_the_author_list_and_my_mirror() {
    let mut r = rig();
    r.members = json!({ "grp": [{ "deviceId": "founder", "role": "owner" }, { "deviceId": "mallory", "role": "member" }] });
    let may = |r: &mut Rig, m: Value, d: &str| r.run(false, json!({ "q": "mayModerate", "moment": t(&m), "deviceId": t(&json!(d)) })).unwrap() == json!(true);
    let vetted = json!({ "groupId": "grp", "groupIdVetted": true, "moderators": ["founder"] });
    assert!(may(&mut r, vetted.clone(), "founder"));
    // The author named someone my mirror does not know as owner.
    assert!(!may(&mut r, json!({ "groupId": "grp", "groupIdVetted": true, "moderators": ["mallory"] }), "mallory"));
    // My mirror says owner, the author's list does not name her.
    assert!(!may(&mut r, json!({ "groupId": "grp", "groupIdVetted": true, "moderators": ["someone"] }), "founder"));
    // A derived (unvetted) group grounds nothing; a claim neither.
    assert!(!may(&mut r, json!({ "groupId": "grp", "moderators": ["founder"] }), "founder"));
    assert!(!may(&mut r, json!({ "groupIdClaimed": "grp", "groupIdVetted": true, "moderators": ["founder"] }), "founder"));
    // Over-long and foreign moderator lists: only strings count, 32 at most.
    let mut list: Vec<Value> = (0..40).map(|i| json!(format!("x{i}"))).collect();
    list.push(json!("founder"));
    assert!(!may(&mut r, json!({ "groupId": "grp", "groupIdVetted": true, "moderators": list }), "founder"));
    assert!(!may(&mut r, json!({ "groupId": "grp", "groupIdVetted": true, "moderators": [5, {"deviceId": "founder"}, ["founder"]] }), "founder"));
    // Account-bound: her second device counts through the proof, nothing else does.
    r.same.push(("founder", "founder-tablet"));
    assert!(may(&mut r, vetted.clone(), "founder-tablet"));
    assert!(!may(&mut r, vetted, "founder-tablet-not"));
}

#[test]
fn an_author_tombstone_holds_only_against_that_author() {
    let mut r = rig();
    r.run(true, json!({ "op": "tombstone", "id": t(&json!("m")), "author": t(&json!("ben")) })).unwrap();
    let held = |r: &mut Rig, a: Value| r.run(false, json!({ "q": "tombstoned", "id": t(&json!("m")), "author": a })).unwrap() == json!(true);
    assert!(held(&mut r, t(&json!("ben"))));
    assert!(!held(&mut r, t(&json!("mallory"))));
    assert!(!held(&mut r, Value::Null));
    assert!(!held(&mut r, t(&json!(["ben"]))));
    r.same.push(("ben", "ben-phone"));
    assert!(held(&mut r, t(&json!("ben-phone"))));
}

#[test]
fn tombstones_are_capped_and_a_prototype_name_cannot_wipe_them() {
    let mut r = rig();
    let mut o = Map::new();
    for i in 0..600 {
        o.insert(format!("o{i}"), json!(NOW - 1000 - i));
    }
    o.insert("__proto__".into(), json!({ "at": NOW }));
    r.put(TOMBS, &Value::Object(o).to_string());
    r.run(true, json!({ "op": "tombstone", "id": t(&json!("new")) })).unwrap();
    let back: Map<String, Value> = serde_json::from_str(&r.stored(TOMBS).unwrap()).unwrap();
    assert_eq!(back.len(), 500);
    assert!(back.contains_key("new") && back.contains_key("o0") && !back.contains_key("o599"));
}

#[test]
fn a_full_line_refuses_the_new_entry_but_never_a_revoke() {
    let mut r = rig();
    let items: Vec<Value> = (0..200).map(|i| json!({ "kind": "comment", "momentId": "m", "msg": { "comment": { "id": format!("c{i}") } } })).collect();
    let queue = Value::Array(items.clone()).to_string();
    let add = r.run(false, json!({ "q": "pendingAdd", "queue": queue, "item": t(&json!({ "kind": "react", "momentId": "x" })) })).unwrap();
    assert_eq!(add, Value::Null, "the cap refuses the NEW entry");
    let rest = r.run(false, json!({ "q": "pendingWithout", "queue": queue, "id": t(&json!("m")) })).unwrap();
    assert_eq!(rest, json!("[]"), "a revoke clears every entry of its moment");
}

#[test]
fn unknown_and_odd_shapes_are_refused() {
    let mut r = rig();
    for q in [json!({ "q": "fair", "all": "{}", "cap": 3 }), json!({ "q": "warmPick", "ids": "\"a\"" })] {
        assert!(type_error(r.run(false, q.clone())), "{q}");
    }
    assert!(r.m.query(Card::Circle, json!({ "momentFeed": { "q": "draft", "input": "{}", "now": "x" } })).is_err());
    // 4348c: a queue that is no list is refused as JavaScript threw.
    assert!(type_error(r.run(false, json!({ "q": "pendingAdd", "queue": "{}", "item": "{}" }))));
}

/// 4348c: the queue's rules as list rules — dedupe per slot, the exact entry
/// for clearing and ending, a group's, moments' and one moment's clean-up.
#[test]
fn the_queue_rules_on_the_list_the_web_hands_in() {
    let mut r = rig();
    let post = |id: &str, at: &str| json!({ "kind": "post", "momentId": id, "moment": { "id": id, "groupId": "grp", "updatedAt": at } });
    let react = |id: &str, on: bool, at: &str| json!({ "kind": "react", "momentId": id, "msg": { "on": on, "at": at } });
    let ask = |r: &mut Rig, q: Value| -> Value {
        match r.run(false, q).unwrap() {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        }
    };
    // A fresher state of a slot replaces the older one and goes to the end.
    let q1 = ask(&mut r, json!({ "q": "pendingAdd", "queue": json!([post("a", "t1"), react("a", true, "t1")]).to_string(), "item": t(&post("a", "t2")) }));
    assert_eq!(q1, json!([react("a", true, "t1"), post("a", "t2")]));
    // Clearing takes exactly the entry that went out, not a newer one in its slot.
    let kept = ask(&mut r, json!({ "q": "pendingRemove", "queue": q1.to_string(), "item": t(&post("a", "t1")) }));
    assert_eq!(kept, q1, "the older post's success does not clear the newer one");
    let kept = ask(&mut r, json!({ "q": "pendingRemove", "queue": q1.to_string(), "item": t(&react("a", true, "t1")) }));
    assert_eq!(kept, json!([post("a", "t2")]));
    // Ending marks the entry's deadline; another entry gives `null` (nothing to lay).
    let ended = ask(&mut r, json!({ "q": "pendingEnd", "queue": q1.to_string(), "item": t(&post("a", "t2")), "now": NOW }));
    assert_eq!(ended[1]["_receipt"]["triesUntil"], json!(NOW));
    assert_eq!(r.run(false, json!({ "q": "pendingEnd", "queue": q1.to_string(), "item": t(&post("z", "t9")), "now": NOW })).unwrap(), Value::Null);
    // A group's clean-up takes its posts and revokes; moments' and one moment's take theirs.
    let mixed = json!([post("a", "t1"), { "kind": "revoke", "momentId": "b", "groupId": "grp" }, react("c", true, "t1")]).to_string();
    assert_eq!(ask(&mut r, json!({ "q": "pendingKeep", "queue": mixed, "groupId": t(&json!("grp")) })), json!([react("c", true, "t1")]));
    assert_eq!(ask(&mut r, json!({ "q": "pendingKeep", "queue": mixed, "ids": t(&json!([["a"], ["c"]])) })).as_array().unwrap().len(), 1);
    assert_eq!(ask(&mut r, json!({ "q": "pendingKeep", "queue": mixed, "id": t(&json!("b")) })).as_array().unwrap().len(), 2);
    // The rules write no store.
    assert!(r.stored("aregoland_moments_pending_r").is_none());
}
