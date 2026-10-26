//! What the world's content view shows of the items it loaded, against the
//! web app's vectors (world-view.json, 3642t second part; writer
//! `scripts/native-shared/vectors/world-view.ts`, written before the web ran
//! it on the core): the age barrier, „hide seen", a list's content types and
//! the four sort orders (V8's TimSort, `Date.parse`, JavaScript's `-`), and
//! the recap when the ceiling sinks — asked through card 7's JSON face the
//! way `world-content-source.ts` asks.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/world-view.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn every_view_as_the_web_showed_it() {
    let v = vectors();
    let m = model();
    let mut asked = 0;
    for case in v["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let items: Value = serde_json::from_str(case["items"].as_str().unwrap()).unwrap();
        for view in case["view"].as_array().unwrap() {
            let cap = &view["cap"];
            let with_cap = |mut q: Value| {
                if !cap.is_null() {
                    q["cap"] = cap.clone();
                }
                q
            };
            let got = m.query(Card::World, json!({ "content": with_cap(json!({ "q": "upTo", "items": items })) })).unwrap();
            assert_eq!(got, view["upTo"], "{name} cap {cap}: upTo");
            for e in view["entities"].as_array().unwrap() {
                let entity: Value = serde_json::from_str(e["entity"].as_str().unwrap()).unwrap();
                let q = with_cap(json!({ "q": "view", "entity": entity, "seen": case["seen"], "items": items }));
                let got = m.query(Card::World, json!({ "content": q })).unwrap();
                assert_eq!(got, e["shown"], "{name} cap {cap}: view of {}", e["entity"]);
                asked += 1;
            }
        }
    }
    assert!(asked >= 200, "only {asked} views asked");
}

#[test]
fn a_list_without_content_types_throws_as_the_web_did() {
    let m = model();
    let q = json!({ "content": { "q": "view", "cap": 18, "entity": { "kind": "list", "sort": "newest" }, "seen": [], "items": [{ "id": "a", "fsk": 0 }] } });
    assert!(m.query(Card::World, q).is_err());
}
