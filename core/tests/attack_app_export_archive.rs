//! Attacks on the export archive (4457t): what the archive around
//! `daten.json` must hold whatever the device or a name holds.
//!
//! * An unreadable media store is said as such — never counted as missing.
//! * A kind the person left out never goes in; attachments always do.
//! * Every missing medium is named, none silently dropped.
//! * A folder name never leaves its folder (no `/`, `.`, `..`), whatever the
//!   profile is called.
//! * A gap's category named `__proto__` reads as its name, not as an object.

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

#[test]
fn an_unreadable_store_is_said_not_counted_as_missing() {
    let m = rig();
    let a: Value = serde_json::from_str(ask(&m, "archiveAnalyze", json!({ "unavailable": true })).as_str().unwrap()).unwrap();
    assert_eq!(a["mediaUnavailable"], json!(true));
    assert_eq!(a["missing"], json!(0));
    let note = ask(&m, "archiveUnavailableText", json!({}));
    assert!(note.as_str().unwrap().starts_with("Chat-Medien nicht lesbar"));
}

#[test]
fn a_kind_left_out_never_goes_in_and_files_always_do() {
    let m = rig();
    let present = json!([
        { "ref": { "mediaId": "p" }, "kind": "photo", "ext": "jpg" },
        { "ref": { "mediaId": "v" }, "kind": "voice", "ext": "ogg" },
        { "ref": { "mediaId": "f" }, "kind": "file", "ext": "pdf" },
    ]);
    let paths = |sel: Value| -> Vec<String> {
        ask(&m, "archivePlan", json!({ "present": present, "selection": sel })).as_array().unwrap().iter().map(|p| p["path"].as_str().unwrap().to_string()).collect()
    };
    assert_eq!(paths(json!({ "photos": false, "voice": false })), vec!["medien/f.pdf"]);
    assert_eq!(paths(json!({ "photos": true, "voice": false })), vec!["medien/p.jpg", "medien/f.pdf"]);
    assert_eq!(paths(json!({ "photos": false, "voice": true })), vec!["medien/v.ogg", "medien/f.pdf"]);
}

#[test]
fn every_missing_medium_is_named() {
    let m = rig();
    let refs: Vec<Value> = (0..5).map(|i| json!({ "mediaId": format!("gone-{i}"), "origin": "direct" })).collect();
    let text = ask(&m, "archiveMissingText", json!({ "refs": refs, "kinds": ["photo", "voice", "file", "file", "photo"], "whens": [] }));
    let t = text.as_str().unwrap();
    assert!(t.contains("Anzahl: 5"));
    for i in 0..5 {
        assert!(t.contains(&format!("gone-{i}")), "gone-{i} is named");
    }
}

#[test]
fn a_folder_name_never_leaves_its_folder() {
    let m = rig();
    for name in ["../../etc/passwd", "a/b\\c", "..", ".", "Ärger . Büro", "\u{202e}gnp.exe"] {
        let f: String = serde_json::from_str(ask(&m, "archiveFolder", json!({ "index": 2, "name": name })).as_str().unwrap()).unwrap();
        let inner = f.strip_prefix("profil-2").unwrap().strip_suffix('/').unwrap();
        assert!(!inner.contains('/') && !inner.contains('\\') && !inner.contains('.'), "{name} -> {f}");
    }
}

#[test]
fn a_proto_category_reads_as_its_name() {
    let m = rig();
    let t = ask(&m, "archiveGapText", json!({ "gaps": [{ "category": "__proto__", "reason": "unreachable" }] }));
    assert!(t.as_str().unwrap().contains("- __proto__ (__proto__)"));
}
