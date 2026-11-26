//! Attacks on the live line's attachment buffers (4931u,
//! `core/src/cards/app/attach_rx.rs`). A container that refuses the sender
//! opens nothing, under the cap and for a known key alike; a line never
//! holds more than 8 half attachments, its own buffer again is no new one; a
//! forged head (a count of four billion or 601, another envelope) is none
//! before anything is asked; a chunk longer than 16,000 characters or
//! without text is none; an index outside the count, not whole, a text, or a
//! slot already filled is never taken; idle buffers go after 5 minutes.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ROOM: &str = "r";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "attachrx": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn forged_heads_full_lines_and_bad_chunks_are_refused() {
    let m = model();
    let head = |over: Value| {
        let mut h = json!({ "_t": "attachment_start", "attachmentId": "att-0123456789abcdef0123", "senderDeviceId": "dev-a", "groupId": "g1", "mime": "image/jpeg", "totalChunks": 3 });
        for (k, v) in over.as_object().unwrap() {
            h[k] = v.clone();
        }
        h.to_string()
    };
    let decide = |text: String, per_room: usize, has: bool, admitted: bool| ask(&m, "start", json!({ "t": "attachment_start", "text": text, "room": ROOM, "f": { "perRoom": per_room, "hasKey": has, "admitted": admitted } }))["v"].clone();
    // The cap: 7 open take an eighth, 8 refuse a ninth, the same key passes the cap.
    assert_eq!(decide(head(json!({})), 7, false, true), json!("open"));
    assert_eq!(decide(head(json!({})), 8, false, true), json!("refuse"));
    assert_eq!(decide(head(json!({})), 8, true, true), json!("open"));
    // The container's word is needed, also under the cap and for a known key.
    assert_eq!(decide(head(json!({})), 0, false, false), json!("refuse"));
    assert_eq!(decide(head(json!({})), 0, true, false), json!("refuse"));
    // A head the reader refuses is none before anything is asked.
    assert_eq!(decide(head(json!({ "totalChunks": 601 })), 0, false, true), json!("none"));
    assert_eq!(ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({})), "room": ROOM }))["v"], json!("none"));
    // A chunk of 16,000 characters fits, one more does not; data must be text.
    let chunk = |data: Value| ask(&m, "chunk", json!({ "text": json!({ "_t": "attachment_chunk", "attachmentId": "a", "idx": 0, "data": data }).to_string(), "room": ROOM }))["v"].clone();
    assert_eq!(chunk(json!("A".repeat(16_000))), json!("chunk"));
    assert_eq!(chunk(json!("A".repeat(16_001))), json!("none"));
    assert_eq!(chunk(json!(5)), json!("none"));
    // An index: whole, inside the count, an empty slot; the last completes.
    let add = |idx: Value, empty: bool, received: u32| ask(&m, "chunkAdd", json!({ "idx": idx, "totalChunks": 3, "empty": empty, "received": received }));
    assert_eq!(add(json!(2), true, 2)["complete"], json!(true));
    assert_eq!(add(json!(1), true, 0)["complete"], json!(false));
    assert_eq!(add(json!(3), true, 0)["add"], json!(false));
    assert_eq!(add(json!(-1), true, 0)["add"], json!(false));
    assert_eq!(add(json!(1.5), true, 0)["add"], json!(false));
    assert_eq!(add(json!("1"), true, 0)["add"], json!(false));
    assert_eq!(add(json!(1), false, 0)["add"], json!(false));
    // Idle: more than 5 minutes.
    assert_eq!(ask(&m, "idle", json!({ "now": 300_001, "lastAt": 0 })), json!(true));
    assert_eq!(ask(&m, "idle", json!({ "now": 300_000, "lastAt": 0 })), json!(false));
}
