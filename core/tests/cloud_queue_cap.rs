//! The Nest upload queue keeps the NEWEST 2000 entries (card 10, 3835c;
//! `nest/nest-upload-queue.ts`): a device far behind drops its oldest
//! bookkeeping, never the entry it just took in — the vectors stay below the
//! cap, so it is held here.

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::json;
use std::sync::Arc;

#[test]
fn the_queue_keeps_the_newest_two_thousand() {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_929_600_000) };
    let mut m = AppModel::new(cx);
    // 2000 already waiting, laid as the web would have stored them.
    let laid: Vec<String> = (0..2000).map(|i| format!(r#"{{"hash":"h-{i}","targets":{{"http://n":{{"tries":0}}}}}}"#)).collect();
    store.put(&keys::AREGOLAND_NEST_UPLOAD_QUEUE, format!("[{}]", laid.join(",")).as_bytes()).unwrap();
    m.act(Card::Cloud, json!({ "queue": { "op": "enqueue", "item": r#"{"hash":"h-new","area":"photos"}"#, "urls": ["http://n"] } })).unwrap();
    let text = m.query(Card::Cloud, json!({ "queue": { "q": "items" } })).unwrap();
    let Jv::Arr(items) = Jv::parse(text.as_str().unwrap()).unwrap() else { panic!("a list") };
    assert_eq!(items.len(), 2000);
    assert!(items.last().unwrap().get("hash").unwrap().is_str("h-new"), "the entry just taken in is kept");
    assert!(items.first().unwrap().get("hash").unwrap().is_str("h-1"), "the oldest one fell out");
}
