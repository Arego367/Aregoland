//! Attacks on card 4's 1:1 chat store (3882c). What comes from outside —
//! another own device's mirror or read mark, a contact's send time — never
//! rewrites what stands here: a mirrored message whose id already stands is not
//! taken (a forged copy cannot change a message's text), a read mark never
//! raises an unread count and never touches a row it does not name, a send
//! time from the future or from a wrong clock never puts a message after the
//! own now or before the message it follows, and a burst never jumps before
//! someone else's message. A one-word room never gets a history, a history
//! never holds more than 500 messages, the mirror's snapshot never carries
//! inline bytes nor more than 50 per room, and an empty id or room never
//! marks or mutes anything.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, keys};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const MIN: i64 = 60_000;
const DAY: i64 = 86_400_000;
const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const C1: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const C2: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::default());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store }
}

fn room(a: &str, b: &str) -> String {
    let mut p = [a, b];
    p.sort();
    p.join(":")
}

fn msg(id: &str, sender: &str, text: &str, at: i64) -> Value {
    json!({ "id": id, "sender": sender, "text": text, "at": at, "timestamp": "2026-10-26T10:00:00.000Z" })
}

impl Rig {
    fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::People, json!({ part: a }))
    }
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::People, json!({ part: q }))
    }
    fn stored(&self, key: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, key: &aregoland_core::doors::LocalKey, v: &Value) {
        self.store.put(key, v.to_string().as_bytes()).unwrap();
    }
    fn history(&self, room: &str) -> Vec<Value> {
        serde_json::from_str(self.ask("history", json!({ "q": "load", "room": room })).unwrap().as_str().unwrap()).unwrap()
    }
    fn save(&mut self, room: &str, list: &[Value]) -> Value {
        self.act("history", json!({ "op": "save", "room": room, "messages": json!(list).to_string(), "mirror": true })).unwrap()
    }
    fn rows(&self) -> Vec<Value> {
        serde_json::from_str(self.ask("chats", json!({ "q": "list" })).unwrap().as_str().unwrap()).unwrap()
    }
    fn place(&self, history: &[Value], sent_at: Option<i64>, now: i64, from: &Value) -> Value {
        self.ask("time", json!({ "q": "place", "history": json!(history).to_string(), "sentAt": sent_at, "now": now, "from": from.to_string() })).unwrap()
    }
}

#[test]
fn a_mirrored_copy_never_rewrites_a_message_that_stands() {
    let mut r = rig();
    let rm = room(ME, C1);
    r.save(&rm, &[msg("m1", "them", "Treffen um 8", T0)]);
    let forged = msg("m1", "them", "Treffen abgesagt", T0);
    let a = r.act("history", json!({ "op": "merge", "room": rm, "message": forged.to_string() })).unwrap();
    assert_eq!(a["taken"], json!(false));
    assert_eq!(r.history(&rm), vec![msg("m1", "them", "Treffen um 8", T0)]);
    // A new id goes in once, and the second copy is refused.
    let fresh = msg("m2", "me", "ok", T0 + 1);
    assert_eq!(r.act("history", json!({ "op": "merge", "room": rm, "message": fresh.to_string() })).unwrap()["taken"], json!(true));
    assert_eq!(r.act("history", json!({ "op": "merge", "room": rm, "message": fresh.to_string() })).unwrap()["taken"], json!(false));
    assert_eq!(r.history(&rm).len(), 2);
    // Not mirrored on: it came from an own device.
    let saved = r.act("history", json!({ "op": "merge", "room": rm, "message": msg("m3", "me", "x", T0 + 2).to_string() })).unwrap();
    assert_eq!(saved["saved"]["mirror"], json!([]));
}

#[test]
fn a_one_word_room_never_gets_a_history() {
    let mut r = rig();
    for rm in ["demo", "", "aregoland_chats", "../x"] {
        assert_eq!(r.save(rm, &[msg("m1", "them", "x", T0)])["outcome"], json!("not-storable"), "{rm}");
        assert_eq!(r.act("history", json!({ "op": "merge", "room": rm, "message": msg("m1", "them", "x", T0).to_string() })).unwrap()["taken"], json!(false));
        assert!(r.stored(&families::AREGOLAND_MSG_.key(rm)).is_none(), "{rm}");
    }
    assert_eq!(r.ask("history", json!({ "q": "rooms" })).unwrap(), json!([]));
}

#[test]
fn a_history_never_holds_more_than_500() {
    let mut r = rig();
    let rm = room(ME, C1);
    let flood: Vec<Value> = (0..900).map(|i| msg(&format!("m{i}"), "them", "x", T0 + i)).collect();
    let a = r.save(&rm, &flood);
    assert_eq!(a["outcome"], json!("written"));
    let h = r.history(&rm);
    assert_eq!(h.len(), 500);
    // The newest stay.
    assert_eq!(h[0]["id"], json!("m400"));
    assert_eq!(h[499]["id"], json!("m899"));
}

#[test]
fn a_read_mark_never_raises_nor_touches_a_row_it_does_not_name() {
    let mut r = rig();
    let rm = room(ME, C1);
    let r2 = room(ME, C2);
    r.put(&keys::AREGOLAND_CHATS, &json!([
        { "id": C1, "roomId": rm, "unreadCount": 1, "sortKey": T0 },
        { "id": C2, "roomId": r2, "unreadCount": 3, "sortKey": T0 },
    ]));
    r.save(&rm, &[msg("a", "them", "1", T0), msg("b", "them", "2", T0 + 1), msg("c", "them", "3", T0 + 2)]);
    // A mark naming nothing known here and no time: all three would be „after" — never raised.
    let a = r.act("read", json!({ "op": "apply", "mark": json!({ "id": C1, "roomId": rm, "ids": ["zz"], "upTo": 0 }).to_string() })).unwrap();
    assert_eq!(a["lowered"], json!(false));
    assert_eq!(r.rows()[0]["unreadCount"], json!(1));
    // A mark for a chat that is not here changes nothing.
    let a = r.act("read", json!({ "op": "apply", "mark": json!({ "id": "nobody", "roomId": "x:y", "ids": ["c"], "upTo": T0 + 9 }).to_string() })).unwrap();
    assert_eq!(a["row"], Value::Null);
    assert_eq!(r.rows()[1]["unreadCount"], json!(3));
    // A mark for C1 never lowers C2's.
    r.act("read", json!({ "op": "apply", "mark": json!({ "id": C1, "roomId": rm, "ids": ["c"], "upTo": T0 + 2 }).to_string() })).unwrap();
    let rows = r.rows();
    assert_eq!(rows[0]["unreadCount"], json!(0));
    assert_eq!(rows[1]["unreadCount"], json!(3));
}

#[test]
fn a_read_mark_is_written_only_when_something_new_was_read() {
    let mut r = rig();
    let rm = room(ME, C1);
    r.put(&keys::AREGOLAND_CHATS, &json!([{ "id": C1, "roomId": rm, "unreadCount": 0, "sortKey": T0 }]));
    r.save(&rm, &[msg("a", "them", "1", T0)]);
    assert!(r.act("read", json!({ "op": "mark", "id": C1, "now": T0 })).unwrap()["mark"].is_string());
    let before = r.stored(&keys::AREGOLAND_CHAT_READ);
    assert_eq!(r.act("read", json!({ "op": "mark", "id": C1, "now": T0 + MIN })).unwrap()["mark"], Value::Null);
    assert_eq!(r.stored(&keys::AREGOLAND_CHAT_READ), before);
    // A chat that is not a row here gets no mark.
    assert_eq!(r.act("read", json!({ "op": "mark", "id": "nobody", "now": T0 })).unwrap()["mark"], Value::Null);
}

#[test]
fn a_send_time_never_leaves_the_own_now_nor_its_place() {
    let r = rig();
    let them = json!({ "sender": "them" });
    let h = vec![json!({ "sender": "them", "at": T0 - MIN }), json!({ "sender": "me", "at": T0 - 30_000 })];
    // From the future: now.
    assert_eq!(r.place(&h, Some(T0 + DAY), T0, &them)["at"], json!(T0));
    // A wrong clock (a reset phone, older than any outbox delivers): the arrival.
    assert_eq!(r.place(&h, Some(1), T0, &them)["at"], json!(T0));
    assert_eq!(r.place(&h, Some(T0 - 9 * DAY), T0, &them)["at"], json!(T0));
    // Sent before my own message: it stays after it, never jumps before someone else's.
    let p = r.place(&h, Some(T0 - 2 * MIN), T0, &them);
    assert_eq!(p["index"], json!(2));
    assert_eq!(p["at"], json!(T0 - 30_000));
    // A burst of the same sender is ordered within ten minutes, not beyond.
    let burst = vec![json!({ "sender": "them", "at": T0 - MIN })];
    assert_eq!(r.place(&burst, Some(T0 - 2 * MIN), T0, &them)["index"], json!(0));
    assert_eq!(r.place(&burst, Some(T0 - 20 * MIN), T0, &them)["index"], json!(1));
    // Another device of the same sender is someone else.
    let dev = json!({ "sender": "them", "senderDeviceId": "x" });
    assert_eq!(r.place(&burst, Some(T0 - 2 * MIN), T0, &dev)["index"], json!(1));
}

#[test]
fn the_snapshot_carries_no_bytes_and_at_most_50_per_room() {
    let mut r = rig();
    let rm = room(ME, C1);
    let mut list: Vec<Value> = (0..80).map(|i| msg(&format!("m{i}"), "them", "x", T0 + i)).collect();
    list.push(json!({ "id": "f", "sender": "them", "fileData": "data:image/png;base64,AAAA", "at": T0 + 99 }));
    r.save(&rm, &list);
    let snap: Vec<Value> = serde_json::from_str(r.ask("history", json!({ "q": "snapshot", "rooms": [[rm, null]] })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(snap.len(), 50);
    assert!(snap.iter().all(|e| e["message"].get("fileData").is_none()));
    assert_eq!(snap[49]["message"]["id"], json!("m79"));
    assert!(snap.iter().all(|e| e.get("identityId").is_none()));
}

#[test]
fn an_empty_id_or_room_never_marks_or_mutes() {
    let mut r = rig();
    assert_eq!(r.act("marks", json!({ "op": "mark", "room": "", "id": "m1", "on": true })).unwrap()["ok"], json!(false));
    assert_eq!(r.act("marks", json!({ "op": "mark", "room": room(ME, C1), "id": "", "on": true })).unwrap()["ok"], json!(false));
    assert_eq!(r.act("marks", json!({ "op": "mute", "id": "", "on": true })).unwrap()["changed"], json!(false));
    assert!(r.stored(&keys::AREGOLAND_MUTED_CHATS).is_none());
    // Muting twice stores the chat once; unmuting takes it out.
    r.act("marks", json!({ "op": "mute", "id": C1, "on": true })).unwrap();
    r.act("marks", json!({ "op": "mute", "id": C1, "on": true })).unwrap();
    assert_eq!(r.ask("marks", json!({ "q": "muted" })).unwrap(), json!([C1]));
    r.act("marks", json!({ "op": "mute", "id": C1, "on": false })).unwrap();
    assert_eq!(r.ask("marks", json!({ "q": "isMuted", "id": C1 })).unwrap(), json!(false));
}
