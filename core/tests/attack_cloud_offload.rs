//! Attacks on offload and previews (3835ak, card 10). Freeing a local copy
//! that the cloud does not hold loses the file; a preview of another profile
//! or of older content shows what is not there. The rules hold:
//!
//! * nothing that is not in the cloud is ever marked to be freed, whatever its
//!   size or how many entries come along;
//! * a stored preview of another owner is never handed out, and a preview
//!   made from other content is stale — also when the stored entry carries no
//!   owner at all;
//! * a filter never offloads a kind it was not given, whatever a stored filter
//!   names (prototype names, wrong types).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(q: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    m.query(Card::Cloud, json!({ "offload": q })).unwrap()
}

#[test]
fn nothing_outside_the_cloud_is_ever_freed() {
    let entries: Vec<Value> = (0..50).map(|i| json!({ "cachedLocally": true, "inCloud": i % 3 == 0, "sizeBytes": i * 1000 })).collect();
    let p = ask(json!({ "q": "plan", "entries": entries }));
    for i in p["cleanable"].as_array().unwrap() {
        assert_eq!(entries[i.as_u64().unwrap() as usize]["inCloud"], true, "entry {i} freed without a cloud copy");
    }
    for i in p["needsUpload"].as_array().unwrap() {
        assert_eq!(entries[i.as_u64().unwrap() as usize]["inCloud"], false);
    }
    // „In the cloud" must be true, not merely present.
    let p = ask(json!({ "q": "plan", "entries": [{ "cachedLocally": true, "inCloud": "yes?", "sizeBytes": 1 }, { "cachedLocally": true, "inCloud": 0, "sizeBytes": 1 }] }));
    assert_eq!(p["cleanable"].as_array().unwrap().len(), 1, "only the truthy one");
}

#[test]
fn another_profiles_or_older_preview_is_never_shown() {
    let state = |entry: Value, key: Option<&str>| ask(json!({ "q": "previewEntry", "entry": entry.to_string(), "owner": "me", "contentKey": key }));
    assert_eq!(state(json!({ "ownerDeviceId": "other", "contentKey": "k" }), Some("k")), "none");
    assert_eq!(state(json!({ "contentKey": "k" }), Some("k")), "none", "an entry without owner");
    assert_eq!(state(json!({ "ownerDeviceId": ["me"] }), Some("k")), "none", "an owner that only prints like mine");
    assert_eq!(state(json!({ "ownerDeviceId": "me", "contentKey": "v1" }), Some("v2")), "stale");
    assert_eq!(state(json!({ "ownerDeviceId": "me", "contentKey": 5 }), Some("v2")), "stale", "a key of another type");
}

#[test]
fn a_filter_offloads_only_what_it_was_given() {
    for raw in [json!({ "kinds": ["toString", "__proto__", "Photos", " photos"] }), json!({ "kinds": { "0": "photos" } }), json!({ "kinds": [["photos"]] })] {
        let f = ask(json!({ "q": "filter", "filter": raw.to_string() }));
        let m = ask(json!({ "q": "matches", "filter": f, "files": [{ "name": "a.jpg", "mime_type": "image/jpeg" }] }));
        assert_eq!(m, json!([false]), "{raw} offloads a photo");
    }
}
