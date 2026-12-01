//! Attacks on the storage form of chat media (4933i, card App part
//! `chatmediaform`): a contact's message that brings its own media id and a
//! blob, a reduced or raw medium that tries to go out on the wire, sizes
//! right at the border and past any number, a second delivery that tries to
//! fill someone else's or another kind of entry, texts that only look like a
//! DataURL, an old record that changed while it was being sealed, and broken
//! questions — the core answers the safe way or refuses, and never panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "chatmediaform": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

const MIB: f64 = 1024.0 * 1024.0;

fn blob(size: &str, ty: &str) -> Value {
    json!({ "size": size, "type": ty })
}

#[test]
fn a_contact_cannot_file_bytes_under_an_id_it_chose() {
    let m = core();
    // from a contact (externalize) a message with its own id keeps its bytes at the message.
    for b in [Value::Null, blob("100", ""), blob(&(8.0 * MIB).to_string(), "video/mp4")] {
        let msg = json!({ "type": "image", "lead": "data:", "blob": b, "mime": "image/png", "mediaId": "cm-victim" });
        assert_eq!(ask(&m, "carry", json!({ "external": true, "msg": msg })).unwrap(), json!({ "do": "keep" }));
    }
    // an empty id is no id: a new one is drawn.
    let msg = json!({ "type": "image", "lead": "data:", "mediaId": "" });
    assert_eq!(ask(&m, "carry", json!({ "external": true, "msg": msg })).unwrap()["newId"], json!(true));
    // an own-device mirror without an id never files under an empty id.
    for lead in [json!("QQ"), Value::Null] {
        let msg = json!({ "type": "file", "lead": lead, "blob": blob("5", ""), "mediaId": "" });
        assert_eq!(ask(&m, "carry", json!({ "external": false, "msg": msg })).unwrap(), json!({ "do": "external" }));
    }
}

#[test]
fn the_size_border_holds() {
    let m = core();
    let ask_blob = |size: String| {
        let msg = json!({ "type": "file", "blob": blob(&size, "") });
        ask(&m, "carry", json!({ "external": true, "msg": msg })).unwrap()["do"].clone()
    };
    assert_eq!(ask_blob((8.0 * MIB - 1.0).to_string()), json!("inline"));
    assert_eq!(ask_blob((8.0 * MIB).to_string()), json!("putBlob"));
    // no number never becomes one giant string.
    for size in ["NaN", "Infinity", "1e400", "abc"] {
        assert_eq!(ask_blob(size.into()), json!("putBlob"), "{size}");
    }
    // bytes fetched back: right at the border raw, nonsense as a DataURL like the web.
    let form = |size: &str| ask(&m, "retrieved", json!({ "mime": "", "size": size })).unwrap()["form"].clone();
    assert_eq!(form(&(8.0 * MIB).to_string()), json!("blob"));
    assert_eq!(form(&(8.0 * MIB - 1.0).to_string()), json!("dataUrl"));
    assert_eq!(form("NaN"), json!("dataUrl"));
}

#[test]
fn nothing_raw_or_reduced_goes_out_on_the_wire() {
    let m = core();
    let msg = json!({ "type": "image", "mediaId": "cm-a", "lead": "data:", "blob": blob("3", "") });
    for stored in [json!({ "blob": true, "dataUrl": false }), json!({ "blob": true, "dataUrl": true }), json!({ "blob": false, "dataUrl": false }), Value::Null] {
        assert_eq!(ask(&m, "resolve", json!({ "wire": true, "msg": msg, "stored": stored })).unwrap(), Value::Null, "{stored}");
        assert_eq!(ask(&m, "forWire", json!({ "msg": msg, "stored": stored })).unwrap(), Value::Null, "{stored}");
    }
    // a blob at the message itself never stands in on the wire either.
    let msg = json!({ "type": "image", "blob": blob("3", "") });
    assert_eq!(ask(&m, "resolve", json!({ "wire": true, "msg": msg, "stored": null })).unwrap(), Value::Null);
    // but on the screen it does.
    assert_eq!(ask(&m, "resolve", json!({ "wire": false, "msg": msg, "stored": null })).unwrap()["from"], json!("msgBlob"));
}

#[test]
fn only_a_real_dataurl_is_taken_as_one() {
    let m = core();
    for lead in ["DATA:", " data", "dat", "QQ==", "data"] {
        assert_eq!(ask(&m, "head", json!({ "lead": lead, "mime": "image/png" })).unwrap(), json!("data:image/png;base64,"), "{lead}");
    }
    assert_eq!(ask(&m, "head", json!({ "lead": "data:", "mime": "x" })).unwrap(), Value::Null);
    // no MIME is the octet stream, an empty one stays empty.
    assert_eq!(ask(&m, "head", json!({ "lead": "QQ" })).unwrap(), json!("data:application/octet-stream;base64,"));
    assert_eq!(ask(&m, "head", json!({ "lead": "QQ", "mime": "" })).unwrap(), json!("data:;base64,"));
}

#[test]
fn kinds_are_not_guessed_loosely() {
    let m = core();
    let kind = |t: Value, mime: Value| ask(&m, "kindOf", json!({ "type": t, "mime": mime })).unwrap();
    assert_eq!(kind(json!("Image"), Value::Null), json!("file"));
    assert_eq!(kind(json!("audio"), json!("image/png")), json!("voice"));
    assert_eq!(kind(json!("file"), json!(" video/mp4")), json!("file"));
    assert_eq!(kind(json!("file"), json!("Image/png")), json!("file"));
    assert_eq!(kind(json!("file"), json!("audio/ogg")), json!("file"));
    assert_eq!(kind(Value::Null, json!("video/")), json!("photo"));
}

#[test]
fn a_second_delivery_fills_only_what_it_may() {
    let m = core();
    let fill = |existing: Value, incoming: Value| ask(&m, "fill", json!({ "existing": existing, "incoming": incoming })).unwrap();
    let bytes = json!({ "type": "image", "lead": "data:" });
    assert_eq!(fill(Value::Null, bytes.clone()), json!(false));
    assert_eq!(fill(json!({ "type": "image" }), bytes.clone()), json!(false));
    assert_eq!(fill(json!({ "type": "image", "mediaId": "" }), bytes.clone()), json!(false));
    assert_eq!(fill(json!({ "type": "text", "mediaId": "cm-e" }), bytes.clone()), json!(false));
    assert_eq!(fill(json!({ "type": "image", "mediaId": "cm-e" }), json!({ "type": "image", "lead": "" })), json!(false));
    // a missing type is text on both sides.
    assert_eq!(fill(json!({ "mediaId": "cm-e" }), json!({ "type": "text", "lead": "QQ" })), json!(true));
    assert_eq!(fill(json!({ "type": "image", "mediaId": "cm-e" }), bytes), json!(true));
}

#[test]
fn an_old_record_is_never_sealed_over_a_newer_one() {
    let m = core();
    let legacy = json!({ "dataUrl": "data:x;base64,QQ", "preview": "p", "mime": "x/y", "blobSize": null });
    let reseal = |cur: Value| ask(&m, "reseal", json!({ "cur": cur, "legacy": legacy })).unwrap();
    let mut same = legacy.clone();
    same["sealed"] = json!(false);
    assert_eq!(reseal(same.clone()), json!(true));
    for (k, v) in [("sealed", json!(true)), ("dataUrl", json!("")), ("preview", Value::Null), ("mime", json!("")), ("blobSize", json!("3"))] {
        let mut c = same.clone();
        c[k] = v;
        assert_eq!(reseal(c), json!(false), "{k}");
    }
    assert_eq!(reseal(Value::Null), json!(false));
    // NaN sizes are never the same.
    let mut c = same.clone();
    c["blobSize"] = json!("NaN");
    let l = json!({ "dataUrl": "data:x;base64,QQ", "preview": "p", "mime": "x/y", "blobSize": "NaN" });
    assert_eq!(ask(&m, "reseal", json!({ "cur": c, "legacy": l })).unwrap(), json!(false));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("nope", json!({})),
        ("carry", json!({ "msg": {} })),
        ("carry", json!({ "external": "yes", "msg": {} })),
        ("carry", json!({ "external": true, "msg": [] })),
        ("carry", json!({ "external": true, "msg": { "blob": { "size": 5 } } })),
        ("carry", json!({ "external": true, "msg": { "lead": 5 } })),
        ("head", json!({ "mime": "x" })),
        ("resolve", json!({ "wire": true, "msg": {}, "stored": { "blob": "1" } })),
        ("retrieved", json!({ "mime": "", "size": 5 })),
        ("held", json!({ "blob": true })),
        ("reseal", json!({ "cur": { "sealed": 1 }, "legacy": {} })),
        ("reseal", json!({ "legacy": { "blobSize": 3 } })),
    ] {
        assert!(ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "chatmediaform": { "q": "kindOf", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediaform": { "q": "kindOf", "a": "{" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediaform": { "q": "kindOf", "a": "{}", "x": 1 } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediaform": { "q": "kindOf" } })).is_err());
}
