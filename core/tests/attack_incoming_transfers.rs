//! Attacks on the files on their way into a chat (4933d, card App part
//! `incoming`): names and types that look like a voice note or an image,
//! counts that try to run back or past the end, a bar that tries to show more
//! than 100 %, a stall a hair before 20 s, odd numbers, and broken questions —
//! the core keeps the furthest point, caps, refuses the question, and never
//! panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "incoming": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

#[test]
fn look_alikes_are_plain_files() {
    let m = core();
    let kind = |mime: Value, name: Value| ask(&m, "kind", json!({ "mime": mime, "name": name })).unwrap();
    for mime in ["Image/png", " image/png", "imagex/png", "İmage/png", "AUDIO/ogg", "Video/mp4", "image", "\u{0}image/png"] {
        assert_eq!(kind(json!(mime), json!("a.bin")), json!("file"), "{mime:?}");
    }
    for name in ["voıce.ogg", "voİce.ogg", "ſvoice.ogg", " voice.ogg", "voice", "voice-1.ogg", "my voice.ogg"] {
        assert_eq!(kind(Value::Null, json!(name)), json!("file"), "{name:?}");
    }
    assert_eq!(kind(Value::Null, json!("VoIcE.x")), json!("voice"));
    // an image's MIME type wins over a voice name.
    assert_eq!(kind(json!("image/png"), json!("voice.png")), json!("image"));
}

#[test]
fn counts_never_run_back_or_past_the_end() {
    let m = core();
    let progress = |had: &str, got: &str, total: &str| ask(&m, "progress", json!({ "had": had, "received": got, "totalChunks": total })).unwrap();
    assert_eq!(progress("43", "10", "100"), json!("43"));
    assert_eq!(progress("43", "500", "100"), json!("100"));
    assert_eq!(progress("43", "Infinity", "100"), json!("100"));
    assert_eq!(progress("43", "-Infinity", "100"), json!("43"));
    assert_eq!(progress("43", "NaN", "100"), json!("NaN"));
    let start = |a: Value| ask(&m, "startReceived", a).unwrap();
    assert_eq!(start(json!({ "received": "5", "had": "30", "same": "60" })), json!("60"));
    assert_eq!(start(json!({ "received": "-5" })), json!("0"));
    assert_eq!(start(json!({})), json!("0"));
}

#[test]
fn the_bar_never_shows_more_than_all() {
    let m = core();
    let percent = |r: &str, t: &str| ask(&m, "percent", json!({ "received": r, "totalChunks": t })).unwrap();
    assert_eq!(percent("101", "100"), json!("100"));
    assert_eq!(percent("1e9", "3"), json!("100"));
    assert_eq!(percent("1", "0"), json!("100"));
    assert_eq!(percent("1", "-3"), json!("100"));
    assert_eq!(percent("-1", "3"), json!("-33"));
    assert_eq!(percent("0.5", "200"), json!("0"));
    assert_eq!(ask(&m, "bytes", json!({ "size": null, "received": "5", "totalChunks": "10" })).unwrap(), Value::Null);
    assert_eq!(ask(&m, "bytes", json!({ "size": "1000", "received": "5", "totalChunks": "0" })).unwrap(), json!("1000"));
    assert_eq!(ask(&m, "bytes", json!({ "size": "3", "received": "1", "totalChunks": "2" })).unwrap(), json!("2"));
}

#[test]
fn stopped_only_from_20_s() {
    let m = core();
    let stalled = |last: &str, now: &str| ask(&m, "stalled", json!({ "lastAt": last, "now": now })).unwrap();
    assert_eq!(stalled("1000", "20999.999"), json!(false));
    assert_eq!(stalled("1000", "21000"), json!(true));
    assert_eq!(stalled("NaN", "21000"), json!(false));
    assert_eq!(stalled("-Infinity", "0"), json!(true));
    let label = |size: Value, now: &str| ask(&m, "label", json!({ "size": size, "received": "1", "totalChunks": "2", "lastAt": "0", "now": now })).unwrap();
    assert_eq!(label(json!("100"), "19999"), json!({ "key": "kreis.momentMediaTransferring", "done": "50", "total": "100" }));
    assert_eq!(label(json!("100"), "20000"), json!({ "key": "chat.transit.stalled", "done": "50", "total": "100" }));
    assert_eq!(label(Value::Null, "20000"), json!({ "key": "chat.transit.stalledPercent", "percent": "50" }));
    assert_eq!(label(Value::Null, "0"), json!({ "key": "kreis.momentMediaTransferringPercent", "percent": "50" }));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    let refused = |v: Value| m.query(Card::App, v).is_err();
    assert!(refused(json!({ "incoming": { "q": "nope", "a": "{}" } })));
    assert!(refused(json!({ "incoming": { "q": "kind", "a": "[]" } })));
    assert!(refused(json!({ "incoming": { "q": "kind", "a": "{" } })));
    assert!(refused(json!({ "incoming": { "q": "kind", "a": "{\"mime\":5}" } })));
    assert!(refused(json!({ "incoming": { "q": "stalled", "a": "{\"lastAt\":1,\"now\":\"2\"}" } })));
    assert!(refused(json!({ "incoming": { "q": "stalled", "a": "{\"now\":\"2\"}" } })));
    assert!(refused(json!({ "incoming": { "q": "progress", "a": "{\"had\":\"1\",\"received\":\"2\"}" } })));
    assert!(refused(json!({ "incoming": { "q": "kind", "a": "{}", "x": 1 } })));
    assert!(refused(json!({ "incoming": { "q": "kind" } })));
}
