//! Card 10's piece readers (5200q, `core/src/cards/cloud/nest_upload.rs`)
//! against the web app's vectors (nest-piece-readers.json; writer
//! `scripts/native-shared/vectors/nest-piece-readers.ts`, written before
//! `nest-piece-client.ts` asked the core). The range checks, the empty
//! ranges, the first request's way (sealed or plain from before) and the
//! size headers replay here; the reads (sealed with fresh keys from a
//! stand-in Nest) are held byte for byte through the web adapter, their
//! rules asserted in `attack_nest_piece_readers.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_piece_readers_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-piece-readers.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestUpload": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let mut n = 0;
    for r in doc["ranges"].as_array().unwrap() {
        let (o, l) = (r["offset"].clone(), r["length"].clone());
        let ok = ask(json!({ "q": "rangeOk", "offset": o.to_string(), "length": l.to_string() }));
        // A range that is no range: nothing is asked.
        assert_eq!(ok == false, r["calls"].as_array().unwrap().is_empty() && r["ret"].is_null(), "{}", r["name"]);
        if ok == true && (r["name"] == "length 0" || r["name"] == "past the end") {
            let plain = 2_621_440.0;
            let w = ask(json!({ "q": "rangeWalk", "offset": o, "length": l, "plainLen": plain }));
            assert_eq!((w["do"].clone(), r["ret"]["length"].clone()), (json!("empty"), json!(0)), "{}", r["name"]);
        }
        n += 1;
    }
    for d in doc["downloads"].as_array().unwrap() {
        let name = d["name"].as_str().unwrap();
        let no_rest = name.starts_with("no rest key") || name.starts_with("plain");
        let first = d["calls"][0].as_str().unwrap_or("");
        let way = ask(json!({ "q": "downloadStart", "rest": !no_rest }));
        assert_eq!(way == "legacy", first.starts_with("plain"), "{name}");
        if name.starts_with("not sealed") {
            assert_eq!(ask(json!({ "q": "downloadStart", "rest": true, "first": "missing" })), json!("legacy"), "{name}");
        }
        if name == "Nest fails" {
            assert_eq!(ask(json!({ "q": "downloadStart", "rest": true, "first": "fail" })), json!("fail"), "{name}");
        }
        n += 1;
    }
    for (h, want) in [(Value::Null, json!(0)), (json!("viel"), Value::Null), (json!("-1"), Value::Null), (json!("4016"), json!(4016)), (json!(""), json!(0))] {
        assert_eq!(ask(json!({ "q": "sizeHeader", "header": h.to_string() })), want, "{h}");
        n += 1;
    }
    assert_eq!(n, 16 + 15 + 5);
}
