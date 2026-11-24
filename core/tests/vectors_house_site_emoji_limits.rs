//! Card 6's house page and house emoji limits (5202at, `siteLimits` of
//! `core/src/cards/house/site.rs`, `limits`/`shortcodeOk`/`fileType` of
//! `core/src/cards/house/emojis.rs`) against the web app's vectors
//! (house-site-emoji-limits.json; writer
//! `scripts/native-shared/vectors/house-site-emoji-limits.ts`, written before
//! the two files asked the core): the page's table and its open blocks, the
//! emojis' limits, a typed shortcode, a picked file's type.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    let store = Arc::new(MemoryStore::default());
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, part: &str, q: Value) -> Value {
    m.query(Card::House, json!({ part: q })).unwrap()
}

fn parsed(v: Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

#[test]
fn house_site_emoji_limits_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-site-emoji-limits.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = model();
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let got = match st["op"].as_str().unwrap() {
                "site" => parsed(ask(&m, "roles", json!({ "q": "siteLimits", "clock": "0" }))),
                "limits" => parsed(ask(&m, "emojis", json!({ "q": "limits" }))),
                "shortcode" => ask(&m, "emojis", json!({ "q": "shortcodeOk", "sc": st["sc"] })),
                "fileType" => ask(&m, "emojis", json!({ "q": "fileType", "type": st["type"] })),
                op => panic!("no op {op}"),
            };
            assert_eq!(got, want, "{st}");
            n += 1;
        }
    }
    assert_eq!(n, 44);
}
