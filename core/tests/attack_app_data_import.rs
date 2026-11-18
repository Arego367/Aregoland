//! Attacks on playing a data export back (4457f): what a file from anywhere
//! must never achieve, however it is built.
//!
//! * An excluded key (identity, anchor, age level, …) is never written, in
//!   whichever category it stands — and always named.
//! * A category writes only its own keys: no key of another category, no
//!   unknown key, no chat history outside `chats`.
//! * A category named like a prototype member is skipped, never followed.
//! * Only entries under `medien/` go into the media store, never a folder.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "dataExport": { "q": q, "input": input.to_string() } })).unwrap()
}

fn plan(m: &AppModel, categories: Value) -> Value {
    serde_json::from_str(ask(m, "importPlan", json!({ "data": { "exportDate": "d", "categories": categories } })).as_str().unwrap()).unwrap()
}

fn written(p: &Value) -> Vec<String> {
    p["writes"].as_array().unwrap().iter().map(|w| w[0].as_str().unwrap().to_string()).collect()
}

const GUARDED: [&str; 7] = ["aregoland_identity", "aregoland_eudi_hash", "aregoland_al_id", "aregoland_fsk", "aregoland_child_settings", "aregoland_child_space_join_wish", "aregoland_held_join_responses"];

#[test]
fn an_excluded_key_is_never_written_and_always_named() {
    let m = rig();
    let cats = ["profil", "kontakte", "chats", "einstellungen", "beitritte", "spaces", "nope"];
    let data: Value = GUARDED.iter().map(|k| (k.to_string(), json!({ "x": 1 }))).collect::<serde_json::Map<_, _>>().into();
    let p = plan(&m, Value::Array(cats.iter().map(|c| json!({ "category": c, "data": data })).collect()));
    let w = written(&p);
    for k in GUARDED {
        assert!(!w.contains(&k.to_string()), "{k} was written");
    }
    assert_eq!(p["result"]["excludedKeys"].as_array().unwrap().len(), GUARDED.len() * cats.len());
    assert!(p["result"]["excludedKeys"].as_array().unwrap().iter().all(|e| e["reason"].as_str().unwrap().len() > 40));
}

#[test]
fn a_category_writes_only_its_own_keys() {
    let m = rig();
    let p = plan(&m, json!([
        { "category": "kontakte", "data": { "aregoland_profile": "p", "aregoland_tabs": "t", "aregoland_anything": "a", "aregoland_msg_ME:P": [] } },
        { "category": "profil", "data": { "aregoland_msg_ME:Q": [], "aregoland_contacts": [] } },
        { "category": "chats", "data": { "aregoland_msg_ME:R": [], "aregoland_profile": "p", "msg_aregoland_x": [] } },
    ]));
    assert_eq!(written(&p), vec!["aregoland_msg_ME:R"]);
    assert_eq!(p["result"]["skippedCategories"], json!(["kontakte", "profil"]));
}

#[test]
fn a_prototype_named_category_is_skipped() {
    let m = rig();
    for c in ["constructor", "__proto__", "toString", "hasOwnProperty"] {
        let p = plan(&m, json!([{ "category": c, "data": { "aregoland_profile": "p", "length": 3 } }]));
        assert!(written(&p).is_empty(), "{c}");
        assert_eq!(p["result"]["skippedCategories"], json!([c]));
    }
}

#[test]
fn only_media_entries_go_into_the_media_store() {
    let m = rig();
    let names = ["daten.json", "xmedien/a.jpg", "medien/", "medien/sub/", "Medien/b.jpg", "fehlende-medien.txt", "medien/ok.jpg"];
    let p: Value = serde_json::from_str(ask(&m, "importMediaPlan", json!({ "names": names, "refs": [] })).as_str().unwrap()).unwrap();
    let ids: Vec<&str> = p.as_array().unwrap().iter().map(|e| e["mediaId"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["ok"]);
    assert_eq!(p[0]["index"], json!(6));
}
