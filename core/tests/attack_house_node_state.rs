//! Attacks on what the house's node is handed and hands back (4017e,
//! `core/src/cards/house/node_state.rs`). The house state goes to the node in
//! the sync's wire form — nothing beyond it may ride along (a channel's
//! messages, a room's tasks). The node's folder keys and room tasks come back
//! over its line: a key dated ahead (it would win for good), a key claiming
//! authority it was not given, ids past their bounds and floods must not pass,
//! and long input is cut in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;

struct Core(AppModel);

impl Core {
    fn new() -> Core {
        Core(AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }))
    }

    /// One op; `Date.parse` beyond ISO answered as unreadable.
    fn ask(&self, q: &str, args: Value) -> Value {
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut m = Map::new();
            m.insert("q".into(), json!(q));
            m.insert("clock".into(), json!(NOW.to_string()));
            m.insert("answers".into(), Value::Object(answers.clone()));
            for (k, v) in args.as_object().unwrap() {
                m.insert(k.clone(), json!(v.to_string()));
            }
            let out = self.0.query(Card::House, json!({ "roles": m })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                return serde_json::from_str(out.as_str().unwrap()).unwrap();
            };
            for n in need {
                assert_eq!(n["fn"], json!("dateParse"), "asked {}", n["fn"]);
                answers.insert(n["key"].as_str().unwrap().into(), Value::Null);
            }
        }
        panic!("{q}: still asking");
    }
}

const KEY: &str = "CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=";

fn key(x: Value) -> Value {
    let mut k = json!({ "folderId": "f-1", "keyId": "k-1", "keyBase64": KEY, "setBy": "dev-setter", "setAt": "2026-10-21T11:00:00.000Z" });
    for (a, b) in x.as_object().unwrap() {
        k[a] = b.clone();
    }
    k
}

#[test]
fn the_house_state_carries_only_the_wire_form() {
    let c = Core::new();
    let channel = json!({ "id": "c", "spaceId": "s", "name": "n", "messages": [{ "text": "privat" }], "unread": 5, "draft": "geheim" });
    let room = json!({ "id": "r", "spaceId": "s", "tasks": [{ "title": "privat" }], "channels": [channel], "pinnedFiles": ["x"] });
    let got = c.ask("nodeHouseStateMessage", json!({ "space": { "id": "s", "channels": [channel], "rooms": [room] }, "base": { "space_id": "s", "channels": [] } }));
    let text = got.to_string();
    for leak in ["privat", "geheim", "unread", "pinnedFiles", "draft", "tasks"] {
        assert!(!text.contains(leak), "{leak} rode along: {text}");
    }
    // 100 000 channels are mapped in bounded time.
    let many: Vec<Value> = (0..100_000).map(|i| json!({ "id": format!("c{i}"), "messages": ["x"] })).collect();
    let t = Instant::now();
    let got = c.ask("nodeHouseStateMessage", json!({ "space": { "id": "s", "channels": many }, "base": {} }));
    assert_eq!(got["state"]["channels"].as_array().unwrap().len(), 100_000);
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
}

#[test]
fn a_folder_key_dated_ahead_is_capped_and_never_claims_more() {
    let c = Core::new();
    let taken = |keys: Vec<Value>| c.ask("nodeFolderKeysTaken", json!({ "msg": { "keys": keys }, "now": NOW }));
    // A key dated far ahead would win every newest-wins comparison for good: it is cut to five minutes.
    for ahead in ["2026-10-21T13:00:00.000Z", "9999-12-31T23:59:59.999Z", "+275760-09-13T00:00:00.000Z"] {
        let got = taken(vec![key(json!({ "setAt": ahead }))]);
        if ahead.starts_with('+') {
            // Not ISO in the form the core reads itself; here the web answered it unreadable.
            assert_eq!(got, json!([]), "{ahead}");
        } else {
            assert_eq!(got[0]["setAt"], json!("2026-10-21T12:05:00.000Z"), "{ahead}");
        }
    }
    // The node's own word „member" never gains authority; any other word never forces it.
    assert_eq!(taken(vec![key(json!({ "trust": "member" }))])[0]["memberSaid"], json!(true));
    assert_eq!(taken(vec![key(json!({ "trust": "authority", "authority": true }))])[0]["memberSaid"], json!(false));
    let got = taken(vec![key(json!({ "open": true, "founder": true, "spaceId": "space-evil" }))]);
    let k = got[0].as_object().unwrap();
    assert!(!k.contains_key("open") && !k.contains_key("founder") && !k.contains_key("spaceId"), "{got}");
}

#[test]
fn folder_keys_past_their_bounds_are_refused_and_a_flood_is_cut() {
    let c = Core::new();
    let taken = |keys: Vec<Value>| c.ask("nodeFolderKeysTaken", json!({ "msg": { "keys": keys }, "now": NOW }));
    assert_eq!(taken(vec![key(json!({ "folderId": "f".repeat(1_000_000) }))]), json!([]), "a megabyte folder id");
    assert_eq!(taken(vec![key(json!({ "keyBase64": format!("{KEY}{KEY}") }))]), json!([]), "an over-long key");
    assert_eq!(taken(vec![key(json!({ "keyBase64": KEY.replace('=', "\n") }))]), json!([]), "a key without its pad");
    assert_eq!(taken(vec![key(json!({ "setBy": ["dev-setter"] }))]), json!([]), "a setter that is no text");
    let flood: Vec<Value> = (0..100_000).map(|i| key(json!({ "folderId": format!("f-{i}") }))).collect();
    let t = Instant::now();
    assert_eq!(taken(flood).as_array().unwrap().len(), 50);
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
}

#[test]
fn the_node_s_room_tasks_are_cut_to_their_bounds() {
    let c = Core::new();
    let tasks: Vec<Value> = (0..100_000).map(|i| json!({ "id": format!("t{i}") })).collect();
    let removed: Vec<Value> = (0..1_000).map(|i| if i % 2 == 0 { json!({ "id": i }) } else { json!({ "id": format!("t{i}") }) }).collect();
    let comments = vec![json!({ "id": "c", "authorId": { "id": "dev-x" } }), json!({ "id": "c2", "authorId": "dev-x" })];
    let t = Instant::now();
    let got = c.ask("nodeRoomTaskLists", json!({ "msg": { "tasks": tasks, "removed": removed, "comments": comments } }));
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
    assert_eq!(got["tasks"].as_array().unwrap().len(), 100);
    assert_eq!(got["removed"].as_array().unwrap().len(), 50, "of the first 100 removals only those with a text id");
    assert_eq!(got["comments"].as_array().unwrap().len(), 1, "an author that is no text");
}

#[test]
fn an_owed_send_never_waits_past_its_bound() {
    let c = Core::new();
    let timing = json!({ "retryMs": 30_000, "retryMaxMs": 600_000 });
    let mut wait = c.ask("nextOwedWait", json!({ "timing": timing }));
    assert_eq!(wait, json!(30_000));
    for _ in 0..40 {
        wait = c.ask("nextOwedWait", json!({ "prevWaitMs": wait, "timing": timing }));
        assert!(wait.as_f64().unwrap() <= 600_000.0);
    }
    assert_eq!(wait, json!(600_000));
    assert_eq!(c.ask("nextOwedWait", json!({ "prevWaitMs": 1e308, "timing": timing })), json!(600_000), "an overflowing wait");
}
