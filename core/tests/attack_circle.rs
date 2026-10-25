//! Attacks on card 11's core parts (3642x).
//!
//! * The tile count must never give a hidden identity's group away (3301
//!   H5b: „no unread count on the tile") — whatever its row carries.
//! * The resend wake must never knock for an entry whose trying ENDED: a
//!   queue full of ended entries, or entries in a family that is no circle
//!   queue, wakes nobody (bound 3 of 2076v, „wecken, aber nicht zu viel").
//! * Hostile stored text (deep nesting, prototype names, huge numbers, broken
//!   UTF-8) is read the way the web read it, never a panic, and nothing but
//!   the news record is ever written.

use std::sync::{Arc, Mutex};

use aregoland_core::doors::{families, keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// A store that records every name written.
#[derive(Default)]
struct Spy {
    inner: MemoryStore,
    written: Mutex<Vec<String>>,
}

impl Store for Spy {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.written.lock().unwrap().push(key.name().to_string());
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.written.lock().unwrap().push(key.name().to_string());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

fn rig() -> (AppModel, Arc<Spy>) {
    let store = Arc::new(Spy::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    (AppModel::new(cx), store)
}

fn unread(m: &AppModel, hidden: &[usize]) -> Value {
    m.query(Card::Circle, json!({ "tile": { "q": "unread", "hiddenAt": hidden } })).unwrap()
}

#[test]
fn a_hidden_group_never_counts() {
    let (m, s) = rig();
    let rows = json!([
        { "id": "group-secret", "isGroup": true, "unreadCount": 1e300 },
        { "id": "group-open", "isGroup": true, "unreadCount": 2 },
        { "id": "group-secret-2", "isGroup": true, "unreadCount": "777" },
        { "id": "group-secret-3", "isGroup": true, "unreadCount": { "toString": 1 } },
    ]);
    s.inner.put(&keys::AREGOLAND_CHATS, rows.to_string().as_bytes()).unwrap();
    // Hidden rows leave no trace: no number, no string, no TypeError of theirs.
    assert_eq!(unread(&m, &[0, 2, 3]), json!({ "sum": 2 }));
    // Shown, they do count (the attack is real, the hiding is what stops it).
    assert_eq!(unread(&m, &[2, 3]), json!({ "sum": 1e300 + 2.0 }));
    assert_eq!(unread(&m, &[3]), json!({ "sum": "1e+300777" }));
    assert!(matches!(
        m.query(Card::Circle, json!({ "tile": { "q": "unread", "hiddenAt": [] } })),
        Err(CoreError::Refused("kreis-tile-type-error"))
    ));
    // A count is a question: nothing is written.
    assert!(s.written.lock().unwrap().is_empty());
}

#[test]
fn ended_entries_and_foreign_queues_wake_nobody() {
    let (m, s) = rig();
    let room = "me-1:peer-1";
    let ended = json!([{ "id": "a", "_receipt": { "ackId": "x", "triesUntil": 1000 } }]).to_string();
    for f in [
        families::AREGOLAND_PINBOARD_PENDING_,
        families::AREGOLAND_BRING_PENDING_,
        families::AREGOLAND_FOOD_PENDING_,
        families::AREGOLAND_MEAL_SUGGESTION_PENDING_,
        families::AREGOLAND_POLL_PENDING_,
        families::AREGOLAND_GROUP_TIMETABLE_PENDING_,
        families::AREGOLAND_COST_PENDING_,
        families::AREGOLAND_BUDGET_PENDING_,
        families::AREGOLAND_MOMENTS_PENDING_,
        families::AREGOLAND_ATTACHMENT_PENDING_,
    ] {
        let mut list: Value = serde_json::from_str(&ended).unwrap();
        list[0]["attachmentId"] = json!("a1");
        s.inner.put(&f.key(room), list.to_string().as_bytes()).unwrap();
    }
    s.inner.put(&families::AREGOLAND_GROUP_EVENT_PENDING_.key(room), br#"[{"key":"k","_receipt":{"triesUntil":1000}}]"#).unwrap();
    // A family that is no circle queue, with an entry tried for ever.
    s.inner.put(&families::AREGOLAND_SHOPPING_PENDING_.key(room), br#"[{"id":"s"}]"#).unwrap();
    s.inner.put(&families::AREGOLAND_ROOM_TASKS_PENDING_.key(room), br#"[{"id":"t"}]"#).unwrap();
    let ask = |q: Value| m.query(Card::Circle, json!({ "queues": q })).unwrap();
    assert_eq!(ask(json!({ "q": "live", "roomId": room, "now": 1000 })), json!(false));
    assert_eq!(ask(json!({ "q": "liveRooms", "now": 1000 })), json!([]));
    // One millisecond earlier every one of them was still tried.
    assert_eq!(ask(json!({ "q": "live", "roomId": room, "now": 999 })), json!(true));
    // Another room's entries never make this one live.
    assert_eq!(ask(json!({ "q": "live", "roomId": "me-1:peer-2", "now": 999 })), json!(false));
    // A room id cannot reach outside its family: the key is prefix + id.
    assert_eq!(ask(json!({ "q": "live", "roomId": "", "now": 0 })), json!(false));
    assert!(s.written.lock().unwrap().is_empty());
}

#[test]
fn hostile_news_text_is_read_as_the_web_read_it() {
    let (mut m, s) = rig();
    let deep = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    let hostile: Vec<Vec<u8>> = vec![
        deep.clone().into_bytes(),
        format!("{{\"g\":{deep}}}").into_bytes(),
        b"\xff\xfe{".to_vec(),
        br#"{"g":{"at":1e999999,"areas":["moments"]}}"#.to_vec(),
        br#"{"hasOwnProperty":{"at":1,"areas":["moments"]},"__proto__":{"at":2,"areas":["polls"]}}"#.to_vec(),
        format!("{{\"g\":{{\"at\":1,\"areas\":[{}]}}}}", vec!["\"moments\""; 10_000].join(",")).into_bytes(),
    ];
    for text in hostile {
        s.inner.put(&keys::AREGOLAND_KREIS_NEWS, &text).unwrap();
        let _ = m.query(Card::Circle, json!({ "news": { "q": "load" } })).unwrap();
        let _ = m.query(Card::Circle, json!({ "news": { "q": "keys" } })).unwrap();
        let _ = m.read(Card::Circle).unwrap();
        let _ = m.act(Card::Circle, json!({ "news": { "op": "note", "key": "g2", "area": "polls", "now": 5, "visible": true } })).unwrap();
        let _ = m.act(Card::Circle, json!({ "news": { "op": "take", "key": "hasOwnProperty" } })).unwrap();
        let _ = m.act(Card::Circle, json!({ "news": { "op": "prune", "keep": [] } })).unwrap();
    }
    // Ten thousand repeats of one area are one area.
    s.inner.put(&keys::AREGOLAND_KREIS_NEWS, format!("{{\"g\":{{\"at\":1,\"areas\":[{}]}}}}", vec!["\"moments\""; 10_000].join(",")).as_bytes()).unwrap();
    let loaded = m.query(Card::Circle, json!({ "news": { "q": "load" } })).unwrap();
    assert_eq!(loaded, json!(r#"{"g":{"at":1,"areas":["moments"]}}"#));
    // Only the news record was ever written.
    let written = s.written.lock().unwrap();
    assert!(!written.is_empty());
    assert!(written.iter().all(|k| k == "aregoland_kreis_news"), "{written:?}");
}

#[test]
fn looking_is_this_runs_state_only() {
    // The place being looked at lives in the model, never in the store: a
    // fresh model (an app restart) stores news for it again.
    let (mut m, s) = rig();
    m.act(Card::Circle, json!({ "news": { "op": "viewing", "key": "g" } })).unwrap();
    let d = m.act(Card::Circle, json!({ "news": { "op": "note", "key": "g", "area": "moments", "now": 1, "visible": true } })).unwrap();
    assert_eq!(d, json!({ "stored": false, "live": true, "saved": false }));
    assert!(s.written.lock().unwrap().is_empty());
    let cx = Context { store: s.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let mut fresh = AppModel::new(cx);
    let d = fresh.act(Card::Circle, json!({ "news": { "op": "note", "key": "g", "area": "moments", "now": 2, "visible": true } })).unwrap();
    assert_eq!(d, json!({ "stored": true, "live": false, "saved": true }));
}
