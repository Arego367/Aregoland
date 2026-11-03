//! A house sync's named deletions under attack (4012ax): forged, replayed,
//! foreign and over-long `listDeletedIds` against `deletedBySender` — only a
//! sender with the list right deletes, only entries held here, each once,
//! the newest 256 ids and none over 200 characters; junk deletes nothing.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(incoming: Value, may_channels: bool, may_rooms: bool, removed: Value) -> Value {
    let channels = json!([{ "id": "ch-global" }, { "id": "ch-neu" }, { "id": "ch-alt" }]);
    let rooms = json!([{ "id": "room-1", "channels": [{ "id": "ch-room" }] }]);
    let q = json!({ "lists": {
        "q": "deletedBySender", "removed": removed.to_string(), "incoming": incoming.to_string(),
        "mayChannels": may_channels, "mayRooms": may_rooms,
        "localChannels": channels.to_string(), "localRooms": rooms.to_string(),
    }});
    let out = model().query(Card::House, q).unwrap();
    serde_json::from_str(out.as_str().unwrap()).unwrap()
}

fn none() -> Value {
    json!({ "channelIds": [], "roomIds": [] })
}

#[test]
fn only_a_sender_with_the_list_right_deletes() {
    let ids = json!(["ch-neu", "room-1"]);
    assert_eq!(ask(ids.clone(), true, true, none()), json!({ "channelIds": ["ch-neu"], "roomIds": ["room-1"] }));
    assert_eq!(ask(ids.clone(), false, false, none()), none(), "a forged deletion from a plain member deletes nothing");
    assert_eq!(ask(ids.clone(), true, false, none()), json!({ "channelIds": ["ch-neu"], "roomIds": [] }), "the chat right deletes no room");
    assert_eq!(ask(ids, false, true, none()), json!({ "channelIds": [], "roomIds": ["room-1"] }), "the room right deletes no chat");
    // A channel inside a room counts as a chat.
    assert_eq!(ask(json!(["ch-room"]), true, false, none()), json!({ "channelIds": ["ch-room"], "roomIds": [] }));
}

#[test]
fn foreign_and_replayed_ids_change_nothing_twice() {
    assert_eq!(ask(json!(["ch-other-house", "room-x"]), true, true, none()), none(), "ids not held here are not deletions here");
    let base = json!({ "channelIds": ["ch-alt"], "roomIds": [] });
    assert_eq!(ask(json!(["ch-alt", "ch-alt", "ch-neu", "ch-neu"]), true, true, base), json!({ "channelIds": ["ch-alt", "ch-neu"], "roomIds": [] }), "each once, the absence-based ones kept");
}

#[test]
fn over_long_and_junk_lists_are_cut_or_ignored() {
    // 10 000 ids: only the newest 256 count — an old held id at the front is not deleted.
    let mut many: Vec<Value> = vec![json!("ch-neu")];
    many.extend((0..10_000).map(|i| json!(format!("ch-x{i}"))));
    assert_eq!(ask(Value::Array(many.clone()), true, true, none()), none());
    many.push(json!("ch-alt"));
    assert_eq!(ask(Value::Array(many), true, true, none()), json!({ "channelIds": ["ch-alt"], "roomIds": [] }));
    // An id over 200 characters never matches, junk deletes nothing.
    assert_eq!(ask(json!(["x".repeat(201)]), true, true, none()), none());
    for junk in [json!("ch-neu"), json!(5), json!({ "0": "ch-neu" }), json!([5, null, { "id": "ch-neu" }, ""]), Value::Null] {
        assert_eq!(ask(junk.clone(), true, true, none()), none(), "{junk}");
    }
}
