//! Attacks on the history-restore part (4457c): what a contact's packets and
//! questions must never achieve.
//!
//! * The forgery bar: without an own, live ask for exactly this chat no packet
//!   is to be taken — another chat's ask, a wrong request id and an expired ask
//!   do not open it.
//! * A packet writes nothing the chat does not know: no media reference, no
//!   file bytes, no call row, no foreign member; the sides are swapped.
//! * However many packets and messages a sender claims, at most 200 messages
//!   come in, and more than 200 packets are refused.
//! * Whole or nothing: a delivery that never completes leaves the history as it
//!   was.
//! * An unknown peer, and a chat in its quiet time, put no question in.
//! * A question or action with a member it does not know is refused.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T: f64 = 1_795_000_000_000.0;
const ROOM: &str = "ME1:PEER1";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(T as i64) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn q(&self, q: Value) -> Value {
        self.m.query(Card::People, json!({ "historyRestore": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::People, json!({ "historyRestore": a })).unwrap()
    }
    fn put(&self, k: &str, v: &str) {
        self.store.put(&LocalKey::known(k).unwrap(), v.as_bytes()).unwrap();
    }
    fn get(&self, k: &str) -> Option<String> {
        self.store.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn open(&mut self, room: &str, request: Option<&str>, now: f64) -> bool {
        self.act(json!({ "op": "askOpen", "room": room, "request": request, "now": now }))["ret"] == json!(true)
    }
    fn stage(&mut self, request: &str, idx: usize, total: usize, messages: Value) -> Value {
        let input = json!({ "canonicalRoomId": ROOM, "requestId": request, "idx": idx, "total": total, "messages": messages });
        self.act(json!({ "op": "stage", "input": input.to_string(), "now": T }))["ret"].clone()
    }
}

fn msg(i: usize) -> Value {
    json!({ "id": format!("m{i}"), "text": "hi", "sender": "me", "timestamp": "10:00", "type": "text" })
}

#[test]
fn only_an_own_live_ask_for_this_chat_opens_the_bar() {
    let mut r = rig();
    assert!(!r.open(ROOM, None, T), "no ask, no packet");
    r.act(json!({ "op": "noteAsk", "transport": "ME1:PEER2", "room": "ME1:PEER2", "request": "other", "now": T }));
    assert!(!r.open(ROOM, None, T), "another chat's ask does not open this one");
    r.act(json!({ "op": "noteAsk", "transport": ROOM, "room": ROOM, "request": "mine", "now": T }));
    assert!(!r.open(ROOM, Some("forged"), T), "a wrong request id does not open it");
    assert!(r.open(ROOM, Some("mine"), T), "the own ask opens it (the attack's control)");
    assert!(!r.open(ROOM, Some("mine"), T + 7.0 * 86_400_000.0 + 1.0), "an expired ask does not open it");
    assert_eq!(r.get(&format!("aregoland_history_restore_ask_{ROOM}")), None, "and is gone");
}

#[test]
fn a_packet_writes_nothing_the_chat_does_not_know() {
    let mut r = rig();
    let evil = json!([
        { "id": "a", "text": "x", "sender": "them", "type": "call", "mediaId": "M", "fileData": "data:,", "fileBlob": 1, "status": "read", "evil": true, "replyTo": { "id": "q", "text": 5, "sender": { "x": 1 }, "more": 1 } },
        { "id": "b", "type": "image", "sender": "me" }
    ]);
    let s = r.stage("r", 0, 1, evil);
    let block: Vec<Value> = serde_json::from_str(s["restored"].as_str().unwrap()).unwrap();
    for m in &block {
        let keys: Vec<&String> = m.as_object().unwrap().keys().collect();
        for k in &keys {
            assert!(["id", "text", "sender", "timestamp", "status", "type", "replyTo"].contains(&k.as_str()), "foreign member {k}");
        }
        assert_eq!(m["type"], json!("text"), "no call row, no image");
        assert_eq!(m["status"], json!("sent"));
    }
    assert_eq!(block[0]["sender"], json!("me"), "their message is mine here");
    assert_eq!(block[1]["sender"], json!("them"), "my message is theirs here");
    assert_eq!(block[0]["replyTo"], json!({ "id": "q", "text": "5", "sender": "[object Object]" }));
}

#[test]
fn at_most_two_hundred_messages_come_in() {
    let mut r = rig();
    assert_eq!(r.stage("big", 0, 201, json!([msg(0)]))["complete"], json!(false), "more than 200 packets are refused");
    let mut last = Value::Null;
    for p in 0..15 {
        let many: Vec<Value> = (0..60).map(|i| msg(p * 100 + i)).collect();
        last = r.stage("cap", p, 15, json!(many));
    }
    assert_eq!(last["complete"], json!(true));
    assert!(last["added"].as_u64().unwrap() <= 200, "added {}", last["added"]);
}

#[test]
fn an_unfinished_delivery_leaves_the_history_as_it_was() {
    let mut r = rig();
    r.put(&format!("aregoland_msg_{ROOM}"), &json!([msg(900)]).to_string());
    let before = r.get(&format!("aregoland_msg_{ROOM}"));
    let s = r.stage("half", 0, 3, json!([msg(1)]));
    let s2 = r.stage("half", 2, 3, json!([msg(2)]));
    assert_eq!(s["complete"], json!(false));
    assert_eq!(s2["restored"], Value::Null, "nothing to save before the last packet");
    assert_eq!(r.get(&format!("aregoland_msg_{ROOM}")), before);
}

#[test]
fn no_question_from_a_stranger_or_in_the_quiet_time() {
    let mut r = rig();
    r.put(&format!("aregoland_msg_{ROOM}"), &json!([msg(1)]).to_string());
    let input = json!({ "requestId": "q", "canonicalRoomId": ROOM, "transportRoomId": ROOM, "fromDeviceId": "X" }).to_string();
    assert_eq!(r.act(json!({ "op": "noteIncoming", "input": input, "known": false, "now": T }))["ret"], json!(false));
    r.act(json!({ "op": "decline", "room": ROOM, "now": T }));
    assert_eq!(r.act(json!({ "op": "noteIncoming", "input": input, "known": true, "now": T + 1000.0 }))["ret"], json!(false), "quiet time");
    assert_eq!(r.act(json!({ "op": "noteIncoming", "input": input, "known": true, "now": T + 86_400_000.0 }))["ret"], json!(true), "after it (the control)");
}

#[test]
fn unknown_members_are_refused() {
    let mut r = rig();
    assert!(r.m.query(Card::People, json!({ "historyRestore": { "q": "canAsk", "room": ROOM, "x": 1 } })).is_err());
    assert!(r.m.query(Card::People, json!({ "historyRestore": { "q": "nope" } })).is_err());
    assert!(r.m.act(Card::People, json!({ "historyRestore": { "op": "prune", "now": T, "y": 2 } })).is_err());
    let _ = r.q(json!({ "q": "legacyGrants" }));
}
