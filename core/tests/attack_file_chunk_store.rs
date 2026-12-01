//! Attacks on what the incoming file store decides (4933f, card App part
//! `chunkstore`): a sender that announces a size and a chunk count that do not
//! belong together, a file past 4 GiB, a stored transfer of another file under
//! the same id, an engine that cannot say whether there is room for a big
//! file, chunks with indices outside the file, lengths that do not fit their
//! place, a flood of chunks out of order, and broken questions — the core
//! never takes in what it cannot bound, never resumes over another file, and
//! refuses what it cannot read without panicking.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "chunkstore": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

const RAW: u64 = 10_500;
const GIB4: u64 = 4 * 1024 * 1024 * 1024;

#[test]
fn announcements_that_do_not_fit_are_refused() {
    let m = core();
    for (size, chunks) in [
        (json!(RAW + 1), json!(1)),
        (json!(RAW + 1), json!(3)),
        (json!(-1), json!(0)),
        (json!(1.5), json!(1)),
        (json!("10500"), json!(1)),
        (Value::Null, json!(0)),
        (json!(9_007_199_254_740_992u64), json!(857_828_500_452u64)),
    ] {
        assert_eq!(ask(&m, "plausible", json!({ "size": size, "totalChunks": chunks })).unwrap(), json!(false), "{size} {chunks}");
        assert_eq!(ask(&m, "admit", json!({ "size": size, "totalChunks": chunks })).unwrap(), json!("invalid"), "{size} {chunks}");
    }
    // a missing count is no count.
    assert_eq!(ask(&m, "admit", json!({ "size": 0 })).unwrap(), json!("invalid"));
    // exactly 4 GiB is taken, one byte more is too large.
    let chunks = |s: u64| s.div_ceil(RAW);
    assert_eq!(ask(&m, "admit", json!({ "size": GIB4, "totalChunks": chunks(GIB4) })).unwrap(), Value::Null);
    assert_eq!(ask(&m, "admit", json!({ "size": GIB4 + 1, "totalChunks": chunks(GIB4 + 1) })).unwrap(), json!("too_large"));
    assert_eq!(ask(&m, "admit", json!({ "size": 0, "totalChunks": 0 })).unwrap(), Value::Null);
}

#[test]
fn another_file_under_the_same_id_is_never_resumed() {
    let m = core();
    let meta = json!({ "tid": "t", "fileName": "a", "fileMime": "x/y", "size": 3 * 400 * RAW, "totalChunks": 1200 });
    let mut prev = meta.clone();
    prev["partCount"] = json!(2);
    let r = ask(&m, "resume", json!({ "meta": meta, "prev": prev })).unwrap();
    assert_eq!(r, json!({ "drop": false, "partCount": 2, "roomFor": 400 * RAW, "nextIdx": 800 }));
    for (k, v) in [("fileName", json!("b")), ("fileMime", json!("x/z")), ("fileMime", Value::Null), ("size", json!(3 * 400 * RAW + 1)), ("totalChunks", json!(1201)), ("size", json!((3 * 400 * RAW).to_string()))] {
        let mut other = prev.clone();
        other[k] = v.clone();
        let r = ask(&m, "resume", json!({ "meta": meta, "prev": other })).unwrap();
        assert_eq!(r, json!({ "drop": true, "partCount": 0, "roomFor": 3 * 400 * RAW, "nextIdx": 0 }), "{k} {v}");
    }
    // more parts claimed than the file has: never more than the file, never past its last chunk.
    prev["partCount"] = json!(9);
    let r = ask(&m, "resume", json!({ "meta": meta, "prev": prev })).unwrap();
    assert_eq!(r, json!({ "drop": false, "partCount": 9, "roomFor": 0, "nextIdx": 1200 }));
    // nothing stored: nothing dropped, everything still to come.
    let r = ask(&m, "resume", json!({ "meta": meta, "prev": null })).unwrap();
    assert_eq!(r["drop"], json!(false));
    assert_eq!(r["roomFor"], json!(3 * 400 * RAW));
}

#[test]
fn a_blind_engine_takes_only_small_files() {
    let m = core();
    let cap = 256 * 1024 * 1024u64;
    assert_eq!(ask(&m, "room", json!({ "size": cap, "room": null })).unwrap(), json!(true));
    assert_eq!(ask(&m, "room", json!({ "size": cap + 1, "room": null })).unwrap(), json!(false));
    assert_eq!(ask(&m, "room", json!({ "size": cap + 1 })).unwrap(), json!(false));
    assert_eq!(ask(&m, "room", json!({ "size": 1, "room": false })).unwrap(), json!(false));
    assert_eq!(ask(&m, "room", json!({ "size": GIB4, "room": true })).unwrap(), json!(true));
}

#[test]
fn chunks_outside_their_place_break_the_transfer() {
    let m = core();
    let size = 2 * RAW + 7;
    let chunk = |idx: Value, len: u64, next: u64, waiting: u64| {
        ask(&m, "chunk", json!({ "idx": idx, "len": len, "size": size, "totalChunks": 3, "next": next, "waiting": waiting })).unwrap()
    };
    for idx in [json!(-1), json!(3), json!(1.5), Value::Null, json!("1")] {
        assert_eq!(chunk(idx.clone(), RAW, 0, 0), json!("broken"), "{idx}");
    }
    // the last chunk carries only the rest.
    assert_eq!(chunk(json!(2), RAW, 2, 0), json!("broken"));
    assert_eq!(chunk(json!(2), 7, 2, 0), json!("take"));
    assert_eq!(chunk(json!(0), 7, 0, 0), json!("broken"));
    assert_eq!(chunk(json!(0), RAW, 1, 0), json!("dup"));
    assert_eq!(chunk(json!(1), RAW, 0, 511), json!("wait"));
    assert_eq!(chunk(json!(1), RAW, 0, 512), json!("broken"));
    // a double is never counted against the window.
    assert_eq!(chunk(json!(0), RAW, 1, 512), json!("dup"));
}

#[test]
fn stored_bytes_and_eviction_stay_inside_the_file() {
    let m = core();
    let part = 400 * RAW;
    assert_eq!(ask(&m, "stored", json!({ "meta": { "size": part + 1, "partCount": 5 }, "expected": part + 1 })).unwrap(), json!(part + 1));
    assert_eq!(ask(&m, "stored", json!({ "meta": { "size": part + 1, "partCount": 1 }, "expected": part })).unwrap(), json!(0));
    assert_eq!(ask(&m, "stored", json!({ "meta": { "size": part, "partCount": 1 }, "expected": part.to_string() })).unwrap(), json!(0));
    assert_eq!(ask(&m, "stored", json!({ "meta": null, "expected": 5 })).unwrap(), json!(0));
    assert_eq!(ask(&m, "partBytes", json!({ "part": 1, "size": part + 1 })).unwrap(), json!(1));
    assert_eq!(ask(&m, "partBytes", json!({ "part": 3, "size": part + 1 })).unwrap(), json!(0));
    let order = ask(&m, "evictOrder", json!({ "metas": [
        { "tid": "warm", "partCount": 1, "updatedAt": 9 },
        { "tid": "running", "partCount": 4, "updatedAt": 1, "live": true },
        { "tid": "empty", "partCount": 0, "updatedAt": 0 },
        { "tid": "cold", "partCount": 2, "updatedAt": 3 },
        { "tid": "undated", "partCount": 1 },
    ] })).unwrap();
    assert_eq!(order, json!(["undated", "cold", "warm"]));
    let day = 24 * 60 * 60 * 1000u64;
    assert_eq!(ask(&m, "stale", json!({ "now": 8 * day, "updatedAt": day })).unwrap(), json!(false));
    assert_eq!(ask(&m, "stale", json!({ "now": 8 * day, "updatedAt": day - 1 })).unwrap(), json!(true));
    assert_eq!(ask(&m, "stale", json!({ "now": 8 * day })).unwrap(), json!(true));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("count", json!({})),
        ("count", json!({ "size": "5" })),
        ("resume", json!({})),
        ("resume", json!({ "meta": [] })),
        ("resume", json!({ "meta": { "size": "1", "totalChunks": 1 } })),
        ("resume", json!({ "meta": { "size": 1, "totalChunks": 1 }, "prev": "x" })),
        ("resume", json!({ "meta": { "size": 1, "totalChunks": 1 }, "prev": { "size": 1, "totalChunks": 1 } })),
        ("room", json!({ "size": 1, "room": "yes" })),
        ("room", json!({ "room": true })),
        ("chunk", json!({ "idx": 0, "len": 1, "size": 1, "totalChunks": 1, "next": 0 })),
        ("stored", json!({ "meta": { "size": 1 }, "expected": 1 })),
        ("partBytes", json!({ "part": 1 })),
        ("evictOrder", json!({ "metas": {} })),
        ("evictOrder", json!({ "metas": [1] })),
        ("evictOrder", json!({ "metas": [{ "tid": "a", "partCount": 1, "updatedAt": "x" }] })),
        ("stale", json!({ "updatedAt": 1 })),
        ("stale", json!({ "now": 1, "updatedAt": "x" })),
        ("store", json!({})),
    ] {
        assert!(ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "chunkstore": { "q": "count", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "chunkstore": { "q": "count", "a": "{" } })).is_err());
    assert!(m.query(Card::App, json!({ "chunkstore": { "q": "count" } })).is_err());
    assert!(m.query(Card::App, json!({ "chunkstore": { "a": "{}" } })).is_err());
}
