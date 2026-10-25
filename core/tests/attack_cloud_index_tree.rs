//! Attacks on the cloud index's rules (3835ah, card 10): the index travels
//! between the own devices, so a record may come in written by a device in a
//! broken or hostile state.
//!
//! * Folders that are their own parent, in a long cycle or in a chain far
//!   beyond the depth limit: every walk ends, every folder stays reachable,
//!   a move into its own subtree and a folder past the limit are refused.
//! * A version record that points at another file's bytes: deleting that
//!   version (or purging the trash) never deletes bytes another record still
//!   points at.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig(folders: Value, files: Value, versions: Value) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    store.put(&keys::AREGOLAND_CLOUD_INDEX_FOLDERS, folders.to_string().as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_CLOUD_INDEX_FILES, files.to_string().as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_CLOUD_INDEX_VERSIONS, versions.to_string().as_bytes()).unwrap();
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "indexRules": q })).unwrap()
}

fn folder(id: &str, parent: Option<&str>) -> Value {
    json!({ "id": id, "updatedAt": "2026-10-21T12:00:00.000Z", "parentFolderId": parent, "name": id, "createdAt": 0 })
}

#[test]
fn broken_trees_end_and_refuse_moves_into_themselves() {
    let mut folders = vec![folder("self", Some("self"))];
    for i in 0..50 {
        folders.push(folder(&format!("ring-{i:02}"), Some(&format!("ring-{:02}", (i + 1) % 50))));
    }
    for i in 0..1000 {
        let up = format!("deep-{:04}", i.max(1) - 1);
        folders.push(folder(&format!("deep-{i:04}"), if i == 0 { None } else { Some(&up) }));
    }
    let m = rig(json!(folders), json!([]), json!([]));
    let parents: Vec<(String, Option<String>)> = serde_json::from_value(ask(&m, json!({ "q": "parents" }))).unwrap();
    let parent = |id: &str| parents.iter().find(|(f, _)| f == id).unwrap().1.clone();
    assert_eq!(parent("self"), None, "a folder that is its own parent became a top folder");
    assert_eq!(parent("ring-00"), None, "the ring's smallest id became its top folder");
    assert_eq!(parents.iter().filter(|(f, p)| f.starts_with("ring") && p.is_none()).count(), 1, "exactly one ring member is a top folder");
    assert_eq!(ask(&m, json!({ "q": "checkMove", "folder": "ring-00", "parent": "ring-25" })), "move_cycle", "a move into its own subtree");
    assert_eq!(ask(&m, json!({ "q": "checkMove", "folder": "self", "parent": "self" })), "move_cycle");
    assert_eq!(ask(&m, json!({ "q": "checkCreate", "parent": "deep-0999" })), "max_depth_exceeded");
    assert_eq!(ask(&m, json!({ "q": "checkCreate", "parent": "deep-0030" })), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "checkCreate", "parent": "deep-0031" })), "max_depth_exceeded");
    let sub = ask(&m, json!({ "q": "subtree", "folder": "ring-10" }));
    assert_eq!(sub.as_array().unwrap().len(), 10, "ring-10 holds ring-01..ring-09 under the broken ring");
}

#[test]
fn bytes_another_record_points_at_are_never_deleted() {
    let files = json!([
        { "id": "victim", "folderId": "f", "storageProvider": "s3", "storageKey": "precious", "previewStorageKey": "precious-preview" },
        { "id": "trashed", "folderId": "f", "storageProvider": "s3", "storageKey": "own-key", "deletedAt": "2026-10-21T12:00:00.000Z" },
    ]);
    let versions = json!([
        { "id": "forged", "fileId": "trashed", "storageProvider": "s3", "storageKey": "precious", "previewStorageKey": "precious-preview", "previewProvider": "s3" },
    ]);
    let m = rig(json!([folder("f", None)]), files, versions);
    // Purging „trashed": its own key, its version's keys.
    let groups = ask(&m, json!({ "q": "byteGroups", "pairs": [["s3", "own-key"], ["s3", "precious"], ["s3", "precious-preview"]], "ignoreFiles": ["trashed"], "ignoreVersions": ["forged"] }));
    assert_eq!(groups, json!([["s3", ["own-key"]]]), "the forged version made the purge delete another file's bytes");
    // Deleting only the forged version.
    let groups = ask(&m, json!({ "q": "byteGroups", "pairs": [["s3", "precious"], ["s3", "precious-preview"]], "ignoreFiles": [], "ignoreVersions": ["forged"] }));
    assert_eq!(groups, json!([]), "deleting a version deleted bytes the current file still uses");
}

#[test]
fn bytes_an_old_version_still_holds_are_never_deleted() {
    // „victim"'s old version keeps the bytes a trashed file also points at
    // (restored once, then trashed): purging the trashed file leaves them.
    let files = json!([
        { "id": "victim", "folderId": "f", "storageProvider": "s3", "storageKey": "now" },
        { "id": "trashed", "folderId": "f", "storageProvider": "s3", "storageKey": "kept-by-version", "deletedAt": "2026-10-21T12:00:00.000Z" },
    ]);
    let versions = json!([{ "id": "v-old", "fileId": "victim", "storageProvider": "s3", "storageKey": "kept-by-version" }]);
    let m = rig(json!([folder("f", None)]), files, versions);
    let groups = ask(&m, json!({ "q": "byteGroups", "pairs": [["s3", "kept-by-version"]], "ignoreFiles": ["trashed"], "ignoreVersions": [] }));
    assert_eq!(groups, json!([]), "the purge deleted bytes another file's old version still holds");
}
