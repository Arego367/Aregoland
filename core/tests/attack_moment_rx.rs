//! Attacks on the live line's moment buffers (4931i, `core/src/cards/app/moment_rx.rs`).
//! A head that only claims to be small but announces more than the small
//! bound is decided like any medium (forged); a refused medium gets no
//! buffer, only a held entry; a line never holds more than 8 half moments; a
//! chunk longer than the moment chunk drops the buffer, an index outside the
//! count or already there is never taken (replayed); another medium under the
//! same id starts empty; a huge count costs nothing until chunks arrive; idle
//! buffers go after 5 minutes.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "momentrx": { "q": q, "a": a.to_string() } })).unwrap()
}

fn head(over: Value) -> String {
    let mut h = json!({ "_t": "moment_start", "momentId": "m", "totalChunks": 3, "mediaKind": "photo", "mediaBytes": 20000 });
    for (k, v) in over.as_object().unwrap() {
        h[k] = v.clone();
    }
    h.to_string()
}

#[test]
fn a_false_small_claim_is_decided() {
    let m = core();
    // 4931al: the size is the core's own — a small figure on 300 chunks stands for the count's size.
    let p = ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({ "mediaForm": "small", "totalChunks": 300 })), "room": "r", "hasAdmit": true }));
    assert_eq!(p["need"], json!(["verdict"]), "a small claim above the bound goes to the receive bound");
    let p = ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({})), "room": "r", "hasAdmit": true, "f": { "verdict": "too-big" } }));
    assert_eq!(p["v"], json!("hold"));
}

#[test]
fn a_line_holds_no_more_than_eight() {
    let m = core();
    let f = json!({ "bytes": 20000, "perRoom": 8, "hasKey": false, "before": null });
    assert_eq!(ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({})), "room": "r", "hasAdmit": false, "f": f }))["v"], json!("refuse"));
    let f = json!({ "bytes": 20000, "perRoom": 8, "hasKey": true, "before": null });
    assert_eq!(ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({})), "room": "r", "hasAdmit": false, "f": f }))["v"], json!("open"), "its own buffer again is no new one");
}

#[test]
fn chunks_outside_or_twice_are_never_taken() {
    let m = core();
    for idx in [json!(3), json!(-1), json!(1.5), json!("1")] {
        assert_eq!(ask(&m, "chunkAdd", json!({ "idx": idx, "totalChunks": 3, "has": false, "received": 0 }))["add"], json!(false), "{idx}");
    }
    assert_eq!(ask(&m, "chunkAdd", json!({ "idx": 1, "totalChunks": 3, "has": true, "received": 1 }))["add"], json!(false));
    let long = json!({ "_t": "moment_chunk", "momentId": "m", "idx": 0, "data": "x".repeat(14_001) }).to_string();
    assert_eq!(ask(&m, "chunk", json!({ "text": long, "room": "r" }))["tooLong"], json!(true));
}

#[test]
fn another_medium_starts_empty() {
    let m = core();
    let before = json!({ "totalChunks": 3, "small": false, "mediaKind": "photo", "mediaBytes": 20000 });
    let f = |b: Value| json!({ "bytes": 20000, "perRoom": 1, "hasKey": true, "before": b });
    let same = ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({})), "room": "r", "hasAdmit": false, "f": f(before.clone()) }));
    assert_eq!(same["resumed"], json!(true));
    let video = ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({ "mediaKind": "video" })), "room": "r", "hasAdmit": false, "f": f(before) }));
    assert_eq!(video["resumed"], json!(false));
}

#[test]
fn a_huge_count_and_the_idle_rule() {
    let m = core();
    let p = ask(&m, "start", json!({ "t": "moment_start", "text": head(json!({ "totalChunks": 4_000_000_000_u64 })), "room": "r", "hasAdmit": false, "f": { "bytes": 1, "perRoom": 0, "hasKey": false, "before": null } }));
    assert_eq!(p["v"], json!("open"), "sparse: no ceiling");
    assert_eq!(ask(&m, "idle", json!({ "now": 300_001, "lastAt": 0 })), json!(true));
    assert_eq!(ask(&m, "resumeFrom", json!({ "small": false, "hasBytes": true, "totalChunks": 3, "have": [0, 1, 2] })), json!(0.0));
}
