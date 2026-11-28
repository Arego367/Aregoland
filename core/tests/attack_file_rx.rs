//! Attacks on the live line's file transfer rules (4931v,
//! `core/src/cards/app/file_rx.rs`). A peer's buffered head of more than
//! 10,000 chunks, a fraction, a text or none lays no buffer (an array of
//! four billion places froze the tab); a resume point that is no whole
//! number from 0 reaches no waiting sender; a refusal needs a text id and one
//! of the three reasons; a streaming head whose count does not fit its size,
//! with an id that is no text or an endless size is not opened; a streamed
//! chunk needs text data and a whole index; the refused files stay at 500;
//! a mime that is no text throws instead of naming a kind.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "filerx": { "q": q, "a": a.to_string() } })).unwrap()
}

fn frame(m: &AppModel, f: Value) -> Value {
    ask(m, "frame", json!({ "text": f.to_string(), "room": "a:b", "f": { "streaming": false } }))
}

#[test]
fn huge_or_odd_buffered_counts_lay_nothing() {
    let m = model();
    for t in ["file_start", "group_file_start"] {
        for n in [json!(10_001), json!(4_000_000_000u64), json!(2.5), json!("3"), json!(0), json!(-1), Value::Null] {
            assert_eq!(frame(&m, json!({ "_t": t, "chunkId": "c", "totalChunks": n }))["v"], json!("none"), "{t} {n}");
        }
        assert_eq!(frame(&m, json!({ "_t": t, "chunkId": "c", "totalChunks": 10_000 }))["v"], json!("start"));
    }
}

#[test]
fn forged_answers_reach_no_one() {
    let m = model();
    for p in [json!(-1), json!(1.5), json!("3"), Value::Null] {
        assert_eq!(frame(&m, json!({ "_t": "file_resume", "chunkId": "c", "fromIdx": p }))["fromIdx"], Value::Null, "{p}");
    }
    for (id, why) in [(json!(""), "invalid"), (json!(7), "invalid"), (json!("c"), "nope"), (json!("c"), "")] {
        assert_eq!(frame(&m, json!({ "_t": "file_resume", "chunkId": id, "refused": why }))["v"], json!("resume"), "{id} {why}");
    }
    assert_eq!(frame(&m, json!({ "_t": "file_resume", "chunkId": "c", "refused": "too_large" }))["v"], json!("refused"));
}

#[test]
fn forged_streaming_heads_are_not_opened() {
    let m = model();
    let start = |h: Value| ask(&m, "streamStart", h)["v"].clone();
    assert_eq!(start(json!({ "chunkId": 7, "size": 3 })), json!("none"));
    assert_eq!(start(json!({ "chunkId": "c", "size": "3" })), json!("none"));
    assert_eq!(start(json!({ "chunkId": "c", "size": 3, "totalChunks": 2, "f": { "expected": 1 } })), json!("none"));
    assert_eq!(start(json!({ "chunkId": "c", "size": 3, "totalChunks": null, "f": { "expected": 1 } })), json!("none"));
    assert_eq!(start(json!({ "chunkId": "c", "size": 3, "f": { "expected": 1 } })), json!("open"));
    let chunk = |d: bool, i: Value| ask(&m, "streamChunk", json!({ "dataIsText": d, "idx": i, "totalChunks": 3 }))["take"].clone();
    assert_eq!(chunk(false, json!(0)), json!(false));
    assert_eq!(chunk(true, json!(0.5)), json!(false));
    assert_eq!(chunk(true, json!("0")), json!(false));
    assert_eq!(chunk(true, json!(2)), json!(true));
}

#[test]
fn the_refused_files_stay_bounded_and_a_mime_must_be_text() {
    let m = model();
    assert_eq!(ask(&m, "refuse", json!({ "size": 499, "has": false }))["evictOldest"], json!(false));
    assert_eq!(ask(&m, "refuse", json!({ "size": 500, "has": false }))["evictOldest"], json!(true));
    assert_eq!(ask(&m, "refuse", json!({ "size": 500, "has": true }))["evictOldest"], json!(false));
    for mime in [json!(5), json!(true), json!(["audio/ogg"]), json!({ "a": 1 })] {
        assert_eq!(ask(&m, "filed", json!({ "fileMime": mime, "fileName": "a", "room": "a:b" }))["throws"], json!(true), "{mime}");
    }
    let f = ask(&m, "filed", json!({ "fileMime": "audio/ogg", "fileName": "a", "room": "group-x" }));
    assert_eq!((f["type"].clone(), f["ack"].clone()), (json!("audio"), json!(false)));
    assert_eq!(ask(&m, "filed", json!({ "fileName": "VOICE.m4a", "room": "a:b" }))["type"], json!("audio"));
    assert_eq!(ask(&m, "filed", json!({ "fileName": "voicex.m4a", "room": "a:b" }))["type"], json!("file"));
}

/// 5402: a buffered (older sender's) chunk is taken only with text data of at most one wire chunk.
#[test]
fn buffered_chunks_take_only_text_of_one_wire_chunk() {
    let m = model();
    for t in ["file_chunk", "group_file_chunk"] {
        let c = |data: Value| frame(&m, json!({ "_t": t, "chunkId": "c", "idx": 0, "data": data }))["v"].clone();
        for bad in [json!(5), json!(null), json!(true), json!(["QQ"]), json!({ "a": "QQ" }), json!("Q".repeat(16_001))] {
            assert_eq!(c(bad.clone()), json!("none"), "{t} {}", bad.to_string().len());
        }
        assert_eq!(frame(&m, json!({ "_t": t, "chunkId": "c", "idx": 0 }))["v"], json!("none"), "{t} no data");
        assert_eq!(c(json!("Q".repeat(16_000))), json!("chunk"), "{t}");
        assert_eq!(c(json!("")), json!("chunk"), "{t}");
        // UTF-16 units: 8,000 astral characters are 16,000 units, one more is too long.
        assert_eq!(c(json!("😀".repeat(8_000))), json!("chunk"), "{t}");
        assert_eq!(c(json!("😀".repeat(8_001))), json!("none"), "{t}");
    }
}
